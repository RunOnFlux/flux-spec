/**
 * Hardware tier definitions and system reservations.
 *
 * Each spec version is bound to its own NodeTier subclass — version drift
 * is impossible. The spec class references NodeTierVN. Changing tier
 * definitions or system reservations requires a new NodeTierV<N+1> +
 * FluxAppSpecV<N+1>.
 *
 * Subclasses define `tiers` and `systemReserved` as static getters.
 * The base class derives `maxAppResources()` and `available(tier)`.
 *
 * Used at two layers:
 *   - Validation: maxAppResources() rejects specs that exceed what the
 *     largest tier can handle (no node could ever run them)
 *   - Runtime: available(tier) checks specific node capacity (called by
 *     the spawner, not by the spec class)
 */
/**
 * A quantity of each resource a node offers or reserves.
 * @typedef {{cpu: number, memoryMb: number, diskGb: number}} NodeTierResources
 */

export class NodeTierBase {
  /**
   * Hardware tier definitions, keyed by tier name.
   * Each value is { cpu, memoryMb, diskGb }.
   * @returns {Record<string, NodeTierResources>}
   * @throws {Error} on the base: each version defines its own
   */
  static get tiers() {
    throw new Error('Not implemented: tiers');
  }

  /**
   * System resources reserved on every node — subtracted from each tier
   * to compute the user-available portion.
   * @returns {NodeTierResources}
   * @throws {Error} on the base: each version defines its own
   */
  static get systemReserved() {
    throw new Error('Not implemented: systemReserved');
  }

  /**
   * Maximum app resources allowed across all components.
   *
   * Derived as max(tier) - systemReserved across all tiers — the largest
   * tier minus what the OS reserves on every node. Specs that exceed this
   * can never be scheduled (no node has the capacity).
   *
   * @returns {NodeTierResources}
   * @throws {Error} when the version defines no tier
   */
  static maxAppResources() {
    const tiers = Object.values(this.tiers);
    if (tiers.length === 0) {
      throw new Error('NodeTier has no tiers defined');
    }
    const maxTier = tiers.reduce(
      (max, t) => ({
        cpu: Math.max(max.cpu, t.cpu),
        memoryMb: Math.max(max.memoryMb, t.memoryMb),
        diskGb: Math.max(max.diskGb, t.diskGb),
      }),
      { cpu: 0, memoryMb: 0, diskGb: 0 },
    );
    const reserved = this.systemReserved;
    return {
      cpu: maxTier.cpu - reserved.cpu,
      memoryMb: maxTier.memoryMb - reserved.memoryMb,
      diskGb: maxTier.diskGb - reserved.diskGb,
    };
  }

  /**
   * Per-tier available resources after subtracting system reservations.
   *
   * @param {string} tierName
   * @returns {NodeTierResources}
   * @throws {Error} on a tier the version does not define
   */
  static available(tierName) {
    const tier = this.tiers[tierName];
    if (!tier) {
      throw new Error(`Unknown tier: ${tierName}`);
    }
    const reserved = this.systemReserved;
    return {
      cpu: tier.cpu - reserved.cpu,
      memoryMb: tier.memoryMb - reserved.memoryMb,
      diskGb: tier.diskGb - reserved.diskGb,
    };
  }
}
