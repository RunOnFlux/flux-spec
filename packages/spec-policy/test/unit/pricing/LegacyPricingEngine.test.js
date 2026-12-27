import { expect } from 'chai';
import { Chain, Placement, V9_ACTIVATION } from '@runonflux/flux-spec';
/** @import { FluxAppSpecV9 } from '@runonflux/flux-spec' */
import {
  LegacyPricingEngine,
  legacyDiscounts,
  legacyDurationDiscount,
  applyLegacyDiscounts,
  LEGACY_PRICING_HEIGHTS,
  legacyDefaultExpire,
  unusedSubscriptionFraction,
} from '../../../src/pricing/LegacyPricingEngine.js';

/**
 * A v1-v8 spec as these tests build it: what legacy pricing reads, and the v8
 * fields it must leave alone.
 * @typedef {import('../../../src/pricing/types.js').ReadableLegacySpec & {staticip: boolean, hasActiveStandbySyncthing: () => boolean}} LegacyDouble
 */

/**
 * The engine under test, holding whichever card a case needs.
 * @param {import('../../../src/pricing/types.js').LegacyRateCard} card
 */
const engineWith = (card) => new LegacyPricingEngine({ chainRates: [{ height: 0, ...card }] });
/**
 * @param {import('../../../src/pricing/types.js').LegacySpec} spec
 * @param {number} height
 * @param {import('../../../src/pricing/types.js').LegacyRateCard} card
 */
const legacyMonthlyPrice = (spec, height, card) => engineWith(card).monthlyPrice(spec, height, card);

/**
 * A monthly price the USD floor does not set, which monthlyPrice answers as a number.
 * @param {number | string} price
 */
function asNumber(price) {
  if (typeof price !== 'number') throw new Error(`expected a number, got ${JSON.stringify(price)}`);
  return price;
}

/**
 * The height an activation takes effect on a chain; every one these tests read is scheduled.
 * @param {import('@runonflux/flux-spec').Activation} activation
 * @param {Chain} chain
 */
function heightOn(activation, chain) {
  const height = activation.heightOn(chain);
  if (height === null) throw new Error(`the activation is not scheduled on ${chain.name}`);
  return height;
}

/** The height v9 starts at on `V9_CHAIN`, above every other pricing height. */
const V9_AT = 3_223_500;

/** Mainnet's rules, with v9 scheduled. */
const V9_CHAIN = Chain.HARNESS.withActivations([[V9_ACTIVATION, V9_AT]]);

/**
 * @param {LegacyDouble} spec
 * @returns {LegacyDouble} the spec on `V9_CHAIN`
 */
const onV9Chain = (spec) => ({ ...spec, chain: V9_CHAIN });

/**
 * These cover what a comparison against the apps on chain cannot reach: the
 * flat-rate extra-instance rule, the before-and-after of each pricing height,
 * and the floor on the flat v1-v3 branch, which such a comparison cannot see
 * because `quote()` floors the final number anyway. The flat cases below are
 * held to literals for that reason.
 */

/** The chain's own card. Note it carries no minUSDPrice — that is the point. */
const CHAIN_RATES = {
  cpu: 0.03, ram: 0.0006, hdd: 0.0015, port: 2, scope: 4, staticip: 3, minPrice: 0.01,
};

/** The operator's USD table, which is what the customer quote is priced with. */
const USD_RATES = { ...CHAIN_RATES, minUSDPrice: 0.99 };

const NOW = 2_900_000;

/**
 * @typedef {object} SpecOptions
 * @property {number} [version]
 * @property {number} [cpu]
 * @property {number} [memoryMb]
 * @property {number} [storageGb]
 * @property {number[]} [ports]
 * @property {number} [instances]
 * @property {boolean} [staticip]
 * @property {string[]} [nodes]
 * @property {string | null} [enterprise]
 * @property {boolean} [syncthing]
 */

/**
 * A spec answering only what pricing asks of it.
 * @param {SpecOptions} [options]
 * @returns {LegacyDouble}
 */
