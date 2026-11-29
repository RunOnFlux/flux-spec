import { brandClass } from '../identity.js';
import { arraysEqual } from './partMaps.js';
import { DomainObject } from '../DomainObject.js';

/**
 * A component's sync settings: the mode its persistent storage replicates
 * under, and the sources kept out of that replication. Immutable.
 *
 * Owns its equality and its two forms. Nothing defines `toJSON`, so the
 * settings reach a signed form only through `toCanonical()`.
 */
export class SyncSettings extends DomainObject {
  #mode;

  #exclude;

  /**
   * @param {{mode: string, exclude: string[]}} data - the canonical form, as
   *   `ComponentPersistentStorage.fillDefaults` leaves it
   * @returns {SyncSettings}
   * @throws {TypeError} when `exclude` is not an array
   */
  static from(data) {
    if (!Array.isArray(data.exclude)) {
      throw new TypeError(`SyncSettings: exclude must be an array, got ${JSON.stringify(data.exclude)}`);
    }
    return new SyncSettings(data.mode, data.exclude);
  }

  /**
   * @param {string} mode - a SyncMode value
   * @param {string[]} [exclude] - the excluded sources; a subclass that derives
   *   them passes none and answers `exclude` itself
   */
  constructor(mode, exclude) {
    super();
    this.#mode = mode;
    if (exclude !== undefined) this.#exclude = Object.freeze([...exclude]);
  }

  /** @returns {string} a SyncMode value */
  get mode() { return this.#mode; }

  /** @returns {string[]} the sources kept out of sync, in their declared order */
  get exclude() { return this.#exclude; }

  /**
   * The same mode and the same exclusions in the same order: the order is part
   * of the signed form.
   *
   * @param {*} other
   * @returns {boolean}
   */
  equals(other) {
    if (!(other instanceof SyncSettings)) return false;
    if (this.mode !== other.mode) return false;
    return arraysEqual(this.exclude, other.exclude);
  }

  /**
   * Every field present. Used for signing and the content hash.
   * @returns {{mode: string, exclude: string[]}}
   */
  toCanonical() {
    return { mode: this.mode, exclude: [...this.exclude] };
  }

  /**
   * The sparse form: `exclude` is omitted when empty, its default.
   * @returns {{mode: string, exclude?: string[]}}
   */
  serialize() {
    const out = { mode: this.mode };
    if (this.exclude.length > 0) out.exclude = [...this.exclude];
    return out;
  }
}

brandClass(SyncSettings, 'SyncSettings');
