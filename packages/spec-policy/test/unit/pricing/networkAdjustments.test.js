import { expect } from 'chai';
import { FluxAppSpecV9 } from '@runonflux/flux-spec';
import {
  networkSurcharges, networkDiscounts, networkFreeUpdate,
} from '../../../src/pricing/networkAdjustments.js';
import { PricingEngine, meteredQuantities } from '../../../src/pricing/PricingEngine.js';
import { PriceModifierHistory } from '../../../src/chain/PriceModifierHistory.js';
import { PRICE_NOTICE_SECONDS, SOFT_FORK_EFFECTIVE_DEPTH } from '../../../src/constants.js';

/** The launch values (config/bootstrap.json `modifier`). */
const MODIFIERS = {
  durationBucket1MinSeconds: 7776000,
  durationBucket1DiscountBp: 300,
  durationBucket2MinSeconds: 15552000,
  durationBucket2DiscountBp: 600,
  durationBucket3MinSeconds: 31536000,
  durationBucket3DiscountBp: 1200,
  instanceTier1Breakpoint: 10,
  instanceTier1SurchargeBp: 500,
  instanceTier2Breakpoint: 25,
  instanceTier2SurchargeBp: 1000,
  instanceTier3Breakpoint: 50,
  instanceTier3SurchargeBp: 1500,
};

const RATES = {
  cpuRate: 150000,
  memoryRate: 50000,
  storageRate: 20000,
  minPrice: 0,
  minPriceFluxSats: 0,
  stdPortRate: 0,
  premPortRate: 0,
  staticIpRate: 0,
};

const CTX = {
  height: 1000, duration: 2640000, asOf: Date.parse('2026-01-01T00:00:00Z'), isEncrypted: true,
};

/** @param {Record<string, unknown>} [overrides] */
function makeSpec(overrides = {}) {
  return FluxAppSpecV9.fromPrivateSubmission({
    version: 9,
    name: 'test-app',
    description: 'fixture',
    owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
    instances: 1,
    ttl: 2592000,
    contacts: { email: ['test@example.com'] },
    components: {
      web: {
        name: 'web',
        image: 'nginx:latest',
        cpu: 0.5,
        memory: 500,
        swapGb: 0,
        rootFsGb: 2,
      },
    },
    ...overrides,
  });
}

/**
 * The single entry a rule returns, or null when it returns none.
 * @template T
 * @param {T[]} entries
 * @returns {T | null}
 */
const only = (entries) => {
  expect(entries.length, 'at most one entry').to.be.at.most(1);
  return entries[0] ?? null;
};