function specOf({
  version = 8, cpu = 1, memoryMb = 1000, storageGb = 10, ports = [],
  instances = 1, staticip = false, nodes = [], enterprise = null, syncthing = false,
} = {}) {
  /** @type {import('../../../src/pricing/types.js').LegacyComponent} */
  const component = {
    name: 'c', cpu, memory: memoryMb, hostPorts: () => ports,
  };
  return {
    name: 'legacy-app',
    chain: Chain.MAIN,
    version,
    expire: null,
    pricesFlatPerApp: version <= 3,
    instances,
    staticip,
    isEncrypted: Boolean(enterprise),
    placement: Placement.from({
      staticIp: staticip,
      targetIps: nodes,
      targetOutpoints: [],
      targetOperators: [],
    }),
    resourceTotals: () => ({
      cpu, memoryMb, storageGb, rootFsGb: 0, swapGb: 0, hostDiskGb: storageGb, componentCount: 1,
    }),
    hostPorts: () => component.hostPorts(),
    componentEntries: () => [['c', component]],
    getComponent: (name) => (name === component.name ? component : undefined),
    hasActiveStandbySyncthing: () => syncthing,
  };
}

// A v9 spec states its term as ttl seconds; the v1-v8 engine prices a term of
// expire blocks, so its spec type refuses a v9 spec.
describe('LegacyPricingEngine takes a v1-v8 spec', () => {
  it('and its type refuses a v9 spec', () => {
    /** @param {FluxAppSpecV9} spec */
    const priceV9 = (spec) => legacyMonthlyPrice(
      // @ts-expect-error a v9 spec has no expire
      spec,
      0,
      CHAIN_RATES,
    );
    expect(priceV9).to.be.a('function');
  });
});

