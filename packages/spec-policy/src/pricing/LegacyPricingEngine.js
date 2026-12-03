/**
 * Pricing for v1-v8 specifications.
 *
 * Constructed with everything it needs, then asked — the shape PricingEngine
 * uses for v9. Rates, the USD table, the marketplace list and the FLUX rate are
 * fetched by the caller and injected here; this file computes and never
 * fetches. Heights, the stored registration and the app's update history
 * arrive per call, in the context.
 *
 * Separate from PricingEngine, and not to be merged into it: that works in
 * whole satoshis, these are decimal FLUX ceiled to cents at several steps, and
 * moving a rounding moves a consensus fee. Only the AdjustmentEntry vocabulary
 * is shared.
 *
 * Everything is read through the domain accessors, so an OpenedSpec
 * prices exactly as the cleartext spec it wraps. The raw fields do not behave
 * that way: `enterprise` is undefined on every cleartext class and on a
 * decrypted spec, and `nodes` is a legacy shape `placement` already resolves.
 */

import {
  Activation,
  DEFAULT_LIFETIME_SECONDS,
  subscriptionSeconds,
  V9_ACTIVATION,
} from '@runonflux/flux-spec';
import { classifyPort, PORT_TIER } from './portTiers.js';
import { roundUpToCharmPrice } from './charmPrice.js';

/** @typedef {import('@runonflux/flux-spec').Chain} Chain */
/** @typedef {import('@runonflux/flux-spec').Placement} Placement */
/** @typedef {import('./types.js').AdjustmentEntry} AdjustmentEntry */
/** @typedef {import('./types.js').LegacySpec} LegacySpec */
/** @typedef {import('./types.js').LegacyComponent} LegacyComponent */
/** @typedef {import('./types.js').LegacyRateCard} LegacyRateCard */
/** @typedef {import('./types.js').LegacyChainRateCard} LegacyChainRateCard */
/** @typedef {import('./types.js').LegacyUsdRates} LegacyUsdRates */
/** @typedef {import('./types.js').LegacyMarketplaceApp} LegacyMarketplaceApp */
/** @typedef {import('./types.js').LegacyPricingEngineOptions} LegacyPricingEngineOptions */
/** @typedef {import('./types.js').LegacyPrevious} LegacyPrevious */
/** @typedef {import('./types.js').LegacyQuote} LegacyQuote */
/** @typedef {import('./types.js').LegacyFreeUpdateInput} LegacyFreeUpdateInput */

/** Heights at which the network changed how it charged. History, not policy. */
export const LEGACY_PRICING_HEIGHTS = Object.freeze({
  /** From here, the USD floor applies to the per-three-instance price. */
  minimumPriceOnThreeInstances: new Activation({ main: 1_691_000, labnet: 0 }),
  /** From here, instances beyond the first are charged. */
  minimumForExtraInstances: new Activation({ main: 1_890_000, labnet: 0 }),
  /**
   * Before this, the previous subscription's length was read off a field that
   * does not exist on a price, so every update credited a default term. The
   * mistake is load-bearing history: repricing it would reject messages the
   * network accepted. Read from the height after this one.
   */
  previousExpireFromSpec: new Activation({ main: 1_315_000, labnet: 0 }),
  /**
   * From here an update is charged its new term less the unused share of its
   * predecessor's. Before it, the network priced every update against itself,
   * so each owed only the minimum price, and the messages it accepted stand.
   */
  updatePricedAgainstPredecessor: V9_ACTIVATION,
});

/** Resource tiers, smallest first. An app takes the first it fits entirely inside. */
export const LEGACY_RESOURCE_TIERS = Object.freeze([
  Object.freeze({
    name: 'small-app', cpu: 3, memoryMb: 6000, storageGb: 150, discountBp: 2000,
  }),
  Object.freeze({
    name: 'medium-app', cpu: 7, memoryMb: 29_000, storageGb: 370, discountBp: 1000,
  }),
]);

