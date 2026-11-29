import { checkFreeUpdate } from './freeUpdatePolicy.js';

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
 * @param {Object} spec - a constructed v9 spec
 * @param {Object<string, number>} modifiers - the price-modifier values in force
 * @returns {import('./AdjustmentEntry.js').AdjustmentEntry[]}
 */
export function networkSurcharges(spec, modifiers) {
  const instances = typeof spec.instances === 'number' ? spec.instances : 1;
  // consensus: network-instance-tier-highest
  for (const tier of [3, 2, 1]) {
    const breakpoint = modifiers[`instanceTier${tier}Breakpoint`];
    // consensus: network-instance-tier-reached
    if (breakpoint && instances >= breakpoint) {
      return [{
        name: `instance-tier-${tier}`,
        type: 'basisPoints',
        value: modifiers[`instanceTier${tier}SurchargeBp`],
        // consensus: network-instance-surcharge-on-resources
        target: 'commodity',
        reason: `${instances} instances reach instance tier ${tier} (${breakpoint}+)`,
      }];
    }
  }
  return [];
}

// consensus: network-duration-bucket-longest
/** The duration buckets, longest first, by the term length each names. */
const DURATION_BUCKETS = [[3, 'duration-365d'], [2, 'duration-180d'], [1, 'duration-90d']];

/**
 * The duration discount, on the whole price: the longest bucket the term
 * reaches applies.
 *
 * @param {number} duration - the term in seconds
 * @param {Object<string, number>} modifiers - the price-modifier values in force
 * @returns {import('./AdjustmentEntry.js').AdjustmentEntry[]}
 */
export function networkDiscounts(duration, modifiers) {
  for (const [bucket, name] of DURATION_BUCKETS) {
    const minSeconds = modifiers[`durationBucket${bucket}MinSeconds`];
    // consensus: network-duration-bucket-reached
    if (minSeconds && duration >= minSeconds) {
      return [{
        name,
        type: 'basisPoints',
        value: modifiers[`durationBucket${bucket}DiscountBp`],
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
 * @param {Object} oldSpec
 * @param {Object} newSpec
 * @param {{oldMetered: Map<string, number>, newMetered: Map<string, number>,
 *   recentEvents?: Object[], asOf: number}} ctx
 * @returns {import('./freeUpdatePolicy.js').FreeUpdateCheckResult | null}
 */
export function networkFreeUpdate(oldSpec, newSpec, ctx) {
  const result = checkFreeUpdate({
    oldSpec,
    newSpec,
    oldMetered: ctx.oldMetered,
    newMetered: ctx.newMetered,
    recentEvents: ctx.recentEvents || [],
    asOf: ctx.asOf,
  });
  // consensus: network-free-update-collapse
  return (result.free || result.refused) ? result : null;
}