describe('LegacyPricingEngine.monthlyPrice', () => {
  it('refuses to be built without a rate card', () => {
    expect(() => new LegacyPricingEngine({ chainRates: [] }))
      .to.throw(/chainRates must be a non-empty array/);
  });

  it('prices v1-v3 flat, with no scope or static IP fee', () => {
    // Those fields did not exist at v1-v3, so an old spec carrying node
    // pinning or a static IP flag is still priced on resources alone.
    const bare = legacyMonthlyPrice(specOf({ version: 3 }), NOW, CHAIN_RATES);
    const decorated = legacyMonthlyPrice(
      specOf({ version: 3, staticip: true, nodes: ['a'] }), NOW, CHAIN_RATES,
    );
    expect(decorated).to.equal(bare);
  });

  it('charges the scope fee for a node-pinned app and for an encrypted one', () => {
    const open = legacyMonthlyPrice(specOf(), NOW, CHAIN_RATES);
    const pinned = legacyMonthlyPrice(specOf({ nodes: ['a'] }), NOW, CHAIN_RATES);
    const sealed = legacyMonthlyPrice(specOf({ enterprise: 'blob' }), NOW, CHAIN_RATES);
    expect(pinned).to.be.above(asNumber(open));
    // Same fee for the same reason: it can only run where it can be opened.
    // Asked through isEncrypted, so a DECRYPTED enterprise spec still pays it —
    // it has no `enterprise` field left.
    expect(sealed).to.equal(pinned);
  });

  describe('a sealed v8 spec, which states no resources', () => {
    // What a sealed spec answers: its clear fields, and null for its resources
    // and ports. The network prices its stored form, which lists no components,
    // so only what it states in the clear is charged.
    /**
     * @param {SpecOptions} [options]
     * @returns {import('../../../src/pricing/types.js').LegacySpec}
     */
    const sealedV8 = ({ instances = 1, staticip = false, nodes = [] } = {}) => {
      const clear = specOf({
        instances, staticip, nodes, enterprise: 'blob',
      });
      return {
        name: clear.name,
        chain: clear.chain,
        version: clear.version,
        expire: clear.expire,
        instances: clear.instances,
        isEncrypted: true,
        pricesFlatPerApp: clear.pricesFlatPerApp,
        placement: clear.placement,
        resourceTotals: () => null,
        hostPorts: () => null,
      };
    };

    it('charges the scope fee and nothing for resources or ports', () => {
      // (scope 4) / 3, ceiled to the cent.
      expect(legacyMonthlyPrice(sealedV8(), NOW, CHAIN_RATES)).to.equal(1.34);
    });

    it('adds static IP and extra instances as for any v4+ spec', () => {
      // (scope 4 + staticip 3) / 3 = 2.34 per instance; two more instances,
      // each ceiled separately, give 2.34 + 4.68.
      expect(legacyMonthlyPrice(sealedV8({ instances: 3, staticip: true }), NOW, CHAIN_RATES)).to.equal(7.02);
    });

    it('prices a registration fee from the same figure', () => {
      const engine = engineWith(CHAIN_RATES);
      expect(engine.registrationFee(sealedV8(), NOW)).to.equal(134_000_000n);
    });
  });

  it('quotes a third of the whole, three instances being the unit', () => {
    // The divide-by-three is the easiest thing to lose in a move, and losing it
    // triples every price on the network.
    const one = legacyMonthlyPrice(specOf({ instances: 1 }), NOW, CHAIN_RATES);
    const three = legacyMonthlyPrice(specOf({ instances: 3 }), NOW, CHAIN_RATES);
    expect(three).to.be.closeTo(Number(one) * 3, 0.02);
  });

  it('charges a flat floor per extra instance when the price is tiny', () => {
    // Below half a FLUX, multiplying out rounds to almost nothing, so each
    // extra instance is charged 0.50 instead.
    const tiny = specOf({
      cpu: 0.1, memoryMb: 100, storageGb: 0.5, instances: 5,
    });
    const price = legacyMonthlyPrice(tiny, NOW, CHAIN_RATES);
    const single = legacyMonthlyPrice({ ...tiny, instances: 1 }, NOW, CHAIN_RATES);
    expect(price).to.equal(asNumber(single) + 4 * 0.50);
  });

  it('ignores extra instances below the height the rule began', () => {
    const before = heightOn(LEGACY_PRICING_HEIGHTS.minimumForExtraInstances, Chain.MAIN) - 1;
    const many = specOf({ instances: 9 });
    expect(legacyMonthlyPrice(many, before, CHAIN_RATES))
      .to.equal(legacyMonthlyPrice(specOf({ instances: 1 }), before, CHAIN_RATES));
  });

  it('applies the USD floor only when the rate card carries one', () => {
    // The same function is called with two different cards. The chain's has no
    // minUSDPrice and the floor must not appear from nowhere; the operator's
    // does, and a cheap app lands on it.
    const cheap = specOf({ cpu: 0.1, memoryMb: 100, storageGb: 0.5 });
    expect(legacyMonthlyPrice(cheap, NOW, CHAIN_RATES)).to.be.below(0.99);
    expect(legacyMonthlyPrice(cheap, NOW, USD_RATES)).to.equal('0.99');
  });

  it('does not apply the USD floor below the height it began', () => {
    const before = heightOn(LEGACY_PRICING_HEIGHTS.minimumPriceOnThreeInstances, Chain.MAIN) - 1;
    const cheap = specOf({ cpu: 0.1, memoryMb: 100, storageGb: 0.5 });
    expect(legacyMonthlyPrice(cheap, before, USD_RATES)).to.be.below(0.99);
  });

  it('never returns less than the card floor on the v1-v3 path', () => {
    const nothing = specOf({
      version: 2, cpu: 0, memoryMb: 0, storageGb: 0,
    });
    expect(legacyMonthlyPrice(nothing, NOW, CHAIN_RATES)).to.equal(CHAIN_RATES.minPrice);
  });

  it('does not apply the USD floor to a flat v1-v3 spec', () => {
    // Released pricing carries that floor in its TIERED v1-v3 block and not in
    // the flat one beside it. Held to the literal rather than to the card, so
    // it reads as the rate the resources cost and not as "whatever we compute".
    const cheap = specOf({
      version: 3, cpu: 0.1, memoryMb: 100, storageGb: 0.5,
    });
    expect(legacyMonthlyPrice(cheap, NOW, USD_RATES)).to.equal(0.04);
  });

  it('does apply it to a v4+ spec — the same card, the other branch', () => {
    // The control. Without it, removing the floor everywhere would pass above.
    const cheap = specOf({ version: 8, cpu: 0.1, memoryMb: 100, storageGb: 0.5 });
    expect(Number(legacyMonthlyPrice(cheap, NOW, USD_RATES))).to.equal(USD_RATES.minUSDPrice);
  });
});

