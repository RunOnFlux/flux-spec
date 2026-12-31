import assert from 'node:assert';
import { expect } from 'chai';
import {
  FluxAppSpecV9, RESERVED_PLATFORM_TLS_PREFIX, Chain, OpenedSpec,
} from '@runonflux/flux-spec';
import { DeploymentSpec } from '../../src/domain/DeploymentSpec.js';
import { DeploymentComponent } from '../../src/domain/DeploymentComponent.js';
import { FluxAppSpecV1 } from '../../src/spec/FluxAppSpecV1.js';
import { FluxAppSpecV8 } from '../../src/spec/FluxAppSpecV8.js';
import { SealedSpecV8 } from '../../src/domain/SealedSpecV8.js';
import { isRecord, present } from './helpers/spec-test-helpers.js';

/**
 * @typedef {import('@runonflux/flux-spec').AppSpec} AppSpec
 * @typedef {import('../../src/domain/types.js').DeploymentOptions} DeploymentOptions
 * @typedef {import('../../src/domain/types.js').DeploymentComponentFields} DeploymentComponentFields
 */

const APPS_FOLDER = '/dat/var/lib/fluxos/flux-apps';

// `encrypted` is stated by the caller, not assumed: a component carrying
// secretEnvironment is refused on a spec nobody has said is sealed.
/**
 * @overload
 * @param {Record<string, unknown>} [componentOverrides]
 * @param {{isPrivate?: false}} [options]
 * @returns {FluxAppSpecV9}
 */
/**
 * @overload
 * @param {Record<string, unknown>} componentOverrides
 * @param {{isPrivate: true}} options
 * @returns {OpenedSpec}
 */
/**
 * @param {Record<string, unknown>} [componentOverrides]
 * @param {{isPrivate?: boolean}} [options]
 * @returns {FluxAppSpecV9|OpenedSpec}
 */
function buildSpec(componentOverrides = {}, { isPrivate = false } = {}) {
  const defaultComponents = {
    web: {
      name: 'web',
      description: 'Web frontend',
      image: 'nginx:latest',
      cpu: 0.5,
      memory: 300,
      rootFsGb: 2,
      persistentStorage: {
        sizeGb: 10,
        mounts: {
          '/usr/share/nginx/html': { source: 'html', destination: '/usr/share/nginx/html' },
          '/var/log': { source: 'logs', destination: '/var/log' },
        },
      },
      ports: {
        tcp_80: { containerPort: 80, hostPort: 31000 },
      },
      loadBalancing: {
        tcp_80: { provider: 'haproxy', mode: 'http', customDomains: ['myapp.com'] },
      },
      env: { NODE_ENV: 'production' },
    },
  };

  const blob = {
    version: 9,
    name: 'myapp',
    description: 'test app',
    owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
    instances: 3,
    ttl: 2592000,
    contacts: { email: ['test@example.com'] },
    components: Object.keys(componentOverrides).length > 0 ? componentOverrides : defaultComponents,
  };
  return isPrivate ? FluxAppSpecV9.fromPrivateSubmission(blob, { chain: Chain.MAIN }) : FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN });
}

describe('DeploymentSpec — the syncthing folder id (C6)', () => {
  const IDENTITY = `b${'a'.repeat(51)}q`;
  const flat = () => FluxAppSpecV1.deserialize({
    version: 1, name: 'solo', description: 't', owner: 'abc',
    port: 31000, containerPort: 80, cpu: 0.5, ram: 300, hdd: 5,
    repotag: 'nginx:latest', enviromentParameters: [], commands: [],
    containerData: '/data', instances: 3, contacts: [], tiered: false, expire: 88000,
  }, { chain: Chain.MAIN });

  it('is the 8.x container name for an app registered before v9, whatever spec version it runs now', () => {
    for (const registrationVersion of [4, 8]) {
      const web = present(DeploymentSpec.fromSpec(buildSpec(), APPS_FOLDER, { replica: null, identity: IDENTITY, registrationVersion }).getComponent('web'));
      expect(web.syncFolderId).to.equal('fluxweb_myapp');
      expect(web.syncFolderId).to.not.equal(web.identifier);
    }
    for (const registrationVersion of [1, 3]) {
      const solo = present(DeploymentSpec.fromSpec(flat(), APPS_FOLDER, { replica: null, identity: IDENTITY, registrationVersion }).getComponent('solo'));
      expect(solo.syncFolderId).to.equal('fluxsolo');
      expect(solo.syncFolderId).to.not.equal(solo.identifier);
    }
  });

  it('is the container identifier for a v9 registration, replica included', () => {
    const web = present(DeploymentSpec.fromSpec(buildSpec(), APPS_FOLDER, { replica: null, identity: IDENTITY, registrationVersion: 9 }).getComponent('web'));
    expect(web.syncFolderId).to.equal(web.identifier);
    expect(web.syncFolderId).to.equal(`web_${IDENTITY}`);
    const replica = present(DeploymentSpec.fromSpec(buildSpec(), APPS_FOLDER, { replica: 's1', identity: IDENTITY, registrationVersion: 9 }).getComponent('web'));
    expect(replica.syncFolderId).to.equal(`web_${IDENTITY}_s1`);
  });

  it('keeps the 8.x container name as an alias, on its own network and on linked ones, for an app registered before v9 only', () => {
    const before = present(DeploymentSpec.fromSpec(buildSpec(), APPS_FOLDER, { replica: null, identity: IDENTITY, registrationVersion: 8 }).getComponent('web'));
    expect(before.networkAliases).to.include('fluxweb_myapp');
    expect(before.qualifiedNetworkAliases).to.include('fluxweb_myapp');
    const v9 = present(DeploymentSpec.fromSpec(buildSpec(), APPS_FOLDER, { replica: null, identity: IDENTITY, registrationVersion: 9 }).getComponent('web'));
    expect(v9.networkAliases).to.not.include('fluxweb_myapp');
    expect(v9.networkAliases).to.not.include(v9.syncFolderId);
    const unstated = present(DeploymentSpec.fromSpec(buildSpec(), APPS_FOLDER, { replica: null, identity: IDENTITY }).getComponent('web'));
    expect(unstated.networkAliases).to.deep.equal(v9.networkAliases);
  });

  it('does not move with an update or a transfer: the identity it is built from is the registration\'s', () => {
    const before = present(DeploymentSpec.fromSpec(buildSpec(), APPS_FOLDER, { replica: null, identity: IDENTITY, registrationVersion: 8 }).getComponent('web'));
    const after = present(DeploymentSpec.fromSpec(buildSpec(), APPS_FOLDER, { replica: null, identity: IDENTITY, registrationVersion: 8 }).getComponent('web'));
    expect(after.syncFolderId).to.equal(before.syncFolderId);
    const v9 = DeploymentSpec.fromSpec(buildSpec(), APPS_FOLDER, { replica: null, identity: IDENTITY, registrationVersion: 9 });
    expect(present(v9.getComponent('web')).syncFolderId).to.equal(`web_${IDENTITY}`);
  });

  it('throws when read on a view built without the registration version, and refuses a version that is not one', () => {
    const web = present(DeploymentSpec.fromSpec(buildSpec(), APPS_FOLDER, { replica: null, identity: IDENTITY }).getComponent('web'));
    expect(() => web.syncFolderId).to.throw(/registration version/);
    // @ts-expect-error a caller in plain JavaScript can pass a version as text
    expect(() => DeploymentSpec.fromSpec(buildSpec(), APPS_FOLDER, { replica: null, registrationVersion: 'v9' })).to.throw(/registrationVersion/);
    expect(() => DeploymentSpec.fromSpec(buildSpec(), APPS_FOLDER, { replica: null, registrationVersion: 0 })).to.throw(/registrationVersion/);
  });
});

describe('DeploymentSpec — the component key', () => {
  const IDENTITY = `b${'a'.repeat(51)}q`;
  const KEY = `c${'b'.repeat(51)}a`;
  /**
   * @param {string} name
   * @param {?string} [renamedFrom]
   */
  const component = (name, renamedFrom = null) => ({
    name,
    image: 'nginx:latest',
    cpu: 0.5,
    memory: 300,
    persistentStorage: { sizeGb: 1, mounts: { '/data': { source: 'data', destination: '/data' } } },
    ...(renamedFrom === null ? {} : { renamedFrom }),
  });
  /**
   * @param {AppSpec} spec
   * @param {Map<string, string>|undefined} componentKeys
   * @param {Partial<DeploymentOptions>} [opts]
   */
  const view = (spec, componentKeys, opts = {}) => DeploymentSpec.fromSpec(spec, APPS_FOLDER, {
    replica: null, identity: IDENTITY, registrationVersion: 9, ...(componentKeys === undefined ? {} : { componentKeys }), ...opts,
  });

  it('names the container, its data and its folder by the key, and addresses it by the name', () => {
    const web = present(view(buildSpec({ web: component('web') }), new Map([['web', KEY]])).getComponent('web'));
    expect(web.componentKey).to.equal(KEY);
    expect(web.identifier).to.equal(`${KEY}_${IDENTITY}`);
    expect(web.dir).to.equal(`${APPS_FOLDER}/${KEY}_${IDENTITY}`);
    expect(web.syncFolderId).to.equal(`${KEY}_${IDENTITY}`);
    expect(web.hostname).to.not.include(KEY);
    expect(web.networkAliases).to.include('web');
    expect(web.networkAliases.some((alias) => alias.includes(KEY))).to.equal(false);
  });

  it('qualifies a replica\'s identifier after the key', () => {
    const web = present(view(buildSpec({ web: component('web') }), new Map([['web', KEY]]), { replica: 's1' }).getComponent('web'));
    expect(web.identifier).to.equal(`${KEY}_${IDENTITY}_s1`);
  });

  it('names the folder of a component added in v9 to an app registered before it by the key, as 8.x names one', () => {
    const web = present(view(buildSpec({ web: component('web') }), new Map([['web', KEY]]), { registrationVersion: 8 }).getComponent('web'));
    expect(web.syncFolderId).to.equal(`flux${KEY}_myapp`);
  });

  it('keeps a renamed component\'s container, data and folder, and moves its addressing to the new name', () => {
    const before = present(view(buildSpec({ web: component('web') }), new Map([['web', KEY]])).getComponent('web'));
    const after = present(view(buildSpec({ frontend: component('frontend', 'web') }), new Map([['frontend', KEY]])).getComponent('frontend'));
    expect(after.identifier).to.equal(before.identifier);
    expect(after.dir).to.equal(before.dir);
    expect(after.syncFolderId).to.equal(before.syncFolderId);
    expect(after.networkAliases).to.include('frontend');
    expect(after.networkAliases).to.not.include('web');
    expect(after.hostname).to.not.equal(before.hostname);
  });

  it('names each component by its name when no keys are stated', () => {
    const web = present(view(buildSpec({ web: component('web') }), undefined).getComponent('web'));
    expect(web.componentKey).to.equal('web');
    expect(web.identifier).to.equal(`web_${IDENTITY}`);
  });

  it('refuses keys that are not one non-empty string for each component of the spec', () => {
    const spec = () => buildSpec({ web: component('web'), db: component('db') });
    // @ts-expect-error a caller in plain JavaScript can pass the keys as an object
    expect(() => view(spec(), { web: KEY, db: KEY })).to.throw(/componentKeys is a Map/);
    expect(() => view(spec(), new Map([['web', KEY]]))).to.throw(/componentKeys.*db/);
    expect(() => view(spec(), new Map([['web', KEY], ['db', KEY], ['cache', KEY]]))).to.throw(/componentKeys.*cache/);
    expect(() => view(spec(), new Map([['web', KEY], ['db', '']]))).to.throw(/componentKeys.*db/);
  });
});

