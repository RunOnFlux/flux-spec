import { expect } from 'chai';
import { FluxAppSpecV9, Placement, sumResourceTotals, Chain } from '@runonflux/flux-spec';
import { extractPricingInputs } from '../../../src/pricing/extractPricingInputs.js';

// isEncrypted is a required arg; most cases here don't exercise encryption, so
// this wrapper supplies the default to keep each call focused on what it tests.
/**
 * @param {import('../../../src/pricing/types.js').PriceableSpec} spec
 * @param {boolean} [isEncrypted]
 */
const extract = (spec, isEncrypted = false) => extractPricingInputs(spec, { isEncrypted });

/**
 * Submission-shape component factory. Returns a plain component object
 * suitable for inclusion in a submission blob passed to fromSubmission().
 * @param {{name?: string, cpu?: number, memory?: number, rootFsGb?: number, swapGb?: number,
 *   persistentStorage?: unknown, ports?: unknown, loadBalancing?: unknown, imageAuth?: unknown,
 *   shutdown?: unknown, preStop?: unknown, replicaOverrides?: unknown}} [overrides]
 */
function makeComponent(overrides = {}) {
  return {
    name: overrides.name ?? 'web',
    image: 'nginx:latest',
    cpu: overrides.cpu ?? 0.5,
    memory: overrides.memory ?? 500,
    rootFsGb: overrides.rootFsGb ?? 2,
    persistentStorage: overrides.persistentStorage ?? {
      sizeGb: 5,
      mounts: { '/data': { source: 'data', destination: '/data' } },
    },
    ...(overrides.swapGb !== undefined ? { swapGb: overrides.swapGb } : {}),
    ...(overrides.ports !== undefined ? { ports: overrides.ports } : {}),
    ...(overrides.loadBalancing !== undefined ? { loadBalancing: overrides.loadBalancing } : {}),
    ...(overrides.imageAuth !== undefined ? { imageAuth: overrides.imageAuth } : {}),
    ...(overrides.shutdown !== undefined ? { shutdown: overrides.shutdown } : {}),
    ...(overrides.preStop !== undefined ? { preStop: overrides.preStop } : {}),
    ...(overrides.replicaOverrides !== undefined ? { replicaOverrides: overrides.replicaOverrides } : {}),
  };
}

/**
 * Build a real FluxAppSpecV9 instance via fromSubmission(). Overrides
 * are merged into the submission blob before validation+construction.
 * For tests that need specific component layouts, pass `components`
 * in overrides.
 * @param {Record<string, unknown>} [overrides]
 */
function makeSpec(overrides = {}) {
  const {
    components: compOverrides,
    placement: placementOverrides,
    ...rest
  } = overrides;

  /** @type {Record<string, unknown>} */
  const submission = {
    version: 9,
    name: 'test-app',
    description: 'fixture',
    owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
    instances: 1,
    ttl: 2592000,
    contacts: { email: ['test@example.com'] },
    components: compOverrides ?? {
      web: makeComponent(),
    },
    ...rest,
  };

  if (placementOverrides) {
    submission['placement'] = placementOverrides;
  }

  // imageAuth, telemetry and contentRef all force encryption. Pricing and the
  // free-update rules are separate questions from confidentiality, so this
  // builder makes private specs, through the private door.
  return FluxAppSpecV9.fromPrivateSubmission(submission, { chain: Chain.MAIN });
}