describe('LegacyPricingEngine.quote — where the flat rate is read', () => {
  // The quote reads two multipliers off the card that the monthly price does
  // not. Both neutral here: this is about which figure the credit is taken from.
  const QUOTE_RATES = { ...USD_RATES, multiplier: 1, fluxmultiplier: 1 };

  const engine = () => new LegacyPricingEngine({
    chainRates: [{ height: 0, ...CHAIN_RATES }],
    usdRates: QUOTE_RATES,
    fluxUsdRate: 0.5,
  });

  // A v3 app whose resources cost 0.756 a month — under the floor, which is
  // the only place the two readings differ.
  /** @param {number} expire */
  const belowFloor = (expire) => ({
    ...specOf({
      version: 3, cpu: 2, memoryMb: 1000, storageGb: 100,
    }),
    expire,
  });

  const YEAR = 1_056_000;

  it('quotes a registration at the USD floor either way', () => {
    // `quote` floors the final number itself, so nothing a customer pays to
    // register moves.
    const quoted = engine().quote(belowFloor(88_000), { height: NOW });
    expect(quoted.usd).to.equal(USD_RATES.minUSDPrice);
  });

  it('prices an update from the rate the resources cost, not from the floor', () => {
    // This figure is read twice on an update — as the base for the new term and
    // as the rate the unused part of the old one is credited at — so a floor
    // applied to it moves both, and which way the total lands depends on which
    // side it binds. Here it binds on both: 3.21 against the 4.18 the floored
    // reading gives.
    const previous = { spec: belowFloor(YEAR), height: NOW - (YEAR / 2) };
    const quoted = engine().quote(belowFloor(YEAR), { height: NOW, previous });

    // 3.21 before the dollar price is rounded up to .49/.99.
    expect(quoted.usd).to.equal(3.49);
  });
});

