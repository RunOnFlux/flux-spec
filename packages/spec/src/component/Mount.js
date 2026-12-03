import { brandClass } from '../identity.js';
import { deepFreeze } from '../deepFreeze.js';
import { deepEqual } from '../compare.js';
import { assertCanonical } from './partMaps.js';
import { DomainObject } from '../DomainObject.js';

/**
 * How a container is told its content slot changed: restarted, or sent a signal.
 * @typedef {{action: 'restart'|'signal', signal?: 'SIGHUP'|'SIGUSR1'|'SIGUSR2'}} MountOnUpdate
 */

/**
 * A mount's canonical form: every field present, null where unset.
 * @typedef {Object} MountData
 * @property {string} source - a path on the component's volume
 * @property {string} destination - an absolute path in the container
 * @property {'directory'|'file'} type
 * @property {{hash: string}|null} contentRef
 * @property {string|null} contentSlot
 * @property {MountOnUpdate|null} onUpdate
 * @property {boolean} atomic
 * @property {boolean} readOnly
 * @property {number|null} uid
 * @property {number|null} gid
 * @property {string|null} mode - octal permission digits
 */

/**
 * A mount's sparse form: source and destination, and each field off its default.
 * @typedef {Pick<MountData, 'source'|'destination'> & Partial<MountData>} MountWire
 */

/**
 * The fields of a mount's canonical form whose values are scalars.
 * @type {readonly ('source'|'destination'|'type'|'contentSlot'|'atomic'|'readOnly'|'uid'|'gid'|'mode')[]}
 */
const SCALAR_FIELDS = Object.freeze([
  'source', 'destination', 'type', 'contentSlot', 'atomic', 'readOnly', 'uid', 'gid', 'mode',
]);

/**
 * The fields whose values are small data objects, or null.
 * @type {readonly ('contentRef'|'onUpdate')[]}
 */
const DATA_FIELDS = Object.freeze(['contentRef', 'onUpdate']);

/**
 * One mount of a component's own persistent storage: a source on its volume
 * bound at a destination in the container, with the content and ownership it
 * declares. Immutable.
 *
 * Owns its equality and its two forms; nothing defines `toJSON`.
 */
export class Mount extends DomainObject {
  /**
   * Default values for a mount's fields. Single source of truth: `fillDefaults`
   * applies them and `serialize` omits them. Deeply frozen.
   */
  static DEFAULTS = deepFreeze({
    type: 'directory',
    contentRef: null,
    contentSlot: null,
    onUpdate: null,
    atomic: false,
    readOnly: false,
    uid: null,
    gid: null,
    mode: null,
  });

  /**
   * Fill a mount's missing fields with their defaults. Mutates `blob` in
   * place and returns it.
   * @param {Record<string, unknown>} blob - one mount's plain object
   * @returns {Record<string, unknown>}
   */
  static fillDefaults(blob) {
    for (const [field, value] of Object.entries(Mount.DEFAULTS)) {
      if (blob[field] === undefined) blob[field] = value;
    }
    return blob;
  }

  /** @type {Readonly<MountData>} */
  #fields;

  /**
   * @param {MountData} data - the canonical form, every field present, as
   *   `ComponentPersistentStorage.fillDefaults` leaves it
   * @returns {Mount}
   * @throws {TypeError} when a field is missing
   */
  static from(data) {
    assertCanonical('Mount', data, [...SCALAR_FIELDS, ...DATA_FIELDS]);
    return new Mount(data);
  }

  /** @param {MountData} data - the canonical form, every field present */
  constructor(data) {

    super();
    const fields = /** @type {Record<string, unknown>} */ ({});
    for (const field of SCALAR_FIELDS) fields[field] = data[field];
    for (const field of DATA_FIELDS) fields[field] = data[field] === null ? null : deepFreeze(structuredClone(data[field]));
    this.#fields = /** @type {Readonly<MountData>} */ (Object.freeze(fields));
  }

