import { expect } from 'chai';
import { FluxAppSpecV9, Chain } from '@runonflux/flux-spec';
import { DeploymentSpec } from '../../src/domain/DeploymentSpec.js';
import { firstOf, present } from './helpers/spec-test-helpers.js';

const APPS_FOLDER = '/dat/var/lib/fluxos/flux-apps';

/** @param {Record<string, unknown>} mounts */
function specWith(mounts) {
  // contentRef and contentSlot only work on the encrypted path, so the
  // encryption-forcing rules refuse them unless the envelope is stated.
  return FluxAppSpecV9.fromPrivateSubmission({
    version: 9,
    name: 'myapp',
    description: 'test',
    owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
    instances: 3,
    ttl: 2592000,
    contacts: { email: ['t@e.com'] },
    components: {
      web: {
        name: 'web',
        image: 'nginx:latest',
        cpu: 0.5,
        memory: 300,
        rootFsGb: 2,
        persistentStorage: { sizeGb: 10, mounts },
        ports: { tcp_80: { containerPort: 80, hostPort: 31000 } },
      },
    },
  }, { chain: Chain.MAIN });
}

describe('DeploymentComponent content-slot view', () => {
  it('pre-materializes contentSlot mounts as { slot, source, atomic, onUpdate } with no hash', () => {
    const deploy = DeploymentSpec.fromSpec(specWith({
      '/etc/nginx/nginx.conf': {
        source: 'nginxconf',
        destination: '/etc/nginx/nginx.conf',
        type: 'file',
        contentSlot: 'nginx-config',
        onUpdate: { action: 'signal', signal: 'SIGHUP' },
        atomic: false,
      },
      '/io.runonflux/data.json': {
        source: 'datajson',
        destination: '/io.runonflux/data.json',
        type: 'file',
        contentSlot: 'app-data',
        onUpdate: null,
        atomic: true,
      },
      '/var/log': { source: 'logs', destination: '/var/log' },
    }), APPS_FOLDER, { replica: null });
    const web = present(deploy.getComponent('web'));

    expect(web.hasContentSlots()).to.equal(true);
    expect(web.contentSlotMounts()).to.deep.equal([
      {
        slot: 'nginx-config',
        source: `${APPS_FOLDER}/web_myapp/nginxconf`,
        atomic: false,
        onUpdate: { action: 'signal', signal: 'SIGHUP' },
        perms: { uid: 0, gid: 0, mode: '0644' },
      },
      {
        slot: 'app-data',
        // atomic slot lives inside the managed parent-dir mount: host path mirrors
        // the in-container destination, not the declared single-file source.
        source: `${APPS_FOLDER}/web_myapp/io.runonflux/data.json`,
        atomic: true,
        onUpdate: null,
        perms: { uid: 0, gid: 0, mode: '0644' },
      },
    ]);
  });

  it("carries a contentSlot mount's declared uid/gid/mode through to its resolved perms", () => {
    const deploy = DeploymentSpec.fromSpec(specWith({
      '/etc/app.conf': {
        source: 'appconf',
        destination: '/etc/app.conf',
        type: 'file',
        contentSlot: 'app-config',
        onUpdate: { action: 'restart' },
        atomic: false,
        uid: 1000,
        gid: 1000,
        mode: '0640',
      },
    }), APPS_FOLDER, { replica: null });
    const mount = firstOf(present(deploy.getComponent('web')).contentSlotMounts());
    expect(mount.perms).to.deep.equal({ uid: 1000, gid: 1000, mode: '0640' });
  });

  it('is empty when no mount has a contentSlot', () => {
    const deploy = DeploymentSpec.fromSpec(specWith({
      '/var/log': { source: 'logs', destination: '/var/log' },
    }), APPS_FOLDER, { replica: null });
    const web = present(deploy.getComponent('web'));

    expect(web.hasContentSlots()).to.equal(false);
    expect(web.contentSlotMounts()).to.deep.equal([]);
  });
});