/** Duration discounts, largest first. The first bucket met wins; they do not compound. */
export const LEGACY_DURATION_BUCKETS = Object.freeze([
  Object.freeze({ name: 'duration-9m', minMonths: 9, discountBp: 1200 }),
  Object.freeze({ name: 'duration-6m', minMonths: 6, discountBp: 600 }),
  Object.freeze({ name: 'duration-3m', minMonths: 3, discountBp: 300 }),
]);

/** A free update may push the expiry out by this many blocks and no further. */
export const MAX_FREE_EXTENSION_BLOCKS = 8;

/**
 * How many free updates an owner may make, in blocks.
 *
 * Block counts, not durations, because that is what the network enforces and
 * a node that answers differently charges an owner its neighbours do not.
 * At the 2-minute block they meant five days, two days and one day; at 30
 * seconds they mean thirty, twelve and six hours.
 */
export const FREE_UPDATE_WINDOWS = Object.freeze([
  Object.freeze({ blocks: 3600, max: 10 }),
  Object.freeze({ blocks: 1440, max: 8 }),
  Object.freeze({ blocks: 720, max: 5 }),
]);

/**
 * The default subscription in blocks at a height on a chain, at that height's block time.
 * @param {Chain} chain
 * @param {number} height
 * @returns {number}
 */
export function legacyDefaultExpire(chain, height) {
  return chain.blocksFor(DEFAULT_LIFETIME_SECONDS, height);
}

/**
 * The unused fraction of a subscription, measured in TIME.
 *
 * It has to be time because the price it scales is per month. A fraction of
 * BLOCKS buys the wrong amount of that across a rate change, and which answer
 * you get depends on which side you inflate.
 *
 * @param {Chain} chain
 * @param {number} registeredHeight
 * @param {number} expire - the subscription in blocks
 * @param {number} height
 * @returns {number}
 */
export function unusedSubscriptionFraction(chain, registeredHeight, expire, height) {
  const paid = subscriptionSeconds({ height: registeredHeight, expire, chain });
  const elapsed = chain.secondsBetween(registeredHeight, height);
  return (paid - elapsed) / paid;
}

/**
 * Discounts the app itself earns. Compose multiplicatively in order.
 * @param {LegacySpec} spec - a spec that states its resources
 * @param {{includeResourceTier?: boolean}} [opts]
 * @returns {AdjustmentEntry[]}
 */
export function legacyDiscounts(spec, { includeResourceTier = true } = {}) {
  /** @type {AdjustmentEntry[]} */
  const entries = [];
  const { cpu, memoryMb, storageGb } = /** @type {import('@runonflux/flux-spec').ResourceTotals} */ (spec.resourceTotals());

  const tier = includeResourceTier && LEGACY_RESOURCE_TIERS.find(
    (t) => cpu < t.cpu && memoryMb < t.memoryMb && storageGb < t.storageGb,
  );
  if (tier) {
    entries.push({
      name: tier.name,
      type: 'basisPoints',
      value: tier.discountBp,
      target: 'total',
      reason: `app fits within ${tier.cpu} cpu, ${tier.memoryMb}MB, ${tier.storageGb}GB`,
    });
  }

  return entries;
}

/**
 * Discount a subscription earns for its length, or null.
 * @param {number} subscriptionMonths
 * @returns {AdjustmentEntry | null}
 */
export function legacyDurationDiscount(subscriptionMonths) {
  if (typeof subscriptionMonths !== 'number') return null;
  const bucket = LEGACY_DURATION_BUCKETS.find((b) => subscriptionMonths >= b.minMonths);
  if (!bucket) return null;
  return {
    name: bucket.name,
    type: 'basisPoints',
    value: bucket.discountBp,
    target: 'total',
    reason: `subscription of ${bucket.minMonths} months or more`,
  };
}

/**
 * Apply discounts in legacy's arithmetic — decimal FLUX, not satoshis. A price
 * given as a fixed-2 string comes back as given when there is nothing to apply.
 * @template {number | string} P
 * @param {P} price
 * @param {AdjustmentEntry[]} entries
 * @returns {P | number}
 */