describe('networkAdjustments', () => {
  describe('networkDiscounts', () => {
    /** @type {Array<[string, 1 | 2 | 3, number]>} */
    const cases = [
      ['duration-90d', 1, 300],
      ['duration-180d', 2, 600],
      ['duration-365d', 3, 1200],
    ];
    for (const [name, bucket, bp] of cases) {
      const min = MODIFIERS[`durationBucket${bucket}MinSeconds`];

      it(`applies ${name} from exactly its minimum`, () => {
        const entry = only(networkDiscounts(min, MODIFIERS));
        expect(entry).to.deep.include({
          name, type: 'basisPoints', value: bp, target: 'total',
        });
      });

      it(`does not apply ${name} one second short of its minimum`, () => {
        const entry = only(networkDiscounts(min - 1, MODIFIERS));
        expect(entry?.name).to.not.equal(name);
      });
    }

    it('applies nothing below the shortest bucket', () => {
      expect(networkDiscounts(MODIFIERS.durationBucket1MinSeconds - 1, MODIFIERS)).to.deep.equal([]);
    });

    it('applies only the longest bucket the term reaches', () => {
      const entry = only(networkDiscounts(10 * MODIFIERS.durationBucket3MinSeconds, MODIFIERS));
      expect(entry?.name).to.equal('duration-365d');
    });

    it('applies nothing with no modifiers', () => {
      expect(networkDiscounts(10 * MODIFIERS.durationBucket3MinSeconds, {})).to.deep.equal([]);
    });
  });

  describe('networkSurcharges', () => {
    /** @type {Array<[string, 1 | 2 | 3, number]>} */
    const cases = [
      ['instance-tier-1', 1, 500],
      ['instance-tier-2', 2, 1000],
      ['instance-tier-3', 3, 1500],
    ];
    for (const [name, tier, bp] of cases) {
      const breakpoint = MODIFIERS[`instanceTier${tier}Breakpoint`];

      it(`applies ${name} from exactly its breakpoint`, () => {
        const entry = only(networkSurcharges({ instances: breakpoint }, MODIFIERS));
        expect(entry).to.deep.include({
          name, type: 'basisPoints', value: bp, target: 'commodity',
        });
      });

      it(`does not apply ${name} one instance short of its breakpoint`, () => {
        const entry = only(networkSurcharges({ instances: breakpoint - 1 }, MODIFIERS));
        expect(entry?.name).to.not.equal(name);
      });
    }

    it('applies nothing below the first tier', () => {
      expect(networkSurcharges({ instances: MODIFIERS.instanceTier1Breakpoint - 1 }, MODIFIERS)).to.deep.equal([]);
    });

    it('applies only the highest tier the count reaches', () => {
      expect(only(networkSurcharges({ instances: 1000 }, MODIFIERS))?.name).to.equal('instance-tier-3');
    });

    it('counts a spec without an instance count as one instance', () => {
      /** @param {number} first */
      const from = (first) => ({
        ...MODIFIERS, instanceTier1Breakpoint: first, instanceTier2Breakpoint: 25, instanceTier3Breakpoint: 50,
      });
      expect(only(networkSurcharges({}, from(1)))?.name).to.equal('instance-tier-1');
      expect(networkSurcharges({}, from(2))).to.deep.equal([]);
    });

    it('applies nothing with no modifiers', () => {
      expect(networkSurcharges({ instances: 1000 }, {})).to.deep.equal([]);
    });
  });

  describe('in the engine', () => {
    /** @param {import('../../../src/chain/types.js').ModifierFields} modifiers */
    const engine = (modifiers) => new PricingEngine({
      commodityRates: RATES, featureFees: {}, modifiers,
    });

    it('surcharges the resources of a spec at a tier, and only at a tier', async () => {
      const at = makeSpec({ instances: MODIFIERS.instanceTier1Breakpoint });
      const below = makeSpec({ instances: MODIFIERS.instanceTier1Breakpoint - 1 });
      const plain = await engine({}).price(at, CTX);
      const priced = await engine(MODIFIERS).price(at, CTX);
      expect(priced.surcharges.map((e) => e.name)).to.deep.equal(['instance-tier-1']);
      expect(priced.adjustedMicrodollars).to.be.closeTo(plain.adjustedMicrodollars * 1.05, 1);
      expect((await engine(MODIFIERS).price(below, CTX)).surcharges).to.deep.equal([]);
    });

    it('discounts a term that reaches a bucket, and only one that does', async () => {
      const spec = makeSpec();
      const long = { ...CTX, duration: MODIFIERS.durationBucket1MinSeconds };
      const short = { ...CTX, duration: MODIFIERS.durationBucket1MinSeconds - 1 };
      const plain = await engine({}).price(spec, long);
      const priced = await engine(MODIFIERS).price(spec, long);
      expect(priced.discounts.map((e) => e.name)).to.deep.equal(['duration-90d']);
      expect(priced.adjustedMicrodollars).to.be.closeTo(plain.adjustedMicrodollars * 0.97, 1);
      expect((await engine(MODIFIERS).price(spec, short)).discounts).to.deep.equal([]);
    });
  });

  describe('networkFreeUpdate', () => {
    const engine = new PricingEngine({ commodityRates: RATES, featureFees: {}, modifiers: {} });
    const spec = makeSpec();
    /**
     * @param {{oldMetered?: Map<string, number>, recentEvents?: import('../../../src/pricing/types.js').AppEvent[]}} [extra]
     */
    async function ctxFor(extra = {}) {
      const metered = meteredQuantities(await engine.price(spec, CTX));
      return {
        oldMetered: metered, newMetered: metered, recentEvents: [], asOf: CTX.asOf, ...extra,
      };
    }

    it('rules an unchanged spec free', async () => {
      expect(networkFreeUpdate(spec, spec, await ctxFor())).to.include({ free: true });
    });

    it('collapses a plain rejection to null, so the update is priced', async () => {
      expect(networkFreeUpdate(spec, spec, await ctxFor({ oldMetered: new Map() }))).to.equal(null);
    });

    it('passes a refusal through, so the update is not priced', async () => {
      const spent = Array.from({ length: 5 }, (_, i) => ({
        type: 'fluxappupdate', timestamp: CTX.asOf - (i + 1) * 3600000,
      }));
      expect(networkFreeUpdate(spec, spec, await ctxFor({ recentEvents: spent })))
        .to.include({ free: false, refused: true });
    });

    it('reads no recent updates as none', async () => {
      const { recentEvents, ...ctx } = await ctxFor();
      expect(networkFreeUpdate(spec, spec, ctx)).to.include({ free: true });
    });
  });

  describe('PricingEngine.at', () => {
    const AT = { time: 1_800_000_000, height: 2_000_000 };

    /**
     * A history whose resolveAt records the moment it was asked about.
     * @template T
     * @param {T} value
     */
    function history(value) {
      /** @type {import('../../../src/chain/types.js').PriceMoment[]} */
      const asked = [];
      return {
        asked,
        resolveAt: (/** @type {import('../../../src/chain/types.js').PriceMoment} */ at) => { asked.push(at); return value; },
      };
    }

    it('resolves each history at the moment priced', async () => {
      const prices = history(RATES);
      const rates = history({ fluxUsdPriceE4: 10000 });
      const modifiers = history(MODIFIERS);
      const engine = PricingEngine.at({ prices, rates, modifiers }, AT);
      for (const h of [prices, rates, modifiers]) expect(h.asked).to.deep.equal([AT]);

      const direct = new PricingEngine({
        commodityRates: RATES, featureFees: RATES, fluxUsdPriceE4: 10000, modifiers: MODIFIERS,
      });
      const spec = makeSpec({ instances: 50 });
      const ctx = { ...CTX, duration: MODIFIERS.durationBucket3MinSeconds };
      expect(await engine.price(spec, ctx)).to.deep.equal(await direct.price(spec, ctx));
    });

    it('takes no rates, no FLUX/USD rate and no adjustments from null histories', async () => {
      const engine = PricingEngine.at({ prices: null, rates: null, modifiers: null }, AT);
      const breakdown = await engine.price(makeSpec({ instances: 50 }), CTX);
      expect(breakdown.surcharges).to.deep.equal([]);
      expect(breakdown.discounts).to.deep.equal([]);
      expect(breakdown.fluxUsdPriceE4).to.equal(null);
      expect(engine.fiatPriceOf(100000000)).to.equal(null);
    });

    it('takes no FLUX/USD rate when no rate message is in force', () => {
      const engine = PricingEngine.at({ prices: null, rates: history(null), modifiers: null }, AT);
      expect(engine.fiatPriceOf(100000000)).to.equal(null);
    });

    it('applies a modifier only once it counts at the moment', async () => {
      const h = new PriceModifierHistory();
      h.add({ fields: MODIFIERS, unknown: new Map(), bytesConsumed: 0 }, 1000, 0, 1000 * PRICE_NOTICE_SECONDS);
      /**
       * @param {number} height
       * @returns {import('../../../src/chain/types.js').PriceMoment}
       */
      const atHeight = (height) => ({ time: height * PRICE_NOTICE_SECONDS, height });
      const spec = makeSpec({ instances: 50 });
      const before = PricingEngine.at({ prices: history(RATES), rates: null, modifiers: h }, atHeight(1000 + SOFT_FORK_EFFECTIVE_DEPTH - 1));
      const after = PricingEngine.at({ prices: history(RATES), rates: null, modifiers: h }, atHeight(1000 + SOFT_FORK_EFFECTIVE_DEPTH));
      expect((await before.price(spec, CTX)).surcharges).to.deep.equal([]);
      expect((await after.price(spec, CTX)).surcharges.map((e) => e.name)).to.deep.equal(['instance-tier-3']);
    });
  });

  describe('PricingEngine.inForceAt and PricingEngine.from', () => {
    const AT = { time: 1_800_000_000, height: 2_000_000 };
    /**
     * @template T
     * @param {T} value
     */
    const resolved = (value) => ({ resolveAt: () => value });
    // The private fixture spec pays the encryptedSpec fee, so a feature fee shows.
    const PRICES = { ...RATES, encryptedSpecFee: 2_000_000 };

    it('gives the prices, FLUX/USD rate and modifiers in force as plain data', () => {
      const inForce = PricingEngine.inForceAt({
        prices: resolved(PRICES), rates: resolved({ timestamp: 1, fluxUsdPriceE4: 653 }), modifiers: resolved(MODIFIERS),
      }, AT);
      expect(inForce).to.deep.equal({ prices: PRICES, fluxUsdPriceE4: 653, modifiers: MODIFIERS });
      expect(JSON.parse(JSON.stringify(inForce))).to.deep.equal(inForce);
    });

    it('gives nothing in force from null histories', () => {
      expect(PricingEngine.inForceAt({ prices: null, rates: null, modifiers: null }, AT))
        .to.deep.equal({ prices: {}, fluxUsdPriceE4: null, modifiers: {} });
    });

    it('rebuilds, from the prices in force sent as JSON, the engine at the moment', async () => {
      const histories = {
        prices: resolved(PRICES), rates: resolved({ timestamp: 1, fluxUsdPriceE4: 653 }), modifiers: resolved(MODIFIERS),
      };
      const served = JSON.parse(JSON.stringify(PricingEngine.inForceAt(histories, AT)));
      const spec = makeSpec({ instances: 50 });
      const ctx = { ...CTX, duration: MODIFIERS.durationBucket3MinSeconds };
      const local = await PricingEngine.from(served).price(spec, ctx);
      expect(local).to.deep.equal(await PricingEngine.at(histories, AT).price(spec, ctx));
      expect(local.surcharges, 'the modifiers arrived').to.have.lengthOf(1);
    });

    it('prices the features with the price message\'s fees', async () => {
      const engine = PricingEngine.from({ prices: PRICES, fluxUsdPriceE4: 10000, modifiers: {} });
      const breakdown = await engine.price(makeSpec(), CTX);
      expect(breakdown.features.subtotal, 'the encryptedSpec fee').to.be.above(0);
    });
  });

  describe('fiatPriceOf', () => {
    // 1.4 FLUX at $1/FLUX: $1.40, which rounds up to 1.49; a 10% markup takes
    // it to $1.54, which rounds up to 1.99.
    const FEE = 140000000;
    /**
     * @param {import('../../../src/chain/types.js').ModifierFields} modifiers
     * @param {number | null} [fluxUsdPriceE4]
     */
    const engine = (modifiers, fluxUsdPriceE4 = 10000) => new PricingEngine({
      commodityRates: RATES, featureFees: {}, modifiers, fluxUsdPriceE4,
    });

    it('prices the fee at the FLUX/USD rate, rounded up to .49/.99', () => {
      expect(engine({}).fiatPriceOf(FEE)).to.equal(1.49);
    });

    it('applies the fiat markup in force', () => {
      expect(engine({ fiatMarkupBp: 1000 }).fiatPriceOf(FEE)).to.equal(1.99);
    });

    it('takes a fee in bigint satoshis', () => {
      expect(engine({ fiatMarkupBp: 1000 }).fiatPriceOf(BigInt(FEE))).to.equal(1.99);
    });

    it('is null with no FLUX/USD rate', () => {
      expect(engine({ fiatMarkupBp: 1000 }, null).fiatPriceOf(FEE)).to.equal(null);
    });

    it('is null at a zero FLUX/USD rate', () => {
      expect(engine({ fiatMarkupBp: 1000 }, 0).fiatPriceOf(FEE)).to.equal(null);
    });
  });
});