  /** @returns {string} a path on the component's volume */
  get source() { return this.#fields.source; }
  /** @returns {string} an absolute path in the container */
  get destination() { return this.#fields.destination; }
  /** @returns {'directory'|'file'} */
  get type() { return this.#fields.type; }
  /** @returns {Readonly<{hash: string}>|null} the signed content the node writes here */
  get contentRef() { return this.#fields.contentRef; }
  /** @returns {string|null} the manifest key whose content the node writes here */
  get contentSlot() { return this.#fields.contentSlot; }
  /** @returns {Readonly<MountOnUpdate>|null} how the container is told its slot changed */
  get onUpdate() { return this.#fields.onUpdate; }
  /** @returns {boolean} */
  get atomic() { return this.#fields.atomic; }
  /** @returns {boolean} */
  get readOnly() { return this.#fields.readOnly; }
  /** @returns {number|null} */
  get uid() { return this.#fields.uid; }
  /** @returns {number|null} */
  get gid() { return this.#fields.gid; }
  /** @returns {string|null} octal permission digits */
  get mode() { return this.#fields.mode; }

  /**
   * Every field the same; `contentRef` and `onUpdate` compared as data.
   * @param {unknown} other
   * @returns {boolean}
   */
  equals(other) {
    if (!(other instanceof Mount)) return false;
    return SCALAR_FIELDS.every((field) => this[field] === other[field])
      && DATA_FIELDS.every((field) => deepEqual(this[field], other[field]));
  }

  /**
   * Every field present. Used for signing and the content hash.
   * @returns {MountData}
   */
  toCanonical() {
    return { ...this.#fields };
  }

  /**
   * The sparse form: source and destination, and each field off its default.
   * @returns {MountWire}
   */
  serialize() {
    const out = /** @type {Record<string, unknown>} */ ({ source: this.source, destination: this.destination });
    for (const [field, fallback] of Object.entries(Mount.DEFAULTS)) {
      if (!deepEqual(this[/** @type {keyof MountData} */ (field)], fallback)) out[field] = this[/** @type {keyof MountData} */ (field)];
    }
    return /** @type {MountWire} */ (out);
  }
}

brandClass(Mount, 'Mount');

/** @typedef {{sourceComponent: string, source: string, destination: string}} CrossComponentMountData */

/** @type {readonly (keyof CrossComponentMountData)[]} */
const CROSS_FIELDS = Object.freeze(['sourceComponent', 'source', 'destination']);

/**
 * A component's bind of a source on a sibling component's volume. Immutable.
 * Every field is required, so its canonical and wire forms are the same.
 */
export class CrossComponentMount extends DomainObject {
  /** @type {Readonly<CrossComponentMountData>} */
  #fields;

  /**
   * @param {CrossComponentMountData} data
   * @returns {CrossComponentMount}
   * @throws {TypeError} when a field is missing
   */
  static from(data) {
    assertCanonical('CrossComponentMount', data, CROSS_FIELDS);
    return new CrossComponentMount(data);
  }

  /** @param {CrossComponentMountData} data */
  constructor(data) {

    super();
    const fields = /** @type {Record<string, unknown>} */ ({});
    for (const field of CROSS_FIELDS) fields[field] = data[field];
    this.#fields = /** @type {Readonly<CrossComponentMountData>} */ (Object.freeze(fields));
  }

  /** @returns {string} the sibling component whose volume holds the source */
  get sourceComponent() { return this.#fields.sourceComponent; }
  /** @returns {string} a path on the sibling's volume */
  get source() { return this.#fields.source; }
  /** @returns {string} an absolute path in the container */
  get destination() { return this.#fields.destination; }

  /**
   * @param {unknown} other
   * @returns {boolean}
   */
  equals(other) {
    if (!(other instanceof CrossComponentMount)) return false;
    return CROSS_FIELDS.every((field) => this[field] === other[field]);
  }

  /** @returns {CrossComponentMountData} */
  toCanonical() {
    return { ...this.#fields };
  }

  /** @returns {CrossComponentMountData} */
  serialize() {
    return { ...this.#fields };
  }
}

brandClass(CrossComponentMount, 'CrossComponentMount');
