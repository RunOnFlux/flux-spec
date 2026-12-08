import { expect } from 'chai';
import { UpdatePolicy } from '../src/UpdatePolicy.js';
import { RenewalVerdict } from '../src/RenewalVerdict.js';
import { FluxAppSpecV9 } from '../src/spec/FluxAppSpecV9.js';
import { Chain } from '../src/Chain.js';

/** @typedef {import('../src/spec/FluxAppSpecBase.js').FluxAppSpecBase} FluxAppSpecBase */

// ── Helpers ──────────────────────────────────────────────────────────────

/** @param {Partial<import('../src/v9Types.js').V9Submission>} [overrides] */
function makeSpec(overrides = {}) {
  const base = {
    version: 9,
    name: 'my-app',
    description: 'Test app',
    owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
    instances: 3,
    ttl: 2592000,
    contacts: { email: ['admin@example.com'] },
    components: {
      web: {
        name: 'web',
        description: 'Web server',
        image: 'nginx:latest',
        cpu: 0.5,
        memory: 300,
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 10,
          mounts: { '/usr/share/nginx/html': { source: 'html', destination: '/usr/share/nginx/html' } },
        },
        ports: {
          http: { containerPort: 80, hostPort: 31000 },
        },
      },
    },
  };
  return FluxAppSpecV9.fromSubmission({ ...base, ...overrides }, { chain: Chain.MAIN });
}

/** @param {Partial<import('../src/v9Types.js').AppComponentV9Wire>} componentOverrides */
function makeSpecWithComponent(componentOverrides) {
  const base = {
    version: 9,
    name: 'my-app',
    description: 'Test app',
    owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
    instances: 3,
    ttl: 2592000,
    contacts: { email: ['admin@example.com'] },
    components: {
      web: {
        name: 'web',
        description: 'Web server',
        image: 'nginx:latest',
        cpu: 0.5,
        memory: 300,
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 10,
          mounts: { '/usr/share/nginx/html': { source: 'html', destination: '/usr/share/nginx/html' } },
        },
        ports: {
          http: { containerPort: 80, hostPort: 31000 },
        },
        ...componentOverrides,
      },
    },
  };
  return FluxAppSpecV9.fromSubmission(base, { chain: Chain.MAIN });
}

// ── Tests ─────────────────────────────────────────────────────────────────