describe('LegacyPricingEngine.quote — the quote follows consensus', () => {
  const QUOTE_RATES = { ...USD_RATES, multiplier: 1, fluxmultiplier: 1 };
  // A FLUX rate so high the dollar price converts to almost nothing, so the
  // FLUX figure is whichever floor binds.
  const RICH_FLUX = 1_000_000;
  const PRICIER = { ...CHAIN_RATES, cpu: 0.3, ram: 0.006, hdd: 0.015 };

  /** @param {import('../../../src/pricing/types.js').LegacyChainRateCard[]} chainRates */
  const engine = (chainRates) => new LegacyPricingEngine({
    chainRates, usdRates: QUOTE_RATES, fluxUsdRate: RICH_FLUX,
  });
  const spec = specOf();

  it('quotes a free update free when the chain charges it only the minimum', () => {
    const e = engine([{ height: 0, ...CHAIN_RATES }]);
    const previous = { spec, height: NOW - 1 };
    expect(e.updateFee(spec, spec, NOW, NOW - 1)).to.equal(BigInt(Math.round(CHAIN_RATES.minPrice * 1e8)));

    expect(e.quote(spec, { height: NOW, previous, free: true })).to.deep.equal({ usd: 0, flux: 0, fluxDiscount: 0 });
  });

  it('quotes what the chain charges when its predecessor\'s term was bought at another card, free or not', () => {
    // The previous term was bought at the cheaper card; the chain credits it at
    // that card, so an update that changes nothing still owes the difference.
    const at = V9_AT;
    const v9Spec = onV9Chain(spec);
    const e = engine([{ height: 0, ...CHAIN_RATES }, { height: at - 1, ...PRICIER }]);
    const previous = { spec: v9Spec, height: at - 2 };
    const owed = Number(e.updateFee(v9Spec, v9Spec, at, at - 2)) / 1e8;
    expect(owed).to.be.above(CHAIN_RATES.minPrice);
    expect(Number(e.chainFloorPrice(v9Spec, { height: at, previous }))).to.be.below(owed);

    for (const free of [true, false]) {
      const quoted = e.quote(v9Spec, { height: at, previous, free });
      expect(quoted.flux, `free: ${free}`).to.equal(owed);
    }
  });

  describe('below the v9 height', () => {
    const at = V9_AT;
    const before = onV9Chain(spec);
    const minimum = BigInt(Math.round(PRICIER.minPrice * 1e8));
    const bigger = onV9Chain(specOf({ cpu: 4, memoryMb: 8000, storageGb: 200 }));

    it('charges every update the minimum price, whatever it buys against its predecessor', () => {
      const e = engine([{ height: 0, ...CHAIN_RATES }, { height: at - 10, ...PRICIER }]);
      expect(e.updateFee(bigger, before, at - 1, at - 20)).to.equal(minimum);
      expect(e.updateFee(before, before, at - 1, at - 20)).to.equal(minimum);
      expect(e.chargesOnlyMinimum(bigger, { height: at - 1, previous: { spec: before, height: at - 20 } })).to.equal(true);
    });

    it('charges it against its predecessor from the v9 height on', () => {
      const e = engine([{ height: 0, ...CHAIN_RATES }, { height: at - 10, ...PRICIER }]);
      expect(Number(e.updateFee(bigger, before, at, at - 20))).to.be.above(Number(minimum));
      expect(e.chargesOnlyMinimum(bigger, { height: at, previous: { spec: before, height: at - 20 } })).to.equal(false);
    });

    it('charges every update the minimum price at any height on mainnet, where v9 is not scheduled', () => {
      const e = engine([{ height: 0, ...PRICIER }]);
      const onMain = { ...bigger, chain: Chain.MAIN };
      expect(e.updateFee(onMain, spec, at, at - 20)).to.equal(minimum);
      expect(e.updateFee(onMain, spec, Number.MAX_SAFE_INTEGER, at)).to.equal(minimum);
    });
  });

  it('never quotes a registration free: there is no update for the chain to charge the minimum', () => {
    const e = engine([{ height: 0, ...CHAIN_RATES }]);

    expect(e.chargesOnlyMinimum(spec, { height: NOW, previous: null })).to.equal(false);
    expect(e.quote(spec, { height: NOW, free: true }).usd).to.be.above(0);
  });

  it('never quotes a registration below its registration fee', () => {
    const e = engine([{ height: 0, ...PRICIER }]);
    const fee = Number(e.registrationFee(spec, NOW)) / 1e8;

    expect(e.quote(spec, { height: NOW }).flux).to.be.at.least(fee);
  });
});