describe('DeploymentSpec — the names recorded for a component the node has started on', () => {
  const IDENTITY = `b${'a'.repeat(51)}q`;
  /** @param {Partial<DeploymentOptions>} opts */
  const view = (opts) => DeploymentSpec.fromSpec(buildSpec(), APPS_FOLDER, { replica: null, identity: IDENTITY, ...opts });

  it('takes the recorded folder id and aliases as they are, whatever the registration says', () => {
    // A container created under fewer aliases than the spec derives today
    // keeps the names it was created with.
    const derived = present(view({ registrationVersion: 9 }).getComponent('web')).networkAliases;
    expect(derived.length, 'the derivation names more than the bare component').to.be.greaterThan(1);
    const recorded = { web: { syncFolderId: 'fluxweb_myapp', aliases: ['web', 'fluxweb_myapp'] } };
    const web = present(view({ registrationVersion: 9, names: recorded }).getComponent('web'));
    expect(web.syncFolderId).to.equal('fluxweb_myapp');
    expect(web.networkAliases).to.deep.equal(['web', 'fluxweb_myapp']);
    expect(web.qualifiedNetworkAliases).to.include('fluxweb_myapp');
    const unversioned = present(view({ names: recorded }).getComponent('web'));
    expect(unversioned.syncFolderId).to.equal('fluxweb_myapp');
    expect(unversioned.networkAliases).to.deep.equal(['web', 'fluxweb_myapp']);
  });

  it('keeps the folder id on linked networks only where the recorded aliases hold it', () => {
    const v9 = present(view({ names: { web: { syncFolderId: `web_${IDENTITY}`, aliases: ['web', 'web.myapp'] } } }).getComponent('web'));
    expect(v9.qualifiedNetworkAliases).to.not.include(`web_${IDENTITY}`);
  });

  it('is the view the registration builds, when the recorded names are the registration\'s', () => {
    const before = present(view({ registrationVersion: 8 }).getComponent('web'));
    const recorded = present(view({
      registrationVersion: 9, names: { web: { syncFolderId: before.syncFolderId, aliases: [...before.networkAliases] } },
    }).getComponent('web'));
    expect(recorded.equals(before)).to.equal(true);
    expect(recorded.syncFolderId).to.equal('fluxweb_myapp');
  });

  it('names a component the record does not hold by the registration', () => {
    const web = present(view({ registrationVersion: 8, names: { other: { syncFolderId: 'x', aliases: [] } } }).getComponent('web'));
    expect(web.syncFolderId).to.equal('fluxweb_myapp');
    expect(web.networkAliases).to.include('fluxweb_myapp');
  });

  it('holds no folder id for a component the record does not hold when the view states names and no version', () => {
    const web = present(view({ names: { other: { syncFolderId: 'x', aliases: [] } } }).getComponent('web'));
    expect(web.syncFolderId).to.equal(null);
    expect(web.networkAliases).to.not.include('fluxweb_myapp');
    const unbuilt = present(view({}).getComponent('web'));
    expect(() => unbuilt.syncFolderId, 'a view with neither still cannot name it').to.throw(/registration version/);
  });

  it('reads a recorded component that shares no folder as null, not as unbuilt', () => {
    const web = present(view({ registrationVersion: 9, names: { web: { syncFolderId: null, aliases: ['web'] } } }).getComponent('web'));
    expect(web.syncFolderId).to.equal(null);
    expect(web.qualifiedNetworkAliases).to.not.include(null);
  });

  it('finds a component\'s recorded names by its key, which outlives its name', () => {
    const KEY = `c${'b'.repeat(51)}a`;
    const recorded = { syncFolderId: `${KEY}_${IDENTITY}`, aliases: ['web', 'web.myapp'] };
    const byKey = present(view({ registrationVersion: 9, componentKeys: new Map([['web', KEY]]), names: { [KEY]: recorded } }).getComponent('web'));
    expect(byKey.syncFolderId).to.equal(`${KEY}_${IDENTITY}`);
    expect(byKey.networkAliases).to.deep.equal(['web', 'web.myapp']);
    const byName = present(view({ componentKeys: new Map([['web', KEY]]), names: { web: recorded } }).getComponent('web'));
    expect(byName.syncFolderId, 'a record under the name holds nothing for a keyed component').to.equal(null);
  });

  it('refuses names that are not a record per component', () => {
    // @ts-expect-error a caller in plain JavaScript can pass names of any shape
    expect(() => view({ names: [] })).to.throw(/names is a record/);
    // @ts-expect-error a caller in plain JavaScript can pass names of any shape
    expect(() => view({ names: { web: { syncFolderId: 'x' } } })).to.throw(/names\.web/);
    expect(() => view({ names: { web: { syncFolderId: '', aliases: [] } } })).to.throw(/names\.web/);
    // @ts-expect-error a caller in plain JavaScript can pass names of any shape
    expect(() => view({ names: { web: { syncFolderId: null, aliases: [1] } } })).to.throw(/names\.web/);
    // @ts-expect-error a caller in plain JavaScript can pass names of any shape
    expect(() => view({ names: { web: null } })).to.throw(/names\.web/);
  });
});

describe('DeploymentSpec — backend TLS materialization', () => {
  /** @param {Record<string, unknown>} bt */
  const backendTlsSpec = (bt) => buildSpec({
    web: {
      name: 'web', description: 'x', image: 'nginx:latest', cpu: 0.5, memory: 300, rootFsGb: 2,
      ports: { http: { containerPort: 80, hostPort: 31000 } },
      loadBalancing: { http: { provider: 'haproxy', mode: 'http', backendTls: bt } },
    },
  });

  it('materializes the reserved cert mount + FLUX_TLS_*_PATH env for verify:required', () => {
    const deploy = DeploymentSpec.fromSpec(backendTlsSpec({}), APPS_FOLDER, { replica: null });
    const web = present(deploy.getComponent('web'));
    const mount = web.mounts.find((m) => m.Target === '/io.runonflux/tls');
    expect(mount, 'cert mount present').to.exist;
    assert(mount);
    expect(mount.Source).to.equal(`${APPS_FOLDER}/web_myapp/io.runonflux/tls`);
    expect(mount.ReadOnly).to.equal(true);
    expect(mount.perms).to.deep.equal({ uid: 0, gid: 0, mode: '0555' });
    expect(web.platformEnv()['FLUX_TLS_CERT_PATH']).to.equal('/io.runonflux/tls/cert.pem');
    expect(web.platformEnv()['FLUX_TLS_KEY_PATH']).to.equal('/io.runonflux/tls/key.pem');
    expect(web.requiresBackendTls()).to.equal(true);
  });

  it('derives the mount, the env, and the host dir from the ONE reserved prefix', () => {
    // The matched pair: FluxAppSpecV9.validateSemantics refuses owner mounts under
    // RESERVED_PLATFORM_TLS_PREFIX, and everything the platform delivers must land
    // under that same prefix. Independently-typed copies could drift, putting the
    // cert where validation no longer protects it — so pin them to the constant.
    const deploy = DeploymentSpec.fromSpec(backendTlsSpec({}), APPS_FOLDER, { replica: null });
    const web = present(deploy.getComponent('web'));
    const mount = web.mounts.find((m) => m.Target === RESERVED_PLATFORM_TLS_PREFIX);

    expect(mount, 'the mount Target IS the reserved prefix').to.exist;
    assert(mount);
    expect(mount.Source).to.equal(`${APPS_FOLDER}/web_myapp${RESERVED_PLATFORM_TLS_PREFIX}`);
    expect(web.platformEnv()['FLUX_TLS_CERT_PATH']).to.have.string(`${RESERVED_PLATFORM_TLS_PREFIX}/`);
    expect(web.platformEnv()['FLUX_TLS_KEY_PATH']).to.have.string(`${RESERVED_PLATFORM_TLS_PREFIX}/`);
  });

  it('reports the host paths the node writes the cert to, all under the mount Source', () => {
    const deploy = DeploymentSpec.fromSpec(backendTlsSpec({}), APPS_FOLDER, { replica: null });
    const web = present(deploy.getComponent('web'));
    const mount = present(web.mounts.find((m) => m.Target === RESERVED_PLATFORM_TLS_PREFIX));
    const paths = present(web.backendTlsPaths());

    expect(paths.dir).to.equal(mount.Source);
    expect(paths.certPath).to.equal(`${mount.Source}/cert.pem`);
    expect(paths.keyPath).to.equal(`${mount.Source}/key.pem`);
    // the host files and the in-container env vars name the same two files
    expect(paths.certPath.endsWith(present(web.platformEnv()['FLUX_TLS_CERT_PATH']))).to.equal(true);
    expect(paths.keyPath.endsWith(present(web.platformEnv()['FLUX_TLS_KEY_PATH']))).to.equal(true);
  });

  it('materializes nothing for verify:none (owner brings their own cert)', () => {
    const deploy = DeploymentSpec.fromSpec(backendTlsSpec({ verify: 'none' }), APPS_FOLDER, { replica: null });
    const web = present(deploy.getComponent('web'));
    expect(web.mounts.find((m) => m.Target === '/io.runonflux/tls')).to.equal(undefined);
    expect(web.platformEnv()).to.not.have.property('FLUX_TLS_CERT_PATH');
    expect(web.requiresBackendTls()).to.equal(false);
    expect(web.backendTlsPaths(), 'nothing to write').to.equal(null);
  });
});

