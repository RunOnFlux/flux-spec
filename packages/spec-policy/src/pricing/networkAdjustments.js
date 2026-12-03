import { checkFreeUpdate } from './freeUpdatePolicy.js';

/** @typedef {import('../chain/types.js').ModifierFields} ModifierFields */
/** @typedef {import('../chain/types.js').ModifierFieldName} ModifierFieldName */
/** @typedef {import('./types.js').AdjustmentEntry} AdjustmentEntry */

/**
 * The network's price adjustments: what the price-modifier values in force at
 * a moment (PriceModifierHistory.resolveAt) say about a v9 spec's price. The
 * values are on chain (PriceModifierMessage, 0x04); the rules that read them
 * are here, and are consensus: every node prices a message with them. A field
 * a message has not set adjusts nothing.
 */

/**
 * The instance-count surcharge, on the resources only: feature fees are flat
 * per spec and do not scale with instances. The highest tier the count reaches
 * applies.
 *
 * @param {{instances?: number}} spec - a constructed v9 spec
 * @param {ModifierFields} modifiers - the price-modifier values in force
 * @returns {AdjustmentEntry[]}
 */
export function networkSurcharges(spec, modifiers) {
  const instances = typeof spec.instances === 'number' ? spec.instances : 1;
  // consensus: network-instance-tier-highest
  for (const tier of [3, 2, 1]) {
    const breakpoint = modifiers[/** @type {ModifierFieldName} */ (`instanceTier${tier}Breakpoint`)];
    // consensus: network-instance-tier-reached
    if (breakpoint && instances >= breakpoint) {
      return [{
        name: `instance-tier-${tier}`,
        type: 'basisPoints',
        // A modifier message sets a table whole: a tier with a breakpoint has its surcharge.
        value: /** @type {number} */ (modifiers[/** @type {ModifierFieldName} */ (`instanceTier${tier}SurchargeBp`)]),
        // consensus: network-instance-surcharge-on-resources
        target: 'commodity',
        reason: `${instances} instances reach instance tier ${tier} (${breakpoint}+)`,
      }];
    }
  }
  return [];
}

// consensus: network-duration-bucket-longest
/**
 * The duration buckets, longest first, by the term length each names.
 * @type {Array<[number, string]>}
 */
const DURATION_BUCKETS = [[3, 'duration-365d'], [2, 'duration-180d'], [1, 'duration-90d']];

/**
 * The duration discount, on the whole price: the longest bucket the term
 * reaches applies.
 *
 * @param {number} duration - the term in seconds
 * @param {ModifierFields} modifiers - the price-modifier values in force
 * @returns {AdjustmentEntry[]}
 */
export function networkDiscounts(duration, modifiers) {
  for (const [bucket, name] of DURATION_BUCKETS) {
    const minSeconds = modifiers[/** @type {ModifierFieldName} */ (`durationBucket${bucket}MinSeconds`)];
    // consensus: network-duration-bucket-reached
    if (minSeconds && duration >= minSeconds) {
      return [{
        name,
        type: 'basisPoints',
        // A modifier message sets a table whole: a bucket with a threshold has its discount.
        value: /** @type {number} */ (modifiers[/** @type {ModifierFieldName} */ (`durationBucket${bucket}DiscountBp`)]),
        target: 'total',
        reason: `a term of ${duration}s reaches duration bucket ${bucket} (${minSeconds}s+)`,
      }];
    }
  }
  return [];
}

/**
 * Whether an update is free, refused, or neither (null): checkFreeUpdate's
 * verdict on the update's metered quantities and the owner's recent updates.
 * A plain rejection is null, so the update is priced; a refusal (every spec
 * rule passed, the allowance spent) travels, so the update is not priced at
 * all.
 *
 * @param {import('./types.js').PriceableSpec} oldSpec
 * @param {import('./types.js').PriceableSpec} newSpec
 * @param {{oldMetered?: Map<string, number>, newMetered: Map<string, number>,
 *   recentEvents?: import('./types.js').AppEvent[], asOf?: number}} ctx
 * @returns {import('./types.js').FreeUpdateCheckResult | null}
 */
export function networkFreeUpdate(oldSpec, newSpec, ctx) {
  // checkFreeUpdate refuses an absent oldMetered or asOf.
  const result = checkFreeUpdate({
    oldSpec,
    newSpec,
    oldMetered: /** @type {Map<string, number>} */ (ctx.oldMetered),
    newMetered: ctx.newMetered,
    recentEvents: ctx.recentEvents || [],
    asOf: /** @type {number} */ (ctx.asOf),
  });
  // consensus: network-free-update-collapse
  return (result.free || result.refused) ? result : null;
}