export function applyLegacyDiscounts(price, entries) {
  /** @type {P | number} */
  let result = price;
  for (const entry of entries) {
    result = /** @type {number} */ (result) * ((10_000 - entry.value) / 10_000);
  }
  return result;
}

/**
 * The pinned nodes a placement names, across its three identity kinds.
 * @param {Placement} placement
 * @returns {number}
 */
function pinnedNodeCount(placement) {
  return placement.targetIps.length
    + placement.targetOutpoints.length
    + placement.targetOperators.length;
}

/**
 * Whether any component grew. Growth disqualifies an update from being free.
 * @param {LegacySpec} spec
 * @param {LegacySpec} prevSpec
 * @returns {boolean}
 */
function hasResourceGrowth(spec, prevSpec) {
  const premiumPorts = (/** @type {LegacyComponent} */ component) => component.hostPorts()
    .filter((p) => classifyPort(p) === PORT_TIER.PREMIUM).length;

  for (const [, compA] of spec.componentEntries()) {
    const compB = prevSpec.getComponent(compA.name);
    if (!compB) return true;
    if (compA.cpu > compB.cpu) return true;
    if (compA.memory > compB.memory) return true;
    const aStorage = (compA.persistentStorage && compA.persistentStorage.sizeGb) || 0;
    const bStorage = (compB.persistentStorage && compB.persistentStorage.sizeGb) || 0;
    if (aStorage > bStorage) return true;
    if (premiumPorts(compA) > premiumPorts(compB)) return true;
  }
  return false;
}

/**
 * Whether a v1-v8 update is free, with the reason it is not.
 *
 * Not on the engine: the rule reads two specs and the app's own history, and
 * needs no rate card. A caller asking only this should not have to build one.
 * Shaped like freeUpdatePolicy.checkFreeUpdate, which answers the same question
 * for v9 — named arguments, the history supplied by the caller, and a reason
 * kept even on refusal so it can be shown to an owner.
 *
 * @param {Object} opts
 * @param {LegacySpec|null} opts.oldSpec - the stored registration's spec
 * @param {LegacySpec} opts.newSpec - the submitted spec
 * @param {number} opts.expiresAtHeight - where the stored subscription ends
 * @param {number[]} [opts.recentEvents] - heights of the app's prior updates
 * @param {number} opts.height - the height being priced at
 * @returns {{free: boolean, reason: string}}
 */
export function checkLegacyFreeUpdate({
  oldSpec, newSpec, expiresAtHeight, recentEvents = [], height,
}) {
  if (newSpec == null || typeof newSpec !== 'object') {
    throw new TypeError('checkLegacyFreeUpdate: newSpec must be a spec object');
  }
  if (!Array.isArray(recentEvents)) {
    throw new TypeError('checkLegacyFreeUpdate: recentEvents must be an array');
  }
  if (!oldSpec) return { free: false, reason: 'no registration to update' };

  const spec = newSpec;
  const prevSpec = oldSpec;
  // A v9 registration can only be updated by another v9 spec, so a legacy spec
  // quoted against one is not an update this rule can price.
  if (prevSpec.version >= 9) {
    return { free: false, reason: `registered at v${prevSpec.version}, which a legacy spec cannot update` };
  }
  // Separate from the gate above: a v9 spec carries no expire at all, and
  // folding the two would refuse the same spec for two reasons at once.
  if (!spec.expire || !prevSpec.expire) {
    return { free: false, reason: 'no expire on the submitted or the registered spec' };
  }

  const blocksToExtend = (height + spec.expire) - expiresAtHeight;
  const placementMatch = spec.placement.staticIp === prevSpec.placement.staticIp;
  // The network compares one count of pinned nodes, whatever their kind.
  const targetsMatch = pinnedNodeCount(spec.placement) === pinnedNodeCount(prevSpec.placement);
  const instancesMatch = spec.instances === prevSpec.instances;
  const extensionOk = blocksToExtend <= MAX_FREE_EXTENSION_BLOCKS;

  if (!(placementMatch && targetsMatch && instancesMatch && extensionOk)) {
    return {
      free: false,
      reason: `basic conditions failed (placement: ${placementMatch}, targets: ${targetsMatch}, instances: ${instancesMatch}, extension: ${extensionOk})`,
    };
  }
  if (hasResourceGrowth(spec, prevSpec)) {
    return { free: false, reason: 'resource changes detected' };
  }

  for (const { blocks, max } of FREE_UPDATE_WINDOWS) {
    const count = recentEvents.filter((h) => h > height - blocks).length;
    if (count > max) {
      return {
        free: false,
        reason: `rate limit exceeded (${count} updates in ${blocks} blocks, max ${max})`,
      };
    }
  }
  return { free: true, reason: 'within rate limits' };
}

