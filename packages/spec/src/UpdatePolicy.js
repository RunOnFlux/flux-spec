import { deepEqual } from './compare.js';
import { RenewalVerdict } from './RenewalVerdict.js';
import { componentHostDiskGb } from './resourceTotals.js';
import { mapsEqual } from './component/partMaps.js';

/** @import { FluxAppSpecBase } from './spec/FluxAppSpecBase.js' */
/** @import { SealedSpecIdentity } from './types.js' */

/**
 * A spec of a version that has components.
 * @typedef {FluxAppSpecBase & {components: Record<string, import('./types.js').AppComponent>}} WithComponents
 */

/**
 * Top-level fields to ignore when asking "did everything except the
 * expiry-clock change?" — the v9 TTL field, its v1-v8 cousin `expire`,
 * and any legacy fields that carry when-it-happened rather than what-it-is.
 */
const TTL_RELATED_FIELDS = ['ttl', 'expire'];

/**
 * Pure, stateless comparison methods for app spec updates.
 *
 * These methods use the base interface (getters) so they work across
 * versions — a v8 spec and v9 spec can be compared as long as both
 * implement the base interface with normalized getters.
 *
 * Business rules needing AppEvent context (free-update policy, rate
 * limiting) live in @runonflux/flux-spec-policy.
 */
