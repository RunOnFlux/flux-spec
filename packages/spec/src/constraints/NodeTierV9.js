import { NodeTierBase } from './NodeTierBase.js';

/**
 * Hardware tier definitions for v9 specs.
 *
 * Bound to FluxAppSpecV9 — changing any value here requires bumping to
 * NodeTierV10 + FluxAppSpecV10. The numbers below are locked into v9
 * signatures forever (via the per-app sum check in validateSemantics).
 *
 * Derived maxAppResources():
 *   { cpu: 14, memoryMb: 57000, diskGb: 850 }
 *
 * Cpu and memory are STRATUS (the largest tier) minus systemReserved. Disk is
 * a number of its own: a tier states the least disk its nodes have, and nodes
 * of every tier have more.
 */
export class NodeTierV9 extends NodeTierBase {
  /** @override */
  static get tiers() {
    return {
      CUMULUS: { cpu: 4,  memoryMb: 7000,  diskGb: 220 },
      NIMBUS:  { cpu: 8,  memoryMb: 30000, diskGb: 440 },
      STRATUS: { cpu: 16, memoryMb: 61000, diskGb: 880 },
    };
  }

  /** @override */
  static get systemReserved() {
    return { cpu: 2, memoryMb: 4000, diskGb: 100 };
  }

  /**
   * An app's volumes, root filesystems and swap together are held to 850 GB:
   * the 820 GB of volumes a v8 app may have, with the root filesystem and swap
   * of two components. Only nodes with more disk than STRATUS requires can hold
   * an app near it.
   * @override
   */
  static maxAppResources() {
    return { ...super.maxAppResources(), diskGb: 850 };
  }
}