export class LegacyPricingEngine {
  /** @type {LegacyChainRateCard[]} */
  #chainRates;

  /** @type {LegacyUsdRates | null} */
  #usdRates;

  /** @type {LegacyMarketplaceApp[]} */
  #marketplaceApps;

  /** @type {number | null} */
  #fluxUsdRate;

  /**
   * @param {LegacyPricingEngineOptions} opts
   */
  constructor({
    chainRates, usdRates = null, marketplaceApps = [], fluxUsdRate = null,
  }) {
    if (!Array.isArray(chainRates) || chainRates.length === 0) {
      throw new TypeError('LegacyPricingEngine: chainRates must be a non-empty array');
    }
    this.#chainRates = chainRates;
    this.#usdRates = usdRates;
    this.#marketplaceApps = marketplaceApps;
    this.#fluxUsdRate = fluxUsdRate;
  }

  /**
   * The rate card in force at a height.
   * @param {number} height - above the first card's height
   * @returns {LegacyChainRateCard}
   */
  #cardAt(height) {
    return /** @type {LegacyChainRateCard} */ (this.#chainRates.filter((c) => c.height < height).at(-1));
  }

  /**
   * Monthly price of a spec's resources, in decimal FLUX.
   *
   * The card decides whether the USD floor exists at all: the chain's cards
   * carry no `minUSDPrice`, the operator's table does.
   *
   * @param {LegacySpec} spec
   * @param {number} height
   * @param {LegacyRateCard | null} [rates] - the card to price with; the chain's card in force when absent
   * @returns {number | string} a number, or the USD floor as a fixed-2 string
   */
  monthlyPrice(spec, height, rates) {
    const card = rates || this.#cardAt(height);
    // A sealed v8 spec states no resources: its components are inside the
    // payload. The network prices the wire form it has, whose component list
    // is empty, so the price is what the spec states in the clear — scope,
    // static IP and instances below — with no resources and no ports, on every
    // node alike.
    const totals = spec.resourceTotals();
    const { cpu, memoryMb, storageGb } = totals ?? { cpu: 0, memoryMb: 0, storageGb: 0 };

    let premiumPorts = 0;
    if (totals !== null) {
      for (const [, component] of spec.componentEntries()) {
        for (const port of component.hostPorts()) {
          if (classifyPort(port) === PORT_TIER.PREMIUM) premiumPorts += 1;
        }
      }
    }

    const commodity = (cpu * card.cpu * 10)
      + ((memoryMb * card.ram) / 100)
      + (storageGb * card.hdd)
      + (premiumPorts * card.port);

    const minUsdApplies = Boolean(card.minUSDPrice)
      && LEGACY_PRICING_HEIGHTS.minimumPriceOnThreeInstances.isActive(/** @type {Chain} */ (spec.chain), height);

    // v1-v3 were flat: no scope, static IP or instance fields existed to charge
    // for. The spec states its shape; `version <= 3` here would silently catch
    // every future version too.
    if (spec.pricesFlatPerApp) {
      // No USD floor here: the network's v1-v3 pricing applies the floor to
      // tiered components only. Tiered arithmetic (three per-tier resource
      // fields summed) is not implemented because no v1-v3 message on chain is
      // tiered; if one is, this branch needs that sum and the floor with it. A
      // tiered v4-v7 component is likewise priced on its plain cpu, ram and hdd
      // where the network averages the tiers: every such message paid above
      // either figure, and the submission door refuses a new one.
      //
      // The floor would change no quote (`quote()` floors the final number at
      // `minUSDPrice` anyway), only the credit for unused time, which pro-rates
      // this figure.
      const price = Number(Math.ceil(commodity * 100) / 100);
      return price < card.minPrice ? card.minPrice : price;
    }

    let total = commodity;
    const { placement } = spec;
    const pinned = placement.targetIps.length
      + placement.targetOutpoints.length
      + placement.targetOperators.length > 0;
    // Pinned or encrypted: either way it can run in fewer places.
    if (pinned || spec.isEncrypted) total += card.scope;
    if (placement.staticIp) total += card.staticip;

    // v4 priced three instances as the unit, so the figure is a third of the
    // whole; extras are added back below.
    let price = Number(Math.ceil((total / 3) * 100) / 100);

    const extraInstances = spec.instances - 1;
    if (extraInstances > 0 && LEGACY_PRICING_HEIGHTS.minimumForExtraInstances.isActive(/** @type {Chain} */ (spec.chain), height)) {
      if (price < 0.50 && extraInstances > 2) {
        // Multiplying out a price this small rounds to nothing; charge a floor.
        price += extraInstances * 0.50;
      } else {
        // Ceiled separately, not as a sum: the two can differ by a cent.
        price = (Math.ceil(price * extraInstances * 100) + Math.ceil(price * 100)) / 100;
      }
    }

    if (minUsdApplies && price < /** @type {number} */ (card.minUSDPrice)) {
      // A fixed-2 string. Callers subtract and multiply, which coerce; none adds.
      return Number(card.minUSDPrice).toFixed(2);
    }

    return price;
  }

