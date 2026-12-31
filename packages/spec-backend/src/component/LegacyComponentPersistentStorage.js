import {
  ComponentPersistentStorage, SyncSettings, Mount,
} from '@runonflux/flux-spec';
import { present } from '@runonflux/flux-spec/internal';
import { parseContainerData, declaredSyncMode } from '../conversion/containerData.js';
import { LegacyCrossComponentMount } from './LegacyCrossComponentMount.js';

/** @import { SyncModeName } from '@runonflux/flux-spec' */

/**
 * A parsed layout, as the same parts a v9 storage holds.
 * @typedef {{mounts: Readonly<Record<string, Mount>>, crossComponentMounts: Readonly<Record<string, LegacyCrossComponentMount>>,
 *   sync: Readonly<{exclude: readonly string[]}>|null}} Layout
 */

/**
 * A legacy component's sync settings. The mode is the string's own
 * declaration and is readable whatever the layout; the exclusions are part
 * of the layout and resolve with it, refusing where the layout does. So
 * `equals`, `toCanonical` and `serialize` read the layout, and throw on one
 * this library cannot read.
 */
class LegacySyncSettings extends SyncSettings {
  /** @type {LegacyComponentPersistentStorage} */
  #storage;

  /**
   * @param {SyncModeName} mode
   * @param {LegacyComponentPersistentStorage} storage - resolves the layout
   */
  constructor(mode, storage) {
    super(mode);
    this.#storage = storage;
  }

  /**
   * @returns {readonly string[]} the sources the layout keeps out of sync. @throws {Error} on an unreadable layout
   * @override
   */
  get exclude() { return this.#storage.layoutSyncExclusions(); }
}

/**
 * A frozen map of `Part.from` over each entry of a parsed map.
 * @template D, P
 * @param {Record<string, D>} entries
 * @param {{from: (data: D) => P}} Part
 * @returns {Readonly<Record<string, P>>}
 */
function partsOf(entries, Part) {
  return Object.freeze(Object.fromEntries(Object.entries(entries).map(([key, value]) => [key, Part.from(value)])));
}

/**
 * A legacy component's persistent storage, derived from its `containerData`.
 *
 * v9 declares mount layout structurally, so its storage is data the schema
 * already checked. Legacy encodes the same thing in a free-text field the
 * document validator only length-checks, which leaves the layout to be
 * derived on read — and a string this library cannot read has to fail
 * somewhere.
 *
 * It fails here, at the layout, and nowhere else. `sizeGb` is the component's
 * own `hdd` — `parseContainerData` returns that argument unchanged on both of
 * its exits — and the sync mode is the string's own declaration, so pricing,
 * capacity and replication, which want a number or a mode and not the
 * layout, are answered without the layout ever being parsed. A caller that
 * asks for mounts, or for the sources the layout keeps out of sync, gets
 * today's error, at the point the layout is what it wanted.
 *
 * The submission door parses strictly ahead of this, so a document that gets
 * this far was accepted by the chain and must stay readable: a node that
 * refuses to read a permanent message forks off the network.
 */
export class LegacyComponentPersistentStorage extends ComponentPersistentStorage {
  /** @type {{containerData: string, hdd: number, composeNames: string[], index: number}} */
  #inputs;

  /** @type {Layout|undefined} */
  #layout;

  /** @type {LegacySyncSettings|null|undefined} */
  #sync;

  /**
   * @param {Object} inputs - the parser's arguments, held until layout is asked for
   * @param {string} inputs.containerData
   * @param {number} inputs.hdd
   * @param {string[]} inputs.composeNames
   * @param {number} inputs.index - this component's position in the compose
   */
  constructor(inputs) {
    super({ sizeGb: inputs.hdd });
    this.#inputs = inputs;
  }

  /**
   * The parsed layout as the same parts a v9 storage holds, memoised.
   * @returns {Layout}
   * @throws {Error} on an unreadable string
   */
  #resolve() {
    if (this.#layout === undefined) {
      const {
        containerData, hdd, composeNames, index,
      } = this.#inputs;
      const parsed = parseContainerData(
        containerData, hdd, composeNames, index,
      );
      const persistentStorage = ComponentPersistentStorage.withDefaults(parsed.persistentStorage);
      this.#layout = {
        mounts: partsOf(persistentStorage.mounts, Mount),
        crossComponentMounts: partsOf(persistentStorage.crossComponentMounts, LegacyCrossComponentMount),
        sync: persistentStorage.sync === null ? null : Object.freeze({ exclude: Object.freeze([...persistentStorage.sync.exclude]) }),
      };
    }
    return this.#layout;
  }

  /**
   * @returns {Readonly<Record<string, Mount>>} by destination, frozen. @throws {Error} on an unreadable string
   * @override
   */
  get mounts() { return this.#resolve().mounts; }

  /**
   * @returns {Readonly<Record<string, LegacyCrossComponentMount>>} by destination, frozen. @throws {Error} on an unreadable string
   * @override
   */
  get crossComponentMounts() { return this.#resolve().crossComponentMounts; }

  /**
   * @returns {LegacySyncSettings|null} null when the string declares no sync mode
   * @override
   */
  get sync() {
    if (this.#sync === undefined) {
      const mode = declaredSyncMode(this.#inputs.containerData);
      this.#sync = mode === null ? null : new LegacySyncSettings(mode, this);
    }
    return this.#sync;
  }

  /**
   * Read only through the sync settings, which exist only when the string declares
   * a mode, and a string that declares one resolves to a layout that syncs.
   * @returns {readonly string[]} the layout's sync exclusions. @throws {Error} on an unreadable string
   */
  layoutSyncExclusions() {
    return present(this.#resolve().sync ?? undefined, 'the sync settings of a layout that syncs').exclude;
  }
}