describe('LegacyPricingEngine.quote — the dollar price ends in .49 or .99', () => {
  // A FLUX payer pays 95% of the dollar price, and the rate is low enough that
  // the chain floor never wins, except where a case raises it.
  const QUOTE_RATES = { ...USD_RATES, multiplier: 1, fluxmultiplier: 0.95 };
  const engine = (fluxUsdRate = 0.5) => new LegacyPricingEngine({
    chainRates: [{ height: 0, ...CHAIN_RATES }],
    usdRates: QUOTE_RATES,
    fluxUsdRate,
  });

  // A medium app: 1.56 a month, 1.404 after its 10% tier discount.
  /** @param {SpecOptions} [opts] */
  const medium = (opts = {}) => ({
    ...specOf({
      cpu: 4, memoryMb: 8000, storageGb: 200, instances: 3, ...opts,
    }),
    expire: 88_000,
  });

  it('rounds the price the network computes up to the next .49 or .99', () => {
    expect(engine().quote(medium(), { height: NOW }).usd).to.equal(1.49);
  });

  it('prices FLUX from the rounded dollar figure', () => {
    // 1.49 / 0.5 x 0.95, where the unrounded 1.40 would give 2.66.
    expect(engine().quote(medium(), { height: NOW }).flux).to.equal(2.83);
  });

  it('returns a caller\'s own priceUSD as sent', () => {
    const quoted = engine().quote(medium(), { height: NOW, priceUSD: 20.1 });
    expect(quoted.usd).to.equal(20.1);
    expect(quoted.flux).to.equal(38.19);
  });

  it('quotes an app with g: syncthing the same as one without', () => {
    expect(engine().quote(medium({ syncthing: true }), { height: NOW }))
      .to.deep.equal(engine().quote(medium(), { height: NOW }));
  });

  it('gives an app with g: syncthing no discount on the chain floor either', () => {
    // A FLUX rate this high makes the floor what the quote returns.
    const rich = engine(1_000_000);
    const withG = rich.quote(medium({ syncthing: true }), { height: NOW });
    expect(withG.fluxDiscount).to.equal('Not possible to define discount');
    // The registration fee, which is above the discounted chain floor.
    expect(withG.flux).to.equal(Number(rich.registrationFee(medium({ syncthing: true }), NOW)) / 1e8);
    expect(withG.flux).to.equal(1.56);
    expect(rich.chainFloorPrice(medium({ syncthing: true }), { height: NOW }))
      .to.equal(rich.chainFloorPrice(medium(), { height: NOW }));
  });
});

describe('legacyDiscounts', () => {
  it('reads a sealed spec, which states no resources, as the empty component list the network prices', () => {
    const sealed = { ...specOf({ enterprise: 'blob' }), resourceTotals: () => null, hostPorts: () => null };
    const entries = legacyDiscounts(sealed);
    expect(entries).to.deep.equal(legacyDiscounts(specOf({ cpu: 0, memoryMb: 0, storageGb: 0 })));
    expect(() => engineWith(CHAIN_RATES).chainFloorPrice(sealed, { height: NOW })).to.not.throw();
  });

  it('gives a small app 20% and a medium one 10%, never both', () => {
    const small = legacyDiscounts(specOf({ cpu: 1, memoryMb: 1000, storageGb: 10 }));
    expect(small.map((d) => d.value)).to.deep.equal([2000]);

    const medium = legacyDiscounts(specOf({ cpu: 5, memoryMb: 10_000, storageGb: 200 }));
    expect(medium.map((d) => d.value)).to.deep.equal([1000]);
  });

  it('gives a large app no tier discount at all', () => {
    const large = legacyDiscounts(specOf({ cpu: 9, memoryMb: 40_000, storageGb: 400 }));
    expect(large).to.deep.equal([]);
  });

  it('needs the app to fit every dimension, not just one', () => {
    // Small on cpu and memory but not on storage is not a small app.
    const lopsided = legacyDiscounts(specOf({ cpu: 1, memoryMb: 1000, storageGb: 300 }));
    expect(lopsided.map((d) => d.name)).to.deep.equal(['medium-app']);
  });

  it('gives an app with g: syncthing no discount of its own', () => {
    const entries = legacyDiscounts(specOf({ syncthing: true }));
    expect(entries.map((d) => d.name)).to.deep.equal(['small-app']);
  });

  it('describes every discount the way a v9 adjustment is described', () => {
    // The vocabulary is shared even though the arithmetic is not, so a reader
    // of either pricer sees one shape.
    for (const entry of legacyDiscounts(specOf({ syncthing: true }))) {
      expect(entry).to.include.keys('name', 'type', 'value', 'target', 'reason');
      expect(entry.type).to.equal('basisPoints');
      expect(entry.target).to.equal('total');
      expect(entry.value).to.be.within(0, 10_000);
    }
  });
});

