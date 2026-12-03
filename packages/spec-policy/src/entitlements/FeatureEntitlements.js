import {
  FEATURE_BIT,
  FEATURE_REQUIRES_ANY,
  ancestorsOf,
} from '../chain/featureBits.js';
import { usedFeatures } from '../pricing/extractPricingInputs.js';

/**
 * Per-fluxid feature entitlement resolver and gate.
 *
 * Given a fluxid and a query height, resolves the fluxid's policy group
 * memberships and computes the union of all group feature bitmaps.
 * Given a spec, checks that every feature the spec uses has a matching
 * grant from the fluxid's groups.
 *
 * All features with a FEATURE_BIT are implicitly gated. A feature not
 * granted by any of the fluxid's groups is denied. There is no separate
 * "gated features" set — the group bitmaps on chain are the sole
 * source of truth.
 *
 * Group 0 (default) has implicit membership for all fluxids. The
 * foundation sets its bitmap on chain to control the baseline feature
 * set available to everyone. Initially bitmap = 0 (all features gated),
 * features are opened by adding their bits to the default group
 * definition.
 */

/** @typedef {import('./types.js').EntitlementCheckResult} EntitlementCheckResult */
/** @typedef {import('./types.js').RequiredGrants} RequiredGrants */

/**
 * The grants a set of used features requires: each gated feature itself, its
 * strict ancestors (a child needs its parent), and, for a multi-mode option, the
 * group of hosts one of which must be granted. Ungated features require nothing.
 *
 * Takes a feature set rather than a spec so the ancestor rule can be tested
 * directly: the spec schema makes every child in FEATURE_PARENT inseparable from
 * its parent (managedCerts needs a load-balancing entry, which is httpLb), so
 * through `check` the walk is never observable. The tree is stated here and must
 * hold whether or not the schema keeps it redundant.
 *
 * @param {Iterable<string>} used - feature names the spec references
 * @returns {RequiredGrants}
 */
export function requiredGrantsFor(used) {
  /** @type {Set<string>} */
  const required = new Set();
  /** @type {RequiredGrants['anyOfGroups']} */
  const anyOfGroups = [];
  for (const f of used) {
    if (!Object.hasOwn(FEATURE_BIT, f)) continue;
    required.add(f);
    // consensus: required-grants-ancestor-walk
    for (const ancestor of ancestorsOf(f)) required.add(ancestor);
    if (Object.hasOwn(FEATURE_REQUIRES_ANY, f)) {
      anyOfGroups.push({ feature: f, hosts: /** @type {readonly string[]} */ (FEATURE_REQUIRES_ANY[f]) });
    }
  }
  return { required, anyOfGroups };
}

export class FeatureEntitlements {
  /** @type {import('../chain/PolicyGroupHistory.js').PolicyGroupHistory} */
  #groupHistory;

  /**
   * @param {Object} opts
   * @param {import('../chain/PolicyGroupHistory.js').PolicyGroupHistory} opts.groupHistory
   */
  constructor({ groupHistory }) {
    if (groupHistory == null || typeof groupHistory !== 'object' || typeof groupHistory.resolveFluxidGroups !== 'function') {
      throw new TypeError(
        'FeatureEntitlements: groupHistory must be a PolicyGroupHistory instance',
      );
    }
    this.#groupHistory = groupHistory;
  }

  /**
   * Resolve the effective feature set for a fluxid at a given height.
   *
   * @param {Uint8Array} fluxid - raw address bytes
   * @param {number} height
   * @returns {{ grantedFeatures: Set<string> }}
   */
  resolve(fluxid, height) {
    const groups = this.#groupHistory.resolveFluxidGroups(fluxid, height);

    let bitmap = 0;
    for (const groupId of groups) {
      bitmap |= this.#groupHistory.resolveGroupBitmap(groupId, height);
    }
    bitmap = bitmap >>> 0;

    /** @type {Set<string>} */
    const granted = new Set();
    for (const [name, bit] of Object.entries(FEATURE_BIT)) {
      if (((bitmap >>> bit) & 1) !== 0) granted.add(name);
    }

    return { grantedFeatures: granted };
  }

  /**
   * Check whether a spec's feature usage is permitted for a fluxid.
   *
   * @param {Uint8Array} fluxid - raw address bytes
   * @param {import('../pricing/types.js').PriceableSpec} spec - a constructed v9 spec
   * @param {number} height
   * @param {boolean} isEncrypted - whether the spec was submitted encrypted.
   *   The decrypted shape cannot show it, and an encryption-derived feature
   *   is detected from it, so the caller states it; a missing flag is refused
   *   rather than read as cleartext.
   * @returns {EntitlementCheckResult}
   */
  check(fluxid, spec, height, isEncrypted) {
    if (typeof isEncrypted !== 'boolean') {
      throw new TypeError('FeatureEntitlements.check: isEncrypted is required — true for a sealed spec, false for cleartext');
    }
    // usedFeatures is the full set the spec references — both gated and ungated
    // (encryptedSpec, geoRestrict, sync are detected but ungated).
    const { required, anyOfGroups } = requiredGrantsFor(usedFeatures(spec, isEncrypted));
    if (required.size === 0 && anyOfGroups.length === 0) {
      return { allowed: true };
    }

    const resolved = this.resolve(fluxid, height);
    const { grantedFeatures } = resolved;
    const missing = [...required].filter((f) => !grantedFeatures.has(f));
    for (const { feature, hosts } of anyOfGroups) {
      if (!hosts.some((h) => grantedFeatures.has(h))) {
        missing.push(`${feature} (requires one of: ${hosts.join(', ')})`);
      }
    }
    if (missing.length === 0) {
      return { allowed: true };
    }
    return {
      allowed: false,
      missing,
      reason: `fluxid not entitled to use: ${missing.join(', ')}`,
    };
  }
}