describe('UpdatePolicy', () => {
  describe('isCancellation', () => {
    it('returns true for ttl === 0', () => {
      const spec = makeSpec({ ttl: 0 });
      expect(UpdatePolicy.isCancellation(spec)).to.be.true;
    });

    it('returns false for ttl > 0', () => {
      const spec = makeSpec({ ttl: 86400 });
      expect(UpdatePolicy.isCancellation(spec)).to.be.false;
    });
  });

  describe('isVersionOnlyUpgrade', () => {
    it('returns true for identical v9 specs (different version is not required)', () => {
      const a = makeSpec();
      const b = makeSpec();
      // Same version — still "version only" since nothing else changed
      expect(UpdatePolicy.isVersionOnlyUpgrade(a, b)).to.be.true;
    });

    it('returns true when only ttl differs (ttl is ignored)', () => {
      const a = makeSpec({ ttl: 2592000 });
      const b = makeSpec({ ttl: 86400 });
      expect(UpdatePolicy.isVersionOnlyUpgrade(a, b)).to.be.true;
    });

    it('returns false when cpu differs', () => {
      const old = makeSpec();
      const updated = makeSpec({
        components: {
          web: {
            name: 'web',
            description: 'Web server',
            image: 'nginx:latest',
            cpu: 1.0,
            memory: 300,
            rootFsGb: 2,
            persistentStorage: {
              sizeGb: 10,
              mounts: { '/usr/share/nginx/html': { source: 'html', destination: '/usr/share/nginx/html' } },
            },
            ports: { http: { containerPort: 80, hostPort: 31000 } },
          },
        },
      });
      expect(UpdatePolicy.isVersionOnlyUpgrade(old, updated)).to.be.false;
    });

    it('returns false when a port differs', () => {
      /** @param {import('../src/v9Types.js').PortWire} port */
      const withPort = (port) => makeSpec({
        components: {
          web: {
            name: 'web',
            description: 'Web server',
            image: 'nginx:latest',
            cpu: 0.5,
            memory: 300,
            rootFsGb: 2,
            persistentStorage: {
              sizeGb: 10,
              mounts: { '/usr/share/nginx/html': { source: 'html', destination: '/usr/share/nginx/html' } },
            },
            ports: { http: port },
          },
        },
      });
      const base = withPort({ containerPort: 80, hostPort: 31000 });
      expect(UpdatePolicy.isVersionOnlyUpgrade(base, withPort({ containerPort: 80, hostPort: 31000 }))).to.be.true;
      expect(UpdatePolicy.isVersionOnlyUpgrade(base, withPort({ containerPort: 80, hostPort: 31001 }))).to.be.false;
      expect(UpdatePolicy.isVersionOnlyUpgrade(base, withPort({ containerPort: 80, hostPort: 31000, protocol: 'udp' }))).to.be.false;
    });

    it('returns false when instances differ', () => {
      const a = makeSpec({ instances: 3 });
      const b = makeSpec({ instances: 5 });
      expect(UpdatePolicy.isVersionOnlyUpgrade(a, b)).to.be.false;
    });

    // A version-only upgrade is a free update, so every field that costs
    // storage has to count towards the comparison. rootFsGb and swapGb are
    // top-level on the component, not under persistentStorage.
    it('returns false when rootFsGb grows', () => {
      /** @param {number} gb */
      const withRootFs = (gb) => makeSpec({
        components: {
          web: {
            name: 'web',
            description: 'Web server',
            image: 'nginx:latest',
            cpu: 0.5,
            memory: 300,
            rootFsGb: gb,
            persistentStorage: {
              sizeGb: 10,
              mounts: { '/usr/share/nginx/html': { source: 'html', destination: '/usr/share/nginx/html' } },
            },
            ports: { http: { containerPort: 80, hostPort: 31000 } },
          },
        },
      });
      expect(UpdatePolicy.isVersionOnlyUpgrade(withRootFs(2), withRootFs(55))).to.be.false;
    });

    it('returns false when swapGb grows', () => {
      /** @param {number} gb */
      const withSwap = (gb) => makeSpec({
        components: {
          web: {
            name: 'web',
            description: 'Web server',
            image: 'nginx:latest',
            cpu: 0.5,
            memory: 300,
            rootFsGb: 2,
            swapGb: gb,
            persistentStorage: {
              sizeGb: 10,
              mounts: { '/usr/share/nginx/html': { source: 'html', destination: '/usr/share/nginx/html' } },
            },
            ports: { http: { containerPort: 80, hostPort: 31000 } },
          },
        },
      });
      expect(UpdatePolicy.isVersionOnlyUpgrade(withSwap(0), withSwap(48))).to.be.false;
    });

    it('returns false when component count differs', () => {
      const a = makeSpec();
      const b = makeSpec({
        components: {
          web: {
            name: 'web',
            description: 'Web server',
            image: 'nginx:latest',
            cpu: 0.5,
            memory: 300,
            rootFsGb: 2,
            persistentStorage: {
              sizeGb: 10,
              mounts: { '/usr/share/nginx/html': { source: 'html', destination: '/usr/share/nginx/html' } },
            },
            ports: { http: { containerPort: 80, hostPort: 31000 } },
          },
          db: {
            name: 'db',
            description: 'Database',
            image: 'postgres:latest',
            cpu: 0.5,
            memory: 300,
            rootFsGb: 2,
            persistentStorage: {
              sizeGb: 10,
              mounts: { '/var/lib/postgresql': { source: 'data', destination: '/var/lib/postgresql' } },
            },
          },
        },
      });
      expect(UpdatePolicy.isVersionOnlyUpgrade(a, b)).to.be.false;
    });

    it('returns false when image differs', () => {
      const a = makeSpec();
      const b = makeSpec({
        components: {
          web: {
            name: 'web',
            description: 'Web server',
            image: 'nginx:1.25',
            cpu: 0.5,
            memory: 300,
            rootFsGb: 2,
            persistentStorage: {
              sizeGb: 10,
              mounts: { '/usr/share/nginx/html': { source: 'html', destination: '/usr/share/nginx/html' } },
            },
            ports: { http: { containerPort: 80, hostPort: 31000 } },
          },
        },
      });
      expect(UpdatePolicy.isVersionOnlyUpgrade(a, b)).to.be.false;
    });

    it('returns false when placement differs', () => {
      const a = makeSpec({ placement: { staticIp: false } });
      const b = makeSpec({ placement: { staticIp: true } });
      expect(UpdatePolicy.isVersionOnlyUpgrade(a, b)).to.be.false;
    });

    it('returns false when owner differs', () => {
      const a = makeSpec({ owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm' });
      const b = makeSpec({ owner: '196GJWyLxzAw3MirTT7Bqs2iGpUQio29GH' });
      expect(UpdatePolicy.isVersionOnlyUpgrade(a, b)).to.be.false;
    });

    it('returns false when total storage differs', () => {
      const a = makeSpec();
      const b = makeSpec({
        components: {
          web: {
            name: 'web',
            description: 'Web server',
            image: 'nginx:latest',
            cpu: 0.5,
            memory: 300,
            rootFsGb: 2,
            persistentStorage: {
              sizeGb: 20,
              mounts: { '/usr/share/nginx/html': { source: 'html', destination: '/usr/share/nginx/html' } },
            },
            ports: { http: { containerPort: 80, hostPort: 31000 } },
          },
        },
      });
      expect(UpdatePolicy.isVersionOnlyUpgrade(a, b)).to.be.false;
    });
  });

  describe('assertCompatible', () => {
    /**
     * A legacy spec reduced to the members assertCompatible reads: a double, so
     * it carries none of the rest of a spec.
     * @param {number} version
     * @param {{name?: string, components?: Record<string, {image?: string}>, image?: string}} [shape]
     * @returns {FluxAppSpecBase}
     */
    function fakeSpec(version, { name = 'myapp', components = {}, image = 'nginx:latest' } = {}) {
      const compNames = Object.keys(components);
      /** @type {Record<string, {image?: string}>} */
      const compMap = {};
      if (compNames.length > 0) {
        for (const cn of compNames) compMap[cn] = components[cn] ?? {};
      }
      return /** @type {FluxAppSpecBase} */ ({
        version,
        name,
        components: compMap,
        componentNames() { return Object.keys(compMap); },
        firstComponent() { return Object.values(compMap)[0] || { image }; },
      });
    }

    it('allows v1-3 to v1-3 with same image', () => {
      const old = fakeSpec(2, { components: { myapp: { image: 'nginx:latest' } } });
      const upd = fakeSpec(3, { components: { myapp: { image: 'nginx:latest' } } });
      expect(() => UpdatePolicy.assertCompatible(old, upd)).to.not.throw();
    });

    it('rejects v1-3 to v1-3 with changed image', () => {
      const old = fakeSpec(2, { components: { myapp: { image: 'nginx:1.0' } } });
      const upd = fakeSpec(2, { components: { myapp: { image: 'nginx:2.0' } } });
      expect(() => UpdatePolicy.assertCompatible(old, upd)).to.throw('Cannot change image');
    });

    it('rejects any lower version, among the composed versions too', () => {
      /** @type {[number, number][]} */
      const downgrades = [[8, 7], [9, 8], [5, 4], [3, 2]];
      for (const [from, to] of downgrades) {
        const old = fakeSpec(from, { components: { web: {} } });
        const upd = fakeSpec(to, { components: { web: {} } });
        expect(() => UpdatePolicy.assertCompatible(old, upd), `v${from} -> v${to}`).to.throw('Cannot downgrade');
      }
    });

    it('rejects downgrade from v4+ to v1-3', () => {
      const old = fakeSpec(4, { components: { web: {} } });
      const upd = fakeSpec(3, { components: { myapp: {} } });
      expect(() => UpdatePolicy.assertCompatible(old, upd)).to.throw('Cannot downgrade');
    });

    it('allows upgrade from v1-3 to v4+', () => {
      const old = fakeSpec(3, { components: { myapp: { image: 'nginx:latest' } } });
      const upd = fakeSpec(4, { components: { web: {} } });
      expect(() => UpdatePolicy.assertCompatible(old, upd)).to.not.throw();
    });

    it('rejects component count change for v4-7', () => {
      const old = fakeSpec(4, { components: { web: {}, db: {} } });
      const upd = fakeSpec(4, { components: { web: {} } });
      expect(() => UpdatePolicy.assertCompatible(old, upd)).to.throw('Cannot change component count');
    });

    it('rejects component name change for v4-7', () => {
      const old = fakeSpec(4, { components: { web: {}, db: {} } });
      const upd = fakeSpec(4, { components: { web: {}, cache: {} } });
      expect(() => UpdatePolicy.assertCompatible(old, upd)).to.throw('not found in update');
    });

    it('allows v4-7 with same components', () => {
      const old = fakeSpec(5, { components: { web: {}, db: {} } });
      const upd = fakeSpec(6, { components: { web: {}, db: {} } });
      expect(() => UpdatePolicy.assertCompatible(old, upd)).to.not.throw();
    });

    it('allows structural changes for v8+', () => {
      const old = fakeSpec(8, { components: { web: {} } });
      const upd = fakeSpec(8, { components: { frontend: {}, backend: {} } });
      expect(() => UpdatePolicy.assertCompatible(old, upd)).to.not.throw();
    });

    it('allows any change of components when a v4-7 app moves to v8+', () => {
      const old = fakeSpec(7, { components: { web: {} } });
      expect(() => UpdatePolicy.assertCompatible(old, fakeSpec(8, { components: { frontend: {} } }))).to.not.throw();
      expect(() => UpdatePolicy.assertCompatible(old, fakeSpec(9, { components: { frontend: {}, backend: {} } }))).to.not.throw();
    });

    it('judges a sealed spec on either side by its version and name alone', () => {
      /**
       * @param {number} version
       * @returns {import('../src/types.js').SealedSpecIdentity}
       */
      const sealed = (version) => ({ sealed: true, version, name: 'myapp' });
      expect(() => UpdatePolicy.assertCompatible(sealed(8), fakeSpec(8, { components: { other: {} } }))).to.not.throw();
      expect(() => UpdatePolicy.assertCompatible(fakeSpec(8, { components: { web: {} } }), sealed(8))).to.not.throw();
      expect(() => UpdatePolicy.assertCompatible(sealed(9), fakeSpec(8))).to.throw('Cannot downgrade');
    });
  });

  describe('contentUnchangedForRenewal', () => {
    it('is true when only the ttl differs', () => {
      const old = makeSpec({ ttl: 2592000 });
      const updated = makeSpec({ ttl: 86400 });
      expect(UpdatePolicy.contentUnchangedForRenewal(old, updated)).to.be.true;
    });

    it('is true when the specs are identical', () => {
      expect(UpdatePolicy.contentUnchangedForRenewal(makeSpec(), makeSpec())).to.be.true;
    });

    it('is false when a non-ttl field differs', () => {
      expect(UpdatePolicy.contentUnchangedForRenewal(makeSpec(), makeSpec({ instances: 5 }))).to.be.false;
    });

    it('answers for private specs, opened, as for readable ones', () => {
      /** @param {Partial<import('../src/v9Types.js').V9Submission>} [overrides] */
      const opened = (overrides = {}) => FluxAppSpecV9.fromPrivateSubmission(
        { ...makeSpec(overrides).serialize(), contacts: { email: ['admin@example.com'] } },
        { chain: Chain.MAIN },
      );
      expect(UpdatePolicy.contentUnchangedForRenewal(opened({ ttl: 2592000 }), opened({ ttl: 86400 }))).to.be.true;
      expect(UpdatePolicy.contentUnchangedForRenewal(opened(), opened({ instances: 5 }))).to.be.false;
    });
  });

  describe('extensionSignerPermitted', () => {
    it('permits an unchanged renewal', () => {
      expect(UpdatePolicy.extensionSignerPermitted(RenewalVerdict.UNCHANGED)).to.be.true;
    });

    it('permits no verdict but unchanged', () => {
      expect(Object.values(RenewalVerdict).filter((v) => UpdatePolicy.extensionSignerPermitted(v)))
        .to.deep.equal([RenewalVerdict.UNCHANGED]);
    });

    it('denies an update that changes content', () => {
      expect(UpdatePolicy.extensionSignerPermitted(RenewalVerdict.CHANGED)).to.be.false;
    });
  });

  describe('assertVersionTransition', () => {
    /**
     * A spec reduced to its version, the one member assertVersionTransition reads.
     * @param {number} version
     */
    const versioned = (version) => /** @type {FluxAppSpecBase} */ ({ version });

    it('permits a same-version update', () => {
      expect(() => UpdatePolicy.assertVersionTransition(versioned(9), versioned(9), 9)).to.not.throw();
    });

    it('permits a version change to the latest supported version', () => {
      expect(() => UpdatePolicy.assertVersionTransition(versioned(7), versioned(9), 9)).to.not.throw();
    });

    it('rejects a version change to anything but the latest supported version', () => {
      expect(() => UpdatePolicy.assertVersionTransition(versioned(7), versioned(8), 9))
        .to.throw(/Version changes are only allowed/);
    });

    it('names both versions and the latest supported version in the rejection', () => {
      expect(() => UpdatePolicy.assertVersionTransition(versioned(7), versioned(8), 9))
        .to.throw(/Current version: 7.*Attempted version: 8/s);
    });
  });
});
