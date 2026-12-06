import { assert, expect } from 'chai';
import { AppComponentV9 } from '../../src/component/AppComponentV9.js';
import { AppComponentBase } from '../../src/component/AppComponentBase.js';
import { ComponentPersistentStorage } from '../../src/component/ComponentPersistentStorage.js';
import { FluxAppSpecV9 } from '../../src/spec/FluxAppSpecV9.js';
import { Chain } from '../../src/Chain.js';

/** @typedef {import('../../src/v9Types.js').AppComponentV9Wire} AppComponentV9Wire */

/**
 * A component built as a spec builds one: from its blob with the defaults filled.
 * @param {AppComponentV9Wire} blob
 */
function componentOf(blob) {
  return AppComponentV9.fromBlob(AppComponentV9.withDefaults(structuredClone(blob)));
}

/**
 * @param {Partial<AppComponentV9Wire>} [overrides]
 * @returns {AppComponentV9Wire & {persistentStorage: import('../../src/v9Types.js').PersistentStorageWire}}
 */
function minimalBlob(overrides = {}) {
  return {
    name: 'web',
    description: 'Web server',
    image: 'nginx:latest',
    imageAuth: null,
    cpu: 0.5,
    memory: 300,
    swapGb: 0,
    rootFsGb: 2,
    persistentStorage: {
      sizeGb: 10,
      mounts: { '/usr/share/nginx/html': { source: 'html', destination: '/usr/share/nginx/html', type: 'directory' } },
      crossComponentMounts: {},
      sync: null,
    },
    ports: {
      http: { containerPort: 80, hostPort: 31000, protocol: 'tcp' },
    },
    loadBalancing: null,
    env: {},
    cmd: [],
    entrypoint: [],
    init: true,
    autoUpdate: true,
    restartPolicy: 'always',
    shutdown: null,
    preStop: null,
    livenessProbe: null,
    dependsOn: null,
    ...overrides,
  };
}

/** @param {Partial<AppComponentV9Wire>} [componentOverrides] */
function makeSpec(componentOverrides = {}) {
  return FluxAppSpecV9.fromSubmission({
    version: 9,
    name: 'my-app',
    description: 'Test',
    owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
    instances: 3,
    ttl: 2592000,
    contacts: { email: ['admin@example.com'] },
    components: {
      web: minimalBlob(componentOverrides),
    },
  }, { chain: Chain.MAIN });
}

