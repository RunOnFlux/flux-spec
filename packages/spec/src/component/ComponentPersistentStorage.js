import { deepFreeze } from '../deepFreeze.js';
import { SyncMode } from '../SyncMode.js';
import { SyncSettings } from './SyncSettings.js';
import { Mount, CrossComponentMount } from './Mount.js';
import { mapOf, formsOf, mapsEqual } from './partMaps.js';
import { DomainObject } from '../DomainObject.js';

/** @typedef {import('./Mount.js').MountData} MountData */
/** @typedef {import('./Mount.js').MountWire} MountWire */
/** @typedef {import('./Mount.js').CrossComponentMountData} CrossComponentMountData */

/**
 * The persistentStorage object's canonical form: every field present.
 * @typedef {Object} PersistentStorageData
 * @property {number} sizeGb - 0 for a stateless component, which has no volume
 * @property {Record<string, MountData>} mounts - by destination
 * @property {Record<string, CrossComponentMountData>} crossComponentMounts - by destination
 * @property {{mode: string, exclude: string[]}|null} sync - null when the component does not sync
 */

/**
 * The persistentStorage object as the constructor takes it: the canonical
 * form, an absent map read as empty and an absent sync as none.
 * @typedef {Object} PersistentStorageInit
 * @property {number} sizeGb
 * @property {Record<string, MountData>} [mounts]
 * @property {Record<string, CrossComponentMountData>} [crossComponentMounts]
 * @property {{mode: string, exclude: string[]}|null} [sync]
 */

/**
 * The persistentStorage object's sparse form: an absent field takes its default.
 * @typedef {Object} PersistentStorageWire
 * @property {number} [sizeGb]
 * @property {Record<string, Record<string, unknown>>} [mounts] - by destination, each mount sparse
 * @property {Record<string, CrossComponentMountData>} [crossComponentMounts]
 * @property {{mode: string, exclude?: string[]}|null} [sync]
 */

/**
 * Wraps the persistentStorage sub-object of a v9 component.
 * Immutable after construction.
 */
export class ComponentPersistentStorage extends DomainObject {
  /**
   * Default values for persistentStorage fields. Single source of truth —
   * both `fillDefaults` and `serialize` consume this. Deeply frozen,
   * allocated once at module load.
   *
   * Top-level fields keyed by name. `syncInner` holds the defaults applied
   * when `sync` is non-null; a mount's own defaults are `Mount.DEFAULTS`.
   */
  static DEFAULTS = deepFreeze({
    sizeGb: 0,
    mounts: {},
    crossComponentMounts: {},
    sync: null,
    syncInner: { exclude: [] },
  });

  /**
   * Fill missing persistentStorage fields with defaults. Mutates `blob` in
   * place, returns it. Mutable defaults (arrays, objects) are cloned so the
   * blob gets its own mutable copy — never a reference into frozen DEFAULTS.
   *
   * @param {PersistentStorageWire} blob - The persistentStorage plain object.
   * @returns {PersistentStorageData} `blob`, filled
   */
  static fillDefaults(blob) {
    const d = ComponentPersistentStorage.DEFAULTS;
    // sizeGb 0 is the stateless component: no volume is created for it, so
    // mounts and sync — which live on that volume — must stay empty/null
    // (enforced in validateSemantics, not here).
    if (blob.sizeGb === undefined) blob.sizeGb = d.sizeGb;
    if (blob.mounts === undefined) blob.mounts = { ...d.mounts };
    if (blob.crossComponentMounts === undefined) {
      blob.crossComponentMounts = { ...d.crossComponentMounts };
    }
    if (blob.sync === undefined) {
      blob.sync = d.sync;
    } else if (blob.sync !== null) {
      if (blob.sync.exclude === undefined) blob.sync.exclude = [...d.syncInner.exclude];
    }
    for (const m of Object.values(blob.mounts || {})) Mount.fillDefaults(m);
    return /** @type {PersistentStorageData} */ (blob);
  }

  #sizeGb;

  #mounts;

  #crossComponentMounts;

  #sync;

  /**
   * @param {PersistentStorageInit} data - The persistentStorage plain object from the spec,
   *   its mounts in their canonical form.
   */
  constructor(data) {
    super();
    const {
      sizeGb, mounts, crossComponentMounts, sync,
    } = /** @type {PersistentStorageInit} */ (data ?? {});
    this.#sizeGb = sizeGb;
    this.#mounts = mapOf(mounts, Mount);
    this.#crossComponentMounts = mapOf(crossComponentMounts, CrossComponentMount);
    this.#sync = sync == null ? null : SyncSettings.from(sync);
  }

