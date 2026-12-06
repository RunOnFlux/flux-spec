import { expect } from 'chai';
import { FluxAppSpecV9, Chain } from '@runonflux/flux-spec';
import {
  PricingEngine, DEFAULT_STANDARD_PERIOD_SECONDS, MIN_STANDARD_PERIOD_SECONDS, meteredQuantities,
} from '../../../src/pricing/PricingEngine.js';
import { FEATURE_REGISTRY } from '../../../src/features/registry.js';
import { convertMicrodollarsToSats, convertSatsToMicrodollars } from '../../../src/chain/RateMessage.js';

/**
 * Submission-shape component factory. Returns a plain component object
 * suitable for inclusion in a submission blob passed to fromSubmission().
 * @param {{name?: string, cpu?: number, memory?: number, swapGb?: number, rootFsGb?: number,
 *   persistentStorage?: unknown, ports?: unknown, loadBalancing?: unknown, imageAuth?: unknown,
 *   shutdown?: unknown, preStop?: unknown}} [overrides]
 */
function makeComponent(overrides = {}) {
  return {
    name: overrides.name ?? 'web',
    image: 'nginx:latest',
    cpu: overrides.cpu ?? 0.5,
    memory: overrides.memory ?? 500,
    swapGb: overrides.swapGb ?? 0,
    rootFsGb: overrides.rootFsGb ?? 2,
    persistentStorage: overrides.persistentStorage ?? {
      sizeGb: 5,
      mounts: { '/data': { source: 'data', destination: '/data' } },
    },
    ...(overrides.ports !== undefined ? { ports: overrides.ports } : {}),
    ...(overrides.loadBalancing !== undefined ? { loadBalancing: overrides.loadBalancing } : {}),
    ...(overrides.imageAuth !== undefined ? { imageAuth: overrides.imageAuth } : {}),
    ...(overrides.shutdown !== undefined ? { shutdown: overrides.shutdown } : {}),
    ...(overrides.preStop !== undefined ? { preStop: overrides.preStop } : {}),
  };
}

/**
 * Build a real FluxAppSpecV9 instance via fromSubmission(). Overrides
 * are merged into the submission blob before validation+construction.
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

// Fixture rates in USD microdollars (USD × 10^6).
// Exact values don't matter -- tests assert math, not policy.
const FIXTURE_RATES = {
  cpuRate: 150000,        // $0.15 per 0.1 core
  memoryRate: 50000,      // $0.05 per 100 MB
  storageRate: 20000,     // $0.02 per GB
  minPrice: 990000,       // $0.99 USD floor
  minPriceFluxSats: 1000000, // 0.01 FLUX backstop
  stdPortRate: 0,
  premPortRate: 2000000,  // $2.00 per premium port
  staticIpRate: 2000000,  // $2.00 per static IP
};

const FIXTURE_FEES = {
  httpLbFee: 500000,      // $0.50
  tcpLbFee: 2000000,      // $2.00
  customDomainRate: 100000, // $0.10 per domain
  managedCertRate: 200000, // $0.20 per cert
  backendTlsFee: 500000,  // $0.50
  stickySessionFee: 0,
  dataCenterFee: 1000000, // $1.00
  geoRestrictFee: 200000, // $0.20
  encryptedSpecFee: 0,
  gracefulShutdownFee: 0,
  preStopFee: 0,
};

// Oracle rate: $0.0577/FLUX
const FIXTURE_ORACLE_RATE = 577;

// duration is one standard period (the launch default, 2,640,000s), so these
// adjustment/discount tests price at scale factor 1.0 and assert the
// unscaled math. Duration scaling has its own dedicated tests below.
const CTX = {
  height: 1000, duration: 2640000, asOf: Date.parse('2026-01-01T00:00:00Z'), isEncrypted: false,
};

/**
 * A whole duration table that takes `bp` off the whole price for any term of 3s or more.
 * @param {number} bp
 */
const discountOf = (bp) => ({
  durationBucket1MinSeconds: 1, durationBucket1DiscountBp: bp,
  durationBucket2MinSeconds: 2, durationBucket2DiscountBp: bp,
  durationBucket3MinSeconds: 3, durationBucket3DiscountBp: bp,
});
/**
 * A whole instance table that puts `bp` on the resources for any instance count.
 * @param {number} bp
 */
const surchargeOf = (bp) => ({
  instanceTier1Breakpoint: 1, instanceTier1SurchargeBp: bp,
  instanceTier2Breakpoint: 2, instanceTier2SurchargeBp: bp,
  instanceTier3Breakpoint: 3, instanceTier3SurchargeBp: bp,
});

/**
 * An update the engine priced, never a free-update verdict.
 * @param {import('../../../src/pricing/types.js').FreeUpdateCheckResult | import('../../../src/pricing/types.js').UpdatePriceBreakdown} result
 * @returns {import('../../../src/pricing/types.js').UpdatePriceBreakdown}
 */
function pricedUpdate(result) {
  if (!('isUpdate' in result)) throw new Error(`expected a priced update, got ${JSON.stringify(result)}`);
  return result;
}

/**
 * The free-update verdict an update came back with, never a price.
 * @param {import('../../../src/pricing/types.js').FreeUpdateCheckResult | import('../../../src/pricing/types.js').UpdatePriceBreakdown} result
 * @returns {import('../../../src/pricing/types.js').FreeUpdateCheckResult}
 */
function freeVerdict(result) {
  if ('isUpdate' in result) throw new Error('expected a free-update verdict, got a priced update');
  return result;
}