describe('legacyDurationDiscount', () => {
  it('takes the largest bucket met, and only one', () => {
    expect(legacyDurationDiscount(12)?.name).to.equal('duration-9m');
    expect(legacyDurationDiscount(7)?.name).to.equal('duration-6m');
    expect(legacyDurationDiscount(4)?.name).to.equal('duration-3m');
  });

  it('gives nothing below three months, or when there is no number', () => {
    expect(legacyDurationDiscount(2)).to.equal(null);
    // @ts-expect-error a caller in plain JavaScript can pass no number
    expect(legacyDurationDiscount(undefined)).to.equal(null);
  });

  it('is kept out of legacyDiscounts, because it is applied later', () => {
    // The tier and syncthing discounts scale the monthly rate; this one is
    // applied after the marketplace multiplier and the USD floor.
    expect(legacyDiscounts(specOf()).some((d) => d.name.startsWith('duration'))).to.equal(false);
  });
});

describe('applyLegacyDiscounts', () => {
  it('compounds multiplicatively, which is what the successive multipliers did', () => {
    /** @type {import('../../../src/pricing/types.js').AdjustmentEntry[]} */
    const entries = [
      { name: 'a', type: 'basisPoints', value: 2000, target: 'total', reason: 'a' },
      { name: 'b', type: 'basisPoints', value: 1200, target: 'total', reason: 'b' },
    ];
    expect(applyLegacyDiscounts(100, entries)).to.be.closeTo(100 * 0.8 * 0.88, 1e-9);
  });

  it('leaves a price alone when nothing applies', () => {
    expect(applyLegacyDiscounts(42, [])).to.equal(42);
  });
});

describe('LegacyPricingEngine.termPrice', () => {
  const engine = engineWith(CHAIN_RATES);

  it('is the monthly price scaled to the term bought, rounded up to the cent', () => {
    const spec = { ...specOf({ cpu: 0.7, memoryMb: 1300, storageGb: 17 }), expire: 30000 };
    const height = 1_900_000; // pre-fork: the default lifetime is 22,000 blocks
    const exact = Number(engine.monthlyPrice(spec, height)) * (30000 / 22000);
    // Between cents, so rounding up and rounding to the nearest cent differ.
    expect(Math.round(exact * 100)).to.not.equal(Math.ceil(exact * 100));
    expect(engine.termPrice(spec, height)).to.equal(Math.ceil(exact * 100) / 100);
  });

  it('prices a spec with no expire at the default lifetime', () => {
    const spec = specOf();
    const height = 1_900_000;
    expect(engine.termPrice(spec, height)).to.equal(Math.ceil(Number(engine.monthlyPrice(spec, height)) * 100) / 100);
  });

  it('is what the registration fee charges above the floor', () => {
    const spec = { ...specOf({ cpu: 4, memoryMb: 8000, storageGb: 100 }), expire: 44000 };
    expect(engine.registrationFee(spec, 1_900_000)).to.equal(BigInt(Math.round(engine.termPrice(spec, 1_900_000) * 1e8)));
  });
});

