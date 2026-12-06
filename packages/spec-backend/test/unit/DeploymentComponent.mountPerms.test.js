import { expect } from 'chai';
import { FluxAppSpecV9, Chain } from '@runonflux/flux-spec';
import { DeploymentSpec } from '../../src/domain/DeploymentSpec.js';
import { firstOf, present } from './helpers/spec-test-helpers.js';

const APPS_FOLDER = '/dat/var/lib/fluxos/flux-apps';
const HASH = `sha256:${'a'.repeat(64)}`;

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

describe('DeploymentComponent mount perms resolution', () => {
  it('resolves null (world-writable) for a data mount, root-0644 for injected content, and explicit perms when set', () => {
    const deploy = DeploymentSpec.fromSpec(specWith({
      '/data': { source: 'data', destination: '/data' },
      '/etc/app/seed': {
        source: 'seed', destination: '/etc/app/seed', type: 'file', contentRef: { hash: HASH },
      },
      '/var/www': {
        source: 'www', destination: '/var/www', uid: 1000, gid: 1000, mode: '0750',
      },
    }), APPS_FOLDER, { replica: null });
    const web = present(deploy.getComponent('web'));
    const byTarget = Object.fromEntries(web.mounts.map((m) => [m.Target, m.perms]));

    expect(byTarget['/data']).to.equal(null); // data mount: role default
    expect(byTarget['/etc/app/seed']).to.deep.equal({ uid: 0, gid: 0, mode: '0644' }); // injected content
    expect(byTarget['/var/www']).to.deep.equal({ uid: 1000, gid: 1000, mode: '0750' }); // explicit wins
  });

  it('roots a content slot at 0644 too', () => {
    const deploy = DeploymentSpec.fromSpec(specWith({
      '/etc/nginx/nginx.conf': {
        source: 'nginxconf',
        destination: '/etc/nginx/nginx.conf',
        type: 'file',
        contentSlot: 'nginx-config',
        onUpdate: { action: 'signal', signal: 'SIGHUP' },
        atomic: false,
      },
    }), APPS_FOLDER, { replica: null });
    const web = present(deploy.getComponent('web'));
    expect(firstOf(web.mounts).perms).to.deep.equal({ uid: 0, gid: 0, mode: '0644' });
  });

  it('binds readOnly mounts MS_RDONLY while default mounts stay writable', () => {
    const deploy = DeploymentSpec.fromSpec(specWith({
      '/data': { source: 'data', destination: '/data' },
      '/etc/app/seed': {
        source: 'seed', destination: '/etc/app/seed', type: 'file', contentRef: { hash: HASH }, readOnly: true,
      },
    }), APPS_FOLDER, { replica: null });
    const web = present(deploy.getComponent('web'));
    const byTarget = Object.fromEntries(web.mounts.map((m) => [m.Target, m.ReadOnly]));

    expect(byTarget['/data']).to.equal(false);
    expect(byTarget['/etc/app/seed']).to.equal(true);
  });
});