  /**
   * The credit an early update earns against a new subscription, in FLUX.
   *
   * @param {LegacyPrevious} previous
   * @param {number} height
   * @param {LegacyRateCard | null} rates
   * @param {(price: number) => number | string} round
   * @returns {number} the amount to subtract, zero once the term is spent
   */
  #earlyUpdateCredit(previous, height, rates, round) {
    const chain = /** @type {Chain} */ (previous.spec.chain);
    const previousDefaultExpire = legacyDefaultExpire(chain, previous.height);
    /** @type {number | string} */
    let previousPrice = this.monthlyPrice(previous.spec, height, rates);

    // Before this height the previous term was read off a field a price does
    // not have, so a default term was credited. Reproduced, not corrected.
    const previousExpireIn = height > /** @type {number} */ (LEGACY_PRICING_HEIGHTS.previousExpireFromSpec.heightOn(chain))
      ? previous.spec.expire || previousDefaultExpire
      : previousDefaultExpire;

    // Both terms at the rate in force when the subscription was bought. The
    // fork only matters for how much is left, which is answered in seconds.
    previousPrice = /** @type {number} */ (previousPrice) * (previousExpireIn / previousDefaultExpire);
    previousPrice = round(previousPrice);

    const unused = unusedSubscriptionFraction(
      chain,
      previous.height,
      previous.spec.expire || previousDefaultExpire,
      height,
    );
    return unused > 0 ? unused * /** @type {number} */ (previousPrice) : 0;
  }

  /**
   * On-chain price in FLUX for display — the near-zero floor, not what the
   * owner is charged. A fixed-2 string.
   *
   * @param {LegacySpec} spec
   * @param {{height: number, previous?: LegacyPrevious | null}} ctx
   * @returns {string}
   */
  chainFloorPrice(spec, ctx) {
    const { height, previous = null } = ctx;
    const card = this.#cardAt(height);
    const ceil = (/** @type {number} */ n) => Math.ceil(n * 100) / 100;

    const defaultExpire = legacyDefaultExpire(/** @type {Chain} */ (spec.chain), height);
    const expireIn = spec.expire || defaultExpire;

    let price = /** @type {number} */ (this.monthlyPrice(spec, height)) * (expireIn / defaultExpire);
    price = ceil(price);

    if (previous) price -= this.#earlyUpdateCredit(previous, height, null, ceil);

    // No instance gate here, unlike the quote.
    price = applyLegacyDiscounts(price, legacyDiscounts(spec));

    price = Number(ceil(price));
    if (price < card.minPrice) price = card.minPrice;
    return Number(price).toFixed(2);
  }

  /**
   * Whether the chain charges this update only the minimum price: the one
   * update a quote may call free. Needs the chain's cards alone.
   *
   * @param {LegacySpec} spec
   * @param {{height: number, previous: LegacyPrevious | null}} ctx
   * @returns {boolean}
   */
  chargesOnlyMinimum(spec, { height, previous }) {
    if (!previous) return false;
    const minimumFee = BigInt(Math.round(this.#cardAt(height).minPrice * 1e8));
    return this.updateFee(spec, previous.spec, height, previous.height) === minimumFee;
  }

  /**
   * USD + FLUX quote — the figure an owner actually pays.
   *
   * The quote follows consensus. The fee the chain charges for this message
   * (`updateFee` against `previous`, else `registrationFee`) is the floor of
   * the FLUX figure, and an update is quoted free only when that fee is the
   * minimum price: a free update pays the minimum on chain, and one the chain
   * prices above it (its predecessor's term was bought at another card) is
   * quoted at what it owes.
   *
   * @param {LegacySpec} spec
   * @param {{height: number, previous?: LegacyPrevious | null,
   *   priceUSD?: number|null, free?: boolean}} ctx - `previous` is the message
   *   the update supersedes and the height it was mined at. `free` is the
   *   caller's answer from checkLegacyFreeUpdate; it is not re-derived here
   *   because the rule needs the app's message history, which is fetched.
   * @returns {LegacyQuote}
   */
  quote(spec, ctx) {
    const {
      height, previous = null, priceUSD = null, free = false,
    } = ctx;
    if (free && this.chargesOnlyMinimum(spec, { height, previous })) return { usd: 0, flux: 0, fluxDiscount: 0 };
    const consensusFee = previous
      ? this.updateFee(spec, previous.spec, height, previous.height)
      : this.registrationFee(spec, height);

    // A quote needs the operator's USD table and the FLUX rate.
    const usd = /** @type {LegacyUsdRates} */ (this.#usdRates);
    const defaultExpire = legacyDefaultExpire(/** @type {Chain} */ (spec.chain), height);
    const expireIn = spec.expire || defaultExpire;
    const fixed = (/** @type {number | string} */ n) => Number(n).toFixed(2);

    // Coerced between a number and a fixed-2 string as the network's quote does.
    /** @type {number | string} */
    let price = /** @type {number} */ (this.monthlyPrice(spec, height, usd)) * (expireIn / defaultExpire);
    price = fixed(price);

    if (previous) price = Number(price) - this.#earlyUpdateCredit(previous, height, usd, fixed);

    // Four or more instances forfeits the tier discount here, but not on the
    // chain-floor figure. Flat-priced versions have no instance count.
    const includeResourceTier = spec.pricesFlatPerApp || spec.instances < 4;
    price = applyLegacyDiscounts(price, legacyDiscounts(spec, { includeResourceTier }));

    if (priceUSD) {
      if (priceUSD < Number(price)) throw new Error('USD price is not valid');
      price = fixed(priceUSD);
    } else {
      const template = this.#marketplaceApps.find(
        (app) => spec.name.toLowerCase().startsWith(String(app.name).toLowerCase()),
      );
      if (template && template.multiplier !== undefined && template.multiplier > 1) {
        price = Number(price) * template.multiplier;
      }
      price = fixed(Number(price) * usd.multiplier);
      if (Number(price) < usd.minUSDPrice) price = fixed(usd.minUSDPrice);
    }

    const durationDiscount = legacyDurationDiscount(expireIn / defaultExpire);
    if (durationDiscount) price = applyLegacyDiscounts(price, [durationDiscount]);
    price = fixed(price);
    if (Number(price) < usd.minUSDPrice) price = fixed(usd.minUSDPrice);

    // Last, so nothing moves the price off .49/.99, and the FLUX figure below
    // follows it. A caller's own priceUSD comes back as sent.
    if (!priceUSD) price = roundUpToCharmPrice(price);

    const fluxPrice = Number((Number(price) / /** @type {number} */ (this.#fluxUsdRate)) * usd.fluxmultiplier);
    // Both floors are whole cents, so the figure below never rounds under either.
    const chainPrice = Math.max(
      Number(this.chainFloorPrice(spec, { height, previous })),
      Number(consensusFee) / 1e8,
    );
    const floorWins = chainPrice > fluxPrice;
    return {
      usd: Number(price),
      flux: floorWins ? Number(chainPrice.toFixed(2)) : Number(fluxPrice.toFixed(2)),
      fluxDiscount: floorWins
        ? 'Not possible to define discount'
        : Number(100 - (usd.fluxmultiplier * 100)),
    };
  }

  /**
   * The price in FLUX of a spec's whole term at the card in force at `height`,
   * rounded up to the cent, before any floor: what a term bought at that
   * height cost. An update credits the unused share of it, whichever engine
   * prices the update.
   *
   * @param {LegacySpec} spec - a v1-v8 spec
   * @param {number} height
   * @returns {number} FLUX
   */
  termPrice(spec, height) {
    const defaultExpire = legacyDefaultExpire(/** @type {Chain} */ (spec.chain), height);
    const expireIn = spec.expire || defaultExpire;
    const price = /** @type {number} */ (this.monthlyPrice(spec, height)) * (expireIn / defaultExpire);
    return Math.ceil(price * 100) / 100;
  }

  /**
   * Consensus registration fee in satoshis — the near-zero floor.
   * @param {LegacySpec} spec
   * @param {number} height
   * @returns {bigint}
   */
  registrationFee(spec, height) {
    const card = this.#cardAt(height);
    // consensus: legacy-registration-floor
    let price = this.termPrice(spec, height);
    if (price < card.minPrice) price = card.minPrice;
    return BigInt(Math.round(price * 1e8));
  }

  /**
   * Consensus update fee in satoshis, crediting the unused prior subscription.
   * @param {LegacySpec} spec
   * @param {LegacySpec} prevSpec
   * @param {number} height
   * @param {number} prevHeight
   * @returns {bigint}
   */
  updateFee(spec, prevSpec, height, prevHeight) {
    const card = this.#cardAt(height);
    if (!LEGACY_PRICING_HEIGHTS.updatePricedAgainstPredecessor.isActive(/** @type {Chain} */ (spec.chain), height)) {
      return BigInt(Math.round(card.minPrice * 1e8));
    }
    const previousExpireIn = prevSpec.expire || legacyDefaultExpire(/** @type {Chain} */ (prevSpec.chain), prevHeight);

    const price = this.termPrice(spec, height);

    // Priced at the height it registered at, not at today's card.
    const previousPrice = this.termPrice(prevSpec, prevHeight);

    const unused = unusedSubscriptionFraction(/** @type {Chain} */ (prevSpec.chain), prevHeight, previousExpireIn, height);
    // consensus: legacy-update-credit
    let total = unused > 0 ? (price - (unused * previousPrice)) * 0.9 : price * 0.9;
    total = Number(Math.ceil(total * 100) / 100);
    if (total < card.minPrice) total = card.minPrice;
    return BigInt(Math.round(total * 1e8));
  }
}