describe('PricingEngine', () => {
  describe('construction', () => {
    it('requires commodityRates and featureFees to be objects', () => {
      // @ts-expect-error a caller in plain JavaScript can omit the rate maps
      expect(() => new PricingEngine({ modifiers: {} })).to.throw(TypeError);
      expect(
        // @ts-expect-error a caller in plain JavaScript can pass a non-object rate map
        () => new PricingEngine({ modifiers: {}, commodityRates: null, featureFees: {} }),
      ).to.throw(TypeError);
      expect(
        // @ts-expect-error a caller in plain JavaScript can pass a non-object rate map
        () => new PricingEngine({ modifiers: {}, commodityRates: {}, featureFees: null }),
      ).to.throw(TypeError);
    });

    it('accepts empty rate and fee maps (all-zero pricing)', () => {
      const engine = new PricingEngine({ modifiers: {}, commodityRates: {}, featureFees: {} });
      expect(engine).to.be.instanceOf(PricingEngine);
    });

    it('requires the modifiers, so a price never silently leaves out the network adjustments', () => {
      // @ts-expect-error a caller in plain JavaScript can omit the modifiers
      expect(() => new PricingEngine({ commodityRates: {}, featureFees: {} })).to.throw(TypeError, /modifiers/);
    });

    it('applies no adjustment with no modifiers', async () => {
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES,
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
      const spec = makeSpec();
      const breakdown = await engine.price(spec, CTX);
      expect(breakdown.discounts).to.deep.equal([]);
    });
  });

  describe('encryptedSpec fee keys on ctx.isEncrypted', () => {
    function engine() {
      return new PricingEngine({
        modifiers: {},
        commodityRates: {},
        featureFees: { encryptedSpecFee: 1000000 },
      });
    }

    it('charges the encryptedSpec fee when ctx.isEncrypted is true', async () => {
      const b = await engine().price(makeSpec(), { ...CTX, isEncrypted: true });
      expect(b.features.byKey.encryptedSpec.subtotal).to.equal(1000000);
    });

    it('does not charge it for a cleartext spec, even with imageAuth present', async () => {
      // imageAuth forces encryption (validation) but does not drive the fee —
      // the fee keys on the real encryption bit, supplied via ctx.isEncrypted.
      const spec = makeSpec({ components: { web: makeComponent({ imageAuth: 'tok' }) } });
      const b = await engine().price(spec, { ...CTX, isEncrypted: false });
      expect(b.features.byKey.encryptedSpec.subtotal).to.equal(0);
    });

    // A sealed spec priced as cleartext is the fee silently lost, so the flag
    // is stated by the caller, and anything that is not a boolean is refused
    // rather than read as false.
    it('refuses a context that does not state whether the spec is encrypted', async () => {
      const { isEncrypted, ...unstated } = CTX;
      /** @type {Array<Record<string, unknown>>} */
      const contexts = [unstated, { ...CTX, isEncrypted: 'true' }, { ...CTX, isEncrypted: 1 }];
      for (const ctx of contexts) {
        let error;
        // @ts-expect-error a caller in plain JavaScript can pass a context without a boolean isEncrypted
        try { await engine().price(makeSpec(), ctx); } catch (e) { error = e; }
        expect(error, JSON.stringify(ctx['isEncrypted'])).to.be.instanceOf(TypeError);
        if (!(error instanceof TypeError)) throw error;
        expect(error.message).to.include('isEncrypted');
      }
    });
  });

  describe('pre-floor total', () => {
    function engine(opts = {}) {
      return new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES,
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
        ...opts,
      });
    }

    // Default spec gross = cpu 750000 + memory 250000 + storage 140000
    //   (storage = sizeGb 5 + rootFsGb 2 = 7 units x 20000)
    //                    = 1,140,000 microdollars (above the 990,000 USD floor).

    it('is the adjusted total when it is above the floor', async () => {
      const b = await engine().price(makeSpec(), CTX);
      expect(b.grossMicrodollars).to.equal(1140000);
      expect(b.preFloorMicrodollars).to.equal(1140000);
      expect(b.adjustedMicrodollars).to.equal(1140000);
    });

    it('keeps the unfloored figure when the floor lifts the price', async () => {
      // Half a period: 570,000, below the 990,000 floor.
      const b = await engine().price(makeSpec(), { ...CTX, duration: CTX.duration / 2 });
      expect(b.preFloorMicrodollars).to.equal(570000);
      expect(b.adjustedMicrodollars).to.equal(FIXTURE_RATES.minPrice);
    });

    it('leaves whole microdollars, whatever a percentage adjustment does to the base', async () => {
      // A cpu rate one microdollar off makes the gross 1,140,005; 8750 bp off
      // leaves a fraction. The total is a satoshi count nodes must agree on.
      const spec = makeSpec();
      for (const bp of [8750, 9999, 3333, 7777]) {
        const odd = engine({
          commodityRates: { ...FIXTURE_RATES, cpuRate: 150001 },
          modifiers: discountOf(bp),
        });
        // eslint-disable-next-line no-await-in-loop
        const b = await odd.price(spec, CTX);
        expect(b.grossMicrodollars % 10000, 'fixture no longer exercises the fraction').to.not.equal(0);
        expect(Number.isInteger(b.preFloorMicrodollars), `${bp} bp gave ${b.preFloorMicrodollars}`).to.equal(true);
      }
    });
  });

  describe('commodity math', () => {
    it('computes cpu subtotal as units x rate', async () => {
      // 0.5 cores x 10 x 1 instance = 5 units.
      // 5 x 150000 = 750000 microdollars.
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES,
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
      const spec = makeSpec({ components: { web: makeComponent({ cpu: 0.5 }) } });
      const b = await engine.price(spec, CTX);
      expect(b.commodity.cpu.units).to.equal(5);
      expect(b.commodity.cpu.rate).to.equal(FIXTURE_RATES.cpuRate);
      expect(b.commodity.cpu.subtotal).to.equal(750000);
    });

    it('charges a quarter of a core pro rata', async () => {
      // 250 millicores x 150000 per 100 millicores = 375000 microdollars.
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES,
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
      const spec = makeSpec({ components: { web: makeComponent({ cpu: 0.25 }) } });
      const b = await engine.price(spec, CTX);
      expect(b.commodity.cpu.units).to.equal(2.5);
      expect(b.commodity.cpu.subtotal).to.equal(375000);
    });

    it('rounds the pro rata division to the microdollar, half up', async () => {
      // 250 x 150001 / 100 = 375002.5.
      const odd = new PricingEngine({
        modifiers: {},
        commodityRates: { ...FIXTURE_RATES, cpuRate: 150001 },
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
      const spec = makeSpec({ components: { web: makeComponent({ cpu: 0.25 }) } });
      const b = await odd.price(spec, CTX);
      expect(b.commodity.cpu.subtotal).to.equal(375003);
    });

    it('charges 512 MB pro rata', async () => {
      // 512 MB x 50000 per 100 MB = 256000 microdollars.
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES,
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
      const spec = makeSpec({ components: { web: makeComponent({ memory: 512 }) } });
      const b = await engine.price(spec, CTX);
      expect(b.commodity.memory.units).to.equal(5.12);
      expect(b.commodity.memory.subtotal).to.equal(256000);
    });

    it('refuses a rate that is not a whole microdollar', async () => {
      let err = null;
      try {
        const engine = new PricingEngine({
          modifiers: {},
          commodityRates: { ...FIXTURE_RATES, cpuRate: 1.5 },
          featureFees: FIXTURE_FEES,
          fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
        });
        await engine.price(makeSpec(), CTX);
      } catch (e) {
        err = e;
      }
      expect(err).to.be.instanceOf(TypeError);
      if (!(err instanceof TypeError)) throw err;
      expect(err.message).to.match(/cpuRate.*whole microdollar/);
    });

    it('computes ram subtotal as units x rate', async () => {
      // 500 MB / 100 x 1 instance = 5 units x 50000 = 250000.
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES,
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
      const spec = makeSpec({ components: { web: makeComponent({ memory: 500 }) } });
      const b = await engine.price(spec, CTX);
      expect(b.commodity.memory.subtotal).to.equal(250000);
    });

    it('computes hdd subtotal as (persistent + rootFs + swap) x rate', async () => {
      // 5 + 2 + 3 = 10 GB x 20000 = 200000 microdollars.
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES,
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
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
      const b = await engine.price(spec, CTX);
      expect(b.commodity.storage.units).to.equal(10);
      expect(b.commodity.storage.subtotal).to.equal(200000);
    });

    it('separates standard and premium ports in the breakdown', async () => {
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES,
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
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
      const b = await engine.price(spec, CTX);
      expect(b.commodity.ports.premium.count).to.equal(1);
      expect(b.commodity.ports.premium.subtotal).to.equal(2000000);
      expect(b.commodity.ports.standard.count).to.equal(1);
      expect(b.commodity.ports.standard.subtotal).to.equal(0);
    });

    it('multiplies staticIp by instances (3-instance app needs 3 IPs)', async () => {
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES,
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
      const spec = makeSpec({
        instances: 3,
        placement: { staticIp: true },
      });
      const b = await engine.price(spec, CTX);
      expect(b.commodity.staticIp.subtotal).to.equal(FIXTURE_RATES.staticIpRate * 3);
    });

  });

  describe('feature math', () => {
    it('charges httpLbFee when any component has HTTP LB', async () => {
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES,
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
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
      const b = await engine.price(spec, CTX);
      expect(b.features.byKey.httpLb.applies).to.equal(true);
      expect(b.features.byKey.httpLb.subtotal).to.equal(FIXTURE_FEES.httpLbFee);
      expect(b.features.byKey.tcpLb.subtotal).to.equal(0);
    });

    it('prices custom domains per-domain, not per-entry', async () => {
      // Two LB entries, 2 + 1 domains = 3 total. At 100000 per
      // domain = 300000 subtotal.
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES,
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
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
              },
              api: {
                provider: 'haproxy',
                mode: 'http',
                customDomains: ['api.foo.com'],
              },
            },
          }),
        },
      });
      const b = await engine.price(spec, CTX);
      expect(b.features.byKey.customDomains.units).to.equal(3);
      expect(b.features.byKey.customDomains.subtotal).to.equal(300000);
    });

    it('does not scale HTTP LB fee by instances (features are flat)', async () => {
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES,
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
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
      const b = await engine.price(spec, CTX);
      expect(b.features.byKey.httpLb.subtotal).to.equal(FIXTURE_FEES.httpLbFee);
    });

    it('separates placement, lifecycle, and security fee groups', async () => {
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES,
        featureFees: { ...FIXTURE_FEES, encryptedSpecFee: 30000000, gracefulShutdownFee: 15000000 },
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
      const spec = makeSpec({
        placement: { dataCenter: true },
        components: {
          web: makeComponent({
            imageAuth: 'creds-blob',
            shutdown: { gracefulTimeout: 300 },
          }),
        },
      });
      const b = await engine.price(spec, { ...CTX, isEncrypted: true });
      expect(b.features.byKey.dataCenter.subtotal).to.equal(FIXTURE_FEES.dataCenterFee);
      expect(b.features.byKey.gracefulShutdown.subtotal).to.equal(15000000);
      expect(b.features.byKey.encryptedSpec.subtotal).to.equal(30000000);
    });
  });

  describe('rate defaulting and validation', () => {
    it('defaults missing rate tags to 0', async () => {
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: { storageRate: 40000 },
        featureFees: {},
      });
      const spec = makeSpec();
      const b = await engine.price(spec, CTX);
      expect(b.commodity.cpu.rate).to.equal(0);
      expect(b.commodity.cpu.subtotal).to.equal(0);
    });

    it('rejects negative rates loudly', async () => {
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: { cpuRate: -1 },
        featureFees: {},
      });
      const spec = makeSpec();
      let err;
      try {
        await engine.price(spec, CTX);
      } catch (e) {
        err = e;
      }
      expect(err).to.be.instanceOf(TypeError);
      if (!(err instanceof TypeError)) throw err;
      expect(err.message).to.match(/cpuRate.*non-negative/);
    });

    it('rejects non-finite rates', async () => {
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: { cpuRate: Infinity },
        featureFees: {},
      });
      const spec = makeSpec();
      let err;
      try {
        await engine.price(spec, CTX);
      } catch (e) {
        err = e;
      }
      expect(err).to.be.instanceOf(TypeError);
    });
  });

  describe('gross and total', () => {
    it('reports grossMicrodollars as commodity + features (pre-adjustment)', async () => {
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES,
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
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
      const b = await engine.price(spec, CTX);
      expect(b.grossMicrodollars).to.equal(b.commodity.subtotal + b.features.subtotal);
    });

    it('applies the minPrice floor to tiny specs', async () => {
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: { ...FIXTURE_RATES, cpuRate: 1, memoryRate: 1, storageRate: 1 },
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
      const spec = makeSpec({
        components: {
          web: makeComponent({
            cpu: 0.1,
            memory: 100,
            rootFsGb: 1,
            persistentStorage: {
              sizeGb: 1,
              mounts: { '/data': { source: 'data', destination: '/data' } },
            },
            swapGb: 0,
          }),
        },
      });
      const b = await engine.price(spec, CTX);
      expect(b.adjustedMicrodollars).to.equal(FIXTURE_RATES.minPrice);
      expect(b.adjustedMicrodollars).to.be.above(b.grossMicrodollars);
    });

    it('converts adjustedMicrodollars to sats via oracle rate', async () => {
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: { ...FIXTURE_RATES, minPrice: 0, minPriceFluxSats: 0 },
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
      const spec = makeSpec();
      const b = await engine.price(spec, CTX);
      expect(b.total).to.equal(
        convertMicrodollarsToSats(b.adjustedMicrodollars, FIXTURE_ORACLE_RATE),
      );
    });

    it('includes ratesHeight from the pricing context', async () => {
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES,
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
      const spec = makeSpec();
      const b = await engine.price(spec, { ...CTX, height: 1234567 });
      expect(b.ratesHeight).to.equal(1234567);
    });
  });

  describe('discounts', () => {
    it('applies a "total" discount multiplicatively to gross', async () => {
      const engine = new PricingEngine({
        commodityRates: { ...FIXTURE_RATES, minPrice: 0, minPriceFluxSats: 0 },
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
        modifiers: discountOf(2000),
      });
      const spec = makeSpec();
      const b = await engine.price(spec, CTX);
      expect(b.adjustedMicrodollars).to.equal(Math.round(b.grossMicrodollars * 0.8));
    });

    it('applies a fractional-percent discount (5.3%) end to end', async () => {
      const engine = new PricingEngine({
        commodityRates: { ...FIXTURE_RATES, minPrice: 0, minPriceFluxSats: 0 },
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
        modifiers: discountOf(530),
      });
      const spec = makeSpec();
      const b = await engine.price(spec, CTX);
      expect(b.adjustedMicrodollars).to.equal(Math.round(b.grossMicrodollars * (1 - 530 / 10000)));
    });

    it('rejects a discount with an out-of-range basisPoints value', async () => {
      const engine = new PricingEngine({
        commodityRates: FIXTURE_RATES,
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
        modifiers: discountOf(10001),
      });
      const spec = makeSpec();
      let err;
      try {
        await engine.price(spec, CTX);
      } catch (e) {
        err = e;
      }
      expect(err).to.be.instanceOf(TypeError);
    });

  });

  describe('floor semantics (USD floor + FLUX backstop)', () => {
    it('uses the FLUX backstop when fluxUsdPriceE4 is null', async () => {
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES,
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: null,
      });
      const b = await engine.price(makeSpec(), CTX);
      expect(b.total).to.equal(FIXTURE_RATES.minPriceFluxSats);
      expect(b.fluxUsdPriceE4).to.equal(null);
    });

    it('picks the FLUX backstop when oracle makes sats amount tiny', async () => {
      // FLUX at $1000 → default spec microdollars convert to very few sats.
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES,
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: 10_000_000, // $1000/FLUX
      });
      const b = await engine.price(makeSpec(), CTX);
      expect(b.total).to.equal(FIXTURE_RATES.minPriceFluxSats);
    });

    it('minPrice floor raises adjustedMicrodollars above a cheap spec', async () => {
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: {
          cpuRate: 0, memoryRate: 0, storageRate: 0,
          stdPortRate: 0, premPortRate: 0, staticIpRate: 0,
          minPrice: 5_000_000,
          minPriceFluxSats: 0,
        },
        featureFees: {},
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
      const b = await engine.price(makeSpec(), CTX);
      expect(b.grossMicrodollars).to.equal(0);
      expect(b.adjustedMicrodollars).to.equal(5_000_000);
      expect(b.total).to.equal(convertMicrodollarsToSats(5_000_000, FIXTURE_ORACLE_RATE));
    });

    it('normal operation: oracle converts microdollars, backstop is inactive', async () => {
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES,
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
      const b = await engine.price(makeSpec(), CTX);
      expect(b.total).to.be.above(FIXTURE_RATES.minPriceFluxSats);
      expect(b.total).to.equal(
        convertMicrodollarsToSats(b.adjustedMicrodollars, FIXTURE_ORACLE_RATE),
      );
    });

    it('rejects non-number fluxUsdPriceE4 at construction', () => {
      expect(() => new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES,
        featureFees: FIXTURE_FEES,
        // @ts-expect-error a caller in plain JavaScript can pass a non-number rate
        fluxUsdPriceE4: 'not a number',
      })).to.throw(TypeError, /fluxUsdPriceE4/);
    });

    it('rejects negative fluxUsdPriceE4 at construction', () => {
      expect(() => new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES,
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: -100,
      })).to.throw(TypeError, /fluxUsdPriceE4/);
    });
  });

  describe('syncFee', () => {
    it('charges syncFee when any component has persistentStorage.sync', async () => {
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES,
        featureFees: { ...FIXTURE_FEES, syncFee: 12345678 },
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
      const spec = makeSpec({
        components: {
          web: makeComponent({
            rootFsGb: 2,
            persistentStorage: {
              sizeGb: 5,
              mounts: { '/data': { source: 'data', destination: '/data' } },
              sync: { mode: 'activeStandby' },
            },
          }),
        },
      });
      const b = await engine.price(spec, CTX);
      expect(b.features.byKey.sync.applies).to.equal(true);
      expect(b.features.byKey.sync.subtotal).to.equal(12345678);
    });

    it('does not charge syncFee when sync is null', async () => {
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES,
        featureFees: { ...FIXTURE_FEES, syncFee: 12345678 },
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
      const spec = makeSpec();
      const b = await engine.price(spec, CTX);
      expect(b.features.byKey.sync.applies).to.equal(false);
      expect(b.features.byKey.sync.subtotal).to.equal(0);
    });
  });

  describe('platform-feature fees (telemetry, mesh, contentBlobs)', () => {
    it('charges telemetryFee when spec.telemetry is set', async () => {
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES,
        featureFees: { ...FIXTURE_FEES, telemetryFee: 7_777_777 },
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
      const spec = makeSpec({
        telemetry: { provider: 'datadog', site: 'datadoghq.com', apiKey: 'x' },
      });
      const b = await engine.price(spec, CTX);
      expect(b.features.byKey.telemetry.subtotal).to.equal(7_777_777);
    });

    it('charges meshFee when spec.network.mesh is true', async () => {
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES,
        featureFees: { ...FIXTURE_FEES, meshFee: 8_888_888 },
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
      const spec = makeSpec({
        network: { mesh: true },
      });
      const b = await engine.price(spec, CTX);
      expect(b.features.byKey.mesh.subtotal).to.equal(8_888_888);
    });

    it('charges dnsLbFee when a component uses powerdns provider', async () => {
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES,
        featureFees: { ...FIXTURE_FEES, dnsLbFee: 9_999_999 },
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
      const spec = makeSpec({
        components: {
          web: makeComponent({
            ports: { dns: { containerPort: 8080, hostPort: 31002, protocol: 'tcp' } },
            loadBalancing: {
              dns: { provider: 'powerdns', strategy: 'roundRobin', ttl: 60 },
            },
          }),
        },
      });
      const b = await engine.price(spec, CTX);
      expect(b.features.byKey.dnsLb.subtotal).to.equal(9_999_999);
    });
  });

  describe('surcharges', () => {
    it('applies no surcharge with no modifiers', async () => {
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES,
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
      const spec = makeSpec();
      const b = await engine.price(spec, CTX);
      expect(b.surcharges).to.deep.equal([]);
      expect(b.adjustedMicrodollars).to.equal(b.grossMicrodollars);
    });

    it('applies a basis-points surcharge to commodity before discounts', async () => {
      const engine = new PricingEngine({
        commodityRates: FIXTURE_RATES,
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
        modifiers: surchargeOf(1000),
      });
      const spec = makeSpec();
      const b = await engine.price(spec, CTX);
      expect(b.surcharges).to.have.length(1);
      expect(b.adjustedMicrodollars).to.be.above(b.grossMicrodollars);
    });

    it('surcharges apply before discounts in the pipeline', async () => {
      const engine = new PricingEngine({
        commodityRates: { ...FIXTURE_RATES, minPrice: 0, minPriceFluxSats: 0 },
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
        modifiers: { ...surchargeOf(1000), ...discountOf(2000) },
      });
      const spec = makeSpec();
      const b = await engine.price(spec, CTX);
      expect(b.surcharges).to.have.length(1);
      expect(b.discounts).to.have.length(1);
      // 10% surcharge then 20% discount: net effect is below gross
      // but above what a bare 20% discount would produce.
      expect(b.adjustedMicrodollars).to.be.below(b.grossMicrodollars);
      expect(b.adjustedMicrodollars).to.be.above(Math.round(b.grossMicrodollars * 0.8));
    });

  });


  describe('duration scaling', () => {
    // No-floor engine so the linear scaling is visible in microdollars; the
    // default spec's per-period gross is cpu 750000 + memory 250000 +
    // storage 140000 = 1,140,000 microdollars.
    function makeEngine(rateOverrides = {}) {
      return new PricingEngine({
        modifiers: {},
        commodityRates: { ...FIXTURE_RATES, minPrice: 0, minPriceFluxSats: 0, ...rateOverrides },
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
    }
    const ONE_PERIOD = DEFAULT_STANDARD_PERIOD_SECONDS; // 2,640,000

    it('prices one standard period at scale factor 1.0 (scaled == per-period gross)', async () => {
      const engine = makeEngine();
      const b = await engine.price(makeSpec(), { ...CTX, duration: ONE_PERIOD });
      expect(b.standardPeriodSeconds).to.equal(ONE_PERIOD);
      expect(b.grossMicrodollars).to.equal(1140000);
      expect(b.scaledGrossMicrodollars).to.equal(1140000);
    });

    it('scales the base linearly with duration', async () => {
      const engine = makeEngine();
      const month = await engine.price(makeSpec(), { ...CTX, duration: ONE_PERIOD });
      const twoMonths = await engine.price(makeSpec(), { ...CTX, duration: ONE_PERIOD * 2 });
      const halfMonth = await engine.price(makeSpec(), { ...CTX, duration: ONE_PERIOD / 2 });
      expect(twoMonths.scaledGrossMicrodollars).to.equal(2 * month.scaledGrossMicrodollars);
      expect(halfMonth.scaledGrossMicrodollars).to.equal(month.scaledGrossMicrodollars / 2);
    });

    it('a year costs more than a month even after the duration discount', async () => {
      // A 12% discount for a term of a year: it lands on the SCALED base.
      const engine = new PricingEngine({
        commodityRates: { ...FIXTURE_RATES, minPrice: 0, minPriceFluxSats: 0 },
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
        modifiers: {
          durationBucket1MinSeconds: 31536000 - 2, durationBucket1DiscountBp: 0,
          durationBucket2MinSeconds: 31536000 - 1, durationBucket2DiscountBp: 0,
          durationBucket3MinSeconds: 31536000, durationBucket3DiscountBp: 1200,
        },
      });
      const month = await engine.price(makeSpec(), { ...CTX, duration: ONE_PERIOD });
      const year = await engine.price(makeSpec(), { ...CTX, duration: 31536000 });
      expect(month.discounts, 'a month does not reach the bucket').to.deep.equal([]);
      expect(year.discounts).to.have.lengthOf(1);
      // 365 days is ~11.95 periods, so at 12% off the year is ~10.5 months.
      expect(year.adjustedMicrodollars).to.be.closeTo(year.scaledGrossMicrodollars * 0.88, 1);
      expect(year.adjustedMicrodollars).to.be.above(10 * month.adjustedMicrodollars);
    });

    it('floors a sub-month spec at minPrice', async () => {
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES, // minPrice 990000
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
      // 1 day of a 1,140,000/period spec scales to ~37k microdollars, below the floor.
      const oneDay = await engine.price(makeSpec(), { ...CTX, duration: 86400 });
      expect(oneDay.scaledGrossMicrodollars).to.be.below(FIXTURE_RATES.minPrice);
      expect(oneDay.adjustedMicrodollars).to.equal(FIXTURE_RATES.minPrice);
    });

    it('scales feature fees with duration too', async () => {
      const engine = makeEngine();
      const lbComponent = makeComponent({
        ports: { http: { containerPort: 80, hostPort: 31001, protocol: 'tcp' } },
        loadBalancing: { http: { provider: 'haproxy', mode: 'http' } },
      });
      const month = await engine.price(makeSpec({ components: { web: lbComponent } }), { ...CTX, duration: ONE_PERIOD });
      const twoMonths = await engine.price(makeSpec({ components: { web: lbComponent } }), { ...CTX, duration: ONE_PERIOD * 2 });
      expect(month.scaledFeatureMicrodollars).to.be.above(0);
      expect(twoMonths.scaledFeatureMicrodollars).to.equal(2 * month.scaledFeatureMicrodollars);
    });

    // The gross must include the feature subtotal; this pins it on a spec that uses
    // features.
    it('adds the feature subtotal to the gross rather than reporting it beside one', async () => {
      const engine = makeEngine();
      const withFeature = makeComponent({
        ports: { http: { containerPort: 80, hostPort: 31001, protocol: 'tcp' } },
        loadBalancing: { http: { provider: 'haproxy', mode: 'http' } },
      });
      const priced = await engine.price(
        makeSpec({ components: { web: withFeature } }), { ...CTX, duration: ONE_PERIOD },
      );

      expect(priced.scaledFeatureMicrodollars, 'the fixture must actually price a feature')
        .to.be.above(0);
      expect(priced.scaledGrossMicrodollars)
        .to.equal(priced.scaledCommodityMicrodollars + priced.scaledFeatureMicrodollars);
      // and the commodity alone is not the whole answer
      expect(priced.scaledGrossMicrodollars).to.be.above(priced.scaledCommodityMicrodollars);
    });

    // Scaling is amount x duration / period, rounded half up.
    //
    // The arithmetic is written out rather than recomputed with the same helper —
    // 1,140,000 x 86,401 / 2,640,000 is 37,309 remainder 1,380,000, and that
    // remainder is above half the period, so the answer rounds up to 37,310. A
    // floor gives 37,309, which is the number this pins against.
    it('rounds a scaled amount half up, rather than flooring it', async () => {
      const engine = makeEngine();
      const priced = await engine.price(makeSpec(), { ...CTX, duration: 86401 });

      expect(priced.standardPeriodSeconds, 'the arithmetic below assumes this period')
        .to.equal(2640000);
      expect(priced.scaledGrossMicrodollars).to.equal(37310);
      expect(priced.scaledGrossMicrodollars, 'a floor would give 37309').to.not.equal(37309);
    });

    it('treats ttl=0 as a free cancellation: no scaling, no minPrice floor', async () => {
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES, // minPrice 990000
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
      const b = await engine.price(makeSpec(), { ...CTX, duration: 0 });
      expect(b.total).to.equal(0);
      expect(b.adjustedMicrodollars).to.equal(0);
      expect(b.isCancellation).to.equal(true);
    });

    it('reads standardPeriodSeconds from the rate map when present', async () => {
      const engine = makeEngine({ standardPeriodSeconds: 2592000 });
      const b = await engine.price(makeSpec(), { ...CTX, duration: 2592000 });
      expect(b.standardPeriodSeconds).to.equal(2592000);
      expect(b.scaledGrossMicrodollars).to.equal(b.grossMicrodollars);
    });

    it('defaults standardPeriodSeconds to the launch value when absent from rates', async () => {
      const engine = makeEngine();
      const b = await engine.price(makeSpec(), { ...CTX, duration: DEFAULT_STANDARD_PERIOD_SECONDS });
      expect(b.standardPeriodSeconds).to.equal(DEFAULT_STANDARD_PERIOD_SECONDS);
      expect(b.scaledGrossMicrodollars).to.equal(b.grossMicrodollars);
    });

    // The wire refuses a zero period at both doors, so a map carrying one is a
    // caller's; it is refused naming the field.
    it('refuses a zero standardPeriodSeconds rather than dividing by it', async () => {
      const engine = makeEngine({ standardPeriodSeconds: 0 });
      let caught = null;
      try {
        await engine.price(makeSpec(), { ...CTX, duration: 2592000 });
      } catch (e) { caught = e; }
      expect(caught, 'expected the engine to refuse the period').to.be.instanceOf(TypeError);
      if (!(caught instanceof TypeError)) throw caught;
      expect(caught.message).to.match(/standardPeriodSeconds/);
    });

    it('refuses a fractional period, which BigInt cannot take either', async () => {
      const engine = makeEngine({ standardPeriodSeconds: 2592000.5 });
      let caught = null;
      try {
        await engine.price(makeSpec(), { ...CTX, duration: 2592000 });
      } catch (e) { caught = e; }
      expect(caught, 'expected the engine to refuse the period').to.be.instanceOf(TypeError);
      if (!(caught instanceof TypeError)) throw caught;
      expect(caught.message).to.match(/standardPeriodSeconds/);
    });

    it('prices at the minimum the wire admits', async () => {
      const engine = makeEngine({ standardPeriodSeconds: MIN_STANDARD_PERIOD_SECONDS });
      const b = await engine.price(makeSpec(), { ...CTX, duration: MIN_STANDARD_PERIOD_SECONDS });
      expect(b.standardPeriodSeconds).to.equal(MIN_STANDARD_PERIOD_SECONDS);
      expect(b.scaledGrossMicrodollars).to.equal(b.grossMicrodollars);
    });

    it('requires ctx.duration (load-bearing, not silently defaulted)', async () => {
      const engine = makeEngine();
      const noDuration = { height: 1000, asOf: CTX.asOf };
      let threw = false;
      // @ts-expect-error a caller in plain JavaScript can omit the duration
      try { await engine.price(makeSpec(), noDuration); } catch (e) { threw = e instanceof TypeError; }
      expect(threw).to.equal(true);
    });

    // Seconds reach the BigInt arithmetic unrounded, and BigInt takes whole numbers
    // only. A fraction is refused, naming the field.
    it('rejects a fractional ctx.duration', async () => {
      const engine = makeEngine();
      let caught = null;
      try { await engine.price(makeSpec(), { ...CTX, duration: 100.5 }); } catch (e) { caught = e; }
      expect(caught).to.be.instanceOf(TypeError);
      if (!(caught instanceof TypeError)) throw caught;
      expect(caught.message).to.match(/duration/);
    });

    it('rejects a negative ctx.duration', async () => {
      const engine = makeEngine();
      let threw = false;
      try { await engine.price(makeSpec(), { ...CTX, duration: -1 }); } catch (e) { threw = e instanceof TypeError; }
      expect(threw).to.equal(true);
    });
  });

  describe('priceUpdate', () => {
    // No-floor engine with a 10% update discount; default spec newScaled at one
    // period = 1,140,000.
    /** @param {import('../../../src/chain/types.js').ModifierFields} [modifiers] */
    function makeEngine(modifiers = { updateDiscountBp: 1000 }) {
      return new PricingEngine({
        modifiers,
        commodityRates: { ...FIXTURE_RATES, minPrice: 0, minPriceFluxSats: 0 },
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
    }
    const ONE_PERIOD = DEFAULT_STANDARD_PERIOD_SECONDS;
    // Priced: with nothing metered before, every quantity the spec meters went
    // up, so the free-update rule finds the update not free.
    const PRORATE_CTX = {
      ...CTX,
      duration: ONE_PERIOD,
      oldScaledPriceMicrodollars: 1000000,
      remainingSeconds: 1320000, // half of oldTtl
      oldTtl: ONE_PERIOD,
      oldMetered: new Map(),
      recentEvents: [],
    };
    /** The same update of an unchanged spec: free under the network's rule. */
    /**
     * @param {import('../../../src/pricing/types.js').PriceableSpec} spec
     * @param {Partial<import('../../../src/pricing/types.js').PricingContext>} [extra]
     */
    async function freeCtx(spec, extra = {}) {
      const before = await makeEngine().price(spec, { ...CTX, duration: ONE_PERIOD });
      return { ...PRORATE_CTX, oldMetered: meteredQuantities(before), ...extra };
    }
    /** Five updates in the 24 hours before the update: the free allowance spent. */
    const SPENT = Array.from({ length: 5 }, (_, i) => ({
      type: 'fluxappupdate', timestamp: CTX.asOf - (i + 1) * 3600000,
    }));

    it('returns a FreeUpdateResult when the free-update rule rules the update free', async () => {
      const spec = makeSpec();
      const result = freeVerdict(await makeEngine().priceUpdate(spec, spec, await freeCtx(spec)));
      expect(result.free).to.equal(true);
      expect(result.reason).to.equal('free update');
    });

    it('passes a refusal through untouched - free-shaped past the allowance is not priceable', async () => {
      const spec = makeSpec();
      const result = await makeEngine().priceUpdate(spec, spec, await freeCtx(spec, { recentEvents: SPENT }));
      const refusal = freeVerdict(result);
      expect(refusal.reason).to.equal('rate limit: 5 updates in 24h (max 5)');
      expect(refusal.refused).to.equal(true);
      expect(refusal.free).to.equal(false);
      expect('total' in result ? result.total : undefined, 'a refusal carries no payable total').to.equal(undefined);
    });

    it('a cancellation is free even past the allowance - releasing resources is never rate-limited', async () => {
      const spec = makeSpec();
      const result = freeVerdict(await makeEngine().priceUpdate(spec, spec, await freeCtx(spec, { recentEvents: SPENT, duration: 0 })));
      expect(result.free).to.equal(true);
      expect(result.reason).to.equal('cancellation');
    });

    // A free update keeps the term it supersedes; once that term has ended,
    // nothing is left to keep, so the update buys a new one.
    describe('an update to an app whose term has ended', () => {
      const ENDED = { remainingSeconds: 0 };

      it('is never free: it is priced as a new term, with nothing left to credit', async () => {
        const spec = makeSpec();
        const renewal = await makeEngine().priceUpdate(spec, spec, await freeCtx(spec, ENDED));
        const priced = pricedUpdate(await makeEngine().priceUpdate(spec, spec, { ...PRORATE_CTX, ...ENDED }));
        expect(renewal).to.not.include({ free: true });
        expect(pricedUpdate(renewal).creditMicrodollars).to.equal(0);
        expect(pricedUpdate(renewal).total).to.be.above(0);
        expect(pricedUpdate(renewal).total).to.equal(priced.total);
      });

      it('is priced even when the free allowance is spent: it asks for a term, not a free change', async () => {
        const spec = makeSpec();
        const renewal = await makeEngine().priceUpdate(spec, spec, await freeCtx(spec, { ...ENDED, recentEvents: SPENT }));
        expect(renewal).to.not.include({ refused: true });
        expect(pricedUpdate(renewal).total).to.be.above(0);
      });

      it('is still a free cancellation at ttl 0', async () => {
        const spec = makeSpec();
        const cancel = freeVerdict(await makeEngine().priceUpdate(spec, spec, await freeCtx(spec, { ...ENDED, duration: 0 })));
        expect(cancel.free).to.equal(true);
        expect(cancel.reason).to.equal('cancellation');
      });

      it('control: with time left the same update is free', async () => {
        const spec = makeSpec();
        const update = freeVerdict(await makeEngine().priceUpdate(spec, spec, await freeCtx(spec)));
        expect(update.free).to.equal(true);
      });
    });

    // A renewal asks for a new term while the old one still runs: it is priced
    // as one, less the unused share of the old.
    describe('a renewal (extend)', () => {
      const RENEW = { extend: true };

      it('is never free: it is priced as a new term less the unused credit', async () => {
        const spec = makeSpec();
        const renewal = await makeEngine().priceUpdate(spec, spec, await freeCtx(spec, RENEW));
        const priced = pricedUpdate(await makeEngine().priceUpdate(spec, spec, PRORATE_CTX));
        expect(renewal).to.not.include({ free: true });
        expect(pricedUpdate(renewal).creditMicrodollars).to.equal(500000);
        expect(pricedUpdate(renewal).total).to.be.above(0);
        expect(pricedUpdate(renewal).total).to.equal(priced.total);
      });

      it('is priced even when the free allowance is spent', async () => {
        const spec = makeSpec();
        const renewal = await makeEngine().priceUpdate(spec, spec, await freeCtx(spec, { ...RENEW, recentEvents: SPENT }));
        expect(renewal).to.not.include({ refused: true });
        expect(pricedUpdate(renewal).total).to.be.above(0);
      });

      it('is still a free cancellation at ttl 0', async () => {
        const spec = makeSpec();
        const cancel = freeVerdict(await makeEngine().priceUpdate(spec, spec, await freeCtx(spec, { ...RENEW, duration: 0 })));
        expect(cancel.free).to.equal(true);
        expect(cancel.reason).to.equal('cancellation');
      });

      it('control: the same update without extend is free', async () => {
        const spec = makeSpec();
        const update = freeVerdict(await makeEngine().priceUpdate(spec, spec, await freeCtx(spec, { extend: false })));
        expect(update.free).to.equal(true);
      });

      it('refuses an extend that is not a boolean', async () => {
        const spec = makeSpec();
        let thrown = null;
        try {
          // @ts-expect-error a caller in plain JavaScript can pass a non-boolean extend
          await makeEngine().priceUpdate(spec, spec, await freeCtx(spec, { extend: 'true' }));
        } catch (e) {
          thrown = e;
        }
        expect(thrown).to.be.instanceOf(TypeError);
        if (!(thrown instanceof TypeError)) throw thrown;
        expect(thrown.message).to.match(/extend must be a boolean/);
      });
    });

    it('credits the unused fraction of the old subscription, discounting the net', async () => {
      const engine = makeEngine();
      const spec = makeSpec(); // newScaled = 1,140,000 at one period
      const b = pricedUpdate(await engine.priceUpdate(spec, spec, PRORATE_CTX));
      // credit = 1,000,000 x 0.5 = 500,000; net = 1,140,000 - 500,000 = 640,000;
      // chargeable = 640,000 x 0.9 = 576,000.
      expect(b.newScaledMicrodollars).to.equal(1140000);
      expect(b.creditMicrodollars).to.equal(500000);
      expect(b.chargeableMicrodollars).to.equal(576000);
      expect(b.total).to.equal(convertMicrodollarsToSats(576000, FIXTURE_ORACLE_RATE));
    });

    it('credits a term bought in FLUX at the rate the update is priced at', async () => {
      const engine = makeEngine();
      const spec = makeSpec();
      const oldTermPriceFluxSats = convertMicrodollarsToSats(1000000, FIXTURE_ORACLE_RATE);
      const { oldScaledPriceMicrodollars, ...rest } = PRORATE_CTX;
      const b = pricedUpdate(await engine.priceUpdate(spec, spec, { ...rest, oldTermPriceFluxSats }));
      // The FLUX term is worth $1.00 at this rate, half of it unused: the same
      // credit as a $1.00 term priced in dollars.
      expect(Math.abs(b.creditMicrodollars - 500000)).to.be.at.most(1);
      expect(b.oldScaledMicrodollars).to.equal(convertSatsToMicrodollars(oldTermPriceFluxSats, FIXTURE_ORACLE_RATE));
      expect(oldScaledPriceMicrodollars).to.equal(1000000);
    });

    it('refuses an old term priced in both units', async () => {
      const engine = makeEngine();
      const spec = makeSpec();
      let thrown = null;
      try {
        await engine.priceUpdate(spec, spec, { ...PRORATE_CTX, oldTermPriceFluxSats: 1 });
      } catch (error) { thrown = error; }
      expect(thrown).to.be.instanceOf(TypeError);
    });

    it('applies the discount to the net (new - credit), matching legacy — not to the gross', async () => {
      const engine = makeEngine();
      const spec = makeSpec();
      const b = pricedUpdate(await engine.priceUpdate(spec, spec, PRORATE_CTX));
      // legacy "on net": (1,140,000 - 500,000) x 0.9 = 576,000
      expect(b.chargeableMicrodollars).to.equal(576000);
      // the rejected "on gross" form would be 1,140,000 x 0.9 - 500,000 = 526,000
      expect(b.chargeableMicrodollars).to.not.equal(526000);
    });

    it('gives no credit when no time remains, charging the discounted new price', async () => {
      const engine = makeEngine();
      const spec = makeSpec();
      const b = pricedUpdate(await engine.priceUpdate(spec, spec, { ...PRORATE_CTX, remainingSeconds: 0 }));
      expect(b.creditMicrodollars).to.equal(0);
      // 1,140,000 x 0.9 = 1,026,000
      expect(b.chargeableMicrodollars).to.equal(1026000);
    });

    it('caps the credit at the full old price when remaining exceeds oldTtl', async () => {
      const engine = makeEngine();
      const spec = makeSpec();
      const b = pricedUpdate(await engine.priceUpdate(spec, spec, {
        ...PRORATE_CTX, remainingSeconds: ONE_PERIOD * 2,
      }));
      // capped credit = 1,000,000; net = 140,000; x 0.9 = 126,000
      expect(b.creditMicrodollars).to.equal(1000000);
      expect(b.chargeableMicrodollars).to.equal(126000);
    });

    it('lets the updateDiscountBp modifier drive the discount', async () => {
      const spec = makeSpec();
      const noCredit = { ...PRORATE_CTX, remainingSeconds: 0 };
      const none = pricedUpdate(await makeEngine({ updateDiscountBp: 0 }).priceUpdate(spec, spec, noCredit));
      const twenty = pricedUpdate(await makeEngine({ updateDiscountBp: 2000 }).priceUpdate(spec, spec, noCredit));
      expect(none.chargeableMicrodollars).to.equal(1140000);
      expect(twenty.chargeableMicrodollars).to.equal(912000); // 1,140,000 x 0.8
    });

    it('applies no update discount when the modifiers set none', async () => {
      const engine = makeEngine({});
      const spec = makeSpec();
      // no proration fields at all
      const ctx = {
        ...CTX, duration: ONE_PERIOD, oldMetered: new Map(), recentEvents: [],
      };
      const b = pricedUpdate(await engine.priceUpdate(spec, spec, ctx));
      expect(b.creditMicrodollars).to.equal(0);
      expect(b.updateDiscountBp).to.equal(0);
      expect(b.chargeableMicrodollars).to.equal(1140000);
    });

    it('floors a fully-credited update at minPrice', async () => {
      const engine = new PricingEngine({
        modifiers: {},
        commodityRates: FIXTURE_RATES, // minPrice 990000
        featureFees: FIXTURE_FEES,
        fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
      });
      const spec = makeSpec();
      // credit larger than the new price -> net 0 -> floored to minPrice.
      const b = pricedUpdate(await engine.priceUpdate(spec, spec, {
        ...PRORATE_CTX, oldScaledPriceMicrodollars: 5000000, remainingSeconds: ONE_PERIOD,
      }));
      expect(b.adjustedMicrodollars).to.equal(FIXTURE_RATES.minPrice);
    });

    it('treats a ttl=0 update as a free cancellation, even when not otherwise free', async () => {
      const engine = makeEngine();
      const spec = makeSpec();
      const b = freeVerdict(await engine.priceUpdate(spec, spec, { ...PRORATE_CTX, duration: 0 }));
      expect(b.free).to.equal(true);
      expect(b.reason).to.equal('cancellation');
    });

    it('equals price(newSpec) when there is no credit and no update discount', async () => {
      const engine = makeEngine({});
      const oldSpec = makeSpec({ components: { web: makeComponent({ cpu: 0.5 }) } });
      const newSpec = makeSpec({ components: { web: makeComponent({ cpu: 1.0 }) } });
      const ctx = {
        ...CTX, duration: ONE_PERIOD, oldMetered: new Map(), recentEvents: [],
      };
      const updateResult = pricedUpdate(await engine.priceUpdate(oldSpec, newSpec, ctx));
      const directResult = await engine.price(newSpec, ctx);
      expect(updateResult.total).to.equal(directResult.total);
      expect(updateResult.commodity.subtotal).to.equal(directResult.commodity.subtotal);
    });

    it('rejects a fractional oldTtl', async () => {
      let caught = null;
      try {
        await makeEngine().priceUpdate(makeSpec(), makeSpec(), { ...PRORATE_CTX, oldTtl: 2640000.5 });
      } catch (e) { caught = e; }
      expect(caught).to.be.instanceOf(TypeError);
      if (!(caught instanceof TypeError)) throw caught;
      expect(caught.message).to.match(/oldTtl/);
    });

    it('rejects a fractional remainingSeconds', async () => {
      let caught = null;
      try {
        await makeEngine().priceUpdate(makeSpec(), makeSpec(), { ...PRORATE_CTX, remainingSeconds: 1320000.5 });
      } catch (e) { caught = e; }
      expect(caught).to.be.instanceOf(TypeError);
      if (!(caught instanceof TypeError)) throw caught;
      expect(caught.message).to.match(/remainingSeconds/);
    });

    // The money beside them is not held to the same rule, and that asymmetry is the
    // point: a price is rounded on its way into the arithmetic, a count of seconds is
    // not, because a fraction of a second is a caller's mistake rather than a value.
    it('still takes a fractional old price, which is rounded rather than refused', async () => {
      const b = pricedUpdate(await makeEngine().priceUpdate(makeSpec(), makeSpec(), {
        ...PRORATE_CTX, oldScaledPriceMicrodollars: 1000000.4,
      }));
      expect(b.adjustedMicrodollars).to.be.a('number');
    });

    it('rejects an out-of-range updateDiscountBp modifier', async () => {
      const spec = makeSpec();
      let threw = false;
      try {
        await makeEngine({ updateDiscountBp: 20000 }).priceUpdate(spec, spec, PRORATE_CTX);
      } catch (e) { threw = e instanceof TypeError; }
      expect(threw).to.equal(true);
    });

    it('refuses an update discount in the context: it is a price modifier', async () => {
      const spec = makeSpec();
      let caught = null;
      try {
        // @ts-expect-error a caller in plain JavaScript can put the update discount in the context
        await makeEngine().priceUpdate(spec, spec, { ...PRORATE_CTX, updateDiscountBp: 1000 });
      } catch (e) { caught = e; }
      expect(caught).to.be.instanceOf(TypeError);
      if (!(caught instanceof TypeError)) throw caught;
      expect(caught.message).to.match(/read from modifiers\.updateDiscountBp/);
    });
  });
});
// ── What the free-update rule reads ──────────────────────────────────
//
// meteredQuantities is the free-update rule's only list of what the network
// charges for, so a quantity the pricer meters and this map omits is one an owner
// can increase for free. The check is structural: walk the breakdown and require
// every metered leaf to appear.
describe('meteredQuantities covers everything the pricer meters', () => {
  function engine() {
    return new PricingEngine({
      modifiers: {},
      commodityRates: FIXTURE_RATES, featureFees: FIXTURE_FEES, fluxUsdPriceE4: FIXTURE_ORACLE_RATE,
    });
  }

  // A leaf the pricer meters is one carrying an amount it multiplies by a rate.
  // `units`, `count` and `present` are the three spellings the breakdown uses.
  /**
   * @param {object} node
   * @param {string[]} [path]
   * @returns {Array<{path: string, amount: unknown}>}
   */
  function meteredLeaves(node, path = []) {
    /** @type {Array<{path: string, amount: unknown}>} */
    const found = [];
    for (const [key, value] of Object.entries(node)) {
      if (key === 'subtotal' || value == null || typeof value !== 'object') continue;
      const amount = ['units', 'count', 'present'].find((k) => k in value);
      if (amount) found.push({ path: [...path, key].join('.'), amount: Reflect.get(value, amount) });
      else found.push(...meteredLeaves(value, [...path, key]));
    }
    return found;
  }

  it('every metered commodity leaf is in the map', async () => {
    const b = await engine().price(makeSpec(), CTX);
    const leaves = meteredLeaves(b.commodity);
    // If this drops to a number someone recognises as "the ones I know about",
    // the walk has stopped finding things rather than the pricer stopping
    // metering them.
    expect(leaves.length, 'the walk found no metered commodity leaves').to.be.greaterThan(3);

    const map = meteredQuantities(b);
    /** @type {Record<string, string>} */
    const names = {
      cpu: 'cpu',
      memory: 'memory',
      storage: 'storage',
      'ports.standard': 'standardPorts',
      'ports.premium': 'premiumPorts',
      staticIp: 'staticIp',
    };
    for (const leaf of leaves) {
      expect(names, `commodity leaf ${leaf.path} is metered and has no entry in meteredQuantities`)
        .to.have.property(leaf.path);
      expect(map.has(names[leaf.path] ?? ''), `${leaf.path} missing from the map`).to.equal(true);
    }
  });

  it('every feature in the registry is in the map, by units', async () => {
    const map = meteredQuantities(await engine().price(makeSpec(), CTX));
    for (const entry of FEATURE_REGISTRY) {
      expect(map.has(`feature:${entry.key}`), `feature ${entry.key} missing from the map`).to.equal(true);
      expect(map.get(`feature:${entry.key}`)).to.be.a('number');
    }
    expect(FEATURE_REGISTRY.length).to.be.greaterThan(0);
  });

  it('carries the per-unit count, not a present/absent flag', async () => {
    // The distinction the free-update rule turns on: customDomains and
    // managedCerts are billed per unit, so one domain becoming fifty has to
    // read as an increase rather than as the same feature still being on.
    const perUnit = FEATURE_REGISTRY.filter((f) => f.feeKind === 'perUnit').map((f) => f.key);
    expect(perUnit, 'no per-unit features — this test has stopped testing anything').to.not.be.empty;

    /** @param {string[]} domains */
    const withDomains = (domains) => makeSpec({
      components: {
        web: makeComponent({
          // A load-balancing entry is keyed by a port name, so the port has to
          // be declared for the entry to attach to.
          ports: { http: { containerPort: 80, hostPort: 31001, protocol: 'tcp' } },
          loadBalancing: { http: { provider: 'haproxy', mode: 'http', customDomains: domains } },
        }),
      },
    });
    const one = await engine().price(withDomains(['a.example.com']), CTX);
    const many = await engine().price(
      withDomains(['a.example.com', 'b.example.com', 'c.example.com']), CTX,
    );

    expect(meteredQuantities(one).get('feature:customDomains')).to.equal(1);
    expect(meteredQuantities(many).get('feature:customDomains')).to.equal(3);
  });

  it('refuses anything that is not a breakdown', () => {
    // @ts-expect-error a caller in plain JavaScript can pass a non-breakdown
    expect(() => meteredQuantities(null)).to.throw(TypeError);
    // @ts-expect-error a caller in plain JavaScript can pass a non-breakdown
    expect(() => meteredQuantities({})).to.throw(TypeError);
    // @ts-expect-error a caller in plain JavaScript can pass a non-breakdown
    expect(() => meteredQuantities({ commodity: {} })).to.throw(TypeError);
  });
});

