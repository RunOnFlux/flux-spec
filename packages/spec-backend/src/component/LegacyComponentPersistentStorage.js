import {
  ComponentPersistentStorage, SyncSettings, Mount, CrossComponentMount,
} from '@runonflux/flux-spec';
import { parseContainerData, declaredSyncMode } from '../conversion/containerData.js';

/**
 * A legacy component's sync settings. The mode is the string's own
 * declaration and is readable whatever the layout; the exclusions are part
 * of the layout and resolve with it, refusing where the layout does. So
 * `equals`, `toCanonical` and `serialize` read the layout, and throw on one
 * this library cannot read.
 */
class LegacySyncSettings extends SyncSettings {
  #storage;

  /**
   * @param {string} mode - a SyncMode value
   * @param {LegacyComponentPersistentStorage} storage - resolves the layout
   */
  constructor(mode, storage) {
    super(mode);
    this.#storage = storage;
  }

  /** @returns {string[]} the sources the layout keeps out of sync. @throws {Error} on an unreadable layout */
  get exclude() { return this.#storage.layoutSyncExclusions(); }
}

/** A frozen map of `Part.from` over each entry of a parsed map. */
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
  #inputs;

  #layout;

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
   * @returns {{mounts: Object<string, Mount>, crossComponentMounts: Object<string, CrossComponentMount>, sync: ({exclude: string[]}|null)}}
   * @throws {Error} on an unreadable string
   */
  #resolve() {
    if (this.#layout === undefined) {
      const {
        containerData, hdd, composeNames, index,
      } = this.#inputs;
      const { persistentStorage } = parseContainerData(
        containerData, hdd, composeNames, index,
      );
      ComponentPersistentStorage.fillDefaults(persistentStorage);
      this.#layout = {
        mounts: partsOf(persistentStorage.mounts, Mount),
        crossComponentMounts: partsOf(persistentStorage.crossComponentMounts, CrossComponentMount),
        sync: persistentStorage.sync === null ? null : Object.freeze({ exclude: Object.freeze([...persistentStorage.sync.exclude]) }),
      };
    }
    return this.#layout;
  }

  get mounts() { return this.#resolve().mounts; }

  get crossComponentMounts() { return this.#resolve().crossComponentMounts; }

  /** @returns {LegacySyncSettings|null} null when the string declares no sync mode */
  get sync() {
    if (this.#sync === undefined) {
      const mode = declaredSyncMode(this.#inputs.containerData);
      this.#sync = mode === null ? null : new LegacySyncSettings(mode, this);
    }
    return this.#sync;
  }

  /** @returns {string[]} the layout's sync exclusions. @throws {Error} on an unreadable string */
  layoutSyncExclusions() {
    return this.#resolve().sync.exclude;
  }
}