describe('DeploymentSpec', () => {
  describe('fromSpec', () => {
    // The addressing is derived on the component class and must reach the BUILT
    // component — the deployment is what FluxOS reads, and a field that stops at the
    // normalized view reads undefined there while every unit test of the derivation
    // still passes.
    it('carries the addressing and the network name onto the built component', () => {
      const deploy = DeploymentSpec.fromSpec(buildSpec(), APPS_FOLDER, { replica: null });
      const web = present(deploy.getComponent('web'));

      expect(web.networkAliases).to.deep.equal(['web', 'web.myapp']);
      expect(web.qualifiedNetworkAliases).to.deep.equal(['web.myapp']);
      expect(web.hostname).to.equal('web');
      expect(web.networkName).to.equal('fluxDockerNetwork_myapp');
      expect(deploy.networkName).to.equal('fluxDockerNetwork_myapp');
    });

    it('names the network and the aliases from the IDENTITY when the app has one', () => {
      const deploy = DeploymentSpec.fromSpec(
        buildSpec(), APPS_FOLDER, { replica: 's1', identity: 'a1b2c3d4e5f6' },
      );
      const web = present(deploy.getComponent('web'));

      // the container is named from the identity; what it ANSWERS to is named from the
      // app, because a DNS alias is re-set at every attach and stored nowhere
      expect(web.identifier).to.equal('web_a1b2c3d4e5f6_s1');
      expect(web.networkAliases).to.deep.equal(['web', 's1.web', 'web.myapp', 's1.web.myapp']);
      expect(web.hostname).to.equal('s1_web');
      expect(web.networkName).to.equal('fluxDockerNetwork_a1b2c3d4e5f6');
    });

    it('resolves mount host paths', () => {
      const spec = buildSpec();
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      const web = present(deploy.getComponent('web'));

      expect(present(web.mounts[0]).Source).to.equal(`${APPS_FOLDER}/web_myapp/html`);
      expect(present(web.mounts[0]).Target).to.equal('/usr/share/nginx/html');
      expect(present(web.mounts[0]).Type).to.equal('bind');

      expect(present(web.mounts[1]).Source).to.equal(`${APPS_FOLDER}/web_myapp/logs`);
      expect(present(web.mounts[1]).Target).to.equal('/var/log');
    });

    it('resolves cross-component mounts', () => {
      const spec = buildSpec({
        web: {
          name: 'web',
          image: 'nginx:latest',
          cpu: 0.5,
          memory: 300,
          rootFsGb: 2,
          persistentStorage: {
            sizeGb: 5,
            mounts: { '/html': { source: 'html', destination: '/html' } },
            crossComponentMounts: {
              '/dbdata': { sourceComponent: 'db', source: 'data', destination: '/dbdata' },
            },
          },
          ports: {},
        },
        db: {
          name: 'db',
          image: 'postgres:15',
          cpu: 1,
          memory: 1000,
          rootFsGb: 5,
          persistentStorage: {
            sizeGb: 50,
            mounts: { '/var/lib/postgresql/data': { source: 'data', destination: '/var/lib/postgresql/data' } },
          },
          ports: {},
        },
      });

      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      const web = present(deploy.getComponent('web'));

      const xMount = web.mounts.find((m) => m.Target === '/dbdata');
      expect(xMount).to.not.be.undefined;
      assert(xMount);
      expect(xMount.Source).to.equal(`${APPS_FOLDER}/db_myapp/data`);
      expect(xMount.sourceType).to.equal('directory');
      expect(xMount.perms).to.equal(null);
    });

    describe('what a shared source is', () => {
      const component = (/** @type {string} */ name, /** @type {Record<string, unknown>} */ storage) => ({
        name, image: 'nginx:latest', cpu: 0.5, memory: 300, rootFsGb: 2, persistentStorage: { sizeGb: 5, ...storage }, ports: {},
      });
      const sharedWith = (/** @type {Record<string, unknown>} */ mount) => {
        const spec = buildSpec({
          web: component('web', { mounts: { '/etc/app.conf': { source: 'app.conf', destination: '/etc/app.conf', ...mount } } }),
          api: component('api', {
            mounts: { '/own': { source: 'own', destination: '/own' } },
            crossComponentMounts: { '/shared.conf': { sourceComponent: 'web', source: 'app.conf', destination: '/shared.conf' } },
          }),
        }, { isPrivate: true });
        const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
        const [owned] = present(deploy.getComponent('web')).mounts;
        const shared = present(deploy.getComponent('api')).mounts.find((m) => m.Target === '/shared.conf');
        assert(owned && shared);
        expect(shared.Source).to.equal(owned.Source);
        return { owned, shared };
      };

      it('is a file where its owner mounts a file', () => {
        const { shared } = sharedWith({ type: 'file' });
        expect(shared.sourceType).to.equal('file');
        expect(shared.perms).to.equal(null);
      });

      it('carries the ownership and mode its owner holds content at', () => {
        const { owned, shared } = sharedWith({ type: 'file', contentRef: { hash: `sha256:${'a'.repeat(64)}` } });
        expect(shared.sourceType).to.equal('file');
        expect(shared.perms).to.deep.equal({ uid: 0, gid: 0, mode: '0644' });
        expect(shared.perms).to.deep.equal(owned.perms);
      });

      /**
       * The mount the second component of a v8 app shares from the first.
       * @param {string} first
       * @param {string} second
       */
      const legacyShare = (first, second) => {
        const compose = [first, second].map((containerData, i) => ({
          name: `c${i}`, description: 'x', repotag: 'nginx:latest', ports: [`${31000 + i}`], domains: [''], environmentParameters: [],
          commands: [], containerPorts: ['80'], containerData, cpu: 0.5, ram: 300, hdd: 5, repoauth: '',
        }));
        const v8 = FluxAppSpecV8.deserialize({
          version: 8, name: 'legacy', description: 'l', owner: 'abc', instances: 3, contacts: [], geolocation: [], expire: 88000,
          nodes: [], staticip: false, compose,
        }, { chain: Chain.MAIN });
        const shared = present(DeploymentSpec.fromSpec(v8, APPS_FOLDER, { replica: null }).getComponent('c1')).mounts.find((m) => m.Target === '/s');
        assert(shared);
        return shared.sourceType;
      };

      it('is what its owner declares, whatever a legacy string that shares it says', () => {
        expect(legacyShare('/data|f:x:/x', '/own|cf:0:x:/s')).to.equal('file');
        expect(legacyShare('/data|m:x:/x', '/own|c:0:x:/s')).to.equal('directory');
        expect(legacyShare('/data|f:x:/x', '/own|c:0:x:/s')).to.equal('file');
        expect(legacyShare('/data|m:x:/x', '/own|cf:0:x:/s')).to.equal('directory');
      });

      it('is what a legacy string says where its owner declares none', () => {
        expect(legacyShare('/data', '/own|cf:0:x:/s')).to.equal('file');
        expect(legacyShare('/data', '/own|c:0:x:/s')).to.equal('directory');
      });
    });

    it('merges loadBalancing with hostPort from ports', () => {
      const spec = buildSpec();
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      const web = present(deploy.getComponent('web'));

      const entry = present(present(web.loadBalancing)['tcp_80']);
      expect(entry.hostPort).to.equal(31000);
      expect(entry.provider).to.equal('haproxy');
      expect(entry.mode).to.equal('http');
      assert(entry.provider === 'haproxy' && entry.mode === 'http');
      expect(entry.customDomains).to.deep.equal(['myapp.com']);
    });

    it('routes() flattens loadBalancing across components, tagged with component + port', () => {
      const spec = buildSpec();
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      const routes = deploy.routes('haproxy');

      const expected = Object.values(deploy.components)
        .flatMap((c) => Object.keys(c.loadBalancing || {})).length;
      expect(routes).to.have.length(expected);
      routes.forEach((r) => {
        expect(r).to.have.property('componentName');
        expect(r).to.have.property('portKey');
      });

      const web = routes.find((r) => r.componentName === 'web' && r.portKey === 'tcp_80');
      expect(web).to.exist;
      assert(web);
      expect(web.hostPort).to.equal(31000);
      expect(web.provider).to.equal('haproxy');
      assert(web.provider === 'haproxy' && web.mode === 'http');
      expect(web.customDomains).to.deep.equal(['myapp.com']);
    });

    // Providers are served by different services — haproxy routes by the load
    // balancer, powerdns routes by the DNS manager. A caller taking every route
    // renders ones another service owns, so an app that asked to be reached by DNS
    // rather than through a proxy gets served both ways with nothing reporting it.
    it('routes() returns only the named provider, never another service\'s routes', () => {
      const spec = buildSpec();
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });

      const haproxy = deploy.routes('haproxy');
      expect(haproxy.length, 'fixture declares haproxy routes').to.be.greaterThan(0);
      expect(haproxy.every((r) => r.provider === 'haproxy')).to.equal(true);

      // Nothing here asks for DNS, so the DNS manager gets nothing — rather than
      // silently inheriting the haproxy routes.
      expect(deploy.routes('powerdns')).to.deep.equal([]);
    });

    it('routes() refuses to answer without a provider', () => {
      const spec = buildSpec();
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });

      // Required rather than defaulted: omitting it is how a service ends up
      // rendering routes it does not own, and that failure is silent.
      // @ts-expect-error a caller in plain JavaScript can leave the provider out
      expect(() => deploy.routes()).to.throw(TypeError, /requires the provider/);
    });

    it('preserves component fields', () => {
      const spec = buildSpec();
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      const web = present(deploy.getComponent('web'));

      expect(web.image).to.equal('nginx:latest');
      expect(web.cpu).to.equal(0.5);
      expect(web.memory).to.equal(300);
      expect(web.env).to.deep.equal({ NODE_ENV: 'production' });
      expect(web.init).to.be.true;
      expect(web.autoUpdate).to.be.true;
      expect(web.restartPolicy).to.equal('always');
    });

    it('carries an explicit restartPolicy through to the deployment component', () => {
      const components = {
        worker: {
          name: 'worker',
          image: 'busybox:latest',
          cpu: 0.5,
          memory: 300,
          rootFsGb: 2,
          persistentStorage: {
            sizeGb: 5,
            mounts: { '/data': { source: 'data', destination: '/data' } },
          },
          ports: {},
          restartPolicy: 'onFailure',
        },
      };
      const deploy = DeploymentSpec.fromSpec(buildSpec(components), APPS_FOLDER, { replica: null });
      expect(present(deploy.getComponent('worker')).restartPolicy).to.equal('onFailure');
    });

    it('identifier is compName_appName for multi-component apps', () => {
      const spec = buildSpec();
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      const web = present(deploy.getComponent('web'));
      expect(web.identifier).to.equal('web_myapp');
      expect(web.appName).to.equal('myapp');
    });

    it('v1-v3 flat specs use the bare app name for identifier and host dir', () => {
      const v1 = FluxAppSpecV1.deserialize({
        version: 1, name: 'solo', description: 't', owner: 'abc',
        port: 31000, containerPort: 80, cpu: 0.5, ram: 300, hdd: 5,
        repotag: 'nginx:latest', enviromentParameters: [], commands: [],
        containerData: '/data', instances: 3, contacts: [], tiered: false, expire: 88000,
      }, { chain: Chain.MAIN });
      const deploy = DeploymentSpec.fromSpec(v1, APPS_FOLDER, { replica: null });
      const comp = present(deploy.getComponent('solo'));
      expect(comp.identifier).to.equal('solo');
      expect(comp.restartPolicy).to.equal('always');
      // Legacy v1-v3 data dirs are flux + bare app name, never name_name
      expect(comp.dir).to.equal(`${APPS_FOLDER}/solo`);
      for (const mount of comp.mounts) {
        expect(mount.Source).to.match(new RegExp(`^${APPS_FOLDER}/solo/`));
      }
    });

    it('v4+ components named like the app keep comp_app, matching live fleet containers', () => {
      // A v4+ single-component app whose component is named after the app runs
      // as name_name on legacy nodes.
      const v8 = FluxAppSpecV8.deserialize({
        version: 8, name: 'solo', description: 'l', owner: 'abc',
        instances: 3, contacts: [], geolocation: [], expire: 88000,
        nodes: [], staticip: false,
        compose: [{
          name: 'solo', description: 'x', repotag: 'nginx:latest',
          ports: ['31000'], domains: [''], environmentParameters: [],
          commands: [], containerPorts: ['80'], containerData: '/data',
          cpu: 0.5, ram: 300, hdd: 5, repoauth: '',
        }],
      }, { chain: Chain.MAIN });
      const deploy = DeploymentSpec.fromSpec(v8, APPS_FOLDER, { replica: null });
      const comp = present(deploy.getComponent('solo'));
      expect(comp.identifier).to.equal('solo_solo');
      expect(comp.dir).to.equal(`${APPS_FOLDER}/solo_solo`);
      for (const mount of comp.mounts) {
        expect(mount.Source).to.match(new RegExp(`^${APPS_FOLDER}/solo_solo/`));
      }
    });

    it('v9 components named like the app also get comp_app', () => {
      const spec = buildSpec({
        myapp: {
          name: 'myapp', image: 'nginx:latest',
          cpu: 0.5, memory: 300, rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: { '/data': { source: 'data', destination: '/data' } } },
          ports: {},
        },
      });
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      const comp = present(deploy.getComponent('myapp'));
      expect(comp.identifier).to.equal('myapp_myapp');
      expect(comp.dir).to.equal(`${APPS_FOLDER}/myapp_myapp`);
    });

    it('builds identifiers from a stated identity, leaving the name alone', () => {
      const spec = buildSpec();
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null, identity: 'pg-a1b2c3d4' });
      const web = present(deploy.getComponent('web'));

      expect(web.identifier).to.equal('web_pg-a1b2c3d4');
      // The name is the lease and answers "which app is this" - cert
      // provisioning, teardown lookups and registry auth all read it.
      expect(web.appName).to.equal('myapp');
      expect(deploy.appName).to.equal('myapp');
      expect(deploy.identity).to.equal('pg-a1b2c3d4');
    });

    it('reports the name as the identity when none was stated', () => {
      // Resolved, never null. Consumers compare two deployments' identities to
      // decide whether they address the same state; if this were undefined for a
      // legacy app then undefined === undefined and every such comparison passes,
      // which fails silently rather than loudly.
      const deploy = DeploymentSpec.fromSpec(buildSpec(), APPS_FOLDER, { replica: null });

      expect(deploy.identity).to.equal('myapp');
      expect(deploy.identity).to.equal(deploy.appName);
    });

    it('carries the identity into host dirs and every mount source', () => {
      const spec = buildSpec();
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null, identity: 'pg-a1b2c3d4' });
      const web = present(deploy.getComponent('web'));

      // The whole point: state that outlives the app cannot sit on a path built
      // from a name another owner may hold next.
      expect(web.dir).to.equal(`${APPS_FOLDER}/web_pg-a1b2c3d4`);
      for (const mount of web.mounts) {
        expect(mount.Source).to.match(new RegExp(`^${APPS_FOLDER}/web_pg-a1b2c3d4/`));
      }
    });

    it('a replica still qualifies an identity-built identifier', () => {
      const spec = buildSpec();
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: 'r1', identity: 'pg-a1b2c3d4' });
      expect(present(deploy.getComponent('web')).identifier).to.equal('web_pg-a1b2c3d4_r1');
    });

    it('a v1-3 flat spec takes the identity in place of its bare app name', () => {
      // Flat components ignore appName entirely and name themselves, so without
      // this they would silently keep the name-derived identifier.
      const v1 = FluxAppSpecV1.deserialize({
        version: 1, name: 'solo', description: 't', owner: 'abc',
        port: 31000, containerPort: 80, cpu: 0.5, ram: 300, hdd: 5,
        repotag: 'nginx:latest', enviromentParameters: [], commands: [],
        containerData: '/data', instances: 3, contacts: [], tiered: false, expire: 88000,
      }, { chain: Chain.MAIN });
      const deploy = DeploymentSpec.fromSpec(v1, APPS_FOLDER, { replica: null, identity: 'pg-a1b2c3d4' });
      const comp = present(deploy.getComponent('solo'));

      expect(comp.identifier).to.equal('pg-a1b2c3d4');
      expect(comp.dir).to.equal(`${APPS_FOLDER}/pg-a1b2c3d4`);
      expect(comp.appName).to.equal('solo');
    });

    it('omitting identity leaves every identifier exactly as before', () => {
      const spec = buildSpec();
      const named = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      const explicitlyAbsent = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null, identity: undefined });

      expect(present(named.getComponent('web')).identifier).to.equal('web_myapp');
      expect(present(explicitlyAbsent.getComponent('web')).identifier).to.equal('web_myapp');
    });

    it('resolves an identity-built component by its identifier', () => {
      const spec = buildSpec();
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null, identity: 'pg-a1b2c3d4' });
      expect(deploy.componentForIdentifier('web_pg-a1b2c3d4')).to.exist;
      expect(deploy.componentForIdentifier('web_myapp')).to.equal(undefined);
    });

    it('rejects an encrypted spec with an actionable decrypt hint', () => {
      const enc = new SealedSpecV8({ chain: Chain.MAIN, metadata: {
          version: 8, name: 'enc', description: 'd', owner: '1abc',
          instances: 3, geolocation: [], staticip: false, expire: 88000, nodes: [],
        },
        encrypted: { algorithm: 'AES-256-GCM', ciphertext: 'deadbeef' },
      });
      // @ts-expect-error a caller in plain JavaScript can pass a sealed spec
      expect(() => DeploymentSpec.fromSpec(enc, APPS_FOLDER, { replica: null })).to.throw(/requires a decrypted spec/);
    });

    it('rejects a component-less spec with a distinct (non-decrypt) error', () => {
      const malformed = { name: 'x', version: 8 }; // not encrypted, no components
      // @ts-expect-error a caller in plain JavaScript can pass any object
      expect(() => DeploymentSpec.fromSpec(malformed, APPS_FOLDER, { replica: null })).to.throw(/has no components/);
    });

    it('projects an OpenedSpec through its read-through view (never extracting the inner spec)', () => {
      const spec = buildSpec();
      const enc = new SealedSpecV8({ chain: Chain.MAIN, metadata: {
          version: 8, name: spec.name, description: 'd', owner: '1abc',
          instances: 3, geolocation: [], staticip: false, expire: 88000, nodes: [],
        },
        encrypted: { algorithm: 'AES-256-GCM', ciphertext: 'deadbeef' },
      });
      const view = new OpenedSpec({ spec, sealedSpec: enc });

      // The pair that defines the wrapper: an encrypted APP whose contents are
      // currently READABLE - isEncrypted answers identity, sealed answers readability.
      expect(view.isEncrypted).to.equal(true);
      expect(view.sealed).to.equal(false);

      const deploy = DeploymentSpec.fromSpec(view, APPS_FOLDER, { replica: null });
      expect(deploy.getComponent('web')).to.exist;
      expect(present(deploy.getComponent('web')).identifier).to.equal(present(spec.getComponent('web')).containerIdentifier(spec.name));
    });
  });

  describe('componentForIdentifier', () => {
    it('resolves a v4+ component by its exact container identifier', () => {
      const deploy = DeploymentSpec.fromSpec(buildSpec({
        web: {
          name: 'web', image: 'nginx:latest', cpu: 0.5, memory: 300, rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: { '/data': { source: 'data', destination: '/data' } } },
        },
        worker: {
          name: 'worker', image: 'busybox:latest', cpu: 0.5, memory: 300, rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: { '/data': { source: 'data', destination: '/data' } } },
        },
      }), APPS_FOLDER, { replica: null });
      expect(deploy.componentForIdentifier('worker_myapp')).to.equal(deploy.getComponent('worker'));
      expect(deploy.componentForIdentifier('web_myapp')).to.equal(deploy.getComponent('web'));
    });

    it('returns undefined for an identifier matching no component', () => {
      const deploy = DeploymentSpec.fromSpec(buildSpec(), APPS_FOLDER, { replica: null });
      expect(deploy.componentForIdentifier('nope_myapp')).to.equal(undefined);
    });

    it('resolves a v1-3 flat component by the bare app-name identifier', () => {
      const v1 = FluxAppSpecV1.deserialize({
        version: 1, name: 'solo', description: 't', owner: 'abc',
        port: 31000, containerPort: 80, cpu: 0.5, ram: 300, hdd: 5,
        repotag: 'nginx:latest', enviromentParameters: [], commands: [],
        containerData: '/data', instances: 3, contacts: [], tiered: false, expire: 88000,
      }, { chain: Chain.MAIN });
      const deploy = DeploymentSpec.fromSpec(v1, APPS_FOLDER, { replica: null });
      expect(deploy.componentForIdentifier('solo')).to.equal(deploy.getComponent('solo'));
    });
  });

  describe('appNameFromIdentifier / replicaFromIdentifier (static)', () => {
    it('splits a v4+ identifier: app at [1]', () => {
      expect(DeploymentSpec.appNameFromIdentifier('web_myapp')).to.equal('myapp');
    });

    it('names the identity segment as such, and a flat identifier is the identity itself', () => {
      expect(DeploymentSpec.identityFromIdentifier('web_a1b2c3d4e5f6_s1')).to.equal('a1b2c3d4e5f6');
      expect(DeploymentSpec.identityFromIdentifier('a1b2c3d4e5f6')).to.equal('a1b2c3d4e5f6');
      expect(DeploymentSpec.appNameFromIdentifier('web_a1b2c3d4e5f6')).to.equal('a1b2c3d4e5f6');
    });

    it('returns the identifier itself for a v1-3 flat app (no separator)', () => {
      expect(DeploymentSpec.appNameFromIdentifier('solo')).to.equal('solo');
    });

    it('parses a replica-qualified identifier: app stays at [1], replica at [2]', () => {
      // No component, app, or replica name may contain '_' (the v9 schema
      // forbids it; the fleet's split('_')[1] convention has enforced
      // underscore-free component names since v4), so segments are unambiguous.
      expect(DeploymentSpec.appNameFromIdentifier('pg_myapp_s1')).to.equal('myapp');
      expect(DeploymentSpec.replicaFromIdentifier('pg_myapp_s1')).to.equal('s1');
      expect(DeploymentSpec.replicaFromIdentifier('pg_myapp')).to.equal(null);
      expect(DeploymentSpec.replicaFromIdentifier('myapp')).to.equal(null);
    });

    it('handles a hyphenated app name', () => {
      expect(DeploymentSpec.appNameFromIdentifier('web_my-app')).to.equal('my-app');
    });
  });

  describe('startupOrder', () => {
    it('returns single component for single-component app', () => {
      const spec = buildSpec();
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      expect(deploy.startupOrder).to.deep.equal(['web']);
    });

    it('orders dependencies first', () => {
      const spec = buildSpec({
        web: {
          name: 'web',
          image: 'nginx',
          cpu: 0.5,
          memory: 300,
          rootFsGb: 2,
          persistentStorage: {
            sizeGb: 5,
            mounts: { '/html': { source: 'html', destination: '/html' } },
          },
          ports: {},
          dependsOn: { db: { condition: 'started' } },
        },
        db: {
          name: 'db',
          image: 'postgres',
          cpu: 1,
          memory: 1000,
          rootFsGb: 5,
          persistentStorage: {
            sizeGb: 50,
            mounts: { '/data': { source: 'data', destination: '/data' } },
          },
          ports: {},
        },
      });

      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      expect(deploy.startupOrder.indexOf('db')).to.be.lessThan(
        deploy.startupOrder.indexOf('web'),
      );
    });

    it('handles cross-component mount implicit dependencies', () => {
      const spec = buildSpec({
        app: {
          name: 'app',
          image: 'myapp',
          cpu: 1,
          memory: 500,
          rootFsGb: 2,
          persistentStorage: {
            sizeGb: 10,
            mounts: { '/data': { source: 'data', destination: '/data' } },
            crossComponentMounts: {
              '/config': { sourceComponent: 'shared', source: 'config', destination: '/config' },
            },
          },
          ports: {},
        },
        shared: {
          name: 'shared',
          image: 'busybox',
          cpu: 0.1,
          memory: 100,
          rootFsGb: 1,
          persistentStorage: {
            sizeGb: 1,
            mounts: { '/config': { source: 'config', destination: '/config' } },
          },
          ports: {},
        },
      });

      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      expect(deploy.startupOrder.indexOf('shared')).to.be.lessThan(
        deploy.startupOrder.indexOf('app'),
      );
    });

    it('a legacy component gets no port variable: its port keys are labels, not names', () => {
      const v8 = FluxAppSpecV8.deserialize({
        version: 8, name: 'legacy', description: 'l', owner: 'abc',
        instances: 3, contacts: [], geolocation: [], expire: 88000, nodes: [], staticip: false,
        compose: [{
          name: 'web', description: 'x', repotag: 'nginx:latest', ports: [31000], domains: [''],
          environmentParameters: [], commands: [], containerPorts: [80], containerData: '/data',
          cpu: 1, ram: 1000, hdd: 20, repoauth: '',
        }],
      }, { chain: Chain.MAIN });
      const web = present(DeploymentSpec.fromSpec(v8, APPS_FOLDER, { replica: null }).getComponent('web'));
      expect(Object.keys(web.ports)).to.deep.equal(['tcp_31000', 'udp_31000']);
      expect(web.platformEnv()).to.deep.equal({ FLUX_APP_NAME: 'legacy' });
    });

    it('a v9 component gets one port variable per port the owner named', () => {
      const web = present(DeploymentSpec.fromSpec(buildSpec(), APPS_FOLDER, { replica: null }).getComponent('web'));
      expect(Object.keys(web.ports).length).to.be.greaterThan(0);
      for (const [name, port] of Object.entries(web.ports)) {
        expect(web.platformEnv()[`FLUX_PORT_${name}`]).to.equal(String(port.hostPort));
      }
    });

    it('legacy v8 cross-component refs resolve mounts and order dependencies', () => {
      const v8 = FluxAppSpecV8.deserialize({
        version: 8, name: 'legacy', description: 'l', owner: 'abc',
        instances: 3, contacts: [], geolocation: [], expire: 88000,
        nodes: [], staticip: false,
        compose: [{
          name: 'db', description: 'x', repotag: 'postgres:15',
          ports: ['31001'], domains: [''], environmentParameters: [],
          commands: [], containerPorts: ['5432'], containerData: '/data',
          cpu: 1, ram: 1000, hdd: 20, repoauth: '',
        }, {
          name: 'web', description: 'x', repotag: 'nginx:latest',
          ports: ['31000'], domains: [''], environmentParameters: [],
          commands: [], containerPorts: ['80'], containerData: '/data|0:/shared',
          cpu: 0.5, ram: 300, hdd: 5, repoauth: '',
        }],
      }, { chain: Chain.MAIN });
      const deploy = DeploymentSpec.fromSpec(v8, APPS_FOLDER, { replica: null });
      const web = present(deploy.getComponent('web'));
      const xMount = web.mounts.find((m) => m.Target === '/shared');
      expect(xMount).to.not.be.undefined;
      assert(xMount);
      expect(xMount.Source).to.equal(`${APPS_FOLDER}/db_legacy/appdata`);
      expect(deploy.startupOrder.indexOf('db')).to.be.lessThan(
        deploy.startupOrder.indexOf('web'),
      );
    });

    // validateSemantics rejects self-dependencies, a dependsOn naming a
    // component that is not there, and cycles, so no spec built through the
    // factories carries one. These arrive through a view that never went
    // through validation, which is the only route any of them takes here.
    /**
     * @param {FluxAppSpecV9} spec
     * @param {Record<string, unknown>} overrides
     * @returns {FluxAppSpecV9}
     */
    const withDependsOn = (spec, overrides) => {
      /** @type {Record<string, import('@runonflux/flux-spec').AppComponent>} */
      const components = {};
      for (const [name, comp] of Object.entries(spec.components)) {
        // Reads forward to the real component with itself as receiver, because
        // its getters reach private fields that a plain prototype delegate
        // cannot see. Only dependsOn is answered here.
        components[name] = new Proxy(comp, {
          get(target, prop) {
            if (prop === 'dependsOn' && name in overrides) return overrides[name];
            const value = Reflect.get(target, prop, target);
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });
      }
      return new Proxy(spec, {
        get(target, prop) {
          if (prop === 'components') return components;
          const value = Reflect.get(target, prop, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    };

    const twoComponentSpec = () => buildSpec({
      web: {
        name: 'web', image: 'nginx', cpu: 0.5, memory: 300, rootFsGb: 2,
        persistentStorage: { sizeGb: 5, mounts: { '/html': { source: 'html', destination: '/html' } } },
        ports: {},
      },
      db: {
        name: 'db', image: 'postgres', cpu: 1, memory: 1000, rootFsGb: 5,
        persistentStorage: { sizeGb: 50, mounts: { '/data': { source: 'data', destination: '/data' } } },
        ports: {},
      },
    });

    it('throws rather than starting a subset when components form a cycle', () => {
      const spec = withDependsOn(twoComponentSpec(), {
        web: { db: { condition: 'started' } },
        db: { web: { condition: 'started' } },
      });
      expect(() => DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null }))
        .to.throw(/circular dependency/i);
    });

    it('still orders a component whose dependsOn names a component that is not deployed', () => {
      const spec = withDependsOn(twoComponentSpec(), {
        web: { nonexistent: { condition: 'started' } },
      });
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      expect(deploy.startupOrder).to.have.members(['web', 'db']);
    });

    it('still orders a component that depends on itself', () => {
      const spec = withDependsOn(twoComponentSpec(), {
        web: { web: { condition: 'started' } },
      });
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      expect(deploy.startupOrder).to.have.members(['web', 'db']);
    });
  });

  describe('componentEntries', () => {
    it('returns entries in startup order', () => {
      const spec = buildSpec({
        web: {
          name: 'web', image: 'nginx', cpu: 0.5, memory: 300, rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: { '/html': { source: 'html', destination: '/html' } } },
          ports: {}, dependsOn: { db: { condition: 'started' } },
        },
        db: {
          name: 'db', image: 'postgres', cpu: 1, memory: 1000, rootFsGb: 5,
          persistentStorage: { sizeGb: 50, mounts: { '/data': { source: 'data', destination: '/data' } } },
          ports: {},
        },
      });
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      const entries = deploy.componentEntries();
      expect(entries).to.have.lengthOf(2);
      expect(present(entries[0])[0]).to.equal('db');
      expect(present(entries[1])[0]).to.equal('web');
      expect(present(entries[0])[1].identifier).to.equal(`db_${spec.name}`);
      expect(present(entries[1])[1].identifier).to.equal(`web_${spec.name}`);
    });

    it('returns entries in reverse shutdown order', () => {
      const spec = buildSpec({
        web: {
          name: 'web', image: 'nginx', cpu: 0.5, memory: 300, rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: { '/html': { source: 'html', destination: '/html' } } },
          ports: {}, dependsOn: { db: { condition: 'started' } },
        },
        db: {
          name: 'db', image: 'postgres', cpu: 1, memory: 1000, rootFsGb: 5,
          persistentStorage: { sizeGb: 50, mounts: { '/data': { source: 'data', destination: '/data' } } },
          ports: {},
        },
      });
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      const entries = deploy.componentEntries({ reverse: true });
      expect(present(entries[0])[0]).to.equal('web');
      expect(present(entries[1])[0]).to.equal('db');
    });

    it('single-component app returns one entry with correct identifier', () => {
      const spec = buildSpec();
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      const entries = deploy.componentEntries();
      expect(entries).to.have.lengthOf(1);
      expect(present(entries[0])[0]).to.equal('web');
      expect(present(entries[0])[1].identifier).to.equal(`web_${spec.name}`);
    });
  });

  describe('immutability', () => {
    it('is frozen', () => {
      const deploy = DeploymentSpec.fromSpec(buildSpec(), APPS_FOLDER, { replica: null });
      // @ts-expect-error a caller in plain JavaScript can write any property
      expect(() => { deploy.extra = 'nope'; }).to.throw();
    });
  });

  describe('linkedApps', () => {
    /** @param {string[]} linkedNames */
    function buildLinkedSpec(linkedNames) {
      return FluxAppSpecV9.fromSubmission({
        version: 9,
        name: 'myapp',
        description: 'test app',
        owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
        instances: 3,
        ttl: 2592000,
        contacts: { email: ['test@example.com'] },
        dependencies: Object.fromEntries(
          linkedNames.map((n) => [n, { network: true, onRemove: 'detach' }]),
        ),
        components: {
          web: {
            name: 'web',
            description: 'Web frontend',
            image: 'nginx:latest',
            cpu: 0.5,
            memory: 300,
            rootFsGb: 2,
            persistentStorage: {
              sizeGb: 10,
              mounts: {
                '/usr/share/nginx/html': { source: 'html', destination: '/usr/share/nginx/html' },
              },
            },
            ports: {
              tcp_80: { containerPort: 80, hostPort: 31000 },
            },
            env: { NODE_ENV: 'production' },
          },
        },
      }, { chain: Chain.MAIN });
    }

    it('projects the network-bearing dependencies edges onto the deployment view', () => {
      const deploy = DeploymentSpec.fromSpec(buildLinkedSpec(['collector', 'other']), APPS_FOLDER, { replica: null });
      expect(deploy.linkedApps).to.deep.equal(['collector', 'other']);
    });

    it('carries the full app-level edges for runtime consumers (appDependencies)', () => {
      // linkedApps is the network projection; the reconciler's cross-app start
      // gates and boundTo coupling need strength/after/condition, so the whole
      // materialized edge rides the view.
      const deploy = DeploymentSpec.fromSpec(buildLinkedSpec(['collector']), APPS_FOLDER, { replica: null });
      expect(deploy.appDependencies).to.deep.equal([
        ['collector', {
          strength: 'requires', after: false, condition: 'started', network: true, onRemove: 'detach',
        }],
      ]);
      expect(Object.isFrozen(deploy.appDependencies)).to.equal(true);
      expect(Object.isFrozen(present(deploy.appDependencies[0])[1])).to.equal(true);
    });

    it('projects v8 networkWith description-token links onto the deployment view', () => {
      const v8 = FluxAppSpecV8.deserialize({
        version: 8, name: 'consumer', description: 'networkWith:[collector]', owner: 'abc',
        instances: 3, contacts: [], geolocation: [], expire: 88000,
        nodes: [], staticip: false,
        compose: [{
          name: 'web', description: 'x', repotag: 'nginx:latest',
          ports: ['31000'], domains: [''], environmentParameters: [],
          commands: [], containerPorts: ['80'], containerData: '/data',
          cpu: 0.5, ram: 300, hdd: 5, repoauth: '',
        }],
      }, { chain: Chain.MAIN });
      const deploy = DeploymentSpec.fromSpec(v8, APPS_FOLDER, { replica: null });
      expect(deploy.linkedApps).to.deep.equal(['collector']);
    });

    it('is empty when the spec declares no network links', () => {
      const deploy = DeploymentSpec.fromSpec(buildSpec(), APPS_FOLDER, { replica: null });
      expect(deploy.linkedApps).to.deep.equal([]);
    });

    it('is frozen', () => {
      const deploy = DeploymentSpec.fromSpec(buildLinkedSpec(['collector']), APPS_FOLDER, { replica: null });
      expect(Object.isFrozen(deploy.linkedApps)).to.equal(true);
    });
  });

  describe('meshEnabled', () => {
    /** @param {boolean} mesh */
    function buildMeshSpec(mesh) {
      return FluxAppSpecV9.fromSubmission({
        version: 9,
        name: 'myapp',
        description: 'test app',
        owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
        instances: 3,
        ttl: 2592000,
        contacts: { email: ['test@example.com'] },
        network: { mode: 'isolated', mesh },
        components: {
          web: {
            name: 'web',
            description: 'Web frontend',
            image: 'nginx:latest',
            cpu: 0.5,
            memory: 300,
            rootFsGb: 2,
            ports: { tcp_80: { containerPort: 80, hostPort: 31000 } },
          },
        },
      }, { chain: Chain.MAIN });
    }

    it('projects network.mesh onto the deployment view', () => {
      expect(DeploymentSpec.fromSpec(buildMeshSpec(true), APPS_FOLDER, { replica: null }).meshEnabled).to.equal(true);
      expect(DeploymentSpec.fromSpec(buildMeshSpec(false), APPS_FOLDER, { replica: null }).meshEnabled).to.equal(false);
    });

    it('is false for a spec version with no network field', () => {
      const v1 = FluxAppSpecV1.deserialize({
        version: 1, name: 'legacyapp', description: 'x', owner: 'abc',
        repotag: 'nginx:latest', port: 31000, containerPort: 80, enviromentParameters: [],
        commands: [], containerData: '/data', cpu: 0.5, ram: 300, hdd: 5,
      }, { chain: Chain.MAIN });
      const deploy = DeploymentSpec.fromSpec(v1, APPS_FOLDER, { replica: null });
      expect(deploy.meshEnabled).to.equal(false);
    });
  });

  describe('meshPorts', () => {
    /** @param {Record<string, {containerPort: number, protocol?: string}>} [meshPorts] */
    function buildMeshPortsSpec(meshPorts = {
      'etcd-server': { containerPort: 2380 },
      'etcd-client': { containerPort: 2379 },
    }) {
      return FluxAppSpecV9.fromSubmission({
        version: 9,
        name: 'myapp',
        description: 'test app',
        owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
        instances: 3,
        ttl: 2592000,
        contacts: { email: ['test@example.com'] },
        network: { mode: 'isolated', mesh: true },
        components: {
          etcd: {
            name: 'etcd',
            description: 'etcd member',
            image: 'etcd:latest',
            cpu: 0.5,
            memory: 300,
            rootFsGb: 2,
            ports: { metrics: { containerPort: 8080, hostPort: 31000 } },
            meshPorts,
          },
        },
      }, { chain: Chain.MAIN });
    }

    it('rides the deployment view materialized, beside ports', () => {
      const deploy = DeploymentSpec.fromSpec(buildMeshPortsSpec(), APPS_FOLDER, { replica: null });
      const comp = present(deploy.components['etcd']);
      expect(Object.fromEntries(Object.entries(comp.meshPorts).map(([name, port]) => [name, port.toCanonical()]))).to.deep.equal({
        'etcd-server': { containerPort: 2380, protocol: 'tcp' },
        'etcd-client': { containerPort: 2379, protocol: 'tcp' },
      });
      // Published ports are untouched, and mesh ports produce no docker binding.
      expect(Object.keys(comp.ports)).to.deep.equal(['metrics']);
      expect(comp.portBindings.map((pb) => pb.containerPort)).to.deep.equal([8080]);
    });

    it('a component differs when a mesh port does, though it binds nothing', () => {
      /** @param {Record<string, {containerPort: number, protocol?: string}>} [meshPorts] */
      const etcd = (meshPorts) => present(DeploymentSpec.fromSpec(buildMeshPortsSpec(meshPorts), APPS_FOLDER, { replica: null }).components['etcd']);
      expect(etcd().equals(etcd())).to.be.true;
      expect(etcd().equals(etcd({ 'etcd-server': { containerPort: 2380 }, 'etcd-client': { containerPort: 2379, protocol: 'udp' } }))).to.be.false;
      expect(etcd().equals(etcd({ 'etcd-server': { containerPort: 2380 } }))).to.be.false;
    });

    it('is an empty map for a component with none and for legacy specs', () => {
      const v9 = DeploymentSpec.fromSpec(buildMeshPortsSpec(), APPS_FOLDER, { replica: null });
      expect(present(v9.components['etcd']).meshPorts).to.not.equal(undefined);
      const v1 = FluxAppSpecV1.deserialize({
        version: 1, name: 'legacyapp', description: 'x', owner: 'abc',
        repotag: 'nginx:latest', port: 31000, containerPort: 80, enviromentParameters: [],
        commands: [], containerData: '/data', cpu: 0.5, ram: 300, hdd: 5,
      }, { chain: Chain.MAIN });
      const deploy = DeploymentSpec.fromSpec(v1, APPS_FOLDER, { replica: null });
      expect(present(deploy.components['legacyapp']).meshPorts).to.deep.equal({});
    });
  });

  describe('per-component port views', () => {
    it('portBindings includes host, container, and protocol for each entry', () => {
      const spec = buildSpec({
        web: {
          name: 'web',
          image: 'nginx:latest',
          cpu: 0.5,
          memory: 300,
          rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: {} },
          ports: {
            tcp_80: { containerPort: 80, hostPort: 31000 },
            udp_53: { containerPort: 53, hostPort: 31001, protocol: 'udp' },
          },
        },
      });
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      const web = present(deploy.getComponent('web'));
      expect(web.portBindings).to.have.length(2);
      expect(web.portBindings).to.deep.include({ hostPort: 31000, containerPort: 80, protocol: 'tcp' });
      expect(web.portBindings).to.deep.include({ hostPort: 31001, containerPort: 53, protocol: 'udp' });
    });

    it('hostPortBindings drops containerPort (for ufw/upnp)', () => {
      const spec = buildSpec({
        web: {
          name: 'web',
          image: 'nginx:latest',
          cpu: 0.5,
          memory: 300,
          rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: {} },
          ports: {
            tcp_80: { containerPort: 80, hostPort: 31000 },
            udp_53: { containerPort: 53, hostPort: 31001, protocol: 'udp' },
          },
        },
      });
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      const web = present(deploy.getComponent('web'));
      expect(web.hostPortBindings).to.deep.include({ hostPort: 31000, protocol: 'tcp' });
      expect(web.hostPortBindings).to.deep.include({ hostPort: 31001, protocol: 'udp' });
      for (const b of web.hostPortBindings) {
        expect(b).to.not.have.property('containerPort');
      }
    });

    it('hostPorts dedupes across protocols and sorts ascending', () => {
      // Two entries on the same hostPort (tcp+udp), plus a second distinct port.
      const spec = buildSpec({
        web: {
          name: 'web',
          image: 'nginx:latest',
          cpu: 0.5,
          memory: 300,
          rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: {} },
          ports: {
            tcp_80: { containerPort: 80, hostPort: 31005 },
            udp_80: { containerPort: 80, hostPort: 31005, protocol: 'udp' },
            tcp_443: { containerPort: 443, hostPort: 31002 },
          },
        },
      });
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      const web = present(deploy.getComponent('web'));
      expect(web.hostPorts).to.deep.equal([31002, 31005]);
    });
  });

  describe('resourceTotals', () => {
    it('sums every resource across components, including the host footprint', () => {
      const spec = buildSpec({
        a: {
          name: 'a', image: 'nginx:latest',
          cpu: 0.5, memory: 500,
          rootFsGb: 2,
          persistentStorage: { sizeGb: 10, mounts: {} },
          swapGb: 1,
          ports: {},
        },
        b: {
          name: 'b', image: 'redis:latest',
          cpu: 1.5, memory: 1000,
          rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: {} },
          swapGb: 2,
          ports: {},
        },
      });
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      expect(deploy.resourceTotals()).to.deep.equal({
        cpu: 2.0,
        memoryMb: 1500,
        storageGb: 15,
        rootFsGb: 4,
        swapGb: 3,
        hostDiskGb: 22,
        componentCount: 2,
      });
    });

    it('answers in the same shape as the spec it was built from', () => {
      const spec = buildSpec({
        a: {
          name: 'a', image: 'nginx:latest',
          cpu: 0.5, memory: 500,
          rootFsGb: 2,
          persistentStorage: { sizeGb: 10, mounts: {} },
          swapGb: 1,
          ports: {},
        },
      });
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      // The whole point of the shared shape: a caller holding either vantage
      // asks one question and gets one answer.
      expect(deploy.resourceTotals()).to.deep.equal(spec.resourceTotals());
    });

    it('hostDiskGb is what reservableHostDiskGb reports', () => {
      const spec = buildSpec({
        a: {
          name: 'a', image: 'nginx:latest',
          cpu: 0.5, memory: 500,
          rootFsGb: 2,
          persistentStorage: { sizeGb: 10, mounts: {} },
          swapGb: 1,
          ports: {},
        },
      });
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      expect(deploy.resourceTotals().hostDiskGb).to.equal(deploy.reservableHostDiskGb());
    });
  });

  describe('reservableHostDiskGb', () => {
    it('sums storage, rootFsGb and swapGb for a component', () => {
      const spec = buildSpec({
        a: {
          name: 'a', image: 'nginx:latest',
          cpu: 0.5, memory: 500,
          rootFsGb: 2,
          persistentStorage: { sizeGb: 10, mounts: {} },
          swapGb: 1,
          ports: {},
        },
      });
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      // 10 + 2 + 1
      expect(present(deploy.getComponent('a')).reservableHostDiskGb()).to.equal(13);
    });

    it('sums the host allocation across every component', () => {
      const spec = buildSpec({
        a: {
          name: 'a', image: 'nginx:latest',
          cpu: 0.5, memory: 500,
          rootFsGb: 2,
          persistentStorage: { sizeGb: 10, mounts: {} },
          swapGb: 1,
          ports: {},
        },
        b: {
          name: 'b', image: 'redis:latest',
          cpu: 1.5, memory: 1000,
          rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: {} },
          swapGb: 2,
          ports: {},
        },
      });
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      // a: 10+2+1=13, b: 5+2+2=9
      expect(deploy.reservableHostDiskGb()).to.equal(22);
    });
  });

  describe('containerDiskGb', () => {
    const oneComponent = () => buildSpec({
      a: {
        name: 'a', image: 'nginx:latest',
        cpu: 0.5, memory: 500,
        rootFsGb: 2,
        persistentStorage: { sizeGb: 10, mounts: {} },
        swapGb: 1,
        ports: {},
      },
    });

    it('is rootFsGb + swapGb', () => {
      const deploy = DeploymentSpec.fromSpec(oneComponent(), APPS_FOLDER, { replica: null });
      // 2 + 1 — the persistent volume is not part of it
      expect(present(deploy.getComponent('a')).containerDiskGb()).to.equal(3);
    });

    it('excludes the persistent volume that reservableHostDiskGb includes', () => {
      const deploy = DeploymentSpec.fromSpec(oneComponent(), APPS_FOLDER, { replica: null });
      const comp = present(deploy.getComponent('a'));
      expect(comp.reservableHostDiskGb() - comp.containerDiskGb()).to.equal(comp.storage);
    });
  });

  describe('writableLayerCapGb', () => {
    it('subtracts the measured image from rootFsGb for a v9 component', () => {
      const spec = buildSpec({
        a: {
          name: 'a', image: 'nginx:latest', cpu: 0.5, memory: 500,
          rootFsGb: 10, persistentStorage: { sizeGb: 10, mounts: {} }, swapGb: 1, ports: {},
        },
      });
      const comp = present(DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null }).getComponent('a'));
      expect(comp.rootFsIncludesImage).to.equal(true);
      expect(comp.writableLayerCapGb(3e9)).to.equal(7); // 10 - 3
      expect(comp.writableLayerCapGb(0)).to.equal(10);
    });

    it('clamps to zero when the image is larger than rootFsGb', () => {
      const spec = buildSpec({
        a: {
          name: 'a', image: 'nginx:latest', cpu: 0.5, memory: 500,
          rootFsGb: 10, persistentStorage: { sizeGb: 10, mounts: {} }, swapGb: 1, ports: {},
        },
      });
      const comp = present(DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null }).getComponent('a'));
      expect(comp.writableLayerCapGb(12e9)).to.equal(0);
    });

    it('uses a flat rootFsGb (ignores the image) for a legacy component', () => {
      // The fields writableLayerCapGb reads; it consults no other.
      const legacy = new DeploymentComponent(/** @type {DeploymentComponentFields} */ ({ rootFsGb: 10, rootFsIncludesImage: false, storage: 0, swapGb: 0 }));
      expect(legacy.writableLayerCapGb(3e9)).to.equal(10);
    });
  });

  describe('imageFitsRootFs', () => {
    it('rejects an image larger than rootFsGb for a v9 component', () => {
      const spec = buildSpec({
        a: {
          name: 'a', image: 'nginx:latest', cpu: 0.5, memory: 500,
          rootFsGb: 10, persistentStorage: { sizeGb: 10, mounts: {} }, swapGb: 1, ports: {},
        },
      });
      const comp = present(DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null }).getComponent('a'));
      expect(comp.imageFitsRootFs(3e9)).to.equal(true);
      expect(comp.imageFitsRootFs(10e9)).to.equal(true); // exactly fills the budget
      expect(comp.imageFitsRootFs(11e9)).to.equal(false);
    });

    it('always fits for a legacy component (image excluded from the flat floor)', () => {
      // The fields writableLayerCapGb reads; it consults no other.
      const legacy = new DeploymentComponent(/** @type {DeploymentComponentFields} */ ({ rootFsGb: 10, rootFsIncludesImage: false, storage: 0, swapGb: 0 }));
      expect(legacy.imageFitsRootFs(50e9)).to.equal(true);
    });
  });

  describe('dependency accessors', () => {
    function buildWithDeps() {
      return buildSpec({
        web: {
          name: 'web', image: 'nginx', cpu: 0.5, memory: 300, rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: {} }, ports: {},
          dependsOn: { db: { condition: 'started' } },
        },
        api: {
          name: 'api', image: 'node', cpu: 0.5, memory: 300, rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: {} }, ports: {},
          dependsOn: { db: { condition: 'started' } },
        },
        db: {
          name: 'db', image: 'postgres', cpu: 1, memory: 1000, rootFsGb: 5,
          persistentStorage: { sizeGb: 50, mounts: {} }, ports: {},
        },
      });
    }

    it('exposes forward dependency edges as [name, condition] pairs', () => {
      const deploy = DeploymentSpec.fromSpec(buildWithDeps(), APPS_FOLDER, { replica: null });
      const web = present(deploy.getComponent('web'));
      expect(web.hasDependencies()).to.equal(true);
      expect(web.dependencyEntries()).to.deep.equal([['db', 'started']]);
    });

    it('reports no dependencies for a component without dependsOn', () => {
      const deploy = DeploymentSpec.fromSpec(buildWithDeps(), APPS_FOLDER, { replica: null });
      const db = present(deploy.getComponent('db'));
      expect(db.hasDependencies()).to.equal(false);
      expect(db.dependencyEntries()).to.deep.equal([]);
    });

    it('reverse-resolves the components that depend on a given component', () => {
      const deploy = DeploymentSpec.fromSpec(buildWithDeps(), APPS_FOLDER, { replica: null });
      expect(deploy.dependentsOf('db').sort()).to.deep.equal(['api', 'web']);
      expect(deploy.dependentsOf('web')).to.deep.equal([]);
    });
  });

  describe('allHostPorts / allHostPortBindings', () => {
    it('allHostPorts dedupes across components and protocols', () => {
      const spec = buildSpec({
        web: {
          name: 'web', image: 'nginx:latest',
          cpu: 0.5, memory: 300,
          rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: {} },
          ports: {
            tcp_80: { containerPort: 80, hostPort: 31000 },
            udp_80: { containerPort: 80, hostPort: 31000, protocol: 'udp' },
          },
        },
        api: {
          name: 'api', image: 'node:latest',
          cpu: 0.5, memory: 300,
          rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: {} },
          ports: {
            tcp_3000: { containerPort: 3000, hostPort: 31003 },
          },
        },
      });
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      expect(deploy.allHostPorts()).to.deep.equal([31000, 31003]);
    });

    it('allHostPortBindings yields one entry per (hostPort, protocol) pair', () => {
      const spec = buildSpec({
        web: {
          name: 'web', image: 'nginx:latest',
          cpu: 0.5, memory: 300,
          rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: {} },
          ports: {
            tcp_80: { containerPort: 80, hostPort: 31000 },
            udp_80: { containerPort: 80, hostPort: 31000, protocol: 'udp' },
          },
        },
      });
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      expect(deploy.allHostPortBindings()).to.have.length(2);
      expect(deploy.allHostPortBindings({ protocol: 'tcp' })).to.deep.equal(
        [{ hostPort: 31000, protocol: 'tcp' }],
      );
      expect(deploy.allHostPortBindings({ protocol: 'udp' })).to.deep.equal(
        [{ hostPort: 31000, protocol: 'udp' }],
      );
    });
  });

  describe('resolved components are DeploymentComponent instances', () => {
    it('getComponent returns a DeploymentComponent', () => {
      const deploy = DeploymentSpec.fromSpec(buildSpec(), APPS_FOLDER, { replica: null });
      const web = present(deploy.getComponent('web'));
      expect(web).to.be.instanceOf(DeploymentComponent);
    });
  });

  describe('DeploymentComponent.equals', () => {
    it('returns true for identical components from the same spec', () => {
      const deploy = DeploymentSpec.fromSpec(buildSpec(), APPS_FOLDER, { replica: null });
      const deploy2 = DeploymentSpec.fromSpec(buildSpec(), APPS_FOLDER, { replica: null });
      expect(present(deploy.getComponent('web')).equals(present(deploy2.getComponent('web')))).to.be.true;
    });

    it('returns false when image differs', () => {
      const a = DeploymentSpec.fromSpec(buildSpec(), APPS_FOLDER, { replica: null });
      const b = DeploymentSpec.fromSpec(buildSpec({
        web: {
          name: 'web', description: 'Web frontend', image: 'nginx:alpine',
          cpu: 0.5, memory: 300, rootFsGb: 2,
          persistentStorage: {
            sizeGb: 10,
            mounts: {
              '/usr/share/nginx/html': { source: 'html', destination: '/usr/share/nginx/html' },
              '/var/log': { source: 'logs', destination: '/var/log' },
            },
          },
          ports: { tcp_80: { containerPort: 80, hostPort: 31000 } },
          loadBalancing: { tcp_80: { provider: 'haproxy', mode: 'http', customDomains: ['myapp.com'] } },
          env: { NODE_ENV: 'production' },
        },
      }), APPS_FOLDER, { replica: null });
      expect(present(a.getComponent('web')).equals(present(b.getComponent('web')))).to.be.false;
    });

    it('returns false when storage size differs', () => {
      const a = DeploymentSpec.fromSpec(buildSpec(), APPS_FOLDER, { replica: null });
      const b = DeploymentSpec.fromSpec(buildSpec({
        web: {
          name: 'web', description: 'Web frontend', image: 'nginx:latest',
          cpu: 0.5, memory: 300, rootFsGb: 2,
          persistentStorage: {
            sizeGb: 20,
            mounts: {
              '/usr/share/nginx/html': { source: 'html', destination: '/usr/share/nginx/html' },
              '/var/log': { source: 'logs', destination: '/var/log' },
            },
          },
          ports: { tcp_80: { containerPort: 80, hostPort: 31000 } },
          loadBalancing: { tcp_80: { provider: 'haproxy', mode: 'http', customDomains: ['myapp.com'] } },
          env: { NODE_ENV: 'production' },
        },
      }), APPS_FOLDER, { replica: null });
      expect(present(a.getComponent('web')).equals(present(b.getComponent('web')))).to.be.false;
    });

    it('returns false when env differs', () => {
      const a = DeploymentSpec.fromSpec(buildSpec(), APPS_FOLDER, { replica: null });
      const b = DeploymentSpec.fromSpec(buildSpec({
        web: {
          name: 'web', description: 'Web frontend', image: 'nginx:latest',
          cpu: 0.5, memory: 300, rootFsGb: 2,
          persistentStorage: {
            sizeGb: 10,
            mounts: {
              '/usr/share/nginx/html': { source: 'html', destination: '/usr/share/nginx/html' },
              '/var/log': { source: 'logs', destination: '/var/log' },
            },
          },
          ports: { tcp_80: { containerPort: 80, hostPort: 31000 } },
          loadBalancing: { tcp_80: { provider: 'haproxy', mode: 'http', customDomains: ['myapp.com'] } },
          env: { NODE_ENV: 'staging' },
        },
      }), APPS_FOLDER, { replica: null });
      expect(present(a.getComponent('web')).equals(present(b.getComponent('web')))).to.be.false;
    });

    it('returns false for non-DeploymentComponent argument', () => {
      const deploy = DeploymentSpec.fromSpec(buildSpec(), APPS_FOLDER, { replica: null });
      // @ts-expect-error a caller in plain JavaScript can pass anything
      expect(present(deploy.getComponent('web')).equals({})).to.be.false;
      // @ts-expect-error a caller in plain JavaScript can pass anything
      expect(present(deploy.getComponent('web')).equals(null)).to.be.false;
    });

    describe('a synced component', () => {
      /** @param {string} containerData */
      const v8Web = (containerData) => present(DeploymentSpec.fromSpec(FluxAppSpecV8.deserialize({
        version: 8, name: 'legacy', description: 'l', owner: 'abc',
        instances: 3, contacts: [], geolocation: [], expire: 88000,
        nodes: [], staticip: false,
        compose: [{
          name: 'web', description: 'x', repotag: 'nginx:latest',
          ports: ['31000'], domains: [''], environmentParameters: [],
          commands: [], containerPorts: ['80'], containerData,
          cpu: 0.5, ram: 300, hdd: 5, repoauth: '',
        }],
      }, { chain: Chain.MAIN }), APPS_FOLDER, { replica: null }).getComponent('web'));

      /** @param {?Record<string, unknown>} sync */
      const v9Web = (sync) => present(DeploymentSpec.fromSpec(buildSpec({
        web: {
          name: 'web', description: 'Web frontend', image: 'nginx:latest',
          cpu: 0.5, memory: 300, rootFsGb: 2,
          persistentStorage: {
            sizeGb: 10,
            mounts: { '/data': { source: 'data', destination: '/data' } },
            sync,
          },
        },
      }), APPS_FOLDER, { replica: null }).getComponent('web'));

      it('a v8 activeStandby component equals itself', () => {
        expect(v8Web('g:/data').equals(v8Web('g:/data'))).to.be.true;
      });

      it('a v8 component differs when its sync mode does', () => {
        expect(v8Web('g:/data').equals(v8Web('r:/data'))).to.be.false;
      });

      it('a v8 component differs when the sources its layout keeps out of sync do', () => {
        expect(v8Web('g:/data|ml:cache:/steam').equals(v8Web('g:/data|m:cache:/steam'))).to.be.false;
      });

      it('a v9 component equals itself, and differs when its mode or exclusions do', () => {
        const base = v9Web({ mode: 'activeStandby', exclude: ['cache'] });
        expect(base.equals(v9Web({ mode: 'activeStandby', exclude: ['cache'] }))).to.be.true;
        expect(base.equals(v9Web({ mode: 'syncFirst', exclude: ['cache'] }))).to.be.false;
        expect(base.equals(v9Web({ mode: 'activeStandby', exclude: ['logs'] }))).to.be.false;
      });

      it('a component differs when a port is renamed, though its numbers stay the same', () => {
        /** @param {string} portName */
        const named = (portName) => present(DeploymentSpec.fromSpec(buildSpec({
          web: {
            name: 'web', description: 'Web frontend', image: 'nginx:latest',
            cpu: 0.5, memory: 300, rootFsGb: 2,
            ports: { [portName]: { containerPort: 80, hostPort: 31000 } },
          },
        }), APPS_FOLDER, { replica: null }).getComponent('web'));
        expect(named('http').equals(named('http'))).to.be.true;
        expect(named('http').equals(named('web'))).to.be.false;
      });

      it('a component compares its shutdown, pre-stop hook and liveness probe by their own equals', () => {
        /** @param {Record<string, unknown>} fields */
        const lifecycle = (fields) => present(DeploymentSpec.fromSpec(buildSpec({
          web: {
            name: 'web', description: 'Web frontend', image: 'nginx:latest',
            cpu: 0.5, memory: 300, rootFsGb: 2,
            shutdown: { gracefulTimeout: 30 },
            preStop: { type: 'exec', cmd: ['/bin/sh', '-c', 'flush'], timeout: 20 },
            livenessProbe: { cmd: ['/bin/true'] },
            ...fields,
          },
        }), APPS_FOLDER, { replica: null }).getComponent('web'));
        expect(lifecycle({}).equals(lifecycle({}))).to.be.true;
        expect(lifecycle({}).equals(lifecycle({ shutdown: { gracefulTimeout: 31 } }))).to.be.false;
        expect(lifecycle({}).equals(lifecycle({ shutdown: null }))).to.be.false;
        expect(lifecycle({ shutdown: null }).equals(lifecycle({}))).to.be.false;
        expect(lifecycle({}).equals(lifecycle({ preStop: { type: 'exec', cmd: ['/bin/sh', '-c', 'drain'], timeout: 20 } }))).to.be.false;
        expect(lifecycle({}).equals(lifecycle({ livenessProbe: { cmd: ['/bin/true'], retries: 5 } }))).to.be.false;
      });

      it('a v8 component with a graceful shutdown equals itself, and differs from one with another', () => {
        /** @param {number} seconds */
        const withShutdown = (seconds) => present(DeploymentSpec.fromSpec(FluxAppSpecV8.deserialize({
          version: 8, name: 'legacy', description: 'l', owner: 'abc',
          instances: 3, contacts: [], geolocation: [], expire: 88000,
          nodes: [], staticip: false,
          compose: [{
            name: 'web', description: `gracefulShutdownSec:${seconds}`, repotag: 'nginx:latest',
            ports: ['31000'], domains: [''], environmentParameters: [],
            commands: [], containerPorts: ['80'], containerData: '/data',
            cpu: 0.5, ram: 300, hdd: 5, repoauth: '',
          }],
        }, { chain: Chain.MAIN }), APPS_FOLDER, { replica: null }).getComponent('web'));
        expect(present(withShutdown(20).shutdown).gracefulTimeout).to.equal(20);
        expect(withShutdown(20).equals(withShutdown(20))).to.be.true;
        expect(withShutdown(20).equals(withShutdown(30))).to.be.false;
      });

      it('a component compares its dependencies by their own equals', () => {
        /** @param {Record<string, unknown>|undefined} dependsOn */
        const web = (dependsOn) => present(DeploymentSpec.fromSpec(buildSpec({
          web: {
            name: 'web', image: 'nginx', cpu: 0.5, memory: 300, rootFsGb: 2, dependsOn,
          },
          db: {
            name: 'db', image: 'postgres', cpu: 1, memory: 1000, rootFsGb: 5, livenessProbe: { cmd: ['pg_isready'] },
          },
        }), APPS_FOLDER, { replica: null }).getComponent('web'));
        expect(web({ db: { condition: 'started' } }).equals(web({ db: { condition: 'started' } }))).to.be.true;
        expect(web({ db: { condition: 'started' } }).equals(web({ db: { condition: 'healthy' } }))).to.be.false;
        expect(web({ db: { condition: 'started' } }).equals(web(undefined))).to.be.false;
        expect(web(undefined).equals(web({ db: { condition: 'started' } }))).to.be.false;
      });

      it('a synced component differs from one that does not sync', () => {
        expect(v9Web({ mode: 'sync' }).equals(v9Web(null))).to.be.false;
        expect(v9Web(null).equals(v9Web({ mode: 'sync' }))).to.be.false;
      });
    });
  });

  describe('legacy v1-v8 spec preserves tcp+udp port duplication', () => {
    it('v8 fixture opens both protocols for each declared port (UFW/UPnP)', () => {
      // Minimal v8 fixture: single component with one port.
      const v8 = FluxAppSpecV8.deserialize({
        version: 8, name: 'legacy', description: 'l', owner: 'abc',
        instances: 3, contacts: [], geolocation: [], expire: 88000,
        nodes: [], staticip: false,
        compose: [{
          name: 'web', description: 'x', repotag: 'nginx:latest',
          ports: ['31000'], domains: [''], environmentParameters: [],
          commands: [], containerPorts: ['80'], containerData: '/data',
          cpu: 0.5, ram: 300, hdd: 5, repoauth: '',
        }],
      }, { chain: Chain.MAIN });
      const deploy = DeploymentSpec.fromSpec(v8, APPS_FOLDER, { replica: null });
      expect(deploy.allHostPortBindings()).to.have.length(2);
      expect(deploy.allHostPorts()).to.deep.equal([31000]);
    });
  });

  describe('DeploymentComponent Docker projections', () => {
    it('toDockerEnv converts env object to KEY=val array', () => {
      const spec = buildSpec();
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      const web = present(deploy.getComponent('web'));
      expect(web.toDockerEnv()).to.deep.equal(['NODE_ENV=production']);
    });

    it('toDockerEnv returns empty array when env is empty', () => {
      const spec = buildSpec({
        web: {
          name: 'web', image: 'nginx:latest',
          cpu: 0.5, memory: 300, rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: {} },
          ports: {},
        },
      });
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      expect(present(deploy.getComponent('web')).toDockerEnv()).to.deep.equal([]);
    });

    it('toDockerEnv merges env and secretEnvironment into one list', () => {
      const spec = buildSpec({
        web: {
          name: 'web', image: 'nginx:latest',
          cpu: 0.5, memory: 300, rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: {} },
          ports: {},
          env: { NODE_ENV: 'production' },
          secretEnvironment: { DB_PASSWORD: 's3cret' },
        },
      }, { isPrivate: true });
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      expect(present(deploy.getComponent('web')).toDockerEnv().sort()).to.deep.equal([
        'DB_PASSWORD=s3cret',
        'NODE_ENV=production',
      ]);
    });

    it('toDockerEnv preserves values containing equals signs', () => {
      const spec = buildSpec({
        web: {
          name: 'web', image: 'nginx:latest',
          cpu: 0.5, memory: 300, rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: {} },
          ports: {},
          env: { CONNECTION: 'host=db;port=5432' },
        },
      });
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      expect(present(deploy.getComponent('web')).toDockerEnv()).to.deep.equal([
        'CONNECTION=host=db;port=5432',
      ]);
    });

    it('toDockerPortBindings produces Docker PortBindings shape', () => {
      const spec = buildSpec({
        web: {
          name: 'web', image: 'nginx:latest',
          cpu: 0.5, memory: 300, rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: {} },
          ports: {
            tcp_80: { containerPort: 80, hostPort: 31000 },
            udp_53: { containerPort: 53, hostPort: 31001, protocol: 'udp' },
          },
        },
      });
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      expect(present(deploy.getComponent('web')).toDockerPortBindings()).to.deep.equal({
        '80/tcp': [{ HostPort: '31000' }],
        '53/udp': [{ HostPort: '31001' }],
      });
    });

    it('toDockerExposedPorts includes both container and host ports', () => {
      const spec = buildSpec({
        web: {
          name: 'web', image: 'nginx:latest',
          cpu: 0.5, memory: 300, rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: {} },
          ports: {
            tcp_80: { containerPort: 80, hostPort: 31000 },
          },
        },
      });
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      const exposed = present(deploy.getComponent('web')).toDockerExposedPorts();
      expect(exposed).to.have.property('80/tcp');
      expect(exposed).to.have.property('31000/tcp');
      expect(exposed['80/tcp']).to.deep.equal({});
    });

    it('toDockerNanoCpus converts cpu to nanoCPU integer', () => {
      const spec = buildSpec();
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      expect(present(deploy.getComponent('web')).toDockerNanoCpus()).to.equal(500000000);
    });

    it('toDockerMemoryBytes converts memory MB to bytes', () => {
      const spec = buildSpec();
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      expect(present(deploy.getComponent('web')).toDockerMemoryBytes()).to.equal(300 * 1024 * 1024);
    });

    it('toDockerMemorySwapBytes sums memory and swap in bytes', () => {
      const spec = buildSpec({
        web: {
          name: 'web', image: 'nginx:latest',
          cpu: 0.5, memory: 300, swapGb: 2, rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: {} },
          ports: {},
        },
      });
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      const web = present(deploy.getComponent('web'));
      const expected = Math.round(300 * 1024 * 1024 + 2 * 1024 * 1024 * 1024);
      expect(web.toDockerMemorySwapBytes()).to.equal(expected);
    });

    it('toDockerMemorySwapBytes defaults to memory-only when swapGb is 0', () => {
      const spec = buildSpec();
      const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
      const web = present(deploy.getComponent('web'));
      expect(web.toDockerMemorySwapBytes()).to.equal(300 * 1024 * 1024);
    });

    it('answers restarts through restartPolicy alone: docker holds no policy, the node decides', () => {
      const deploy = DeploymentSpec.fromSpec(buildSpec(), APPS_FOLDER, { replica: null });
      const comp = present(deploy.getComponent('web'));
      expect(comp.restartPolicy).to.equal('always');
      expect(Reflect.get(comp, 'restartPolicyName')).to.equal(undefined);
    });

    it('requiresSyncBeforeStart is true only for syncFirst sync', () => {
      /** @param {?Record<string, unknown>} sync */
      const withSync = (sync) => {
        const spec = buildSpec({
          web: {
            name: 'web', image: 'nginx:latest',
            cpu: 0.5, memory: 300, rootFsGb: 2,
            persistentStorage: {
              sizeGb: 5,
              mounts: { '/data': { source: 'data', destination: '/data' } },
              sync,
            },
            ports: {},
          },
        });
        const deploy = DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null });
        return present(deploy.getComponent('web'));
      };
      expect(withSync({ mode: 'syncFirst' }).requiresSyncBeforeStart()).to.be.true;
      expect(withSync({ mode: 'activeStandby' }).requiresSyncBeforeStart()).to.be.false;
      expect(withSync({ mode: 'sync' }).requiresSyncBeforeStart()).to.be.false;
      expect(withSync(null).requiresSyncBeforeStart()).to.be.false;
    });

    // The declaration is per component and the question is per app: a router
    // deciding when to send traffic wants one answer for the whole thing. Asked
    // here so a consumer never folds over components itself — which is what a
    // second reading of the spec looks like, and where the version and mode
    // knowledge would have to be duplicated.
    describe('the app-level answer, over any number of components', () => {
      /** @param {Record<string, ?Record<string, unknown>>} syncByComponent */
      const app = (syncByComponent) => {
        /** @type {Record<string, unknown>} */
        const components = {};
        for (const [name, sync] of Object.entries(syncByComponent)) {
          components[name] = {
            name,
            image: 'nginx:latest',
            cpu: 0.5,
            memory: 300,
            rootFsGb: 2,
            persistentStorage: {
              sizeGb: 5,
              mounts: { [`/${name}`]: { source: name, destination: `/${name}` } },
              sync,
            },
            ports: {},
          };
        }
        return DeploymentSpec.fromSpec(buildSpec(components), APPS_FOLDER, { replica: null });
      };

      it('requiresSyncBeforeStart is true when any one component declares it', () => {
        expect(app({ web: null, db: null }).requiresSyncBeforeStart()).to.be.false;
        expect(app({ web: null, db: { mode: 'syncFirst' } }).requiresSyncBeforeStart()).to.be.true;
        expect(app({ web: { mode: 'syncFirst' } }).requiresSyncBeforeStart()).to.be.true;
      });

      it('hasActiveStandbySyncthing is true when any one component declares it', () => {
        expect(app({ web: null, db: null }).hasActiveStandbySyncthing()).to.be.false;
        expect(app({ web: null, db: { mode: 'activeStandby' } }).hasActiveStandbySyncthing()).to.be.true;
        expect(app({ web: { mode: 'activeStandby' } }).hasActiveStandbySyncthing()).to.be.true;
      });

      it('keeps the two modes apart — neither answers for the other', () => {
        const syncFirst = app({ web: { mode: 'syncFirst' } });
        const standby = app({ web: { mode: 'activeStandby' } });
        expect(syncFirst.requiresSyncBeforeStart()).to.be.true;
        expect(syncFirst.hasActiveStandbySyncthing()).to.be.false;
        expect(standby.hasActiveStandbySyncthing()).to.be.true;
        expect(standby.requiresSyncBeforeStart()).to.be.false;
      });

      it('a plain sync declaration is neither', () => {
        const plain = app({ web: { mode: 'sync' } });
        expect(plain.requiresSyncBeforeStart()).to.be.false;
        expect(plain.hasActiveStandbySyncthing()).to.be.false;
      });
    });
  });

  describe('legacy v1-v8 Docker projections', () => {
    it('toDockerEnv works with parsed legacy environmentParameters', () => {
      const v8 = FluxAppSpecV8.deserialize({
        version: 8, name: 'legacy', description: 'l', owner: 'abc',
        instances: 3, contacts: [], geolocation: [], expire: 88000,
        nodes: [], staticip: false,
        compose: [{
          name: 'web', description: 'x', repotag: 'nginx:latest',
          ports: ['31000'], domains: [''], environmentParameters: ['DB_HOST=localhost', 'DB_PORT=5432'],
          commands: [], containerPorts: ['80'], containerData: '/data',
          cpu: 0.5, ram: 300, hdd: 5, repoauth: '',
        }],
      }, { chain: Chain.MAIN });
      const deploy = DeploymentSpec.fromSpec(v8, APPS_FOLDER, { replica: null });
      const web = present(deploy.getComponent('web'));
      expect(web.toDockerEnv()).to.deep.equal(['DB_HOST=localhost', 'DB_PORT=5432']);
    });

    it('toDockerPortBindings produces tcp+udp entries for legacy ports', () => {
      const v8 = FluxAppSpecV8.deserialize({
        version: 8, name: 'legacy', description: 'l', owner: 'abc',
        instances: 3, contacts: [], geolocation: [], expire: 88000,
        nodes: [], staticip: false,
        compose: [{
          name: 'web', description: 'x', repotag: 'nginx:latest',
          ports: ['31000'], domains: [''], environmentParameters: [],
          commands: [], containerPorts: ['80'], containerData: '/data',
          cpu: 0.5, ram: 300, hdd: 5, repoauth: '',
        }],
      }, { chain: Chain.MAIN });
      const deploy = DeploymentSpec.fromSpec(v8, APPS_FOLDER, { replica: null });
      const web = present(deploy.getComponent('web'));
      const bindings = web.toDockerPortBindings();
      expect(bindings['80/tcp']).to.deep.equal([{ HostPort: '31000' }]);
      expect(bindings['80/udp']).to.deep.equal([{ HostPort: '31000' }]);
    });

    it('binds every host port a container port is published on', () => {
      // Docker's PortBindings maps a container port to a LIST, and answers
      // `{"80/tcp":[{"HostPort":"18080"},{"HostPort":"18081"}]}` for
      // `-p 18080:80 -p 18081:80` with both serving, so both host ports bind.
      const v8 = FluxAppSpecV8.deserialize({
        version: 8, name: 'legacy', description: 'l', owner: 'abc',
        instances: 3, contacts: [], geolocation: [], expire: 88000,
        nodes: [], staticip: false,
        compose: [{
          name: 'web', description: 'x', repotag: 'nginx:latest',
          ports: ['34325', '35002', '37060', '39886'], domains: ['', '', '', ''],
          environmentParameters: [], commands: [],
          containerPorts: ['25', '587', '587', '993'], containerData: '/data',
          cpu: 0.5, ram: 300, hdd: 5, repoauth: '',
        }],
      }, { chain: Chain.MAIN });
      const web = present(DeploymentSpec.fromSpec(v8, APPS_FOLDER, { replica: null }).getComponent('web'));
      const bindings = web.toDockerPortBindings();
      expect(bindings['587/tcp']).to.deep.equal([{ HostPort: '35002' }, { HostPort: '37060' }]);
      // The control: a container port published once still gets a one-entry
      // list, so the list is not hiding a collapse of its own.
      expect(bindings['25/tcp']).to.deep.equal([{ HostPort: '34325' }]);
      expect(web.hostPorts).to.deep.equal([34325, 35002, 37060, 39886]);
    });
  });

  describe('named replicas — effective component projection', () => {
    function replicaSpec() {
      const blob = {
        version: 9,
        name: 'myapp',
        description: 'test app',
        owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
        ttl: 2592000,
        contacts: { email: ['test@example.com'] },
        assignment: { targetIps: { '203.0.113.7': ['s1', 's2'] } },
        components: {
          web: {
            name: 'web',
            image: 'nginx:latest',
            cpu: 0.5,
            memory: 300,
            rootFsGb: 2,
            persistentStorage: { sizeGb: 5, mounts: {} },
            ports: { game: { containerPort: 35000, hostPort: 35000, protocol: 'udp' } },
            env: { LOG: 'SEND' },
            replicaOverrides: {
              s2: { ports: { game: { hostPort: 35001 } }, env: { LOG: 'QUIET' } },
            },
          },
        },
      };
      return FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN });
    }

    it('a replica with an override deploys its effective ports and env', () => {
      const deploy = DeploymentSpec.fromSpec(replicaSpec(), APPS_FOLDER, { replica: 's2' });
      const web = present(deploy.getComponent('web'));
      expect(present(web.ports['game']).toCanonical()).to.deep.equal({ containerPort: 35000, hostPort: 35001, protocol: 'udp' });
      expect(web.env).to.deep.equal({ LOG: 'QUIET' });
      expect(web.toDockerPortBindings()['35000/udp']).to.deep.equal([{ HostPort: '35001' }]);
    });

    it('a replica without an override deploys the component as declared', () => {
      const deploy = DeploymentSpec.fromSpec(replicaSpec(), APPS_FOLDER, { replica: 's1' });
      const web = present(deploy.getComponent('web'));
      expect(present(web.ports['game']).hostPort).to.equal(35000);
      expect(web.env).to.deep.equal({ LOG: 'SEND' });
    });

    it('no replica option deploys the component as declared', () => {
      const deploy = DeploymentSpec.fromSpec(replicaSpec(), APPS_FOLDER, { replica: null });
      const web = present(deploy.getComponent('web'));
      expect(present(web.ports['game']).hostPort).to.equal(35000);
      expect(web.env).to.deep.equal({ LOG: 'SEND' });
    });

    it('a bound replica ALWAYS qualifies the identifier; loose never does', () => {
      // Named => qualified even when alone on its node: qualify-on-co-location
      // would change the existing replica's identity on every scale-up.
      const qualified = DeploymentSpec.fromSpec(replicaSpec(), APPS_FOLDER, { replica: 's2' });
      expect(present(qualified.getComponent('web')).identifier).to.equal('web_myapp_s2');
      expect(qualified.componentForIdentifier('web_myapp_s2')).to.equal(qualified.getComponent('web'));
      const loose = DeploymentSpec.fromSpec(replicaSpec(), APPS_FOLDER, { replica: null });
      expect(present(loose.getComponent('web')).identifier).to.equal('web_myapp');
    });

    it('carries the replica name on the deployment and each component', () => {
      const deploy = DeploymentSpec.fromSpec(replicaSpec(), APPS_FOLDER, { replica: 's2' });
      expect(deploy.replica).to.equal('s2');
      expect(present(deploy.getComponent('web')).replica).to.equal('s2');

      const loose = DeploymentSpec.fromSpec(replicaSpec(), APPS_FOLDER, { replica: null });
      expect(loose.replica).to.equal(null);
      expect(present(loose.getComponent('web')).replica).to.equal(null);
    });

    it('platformEnv carries the app name, replica, and effective ports', () => {
      const deploy = DeploymentSpec.fromSpec(replicaSpec(), APPS_FOLDER, { replica: 's2' });
      expect(present(deploy.getComponent('web')).platformEnv()).to.deep.equal({
        FLUX_APP_NAME: 'myapp',
        FLUX_REPLICA: 's2',
        FLUX_PORT_game: '35001',
      });

      const loose = DeploymentSpec.fromSpec(replicaSpec(), APPS_FOLDER, { replica: null });
      expect(present(loose.getComponent('web')).platformEnv()).to.deep.equal({
        FLUX_APP_NAME: 'myapp',
        FLUX_PORT_game: '35000',
      });
    });

    it('a legacy component is its own effective view for any replica', () => {
      const v8 = FluxAppSpecV8.deserialize({
        version: 8, name: 'legacy', description: 'l', owner: 'abc',
        instances: 1, contacts: [], geolocation: [], expire: 88000,
        nodes: [], staticip: false,
        compose: [{
          name: 'web', description: 'x', repotag: 'nginx:latest',
          ports: ['31000'], domains: [''], environmentParameters: [],
          commands: [], containerPorts: ['80'], containerData: '/data',
          cpu: 0.5, ram: 300, hdd: 5, repoauth: '',
        }],
      }, { chain: Chain.MAIN });
      const deploy = DeploymentSpec.fromSpec(v8, APPS_FOLDER, { replica: 's1' });
      expect(present(deploy.getComponent('web')).toDockerPortBindings()['80/tcp']).to.deep.equal([{ HostPort: '31000' }]);
    });
  });

  describe('DeploymentComponent — the graceful-shutdown contract', () => {
    /** @param {Record<string, unknown>} compOverrides */
    const shutdownSpec = (compOverrides) => buildSpec({
      web: {
        name: 'web', description: 'x', image: 'nginx:latest', cpu: 0.5, memory: 300, rootFsGb: 2,
        ports: { http: { containerPort: 80, hostPort: 31000 } },
        ...compOverrides,
      },
    });
    /** @param {FluxAppSpecV9} spec */
    const componentOf = (spec) => present(DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null }).getComponent('web'));

    it('a component declaring nothing has no daemon contract and budgets the docker stop window', () => {
      const comp = componentOf(shutdownSpec({}));
      expect(comp.requiresDaemonShutdown()).to.equal(false);
      expect(comp.shutdownBudgetSeconds()).to.equal(10);
      expect(comp.maxDrainTimeoutSeconds()).to.equal(0);
    });

    it('a shutdown config alone declares the contract; the budget is its window', () => {
      const comp = componentOf(shutdownSpec({ shutdown: { gracefulTimeout: 300 } }));
      expect(comp.requiresDaemonShutdown()).to.equal(true);
      expect(comp.shutdownBudgetSeconds()).to.equal(300);
    });

    it('a preStop alone declares the contract; stages are sequential, docker window kept', () => {
      const comp = componentOf(shutdownSpec({
        preStop: { type: 'exec', cmd: ['/bin/drain.sh'], timeout: 60 },
      }));
      expect(comp.requiresDaemonShutdown()).to.equal(true);
      expect(comp.shutdownBudgetSeconds()).to.equal(70);
    });

    it('a port drain alone declares the contract; concurrent drains budget as their max', () => {
      const comp = componentOf(shutdownSpec({
        ports: {
          http: { containerPort: 80, hostPort: 31000 },
          admin: { containerPort: 81, hostPort: 31001 },
        },
        loadBalancing: {
          http: { provider: 'haproxy', mode: 'http', drain: { timeout: 120, waitForConnections: true } },
          admin: { provider: 'haproxy', mode: 'http', drain: { timeout: 180, waitForConnections: true } },
        },
      }));
      expect(comp.requiresDaemonShutdown()).to.equal(true);
      expect(comp.maxDrainTimeoutSeconds()).to.equal(180);
      expect(comp.shutdownBudgetSeconds()).to.equal(190);
    });

    it('every stage stacks: drain, then preStop, then the declared window', () => {
      const comp = componentOf(shutdownSpec({
        shutdown: { gracefulTimeout: 300 },
        preStop: { type: 'exec', cmd: ['/bin/drain.sh'], timeout: 60 },
        loadBalancing: {
          http: { provider: 'haproxy', mode: 'http', drain: { timeout: 120, waitForConnections: true } },
        },
      }));
      expect(comp.shutdownBudgetSeconds()).to.equal(480);
    });
  });

});