describe('legacy pricing on labnet, where every pricing rule is in force from height 0', () => {
  /** @param {SpecOptions} fields */
  const onLabnet = (fields) => ({ ...specOf(fields), chain: Chain.LABNET });
  const cheap = { cpu: 0.1, memoryMb: 100, storageGb: 0.5 };

  it('charges extra instances at height 10 on labnet, and not on mainnet', () => {
    expect(legacyMonthlyPrice(onLabnet({ instances: 9 }), 10, CHAIN_RATES))
      .to.be.above(asNumber(legacyMonthlyPrice(onLabnet({ instances: 1 }), 10, CHAIN_RATES)));
    expect(legacyMonthlyPrice(specOf({ instances: 9 }), 10, CHAIN_RATES))
      .to.equal(legacyMonthlyPrice(specOf({ instances: 1 }), 10, CHAIN_RATES));
  });

  it('applies the USD floor at height 10 on labnet, and not on mainnet', () => {
    expect(legacyMonthlyPrice(onLabnet(cheap), 10, USD_RATES)).to.equal('0.99');
    expect(legacyMonthlyPrice(specOf(cheap), 10, USD_RATES)).to.be.below(0.99);
  });

  it('counts the default term and the unused share in 30-second blocks', () => {
    expect(legacyDefaultExpire(Chain.LABNET, 10)).to.equal(88_000);
    expect(legacyDefaultExpire(Chain.MAIN, 10)).to.equal(22_000);
    expect(unusedSubscriptionFraction(Chain.LABNET, 10, 88_000, 44_010)).to.equal(0.5);
  });

  it('reads the previous term off the spec from height 1 on labnet', () => {
    expect(LEGACY_PRICING_HEIGHTS.previousExpireFromSpec.heightOn(Chain.LABNET)).to.equal(0);
    expect(LEGACY_PRICING_HEIGHTS.previousExpireFromSpec.heightOn(Chain.MAIN)).to.equal(1_315_000);
  });
});

describe('LegacyPricingEngine consensus fees', () => {
  const spec = specOf();

  it('floors a registration fee at the card\'s minimum price', () => {
    const e = engineWith({
      ...CHAIN_RATES, cpu: 0.0001, ram: 0.000001, hdd: 0.000001, minPrice: 1,
    });
    expect(e.termPrice(spec, NOW)).to.equal(0.01);
    expect(e.registrationFee(spec, NOW)).to.equal(100_000_000n);
  });

  it('credits an update with the unused part of its predecessor\'s term, from the v9 height', () => {
    // A 0.11 FLUX term at 90%: all of it unused leaves nothing above the 0.01
    // minimum, half of it leaves (0.11 - 0.055) * 0.9 = 0.0495 -> 0.05, and an
    // expired predecessor leaves 0.099 -> 0.10.
    const at = V9_AT;
    const v9Spec = onV9Chain(spec);
    const e = engineWith(CHAIN_RATES);
    expect(e.termPrice(v9Spec, at)).to.equal(0.11);
    expect(e.updateFee(v9Spec, v9Spec, at, at - 1)).to.equal(1_000_000n);
    expect(e.updateFee(v9Spec, v9Spec, at, at - 44_000)).to.equal(5_000_000n);
    expect(e.updateFee(v9Spec, v9Spec, at, at - 1_000_000)).to.equal(10_000_000n);
  });
});

describe('LegacyPricingEngine — the rates a quote needs', () => {
  const QUOTE_RATES = { ...USD_RATES, multiplier: 1, fluxmultiplier: 1 };

  it('refuses a FLUX rate that is not a positive number', () => {
    for (const fluxUsdRate of [0, -1, Number.NaN, Infinity]) {
      expect(() => new LegacyPricingEngine({ chainRates: [{ height: 0, ...CHAIN_RATES }], usdRates: QUOTE_RATES, fluxUsdRate }), String(fluxUsdRate))
        .to.throw(TypeError, 'fluxUsdRate is USD per FLUX');
    }
  });

  it('prices fees without them, and refuses a quote that lacks either', () => {
    for (const rates of [{}, { usdRates: QUOTE_RATES }, { fluxUsdRate: 0.5 }]) {
      const engine = new LegacyPricingEngine({ chainRates: [{ height: 0, ...CHAIN_RATES }], ...rates });
      expect(engine.registrationFee(specOf(), NOW)).to.be.a('bigint');
      expect(() => engine.quote(specOf(), { height: NOW }), JSON.stringify(rates))
        .to.throw(Error, 'a quote needs the operator\'s usdRates and the fluxUsdRate');
    }
  });
});