describe('DeploymentComponent atomic content-slot mounts', () => {
  it('binds an atomic slot as its managed parent dir (directory, root 0555) while a non-atomic slot stays a single-file bind', () => {
    const deploy = DeploymentSpec.fromSpec(specWith({
      '/etc/nginx/nginx.conf': {
        source: 'nginxconf',
        destination: '/etc/nginx/nginx.conf',
        type: 'file',
        contentSlot: 'nginx-config',
        onUpdate: { action: 'signal', signal: 'SIGHUP' },
        atomic: false,
      },
      '/io.runonflux/data.json': {
        source: 'datajson',
        destination: '/io.runonflux/data.json',
        type: 'file',
        contentSlot: 'app-data',
        onUpdate: null,
        atomic: true,
      },
    }), APPS_FOLDER, { replica: null });
    const web = present(deploy.getComponent('web'));
    const byTarget = Object.fromEntries(web.mounts.map((m) => [m.Target, m]));

    // non-atomic slot: single-file bind at the declared source, file 0644
    expect(byTarget['/etc/nginx/nginx.conf']).to.include({
      Source: `${APPS_FOLDER}/web_myapp/nginxconf`,
      sourceType: 'file',
    });
    expect(present(byTarget['/etc/nginx/nginx.conf']).perms).to.deep.equal({ uid: 0, gid: 0, mode: '0644' });

    // atomic slot: the destination's parent dir is mounted, not the file
    expect(byTarget['/io.runonflux/data.json']).to.equal(undefined);
    expect(byTarget['/io.runonflux']).to.include({
      Source: `${APPS_FOLDER}/web_myapp/io.runonflux`,
      sourceType: 'directory',
    });
    expect(present(byTarget['/io.runonflux']).perms).to.deep.equal({ uid: 0, gid: 0, mode: '0555' });
  });

  it('exposes sync-excludes (dir for atomic, file otherwise) and content-files (every file) for .stignore + orphan cleanup', () => {
    const HASH = `sha256:${'a'.repeat(64)}`;
    const deploy = DeploymentSpec.fromSpec(specWith({
      '/etc/app/seed': {
        source: 'seed', destination: '/etc/app/seed', type: 'file', contentRef: { hash: HASH },
      },
      '/etc/nginx/nginx.conf': {
        source: 'nginxconf', destination: '/etc/nginx/nginx.conf', type: 'file', contentSlot: 'nginx-config', onUpdate: { action: 'signal', signal: 'SIGHUP' }, atomic: false,
      },
      '/io.runonflux/conf/a.conf': {
        source: 'a', destination: '/io.runonflux/conf/a.conf', type: 'file', contentSlot: 'slot-a', onUpdate: null, atomic: true,
      },
      '/io.runonflux/conf/b.conf': {
        source: 'b', destination: '/io.runonflux/conf/b.conf', type: 'file', contentSlot: 'slot-b', onUpdate: null, atomic: true,
      },
      '/var/data': { source: 'data', destination: '/var/data' },
    }), APPS_FOLDER, { replica: null });
    const web = present(deploy.getComponent('web'));
    const base = `${APPS_FOLDER}/web_myapp`;

    // Sorted on a COPY: the component's arrays are frozen.
    //
    // .stignore set: blob file + non-atomic slot file + the ONE shared atomic dir
    // (siblings collapse); the data mount is not content.
    expect([...web.injectedSyncExcludes()].sort()).to.deep.equal([
      `${base}/io.runonflux/conf`,
      `${base}/nginxconf`,
      `${base}/seed`,
    ]);

    // cleanup set: every injected FILE, incl. both atomic siblings inside the dir
    // (so dropping one of them is still cleaned).
    expect([...web.injectedContentFiles()].sort()).to.deep.equal([
      `${base}/io.runonflux/conf/a.conf`,
      `${base}/io.runonflux/conf/b.conf`,
      `${base}/nginxconf`,
      `${base}/seed`,
    ]);
  });

  it('collapses sibling atomic slots (same parent dir) onto one managed-dir mount', () => {
    const deploy = DeploymentSpec.fromSpec(specWith({
      '/io.runonflux/conf/a.conf': {
        source: 'a', destination: '/io.runonflux/conf/a.conf', type: 'file', contentSlot: 'slot-a', onUpdate: null, atomic: true,
      },
      '/io.runonflux/conf/b.conf': {
        source: 'b', destination: '/io.runonflux/conf/b.conf', type: 'file', contentSlot: 'slot-b', onUpdate: null, atomic: true,
      },
    }), APPS_FOLDER, { replica: null });
    const web = present(deploy.getComponent('web'));

    const dirMounts = web.mounts.filter((m) => m.Target === '/io.runonflux/conf');
    expect(dirMounts).to.have.lengthOf(1);
    expect(firstOf(dirMounts)).to.include({
      Source: `${APPS_FOLDER}/web_myapp/io.runonflux/conf`,
      sourceType: 'directory',
    });
    // both slots resolve their content file inside the one managed dir
    expect(web.contentSlotMounts().map((s) => s.source).sort()).to.deep.equal([
      `${APPS_FOLDER}/web_myapp/io.runonflux/conf/a.conf`,
      `${APPS_FOLDER}/web_myapp/io.runonflux/conf/b.conf`,
    ]);
  });

  it('binds the shared atomic parent read-only only when EVERY sibling slot is readOnly', () => {
    /**
     * @param {boolean} aReadOnly
     * @param {boolean} bReadOnly
     */
    const siblings = (aReadOnly, bReadOnly) => specWith({
      '/io.runonflux/conf/a.conf': {
        source: 'a', destination: '/io.runonflux/conf/a.conf', type: 'file', contentSlot: 'slot-a', onUpdate: null, atomic: true, readOnly: aReadOnly,
      },
      '/io.runonflux/conf/b.conf': {
        source: 'b', destination: '/io.runonflux/conf/b.conf', type: 'file', contentSlot: 'slot-b', onUpdate: null, atomic: true, readOnly: bReadOnly,
      },
    });
    /** @param {ReturnType<typeof specWith>} spec */
    const parentOf = (spec) => present(present(DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null })
      .getComponent('web')).mounts.find((m) => m.Target === '/io.runonflux/conf'));

    expect(parentOf(siblings(true, true)).ReadOnly).to.equal(true);
    // one writable sibling forces the shared dir writable — order-independent
    expect(parentOf(siblings(true, false)).ReadOnly).to.equal(false);
    expect(parentOf(siblings(false, true)).ReadOnly).to.equal(false);
  });
});
