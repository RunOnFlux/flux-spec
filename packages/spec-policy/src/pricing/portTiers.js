import { isPremiumHostPort } from '@runonflux/flux-spec';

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

/** @import { PortTier } from './types.js' */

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
 * The premium list is `@runonflux/flux-spec`'s `PREMIUM_HOST_PORTS`.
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
  return isPremiumHostPort(hostPort)
    ? PORT_TIER.PREMIUM
    : PORT_TIER.STANDARD;
}