describe('resourceTotals agrees with the spec it was built from', () => {
  // Pricing reads cpu/memory/storage off the SPEC, so the declared view and the
  // deployment view must carry the same totals. They can only diverge if a
  // per-replica override gains a resource-bearing field; the allowlist admits
  // ports.*.hostPort and env.* only.

  /** @param {FluxAppSpecV9} spec */
  function totalsBothWays(spec) {
    return {
      fromSpecClass: spec.resourceTotals(),
      fromDeployment: DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null }).resourceTotals(),
    };
  }

  it('agrees on a single-component app', () => {
    const { fromSpecClass, fromDeployment } = totalsBothWays(buildSpec());
    expect(fromDeployment).to.deep.equal(fromSpecClass);
  });

  it('agrees on a multi-component app', () => {
    const spec = buildSpec({
      api: {
        name: 'api',
        image: 'node:20',
        cpu: 1.5,
        memory: 2000,
        rootFsGb: 4,
        persistentStorage: { sizeGb: 20 },
      },
    });
    const { fromSpecClass, fromDeployment } = totalsBothWays(spec);
    expect(fromDeployment).to.deep.equal(fromSpecClass);
    // Guard against both routes returning something empty and "agreeing".
    expect(present(fromSpecClass).cpu).to.be.greaterThan(0);
    expect(present(fromSpecClass).memoryMb).to.be.greaterThan(0);
  });

  it('agrees when a replica override is present, for the declared view', () => {
    // An override exists but changes only a host port, so the declared totals
    // are unmoved. If the allowlist ever admits a resource field, this is the
    // test that should stop being true.
    const base = buildSpec().toCanonical();
    /** @param {Record<string, unknown>} canonical */
    const webOf = ({ components }) => {
      const web = isRecord(components) ? components['web'] : undefined;
      assert(isRecord(web));
      return web;
    };
    // placement is dropped so it derives from the assignment; the canonical
    // form carries a materialised mode:'none' that would contradict it.
    Reflect.deleteProperty(base, 'placement');
    const spec = FluxAppSpecV9.fromSubmission({
      ...base,
      instances: 1,
      assignment: { targetIps: { '1.2.3.4:16127': ['alpha'] } },
      components: {
        web: { ...webOf(base), replicaOverrides: { alpha: { env: { TIER: 'a' } } } },
      },
    }, { chain: Chain.MAIN });
    const { fromSpecClass, fromDeployment } = totalsBothWays(spec);
    expect(fromDeployment).to.deep.equal(fromSpecClass);
  });
});
