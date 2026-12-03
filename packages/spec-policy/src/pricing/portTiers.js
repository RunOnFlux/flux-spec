import { SpecConstraintsV9 } from '@runonflux/flux-spec';

/**
 * Port tier classification for pricing purposes.
 *
 * The tier determines which commodity rate applies to a given hostPort.
 * Tier classification depends ONLY on the hostPort number and not on
 * whether the port is load-balanced. A load-balanced port still binds
 * a hostPort on its node, still consumes a slot in the UPnP cluster,
 * and still pays the standard/premium commodity rate. Load-balancing
 * fees are additive feature fees layered on top of the port commodity,
 * not a substitute for it.
 *
 */

/** @typedef {import('./types.js').PortTier} PortTier */

/**
 * Named tier values. Using a frozen object instead of a TypeScript
 * enum because this package is plain JS; callers import the constants
 * for comparisons instead of hard-coding string literals.
 */
export const PORT_TIER = Object.freeze({
  STANDARD: 'standard',
  PREMIUM: 'premium',
});

/**
 * Classify a hostPort into its pricing tier.
 *
 * Delegates the underlying premium-vs-standard decision to
 * SpecConstraintsV9.isPremiumPort, which is the schema-layer primitive
 * for "is this port in the privileged/scarce range." Keeping the
 * primitive in @runonflux/flux-spec means it's available to any caller doing
 * non-pricing work (e.g., the free-update check), while the pricing-
 * flavored wrapper (tier enum + classify function) lives here, in
 * `@runonflux/flux-spec-policy`.
 *
 * Banned ports should never reach this function — they're rejected at
 * schema validation before pricing runs. Passing one produces an
 * indeterminate result (still classified into a tier, but the spec
 * should never have been accepted in the first place).
 *
 * @param {number} hostPort
 * @returns {PortTier}
 */
export function classifyPort(hostPort) {
  if (!Number.isInteger(hostPort)) {
    throw new TypeError(
      `classifyPort: hostPort must be an integer, got ${hostPort}`,
    );
  }
  return SpecConstraintsV9.isPremiumPort(hostPort)
    ? PORT_TIER.PREMIUM
    : PORT_TIER.STANDARD;
}