  /** @returns {number} */
  get sizeGb() { return this.#sizeGb; }

  /** @returns {Readonly<Record<string, Mount>>} by destination, frozen */
  get mounts() { return this.#mounts; }

  /** @returns {Readonly<Record<string, CrossComponentMount>>} by destination, frozen */
  get crossComponentMounts() { return this.#crossComponentMounts; }

  /** @returns {SyncSettings|null} null when the component does not sync */
  get sync() { return this.#sync; }

  /**
   * @returns {boolean} True if Syncthing is enabled for this component.
   */
  hasSyncthing() {
    return !!this.sync;
  }

  /**
   * @returns {boolean} True if this component uses activeStandby syncthing.
   */
  hasActiveStandbySyncthing() {
    return this.sync?.mode === SyncMode.ACTIVE_STANDBY;
  }

  /**
   * @returns {boolean} True if this component's data must finish syncing before its first start.
   */
  requiresSyncBeforeStart() {
    return this.sync?.mode === SyncMode.SYNC_FIRST;
  }

  // ── Mount helpers ──────────────────────────────────────────────────────

  /**
   * @param {string} name - a source on the volume
   * @returns {Mount|undefined}
   */
  getMountBySource(name) {
    return Object.values(this.mounts || {}).find((m) => m.source === name);
  }

  /**
   * @param {string} path - a destination in the container
   * @returns {Mount|undefined}
   */
  getMountByDestination(path) {
    return (this.mounts || {})[path];
  }

  /** @returns {Mount[]} */
  getMountsWithContentRef() {
    return Object.values(this.mounts || {}).filter((m) => m.contentRef != null);
  }

  /** @returns {Mount[]} */
  getMountsWithContentSlot() {
    return Object.values(this.mounts || {}).filter((m) => m.contentSlot != null);
  }

  /** @returns {number} */
  mountCount() { return Object.keys(this.mounts || {}).length; }

  /** @returns {[string, Mount][]} by destination */
  mountEntries() { return Object.entries(this.mounts || {}); }

  /** @returns {string[]} */
  mountDestinations() { return Object.keys(this.mounts || {}); }

  /** @returns {boolean} */
  hasMounts() { return Object.keys(this.mounts || {}).length > 0; }

  // ── Cross-component mount helpers ─────────────────────────────────────

  /**
   * @param {string} destination
   * @returns {CrossComponentMount|undefined}
   */
  getCrossMount(destination) {
    return (this.crossComponentMounts || {})[destination];
  }

  /** @returns {[string, CrossComponentMount][]} by destination */
  crossMountEntries() { return Object.entries(this.crossComponentMounts || {}); }

  /** @returns {string[]} */
  crossMountDestinations() { return Object.keys(this.crossComponentMounts || {}); }

  /** @returns {number} */
  crossMountCount() { return Object.keys(this.crossComponentMounts || {}).length; }

  /** @returns {boolean} */
  hasCrossMounts() { return Object.keys(this.crossComponentMounts || {}).length > 0; }

  /** @returns {string[]} Unique source component names referenced by cross-component mounts. */
  referencedComponents() {
    const set = new Set();
    for (const xm of Object.values(this.crossComponentMounts || {})) {
      set.add(xm.sourceComponent);
    }
    return [...set];
  }

  /**
   * Returns the canonical plain object — every field present.
   * Used for signing and contentHash computation.
   * @returns {PersistentStorageData}
   */
  toCanonical() {
    return {
      sizeGb: this.sizeGb,
      mounts: formsOf(this.mounts, 'toCanonical'),
      crossComponentMounts: formsOf(this.crossComponentMounts, 'toCanonical'),
      sync: this.sync === null ? null : this.sync.toCanonical(),
    };
  }

  /**
   * The same storage, part by part: size, each mount and cross-component mount
   * by destination, and the sync settings, each by its own `equals`. A legacy
   * storage's parts are read from its layout, so comparing two whose layout
   * cannot be read throws.
   *
   * @param {unknown} other
   * @returns {boolean}
   */
  equals(other) {
    if (!(other instanceof ComponentPersistentStorage)) return false;
    if (this.sizeGb !== other.sizeGb) return false;
    if (!mapsEqual(this.mounts, other.mounts)) return false;
    if (!mapsEqual(this.crossComponentMounts, other.crossComponentMounts)) return false;
    return this.sync === null ? other.sync === null : this.sync.equals(other.sync);
  }

  /**
   * Returns the sparse plain object — fields equal to their default are
   * omitted. Inverse of `fillDefaults`. Used for wire/storage representation.
   *
   * `sizeGb` and `mounts` are required and always emitted, each mount in its
   * own sparse form. `crossComponentMounts` is omitted when empty.
   * `sync` is omitted when null; when present, `sync.exclude` is omitted
   * when empty.
   *
   * @returns {{sizeGb: number, mounts: Record<string, MountWire>,
   *   crossComponentMounts?: Record<string, CrossComponentMountData>, sync?: {mode: string, exclude?: string[]}}}
   */
  serialize() {
    const out = /** @type {{sizeGb: number, mounts: Record<string, MountWire>,
      crossComponentMounts?: Record<string, CrossComponentMountData>, sync?: {mode: string, exclude?: string[]}}} */ ({
      sizeGb: this.sizeGb,
      mounts: formsOf(this.mounts, 'serialize'),
    });
    if (Object.keys(this.crossComponentMounts).length > 0) {
      out.crossComponentMounts = formsOf(this.crossComponentMounts, 'serialize');
    }
    if (this.sync !== null) out.sync = this.sync.serialize();
    return out;
  }
}