describe('AppComponentV9', () => {
  // The first fromSubmission in a process compiles the v9 schemas (seconds
  // under load). Paid here, once, so no test's 2s budget includes it; the
  // hook's budget is sized for a compile.
  before(function compileSchemasOnce() {
    this.timeout(30000);
    makeSpec();
  });

  describe('construction', () => {
    it('creates from blob', () => {
      const comp = componentOf(minimalBlob());
      assert.instanceOf(comp, AppComponentV9);
      assert.instanceOf(comp, AppComponentBase);
    });
  });

  // A container's docker name is built from the app's minted identity, which does not
  // exist when a spec is written — so these are the only names an author can address
  // another app by. Dots keep every part its own DNS label.
  describe('network naming', () => {
    it('answers to the short and qualified names on its own network', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.networkAliases('myapp')).to.deep.equal(['web', 'web.myapp']);
    });

    it('adds the replica forms when the placement names one', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.networkAliases('myapp', 's1')).to.deep.equal([
        'web', 's1.web', 'web.myapp', 's1.web.myapp',
      ]);
    });

    it('answers ONLY to app-qualified names on another app network', () => {
      const comp = componentOf(minimalBlob());
      // the bare component name is withheld: two linked apps both having a `web`
      // would otherwise make each other's short name ambiguous
      expect(comp.qualifiedNetworkAliases('myapp')).to.deep.equal(['web.myapp']);
      expect(comp.qualifiedNetworkAliases('myapp', 's1')).to.deep.equal([
        'web.myapp', 's1.web.myapp',
      ]);
    });

    it('names itself undotted - a dot in a hostname is a domain split to docker', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.containerHostname()).to.equal('web');
      expect(comp.containerHostname('s1')).to.equal('s1_web');
    });

    it('every label stays inside the DNS limit at the schema maxima', () => {
      const longest = 'a'.repeat(63);
      const comp = componentOf(minimalBlob({ name: longest }));
      const names = comp.networkAliases(longest, 'r'.repeat(16));
      for (const name of names) {
        for (const label of name.split('.')) expect(label.length).to.be.at.most(63);
        expect(name.length).to.be.at.most(253);
      }
    });
  });

  describe('getters', () => {
    it('exposes identity fields', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.name).to.equal('web');
      expect(comp.description).to.equal('Web server');
    });

    it('exposes image fields', () => {
      const comp = componentOf(minimalBlob({ imageAuth: 'secret' }));
      expect(comp.image).to.equal('nginx:latest');
      expect(comp.imageAuth).to.equal('secret');
    });

    it('exposes resource fields', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.cpu).to.equal(0.5);
      expect(comp.memory).to.equal(300);
    });

    it('swapGb defaults to 0 (no swap)', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.swapGb).to.equal(0);
    });

    it('exposes ports', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.ports).to.have.property('http');
      expect(comp.ports['http']?.containerPort).to.equal(80);
    });

    it('exposes lifecycle defaults', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.init).to.equal(true);
      expect(comp.autoUpdate).to.equal(true);
      expect(comp.restartPolicy).to.equal('always');
      expect(comp.cmd).to.deep.equal([]);
      expect(comp.entrypoint).to.deep.equal([]);
      expect(comp.env).to.deep.equal({});
      expect(comp.dependsOn).to.be.null;
    });

    it('exposes shutdown as null by default', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.shutdown).to.be.null;
    });

    it('exposes preStop as null by default', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.preStop).to.be.null;
    });

    it('preserves a populated preStop hook', () => {
      const comp = componentOf(minimalBlob({
        preStop: { type: 'exec', cmd: ['/bin/sh', '-c', 'flush-cache'], timeout: 30 },
      }));
      expect(comp.preStop?.toCanonical()).to.deep.equal({
        type: 'exec',
        cmd: ['/bin/sh', '-c', 'flush-cache'],
        timeout: 30,
      });
    });

    it('exposes livenessProbe as null when not set', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.livenessProbe).to.be.null;
    });
  });

  describe('restartPolicy', () => {
    it('defaults to always when omitted from a submission', () => {
      const spec = makeSpec();
      expect(spec.getComponent('web')?.restartPolicy).to.equal('always');
    });

    it('preserves an explicit non-default value', () => {
      const spec = makeSpec({ restartPolicy: 'onFailure' });
      expect(spec.getComponent('web')?.restartPolicy).to.equal('onFailure');
    });

    it('is omitted from the sparse form when default', () => {
      const spec = makeSpec();
      expect(spec.serialize().components['web']).to.not.have.property('restartPolicy');
    });

    it('round-trips a non-default value through the sparse form', () => {
      const spec = makeSpec({ restartPolicy: 'never' });
      const sparse = spec.serialize();
      expect(sparse.components['web']?.restartPolicy).to.equal('never');
      const again = FluxAppSpecV9.fromSubmission(sparse, { chain: Chain.MAIN });
      expect(again.getComponent('web')?.restartPolicy).to.equal('never');
      expect(again.contentHash()).to.equal(spec.contentHash());
    });

    it('appears in the canonical form even when defaulted', () => {
      const spec = makeSpec();
      expect(spec.toCanonical().components['web']?.restartPolicy).to.equal('always');
    });
  });

  describe('renamedFrom', () => {
    it('defaults to null when omitted from a submission', () => {
      expect(makeSpec().getComponent('web')?.renamedFrom).to.equal(null);
    });

    it('carries the v9 name it continues', () => {
      expect(makeSpec({ renamedFrom: 'frontend' }).getComponent('web')?.renamedFrom).to.equal('frontend');
    });

    it('carries a legacy name, capitals and all', () => {
      expect(makeSpec({ renamedFrom: 'LegacyApp' }).getComponent('web')?.renamedFrom).to.equal('LegacyApp');
    });

    /** @type {[string, string][]} */
    const refusedNames = [
      ['empty', ''],
      ['capitals and a hyphen, neither a v9 nor a legacy name', 'Front-end'],
      ['an underscore', 'front_end'],
      ['a leading hyphen', '-web'],
      ['longer than any component name', 'a'.repeat(64)],
    ];
    for (const [why, value] of refusedNames) {
      it(`refuses a name that is ${why}`, () => {
        expect(() => makeSpec({ renamedFrom: value })).to.throw(/components\.web\.renamedFrom: /);
      });
    }

    it('is omitted from the sparse form when null', () => {
      expect(makeSpec().serialize().components['web']).to.not.have.property('renamedFrom');
    });

    it('round-trips through the sparse form', () => {
      const spec = makeSpec({ renamedFrom: 'LegacyApp' });
      const sparse = spec.serialize();
      expect(sparse.components['web']?.renamedFrom).to.equal('LegacyApp');
      const again = FluxAppSpecV9.fromSubmission(sparse, { chain: Chain.MAIN });
      expect(again.getComponent('web')?.renamedFrom).to.equal('LegacyApp');
      expect(again.contentHash()).to.equal(spec.contentHash());
    });

    it('appears in the canonical form, null when defaulted, and round-trips through it', () => {
      expect(makeSpec().toCanonical().components['web']?.renamedFrom).to.equal(null);
      const spec = makeSpec({ renamedFrom: 'frontend' });
      const again = FluxAppSpecV9.fromCanonical(spec.toCanonical(), { chain: Chain.MAIN });
      expect(again.getComponent('web')?.renamedFrom).to.equal('frontend');
      expect(again.contentHash()).to.equal(spec.contentHash());
    });

    it('is part of what the content hash covers', () => {
      expect(makeSpec({ renamedFrom: 'frontend' }).contentHash()).to.not.equal(makeSpec().contentHash());
    });
  });

  describe('rootFsGb', () => {
    // A submission that never mentions the container root filesystem still
    // gets a budget, so the per-app disk cap has a number to add up.
    /** @param {Partial<AppComponentV9Wire>} [overrides] */
    function withoutRootFs(overrides = {}) {
      const { rootFsGb, ...rest } = minimalBlob(overrides);
      return rest;
    }

    it('defaults to 5 when omitted from a submission', () => {
      const spec = FluxAppSpecV9.fromSubmission({
        version: 9,
        name: 'my-app',
        description: 'Test',
        owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
        instances: 3,
        ttl: 2592000,
        contacts: { email: ['admin@example.com'] },
        components: { web: withoutRootFs() },
      }, { chain: Chain.MAIN });
      expect(spec.getComponent('web')?.rootFsGb).to.equal(5);
    });

    it('preserves an explicit value', () => {
      const spec = makeSpec({ rootFsGb: 12 });
      expect(spec.getComponent('web')?.rootFsGb).to.equal(12);
    });

    it('appears in the canonical form even when defaulted', () => {
      const comp = componentOf(
        AppComponentV9.withDefaults(withoutRootFs()),
      );
      expect(comp.toCanonical().rootFsGb).to.equal(5);
    });

    // The per-app disk cap sums reservableHostDiskGb across components, and a
    // NaN in that sum clears every limit silently.
    it('leaves the per-app disk total a real number when omitted', () => {
      const spec = FluxAppSpecV9.fromSubmission({
        version: 9,
        name: 'my-app',
        description: 'Test',
        owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
        instances: 3,
        ttl: 2592000,
        contacts: { email: ['admin@example.com'] },
        components: { web: withoutRootFs() },
      }, { chain: Chain.MAIN });
      // 10 persistent + 5 default rootFs + 0 swap
      expect(spec.getComponent('web')?.reservableHostDiskGb()).to.equal(15);
    });
  });

  describe('persistentStorage', () => {
    it('returns ComponentPersistentStorage instance', () => {
      const comp = componentOf(minimalBlob());
      assert.instanceOf(comp.persistentStorage, ComponentPersistentStorage);
    });

    it('exposes storage fields', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.persistentStorage.sizeGb).to.equal(10);
      expect(comp.rootFsGb).to.equal(2);
      expect(Object.keys(comp.persistentStorage.mounts)).to.have.lengthOf(1);
    });

    it('hasSyncthing returns false when sync not set', () => {
      const comp = componentOf(minimalBlob());
      // sync is undefined when not in the blob (fromBlob doesn't fill defaults)
      // hasSyncthing handles null/undefined gracefully
      expect(comp.persistentStorage.hasSyncthing()).to.equal(false);
    });

    it('allows null sync (persistent storage with no replication)', () => {
      const comp = componentOf(minimalBlob({
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 10,
          mounts: { '/data': { source: 'data', destination: '/data', type: 'directory' } },
          crossComponentMounts: {},
          sync: null,
        },
      }));
      expect(comp.persistentStorage.sync).to.be.null;
      expect(comp.persistentStorage.hasSyncthing()).to.equal(false);
      // Round-trips back to null sync
      const canonical = comp.toCanonical();
      expect(canonical.persistentStorage.sync).to.be.null;
    });

    it('hasSyncthing returns true when sync mode set', () => {
      const comp = componentOf(minimalBlob({
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 10,
          mounts: { '/data': { source: 'data', destination: '/data' } },
          sync: { mode: 'activeStandby', exclude: [] },
        },
      }));
      expect(comp.persistentStorage.hasSyncthing()).to.be.true;
    });

    it('hasActiveStandbySyncthing on persistentStorage detects activeStandby', () => {
      const comp = componentOf(minimalBlob({
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 10,
          mounts: { '/data': { source: 'data', destination: '/data' } },
          sync: { mode: 'activeStandby', exclude: [] },
        },
      }));
      expect(comp.persistentStorage.hasActiveStandbySyncthing()).to.be.true;
    });

    it('hasActiveStandbySyncthing on persistentStorage returns false for other modes', () => {
      const comp = componentOf(minimalBlob({
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 10,
          mounts: { '/data': { source: 'data', destination: '/data' } },
          sync: { mode: 'syncFirst', exclude: [] },
        },
      }));
      expect(comp.persistentStorage.hasActiveStandbySyncthing()).to.be.false;
    });

    it('requiresSyncBeforeStart is true only for syncFirst mode', () => {
      /** @param {{mode: 'activeStandby' | 'syncFirst' | 'sync', exclude?: string[]} | null} sync */
      const build = (sync) => componentOf(minimalBlob({
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 10,
          mounts: { '/data': { source: 'data', destination: '/data' } },
          sync,
        },
      }));
      const syncFirst = build({ mode: 'syncFirst', exclude: [] });
      expect(syncFirst.requiresSyncBeforeStart()).to.be.true;
      expect(syncFirst.persistentStorage.requiresSyncBeforeStart()).to.be.true;

      expect(build({ mode: 'activeStandby', exclude: [] }).requiresSyncBeforeStart()).to.be.false;
      expect(build({ mode: 'sync', exclude: [] }).requiresSyncBeforeStart()).to.be.false;
      expect(build(null).requiresSyncBeforeStart()).to.be.false;
    });

    it('component-level hasSyncthing delegates through persistentStorage', () => {
      const active = componentOf(minimalBlob({
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 10,
          mounts: { '/data': { source: 'data', destination: '/data' } },
          sync: { mode: 'sync', exclude: [] },
        },
      }));
      expect(active.hasSyncthing()).to.be.true;

      const none = componentOf(minimalBlob({
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 10,
          mounts: { '/data': { source: 'data', destination: '/data' } },
          sync: null,
        },
      }));
      expect(none.hasSyncthing()).to.be.false;
    });

    it('component-level hasActiveStandbySyncthing detects activeStandby', () => {
      const active = componentOf(minimalBlob({
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 10,
          mounts: { '/data': { source: 'data', destination: '/data' } },
          sync: { mode: 'activeStandby', exclude: [] },
        },
      }));
      expect(active.hasActiveStandbySyncthing()).to.be.true;

      const syncFirst = componentOf(minimalBlob({
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 10,
          mounts: { '/data': { source: 'data', destination: '/data' } },
          sync: { mode: 'syncFirst', exclude: [] },
        },
      }));
      expect(syncFirst.hasActiveStandbySyncthing()).to.be.false;
    });

    it('getMountBySource finds a mount', () => {
      const comp = componentOf(minimalBlob());
      const mount = comp.persistentStorage.getMountBySource('html');
      expect(mount).to.have.property('destination', '/usr/share/nginx/html');
    });

    it('getMountBySource returns undefined for missing mount', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.persistentStorage.getMountBySource('nope')).to.be.undefined;
    });

    it('getMountsWithContentRef returns only mounts with contentRef', () => {
      const blob = minimalBlob();
      blob.persistentStorage.mounts = {
        '/data': { source: 'data', destination: '/data', type: 'directory', contentRef: null },
        '/etc/app.yaml': { source: 'config.yaml', destination: '/etc/app.yaml', type: 'file',
          contentRef: { hash: 'sha256:' + 'b'.repeat(64) } },
      };
      const comp = componentOf(blob);
      const refs = comp.persistentStorage.getMountsWithContentRef();
      expect(refs).to.have.length(1);
      expect(refs[0]?.source).to.equal('config.yaml');
    });

    it('getMountsWithContentRef returns empty when no contentRefs', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.persistentStorage.getMountsWithContentRef()).to.have.length(0);
    });

    it('getMountsWithContentSlot returns only mounts with a contentSlot', () => {
      const blob = minimalBlob();
      blob.persistentStorage.mounts = {
        '/data': { source: 'data', destination: '/data', type: 'directory' },
        '/etc/app.conf': { source: 'app.conf', destination: '/etc/app.conf', type: 'file', contentSlot: 'app-config' },
      };
      const comp = componentOf(blob);
      const slots = comp.persistentStorage.getMountsWithContentSlot();
      expect(slots).to.have.length(1);
      expect(slots[0]?.source).to.equal('app.conf');
    });

    it('getMountsWithContentSlot returns empty when no contentSlots', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.persistentStorage.getMountsWithContentSlot()).to.have.length(0);
    });
  });

  describe('port helpers', () => {
    it('getPort returns port config by name', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.getPort('http')).to.have.property('containerPort', 80);
    });

    it('getPort returns undefined for missing port', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.getPort('grpc')).to.be.undefined;
    });

    it('portNames returns array of port names', () => {
      const comp = componentOf(minimalBlob({
        ports: {
          http: { containerPort: 80, hostPort: 31000, protocol: 'tcp' },
          grpc: { containerPort: 9090, hostPort: 31001, protocol: 'tcp' },
        },
      }));
      expect(comp.portNames()).to.have.members(['http', 'grpc']);
    });

    it('portEntries returns [name, config] pairs', () => {
      const comp = componentOf(minimalBlob());
      const entries = comp.portEntries();
      expect(entries).to.have.lengthOf(1);
      expect(entries[0]?.[0]).to.equal('http');
      expect(entries[0]?.[1].containerPort).to.equal(80);
    });

    it('portCount returns number of ports', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.portCount()).to.equal(1);
    });

    it('portCount returns 0 when no ports', () => {
      const comp = componentOf(minimalBlob({ ports: {} }));
      expect(comp.portCount()).to.equal(0);
    });
  });

  describe('env helpers', () => {
    it('getEnv returns value by name', () => {
      const comp = componentOf(minimalBlob({ env: { FOO: 'bar' } }));
      expect(comp.getEnv('FOO')).to.equal('bar');
    });

    it('getEnv returns undefined for missing var', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.getEnv('MISSING')).to.be.undefined;
    });

    it('envNames returns array of variable names', () => {
      const comp = componentOf(minimalBlob({ env: { A: '1', B: '2' } }));
      expect(comp.envNames()).to.have.members(['A', 'B']);
    });

    it('envEntries returns [name, value] pairs', () => {
      const comp = componentOf(minimalBlob({ env: { KEY: 'val' } }));
      const entries = comp.envEntries();
      expect(entries).to.deep.equal([['KEY', 'val']]);
    });

    it('envCount returns 0 for empty env', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.envCount()).to.equal(0);
    });
  });

  describe('dependsOn helpers', () => {
    it('getDependency returns dependency config', () => {
      const comp = componentOf(minimalBlob({
        dependsOn: { db: { condition: 'healthy' } },
      }));
      expect(comp.getDependency('db')?.toCanonical()).to.deep.equal({ condition: 'healthy' });
    });

    it('getDependency returns undefined when no dependencies', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.getDependency('db')).to.be.undefined;
    });

    it('dependencyNames returns component names', () => {
      const comp = componentOf(minimalBlob({
        dependsOn: { db: { condition: 'healthy' }, cache: { condition: 'started' } },
      }));
      expect(comp.dependencyNames()).to.have.members(['db', 'cache']);
    });

    it('dependencyNames returns empty array when null', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.dependencyNames()).to.deep.equal([]);
    });

    it('dependencyEntries returns [name, config] pairs', () => {
      const comp = componentOf(minimalBlob({
        dependsOn: { db: { condition: 'healthy' } },
      }));
      const entries = comp.dependencyEntries();
      expect(entries).to.have.lengthOf(1);
      const [first] = entries;
      assert.exists(first);
      expect([first[0], first[1].toCanonical()]).to.deep.equal(['db', { condition: 'healthy' }]);
    });
  });

  describe('loadBalancing helpers', () => {
    it('hasLoadBalancing returns false when null', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.hasLoadBalancing()).to.be.false;
    });

    it('hasLoadBalancing returns true when set', () => {
      const comp = componentOf(minimalBlob({
        loadBalancing: { http: { provider: 'haproxy', mode: 'http' } },
      }));
      expect(comp.hasLoadBalancing()).to.be.true;
    });

    it('getLoadBalancer returns provider by port name', () => {
      const comp = componentOf(minimalBlob({
        loadBalancing: { http: { provider: 'haproxy', mode: 'http' } },
      }));
      const lb = comp.getLoadBalancer('http');
      assert.exists(lb);
    });

    it('getLoadBalancer returns undefined for missing port', () => {
      const comp = componentOf(minimalBlob({
        loadBalancing: { http: { provider: 'haproxy', mode: 'http' } },
      }));
      expect(comp.getLoadBalancer('grpc')).to.be.undefined;
    });

    it('getLoadBalancer returns undefined when no LB', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.getLoadBalancer('http')).to.be.undefined;
    });

    it('loadBalancingEntries returns [portName, provider] pairs', () => {
      const comp = componentOf(minimalBlob({
        loadBalancing: { http: { provider: 'haproxy', mode: 'http' } },
      }));
      const entries = comp.loadBalancingEntries();
      expect(entries).to.have.lengthOf(1);
      expect(entries[0]?.[0]).to.equal('http');
    });

    it('loadBalancingEntries returns empty when null', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.loadBalancingEntries()).to.deep.equal([]);
    });
  });

  describe('persistentStorage mount helpers', () => {
    it('getMountByDestination finds a mount', () => {
      const comp = componentOf(minimalBlob());
      const mount = comp.persistentStorage.getMountByDestination('/usr/share/nginx/html');
      expect(mount).to.have.property('source', 'html');
    });

    it('getMountByDestination returns undefined for missing path', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.persistentStorage.getMountByDestination('/nope')).to.be.undefined;
    });

    it('mountCount returns number of mounts', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.persistentStorage.mountCount()).to.equal(1);
    });

    it('mountDestinations returns array of container paths', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.persistentStorage.mountDestinations()).to.deep.equal(['/usr/share/nginx/html']);
    });

    it('hasMounts returns true when mounts exist', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.persistentStorage.hasMounts()).to.be.true;
    });

    it('hasMounts returns false when no mounts', () => {
      const comp = componentOf(minimalBlob({
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 10, mounts: {}, crossComponentMounts: {}, sync: null,
        },
      }));
      expect(comp.persistentStorage.hasMounts()).to.be.false;
    });
  });

  describe('persistentStorage cross-mount helpers', () => {
    function blobWithCrossMounts() {
      return minimalBlob({
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 10,
          mounts: { '/data': { source: 'data', destination: '/data', type: 'directory' } },
          crossComponentMounts: {
            '/dbdata': { sourceComponent: 'db', source: 'pgdata', destination: '/dbdata' },
            '/cache': { sourceComponent: 'cache', source: 'redis', destination: '/cache' },
          },
          sync: null,
        },
      });
    }

    it('getCrossMount finds by destination', () => {
      const comp = componentOf(blobWithCrossMounts());
      const xm = comp.persistentStorage.getCrossMount('/dbdata');
      expect(xm).to.have.property('sourceComponent', 'db');
    });

    it('getCrossMount returns undefined for missing destination', () => {
      const comp = componentOf(blobWithCrossMounts());
      expect(comp.persistentStorage.getCrossMount('/nope')).to.be.undefined;
    });

    it('crossMountCount returns number of cross mounts', () => {
      const comp = componentOf(blobWithCrossMounts());
      expect(comp.persistentStorage.crossMountCount()).to.equal(2);
    });

    it('hasCrossMounts returns true when cross mounts exist', () => {
      const comp = componentOf(blobWithCrossMounts());
      expect(comp.persistentStorage.hasCrossMounts()).to.be.true;
    });

    it('hasCrossMounts returns false when empty', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.persistentStorage.hasCrossMounts()).to.be.false;
    });

    it('referencedComponents returns unique source component names', () => {
      const comp = componentOf(blobWithCrossMounts());
      expect(comp.persistentStorage.referencedComponents()).to.have.members(['db', 'cache']);
    });

    it('referencedComponents returns empty when no cross mounts', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.persistentStorage.referencedComponents()).to.deep.equal([]);
    });
  });

  describe('reservableHostDiskGb', () => {
    it('sums sizeGb + rootFsGb + swapGb', () => {
      const comp = componentOf(minimalBlob({
        swapGb: 4,
      }));
      // 10 + 2 + 4 = 16
      expect(comp.reservableHostDiskGb()).to.equal(16);
    });

    it('works without swap', () => {
      const comp = componentOf(minimalBlob());
      // 10 + 2 + 0 = 12
      expect(comp.reservableHostDiskGb()).to.equal(12);
    });

    // fromBlob is reachable without withDefaults — effectiveForReplica builds
    // one from a merge, decrypted blobs arrive as plain objects. Every missing
    // term must read as 0: a NaN total compares false against the disk cap, so
    // the check it feeds would pass by doing nothing.
    it('reads a missing term as zero rather than NaN', () => {
      const comp = AppComponentV9.fromBlob({
        name: 'web', image: 'nginx:latest', cpu: 0.5, memory: 300,
      });
      expect(comp.reservableHostDiskGb()).to.equal(0);
    });

    it('reads a persistentStorage with no sizeGb as zero storage', () => {
      const comp = componentOf({
        name: 'web', image: 'nginx:latest', cpu: 0.5, memory: 300,
        rootFsGb: 2, swapGb: 1, persistentStorage: { mounts: {} },
      });
      expect(comp.reservableHostDiskGb()).to.equal(3);
    });
  });

  describe('imageFitsRootFs', () => {
    it('charges the image against rootFsGb (v9 budgets image + writable)', () => {
      const comp = componentOf(minimalBlob()); // rootFsGb 2
      expect(comp.rootFsIncludesImage).to.equal(true);
      expect(comp.imageFitsRootFs(1e9)).to.equal(true);
      expect(comp.imageFitsRootFs(2e9)).to.equal(true); // exactly fills the budget
      expect(comp.imageFitsRootFs(2.5e9)).to.equal(false);
    });

    it('treats an unmeasured image (0 bytes) as fitting', () => {
      const comp = componentOf(minimalBlob());
      expect(comp.imageFitsRootFs(0)).to.equal(true);
    });
  });

  describe('effectiveForReplica', () => {
    it('applies an override\'s hostPort and env over the component', () => {
      const comp = componentOf(minimalBlob({
        env: { A: '1', B: '1' },
        replicaOverrides: { r1: { ports: { http: { hostPort: 31001 } }, env: { B: '2', C: '3' } } },
      }));
      const effective = comp.effectiveForReplica('r1');
      expect(effective.ports['http']?.toCanonical()).to.deep.equal({ containerPort: 80, hostPort: 31001, protocol: 'tcp' });
      expect(effective.env).to.deep.equal({ A: '1', B: '2', C: '3' });
      expect(effective.replicaOverrides).to.deep.equal({});
    });

    it('refuses an override naming a port the component does not declare', () => {
      for (const portName of ['ghost', 'constructor']) {
        const comp = componentOf(minimalBlob({ replicaOverrides: { r1: { ports: { [portName]: { hostPort: 31001 } } } } }));
        expect(() => comp.effectiveForReplica('r1'), portName)
          .to.throw(TypeError, `replica "r1" overrides port "${portName}", which the component does not declare`);
      }
    });
  });

  describe('toCanonical', () => {
    it('returns a plain object', () => {
      const comp = componentOf(minimalBlob());
      const canonical = comp.toCanonical();
      expect(canonical).to.be.an('object');
      expect(canonical.name).to.equal('web');
      expect(canonical.image).to.equal('nginx:latest');
    });

    it('includes all fields with zero/empty or null for unset', () => {
      const comp = componentOf(minimalBlob());
      const canonical = comp.toCanonical();
      // null-based (compound structures with no natural zero)
      expect(canonical).to.have.property('imageAuth', null);
      expect(canonical).to.have.property('loadBalancing', null);
      expect(canonical).to.have.property('dependsOn', null);
      expect(canonical).to.have.property('shutdown', null);
      expect(canonical).to.have.property('preStop', null);
      expect(canonical).to.have.property('livenessProbe', null);
      // zero/empty-based (types with natural zero)
      expect(canonical.env).to.deep.equal({});
      expect(canonical.cmd).to.deep.equal([]);
      expect(canonical.entrypoint).to.deep.equal([]);
      expect(canonical.swapGb).to.equal(0);
    });

    it('includes non-default fields', () => {
      const comp = componentOf(minimalBlob({
        env: { FOO: 'bar' },
        cmd: ['serve'],
        loadBalancing: { http: { provider: 'haproxy', mode: 'http' } },
      }));
      const canonical = comp.toCanonical();
      expect(canonical.env).to.deep.equal({ FOO: 'bar' });
      expect(canonical.cmd).to.deep.equal(['serve']);
      expect(canonical.loadBalancing).to.have.property('http');
    });
  });

  describe('integration with FluxAppSpecV9', () => {
    it('spec.components returns AppComponentV9 instances', () => {
      const spec = makeSpec();
      const web = spec.getComponent('web');
      assert.instanceOf(web, AppComponentV9);
      expect(web?.name).to.equal('web');
      expect(web?.cpu).to.equal(0.5);
    });

    it('spec serialization round-trips through component classes', () => {
      const spec = makeSpec({ env: { KEY: 'val' } });
      const json = spec.signingPayload();
      const parsed = JSON.parse(json);
      expect(parsed.components.web.env).to.deep.equal({ KEY: 'val' });
    });

    it('contentHash is stable with component classes', () => {
      const a = makeSpec();
      const b = makeSpec();
      expect(a.contentHash()).to.equal(b.contentHash());
    });
  });
});