describe('extractPricingInputs', () => {
  describe('what a spec states about itself', () => {
    // The shape a sealed container presents: summaries and cleartext fields,
    // no components. The pricer must read the summaries, not walk components
    // that are not there.
    /**
     * @param {Partial<import('../../../src/pricing/types.js').PriceableSpec>} [overrides]
     * @returns {import('../../../src/pricing/types.js').PriceableSpec}
     */
    const summarised = (overrides = {}) => ({
      version: 9,
      instances: 2,
      placement: Placement.from({ staticIp: false, dataCenter: false, geoAllow: null, geoDeny: null }),
      resourceTotals: () => ({
        cpu: 1.5, memoryMb: 700, storageGb: 5, rootFsGb: 2, swapGb: 1, hostDiskGb: 8, componentCount: 2,
      }),
      featureSummary: () => ({
        stdPortCount: 4, premPortCount: 2, customDomainCount: 3, managedCertCount: 1, flags: ['httpLb', 'mesh'],
      }),
      ...overrides,
    });

    it('prices from the summaries a spec answers, with no components to walk', () => {
      const inputs = extractPricingInputs(summarised(), { isEncrypted: true });
      expect(inputs).to.include({
        cpuMillicores: 3000,
        memoryMb: 1400,
        storageUnits: 16,
        stdPortCount: 4,
        premPortCount: 2,
        customDomainCount: 3,
        managedCertCount: 1,
        hasHttpLb: true,
        hasMesh: true,
        hasTcpLb: false,
        hasTelemetry: false,
        hasEncryptedSpec: true,
      });
    });

    it('refuses a spec that cannot state its resources', () => {
      expect(() => extractPricingInputs(summarised({ resourceTotals: () => null }), { isEncrypted: true }))
        .to.throw(TypeError, /cannot be priced without its contents/);
    });

    it('refuses a spec that cannot state its features', () => {
      expect(() => extractPricingInputs(summarised({ featureSummary: () => null }), { isEncrypted: true }))
        .to.throw(TypeError, /cannot be priced without its contents/);
    });
  });

  describe('commodity walking', () => {
    it('sums cpu across components and converts to 0.1-core units', () => {
      // 0.5 + 1.3 = 1.8 cores → 18 cpuUnits at 1 instance.
      // Uses Math.round to protect against floating-point drift
      // (1.8 × 10 can be 17.99999... in IEEE 754).
      const spec = makeSpec({
        components: {
          web: makeComponent({ cpu: 0.5 }),
          api: makeComponent({ name: 'api', cpu: 1.3 }),
        },
      });
      const inputs = extract(spec);
      expect(inputs.cpuUnits).to.equal(18);
    });

    it('sums ram across components and converts to 100-MB units', () => {
      // 500 + 1000 = 1500 MB → 15 memoryUnits at 1 instance.
      const spec = makeSpec({
        components: {
          web: makeComponent({ memory: 500 }),
          api: makeComponent({ name: 'api', memory: 1000 }),
        },
      });
      const inputs = extract(spec);
      expect(inputs.memoryUnits).to.equal(15);
    });

    it('states the exact quantity in whole millicores and megabytes, and fractional units off the grid', () => {
      const spec = makeSpec({
        instances: 3,
        components: { web: makeComponent({ cpu: 0.25, memory: 512 }) },
      });
      const inputs = extract(spec);
      expect(inputs.cpuMillicores).to.equal(750);
      expect(inputs.cpuUnits).to.equal(7.5);
      expect(inputs.memoryMb).to.equal(1536);
      expect(inputs.memoryUnits).to.equal(15.36);
    });

    it('sums persistent + rootFs + swap into total storageUnits', () => {
      // 5 (ps.sizeGb) + 2 (rootFsGb) + 3 (swapGb) = 10 GB.
      const spec = makeSpec({
        components: {
          web: makeComponent({
            rootFsGb: 2,
            persistentStorage: {
              sizeGb: 5,
              mounts: { '/data': { source: 'data', destination: '/data' } },
            },
            swapGb: 3,
          }),
        },
      });
      const inputs = extract(spec);
      expect(inputs.storageUnits).to.equal(10);
    });

    // The witness that pricing and scheduling measure the same app. What an
    // app costs and what a node must reserve for it are one measurement; if
    // the two ever diverge the network charges for one app and places another.
    // sumResourceTotals is the authority — this asserts pricing derives from
    // it rather than keeping a second copy of the arithmetic.
    it('derives its commodity totals from the shared resource sum', () => {
      const spec = makeSpec({
        instances: 3,
        components: {
          web: makeComponent({
            name: 'web',
            cpu: 0.5,
            memory: 500,
            rootFsGb: 2,
            swapGb: 1,
            persistentStorage: {
              sizeGb: 5,
              mounts: { '/data': { source: 'data', destination: '/data' } },
            },
          }),
          api: makeComponent({
            name: 'api',
            cpu: 1.3,
            memory: 1000,
            rootFsGb: 3,
            swapGb: 0,
            persistentStorage: {
              sizeGb: 7,
              mounts: { '/srv': { source: 'srv', destination: '/srv' } },
            },
          }),
        },
      });
      const totals = sumResourceTotals(spec.components);
      const inputs = extract(spec);

      expect(inputs.cpuUnits).to.equal(54); // (0.5 + 1.3) cores × 10 × 3
      expect(inputs.memoryUnits).to.equal(45); // (500 + 1000) MB / 100 × 3
      // storageUnits is the full host footprint, which is exactly hostDiskGb.
      expect(inputs.storageUnits).to.equal(totals.hostDiskGb * 3);
    });

    // A serialized spec has lost the objects pricing reads through: a named
    // replica's effective ports, its Placement.
    it('refuses a spec that is not constructed', () => {
      const canonical = makeSpec({ components: { web: makeComponent() } }).toCanonical();
      // @ts-expect-error a caller in plain JavaScript can pass a serialized spec
      expect(() => extractPricingInputs(canonical, { isEncrypted: false }))
        .to.throw(TypeError, /constructed v9 spec/);
    });

    it('scales commodity counts by instances', () => {
      // 1 component, 0.5 cpu, 300 MB ram, 5+2+0 = 7 GB, 1 port,
      // 3 instances → multiply everything by 3.
      const spec = makeSpec({
        instances: 3,
        components: {
          web: makeComponent({
            cpu: 0.5,
            memory: 300,
            rootFsGb: 2,
            persistentStorage: {
              sizeGb: 5,
              mounts: { '/data': { source: 'data', destination: '/data' } },
            },
            swapGb: 0,
            ports: { http: { containerPort: 80, hostPort: 31001, protocol: 'tcp' } },
          }),
        },
      });
      const inputs = extract(spec);
      expect(inputs.cpuUnits).to.equal(15); // 0.5 × 10 × 3
      expect(inputs.memoryUnits).to.equal(9);  // 300 / 100 × 3
      expect(inputs.storageUnits).to.equal(21); // 7 × 3
      expect(inputs.stdPortCount).to.equal(3); // 1 × 3
    });

    it('uses instances from the spec', () => {
      const spec = makeSpec({ instances: 1 });
      const inputs = extract(spec);
      expect(inputs.instances).to.equal(1);
    });
  });

  describe('port tier classification and counting', () => {
    it('counts standard and premium ports separately', () => {
      // 8080 is premium, 30001 is standard.
      const spec = makeSpec({
        components: {
          web: makeComponent({
            ports: {
              http: { containerPort: 80, hostPort: 8080, protocol: 'tcp' },
              api: { containerPort: 3000, hostPort: 31001, protocol: 'tcp' },
            },
          }),
        },
      });
      const inputs = extract(spec);
      expect(inputs.premPortCount).to.equal(1);
      expect(inputs.stdPortCount).to.equal(1);
    });

    // A named replica binds the hostPort its override gives it, and that is
    // the port its container is built with. The tier is decided on that port,
    // not on the one the component declares.
    describe('named replicas', () => {
      /**
       * @param {number} basePort
       * @param {Record<string, unknown>} [replicaOverrides]
       */
      function pinnedSpec(basePort, replicaOverrides) {
        return makeSpec({
          instances: 3,
          assignment: { targetIps: { '203.0.113.7': ['s1', 's2', 's3'] } },
          components: {
            game: makeComponent({
              name: 'game',
              ports: { game: { containerPort: 35000, hostPort: basePort, protocol: 'tcp' } },
              replicaOverrides,
            }),
          },
        });
      }

      it('classifies the port each replica binds, not the one the component declares', () => {
        const inputs = extract(pinnedSpec(35000, {
          s2: { ports: { game: { hostPort: 443 } } },
          s3: { ports: { game: { hostPort: 80 } } },
        }));
        expect(inputs.stdPortCount).to.equal(1);
        expect(inputs.premPortCount).to.equal(2);
      });

      it('counts a declared port once per named replica, as once per instance', () => {
        const inputs = extract(pinnedSpec(35000, {
          s2: { ports: { game: { hostPort: 35001 } } },
          s3: { ports: { game: { hostPort: 35002 } } },
        }));
        expect(inputs.stdPortCount).to.equal(3);
        expect(inputs.premPortCount).to.equal(0);
      });
    });

    it('counts ports across multiple components', () => {
      const spec = makeSpec({
        components: {
          web: makeComponent({
            ports: {
              http: { containerPort: 80, hostPort: 31001, protocol: 'tcp' },
              https: { containerPort: 443, hostPort: 31002, protocol: 'tcp' },
            },
          }),
          db: makeComponent({
            name: 'db',
            ports: {
              pg: { containerPort: 5432, hostPort: 31003, protocol: 'tcp' },
            },
          }),
        },
      });
      const inputs = extract(spec);
      expect(inputs.stdPortCount).to.equal(3);
      expect(inputs.premPortCount).to.equal(0);
    });

    it('scales port counts by instances', () => {
      const spec = makeSpec({
        instances: 5,
        components: {
          web: makeComponent({
            ports: {
              http: { containerPort: 80, hostPort: 8080, protocol: 'tcp' },
            },
          }),
        },
      });
      const inputs = extract(spec);
      expect(inputs.premPortCount).to.equal(5);
    });
  });

  describe('placement flags', () => {
    it('detects staticIp', () => {
      const spec = makeSpec({ placement: { staticIp: true } });
      const inputs = extract(spec);
      expect(inputs.staticIp).to.equal(true);
    });

    it('detects dataCenter', () => {
      const spec = makeSpec({ placement: { dataCenter: true } });
      const inputs = extract(spec);
      expect(inputs.hasDataCenter).to.equal(true);
    });

    it('detects geo restriction from a non-empty geoAllow', () => {
      const spec = makeSpec({
        placement: { geoAllow: [{ continent: 'EU' }] },
      });
      const inputs = extract(spec);
      expect(inputs.hasGeoRestrict).to.equal(true);
    });

    it('detects geo restriction from a non-empty geoDeny', () => {
      const spec = makeSpec({
        placement: { geoDeny: [{ continent: 'NA' }] },
      });
      const inputs = extract(spec);
      expect(inputs.hasGeoRestrict).to.equal(true);
    });

    it('treats null geo arrays as no restriction', () => {
      // null geoAllow and null geoDeny (the defaults) are not a
      // restriction. Only a non-empty allow OR deny list counts
      // as a geo restriction for pricing.
      const spec = makeSpec();
      const inputs = extract(spec);
      expect(inputs.hasGeoRestrict).to.equal(false);
    });
  });

  describe('feature detection across components', () => {
    it('detects HTTP load balancing', () => {
      const spec = makeSpec({
        components: {
          web: makeComponent({
            ports: {
              http: { containerPort: 80, hostPort: 31001, protocol: 'tcp' },
            },
            loadBalancing: {
              http: { provider: 'haproxy', mode: 'http' },
            },
          }),
        },
      });
      const inputs = extract(spec);
      expect(inputs.hasHttpLb).to.equal(true);
      expect(inputs.hasTcpLb).to.equal(false);
    });

    it('detects TCP load balancing', () => {
      const spec = makeSpec({
        components: {
          db: makeComponent({
            name: 'db',
            ports: {
              pg: { containerPort: 5432, hostPort: 31001, protocol: 'tcp' },
            },
            loadBalancing: {
              pg: { provider: 'haproxy', mode: 'tcp' },
            },
          }),
        },
      });
      const inputs = extract(spec);
      expect(inputs.hasTcpLb).to.equal(true);
      expect(inputs.hasHttpLb).to.equal(false);
    });

    it('counts custom domains across LB entries', () => {
      // Two LB entries, 2 + 1 domains = 3 total.
      const spec = makeSpec({
        components: {
          web: makeComponent({
            ports: {
              http: { containerPort: 80, hostPort: 31001, protocol: 'tcp' },
              api: { containerPort: 3000, hostPort: 31002, protocol: 'tcp' },
            },
            loadBalancing: {
              http: {
                provider: 'haproxy',
                mode: 'http',
                customDomains: ['foo.com', 'www.foo.com'],
                managedCertificates: false,
              },
              api: {
                provider: 'haproxy',
                mode: 'http',
                customDomains: ['api.foo.com'],
                managedCertificates: false,
              },
            },
          }),
        },
      });
      const inputs = extract(spec);
      expect(inputs.customDomainCount).to.equal(3);
    });

    it('counts managed certificates per LB entry (not per domain)', () => {
      // One LB entry with managedCertificates=true counts as 1,
      // regardless of how many custom domains it serves.
      const spec = makeSpec({
        components: {
          web: makeComponent({
            ports: {
              http: { containerPort: 80, hostPort: 31001, protocol: 'tcp' },
            },
            loadBalancing: {
              http: {
                provider: 'haproxy',
                mode: 'http',
                customDomains: ['foo.com', 'bar.com'],
                managedCertificates: true,
              },
            },
          }),
        },
      });
      const inputs = extract(spec);
      expect(inputs.managedCertCount).to.equal(1);
    });

    it('detects backend TLS on any LB entry', () => {
      const spec = makeSpec({
        components: {
          web: makeComponent({
            ports: {
              http: { containerPort: 80, hostPort: 31001, protocol: 'tcp' },
            },
            loadBalancing: {
              http: {
                provider: 'haproxy',
                mode: 'http',
                backendTls: { verify: 'required' },
              },
            },
          }),
        },
      });
      const inputs = extract(spec);
      expect(inputs.hasBackendTls).to.equal(true);
    });

    it('detects sticky sessions on any LB entry', () => {
      const spec = makeSpec({
        components: {
          web: makeComponent({
            ports: {
              http: { containerPort: 80, hostPort: 31001, protocol: 'tcp' },
            },
            loadBalancing: {
              http: {
                provider: 'haproxy',
                mode: 'http',
                stickySessions: { cookieName: 'APPSRV', maxIdle: '30m', maxLife: '8h' },
              },
            },
          }),
        },
      });
      const inputs = extract(spec);
      expect(inputs.hasStickySessions).to.equal(true);
    });

    it('flags encrypted-spec from the isEncrypted option (the real bit, not imageAuth)', () => {
      const spec = makeSpec();
      const inputs = extractPricingInputs(spec, { isEncrypted: true });
      expect(inputs.hasEncryptedSpec).to.equal(true);
    });

    it('reports hasEncryptedSpec false when isEncrypted is false', () => {
      const spec = makeSpec();
      const inputs = extractPricingInputs(spec, { isEncrypted: false });
      expect(inputs.hasEncryptedSpec).to.equal(false);
    });

    it('throws when isEncrypted is not supplied (no silent default)', () => {
      const spec = makeSpec();
      // @ts-expect-error a caller in plain JavaScript can omit the options
      expect(() => extractPricingInputs(spec)).to.throw(TypeError);
      // @ts-expect-error a caller in plain JavaScript can omit isEncrypted
      expect(() => extractPricingInputs(spec, {})).to.throw(TypeError);
    });

    it('does NOT infer encrypted-spec from imageAuth alone', () => {
      // imageAuth forces encryption (a validateSemantics rule) but is not a
      // pricing proxy for it — the pricer reads the real isEncrypted bit, so an
      // imageAuth-bearing spec priced without isEncrypted must not self-flag.
      const spec = makeSpec({
        components: { web: makeComponent({ imageAuth: 'base64-blob-here' }) },
      });
      expect(extract(spec).hasEncryptedSpec).to.equal(false);
      expect(extractPricingInputs(spec, { isEncrypted: true }).hasEncryptedSpec).to.equal(true);
    });

    it('detects graceful shutdown on any component', () => {
      const spec = makeSpec({
        components: {
          web: makeComponent({ shutdown: { gracefulTimeout: 300 } }),
        },
      });
      const inputs = extract(spec);
      expect(inputs.hasGracefulShutdown).to.equal(true);
    });

    it('detects preStop on any component', () => {
      const spec = makeSpec({
        components: {
          web: makeComponent({ preStop: { type: 'exec', cmd: ['/bye'], timeout: 30 } }),
        },
      });
      const inputs = extract(spec);
      expect(inputs.hasPreStop).to.equal(true);
    });

    it('does not scale feature detection by instances', () => {
      // Features are flat per spec. A 5-instance app with HTTP LB
      // still only has hasHttpLb=true (not some count).
      const spec = makeSpec({
        instances: 5,
        components: {
          web: makeComponent({
            ports: {
              http: { containerPort: 80, hostPort: 31001, protocol: 'tcp' },
            },
            loadBalancing: {
              http: { provider: 'haproxy', mode: 'http' },
            },
          }),
        },
      });
      const inputs = extract(spec);
      expect(inputs.hasHttpLb).to.equal(true);
      // No numeric scaling field — this is the whole point of
      // features being flat.
    });
  });

  describe('edge cases', () => {
    it('handles a single minimal component', () => {
      const spec = makeSpec();
      const inputs = extract(spec);
      expect(inputs.cpuUnits).to.be.above(0);
      expect(inputs.memoryUnits).to.be.above(0);
      expect(inputs.storageUnits).to.be.above(0);
    });

    it('rejects null or non-object spec input', () => {
      // @ts-expect-error a caller in plain JavaScript can pass a non-spec
      expect(() => extractPricingInputs(null)).to.throw(TypeError);
      // @ts-expect-error a caller in plain JavaScript can pass a non-spec
      expect(() => extractPricingInputs('spec')).to.throw(TypeError);
    });

    it('handles a floating-point cpu value cleanly (no drift)', () => {
      // 0.1 × 3 = 0.3 in math, but 0.30000000000000004 in IEEE 754.
      // The Math.round in extractPricingInputs must absorb this.
      const spec = makeSpec({
        components: {
          a: makeComponent({ name: 'a', cpu: 0.1 }),
          b: makeComponent({ name: 'b', cpu: 0.1 }),
          c: makeComponent({ name: 'c', cpu: 0.1 }),
        },
      });
      const inputs = extract(spec);
      // 0.3 cores → 3 cpuUnits.
      expect(inputs.cpuUnits).to.equal(3);
    });
  });
});
