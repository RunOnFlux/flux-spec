import { present } from '@runonflux/flux-spec/internal';
import { checkFreeUpdate } from './freeUpdatePolicy.js';

/** @import { ModifierFields } from '../chain/types.js' */
/** @import { ModifierFieldName } from '../chain/types.js' */
/** @import { AdjustmentEntry } from './types.js' */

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
 * @param {{instances: number}} spec - a constructed v9 spec
 * @param {ModifierFields} modifiers - the price-modifier values in force
 * @returns {AdjustmentEntry[]}
 */
export function networkSurcharges(spec, modifiers) {
  const { instances } = spec;
  // consensus: network-instance-tier-highest
  for (const tier of /** @type {const} */ ([3, 2, 1])) {
    const breakpoint = modifiers[`instanceTier${tier}Breakpoint`];
    // consensus: network-instance-tier-reached
    if (breakpoint && instances >= breakpoint) {
      return [{
        name: `instance-tier-${tier}`,
        type: 'basisPoints',
        value: present(modifiers[`instanceTier${tier}SurchargeBp`], 'the surcharge of a tier with a breakpoint, in a table a modifier message sets whole'),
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
const DURATION_BUCKETS = /** @type {const} */ ([[3, 'duration-365d'], [2, 'duration-180d'], [1, 'duration-90d']]);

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
    const minSeconds = modifiers[`durationBucket${bucket}MinSeconds`];
    // consensus: network-duration-bucket-reached
    if (minSeconds && duration >= minSeconds) {
      return [{
        name,
        type: 'basisPoints',
        value: present(modifiers[`durationBucket${bucket}DiscountBp`], 'the discount of a bucket with a threshold, in a table a modifier message sets whole'),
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
 * @param {{oldTermSeconds: number, newTermSeconds: number, oldMetered?: Map<string, number>|undefined,
 *   newMetered: Map<string, number>, recentEvents?: import('./types.js').AppEvent[]|undefined, asOf?: number|undefined}} ctx
 * @returns {import('./types.js').FreeUpdateCheckResult | null}
 */
export function networkFreeUpdate(oldSpec, newSpec, ctx) {
  const result = checkFreeUpdate({
    oldSpec,
    newSpec,
    oldTermSeconds: ctx.oldTermSeconds,
    newTermSeconds: ctx.newTermSeconds,
    oldMetered: ctx.oldMetered,
    newMetered: ctx.newMetered,
    recentEvents: ctx.recentEvents || [],
    asOf: ctx.asOf,
  });
  // consensus: network-free-update-collapse
  return (result.free || result.refused) ? result : null;
}