export const UpdatePolicy = {
  /**
   * Returns true if the only difference between oldSpec and newSpec is the
   * spec version (and field name mappings). All resources, ports, instances,
   * placement, and configuration must be identical.
   *
   * Ignored fields: version, name (same by definition), ttl/expire,
   * height, registeredAt, hash, new v9-only fields with defaults.
   *
   * @param {FluxAppSpecBase} oldSpec
   * @param {FluxAppSpecBase} newSpec
   * @returns {boolean}
   */
  isVersionOnlyUpgrade(oldSpec, newSpec) {
    if (oldSpec.name !== newSpec.name) return false;
    if (oldSpec.owner !== newSpec.owner) return false;

    if (oldSpec.instances !== newSpec.instances) return false;
    if (!oldSpec.placement.equals(newSpec.placement)) return false;

    // Every version class defines `components`; the base declares no getter for it.
    const oldComponents = /** @type {WithComponents} */ (oldSpec).components;
    const newComponents = /** @type {WithComponents} */ (newSpec).components;
    const oldNames = Object.keys(oldComponents).sort();
    const newNames = Object.keys(newComponents).sort();

    if (oldNames.length !== newNames.length) return false;
    for (let i = 0; i < oldNames.length; i++) {
      if (oldNames[i] !== newNames[i]) return false;
    }

    for (const [name, oldComp] of Object.entries(oldComponents)) {
      const newComp = /** @type {import('./types.js').AppComponent} */ (newComponents[name]);

      if (oldComp.image !== newComp.image) return false;
      if (oldComp.cpu !== newComp.cpu) return false;
      if (oldComp.memory !== newComp.memory) return false;

      if (totalStorage(oldComp) !== totalStorage(newComp)) return false;

      if (!mapsEqual(oldComp.ports, newComp.ports)) return false;
      if (!deepEqual(oldComp.env, newComp.env)) return false;
      if (!deepEqual(oldComp.cmd, newComp.cmd)) return false;
    }

    return true;
  },

  /**
   * Returns true if the spec represents a cancellation (ttl === 0).
   * Only valid for v9 specs.
   *
   * @param {FluxAppSpecBase} newSpec
   * @returns {boolean}
   */
  isCancellation(newSpec) {
    return newSpec.version === 9 && newSpec.ttl === 0;
  },

  /**
   * The canonical authority rule for usersToExtend (subscription-renewal)
   * signers: such an address may sign a renewal only when the app's content is
   * unchanged.
   *
   * @param {string} verdict - a RenewalVerdict from event.assessRenewal()
   * @returns {boolean}
   */
  extensionSignerPermitted(verdict) {
    return verdict === RenewalVerdict.UNCHANGED;
  },

  /**
   * Content-only equality for the renewal authority: are two specs identical
   * except the expiry clock (ttl / expire)? Works across versions via the base
   * getters — the renewal intent is carried separately (the v9 extend flag, a
   * v1-8 expire bump), so this answers only the authority question "is the
   * content unchanged?".
   *
   * @param {FluxAppSpecBase} oldSpec
   * @param {FluxAppSpecBase} newSpec
   * @returns {boolean}
   */
  contentUnchangedForRenewal(oldSpec, newSpec) {
    return oldSpec.equalsIgnoring(newSpec, TTL_RELATED_FIELDS);
  },

  /**
   * Assert that newSpec is a structurally compatible update of oldSpec.
   * Throws with explanation if the update violates version-specific rules.
   *
   * Rules:
   *   - a lower version than the old spec's: rejected, for every version
   *   - v1-3 → v1-3: image must not change
   *   - v1-3 → v4+: allowed (version upgrade, triggers hard redeploy)
   *   - v4-7 → v4-7: component count and names must match, because a v4-7
   *     runtime cannot restructure an app
   *   - → v8+: structural changes allowed; a component keeps what it holds
   *     under a new name when the update names it in `renamedFrom`
   *
   * The component rule reads only v4-7 specs, which are never encrypted, so
   * it holds on any node.
   *
   * @param {FluxAppSpecBase | SealedSpecIdentity} oldSpec - currently registered spec
   * @param {FluxAppSpecBase | SealedSpecIdentity} newSpec - proposed update
   * @throws {Error} if the update is structurally incompatible
   */
  assertCompatible(oldSpec, newSpec) {
    if (newSpec.version < oldSpec.version) {
      throw new Error(
        `Cannot downgrade "${newSpec.name}" from v${oldSpec.version} to v${newSpec.version}. `
        + 'An update never moves an app to an earlier version.',
      );
    }

    // A sealed spec is v8 or later, past every component rule below.
    if (oldSpec.sealed || newSpec.sealed) return;

    if (newSpec.version < 4 && oldSpec.version < 4) {
      const oldImage = oldSpec.firstComponent()?.image;
      const newImage = newSpec.firstComponent()?.image;
      if (oldImage && newImage && oldImage !== newImage) {
        throw new Error(
          `Cannot change image for v1-3 application "${newSpec.name}". `
          + `Previous: "${oldImage}", New: "${newImage}". `
          + 'Image changes require v4+ specifications.',
        );
      }
      return;
    }

    if (oldSpec.version >= 4 && newSpec.version <= 7) {
      const oldNames = oldSpec.componentNames();
      const newNames = newSpec.componentNames();

      if (oldNames.length !== newNames.length) {
        throw new Error(
          `Cannot change component count for "${newSpec.name}". `
          + `Previous: ${oldNames.length}, New: ${newNames.length}. `
          + 'Component count must remain constant for v4-7 applications.',
        );
      }

      const newSet = new Set(newNames);
      for (const name of oldNames) {
        if (!newSet.has(name)) {
          throw new Error(
            `Component "${name}" not found in update for "${newSpec.name}". `
            + 'Component names must remain constant for v4-7 applications.',
          );
        }
      }
    }
  },

  /**
   * Assert the version transition on an update is permitted. A spec's version
   * may only change when updating to the network's current latest supported
   * version; arbitrary version hops are rejected. Same-version updates always
   * pass. Enforced at the originator — gossip-receive does not re-apply it.
   *
   * @param {FluxAppSpecBase} oldSpec - currently registered spec
   * @param {FluxAppSpecBase} newSpec - proposed update
   * @param {number} latestSupportedVersion - network's latest supported spec version
   * @throws {Error} if the version changes to anything but latestSupportedVersion
   */
  assertVersionTransition(oldSpec, newSpec, latestSupportedVersion) {
    if (oldSpec.version !== newSpec.version && newSpec.version !== latestSupportedVersion) {
      throw new Error(
        `Application update rejected: Version changes are only allowed when updating to version ${latestSupportedVersion} (current latest supported version). `
        + `Current version: ${oldSpec.version}, Attempted version: ${newSpec.version}. `
        + `To update this application, please use version ${latestSupportedVersion} specifications.`,
      );
    }
  },
};

/**
 * Total storage for a component (for version-only upgrade comparison).
 *
 * Delegates to the component's own `reservableHostDiskGb()` so the sum has one
 * definition. A version-only upgrade is a free update, so anything this misses
 * is storage an update can grow without paying for it.
 *
 * The fallback covers a plain object — a decrypted blob, a `deepMerge` product —
 * that carries the fields but no methods, and reads the same formula off it.
 *
 * @param {import('./types.js').ComponentResources & {reservableHostDiskGb?: () => number}} comp
 * @returns {number}
 */
function totalStorage(comp) {
  if (typeof comp.reservableHostDiskGb === 'function') return comp.reservableHostDiskGb();

  return componentHostDiskGb(comp);
}
