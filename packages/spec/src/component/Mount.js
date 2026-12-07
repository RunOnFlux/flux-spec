import { brandClass } from '../identity.js';
import { deepFreeze } from '../deepFreeze.js';
import { deepEqual } from '../compare.js';
import { assertCanonical } from './partMaps.js';
import { DomainObject } from '../DomainObject.js';
import { given } from '../given.js';

/** @import { MountOnUpdate } from './types.js' */

/** @import { MountData } from '../v9Types.js' */

/** @import { MountWire } from '../v9Types.js' */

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
   * Default values for a mount's fields. Single source of truth: `withDefaults`
   * applies them and `serialize` omits them. Deeply frozen.
   * @type {Readonly<Pick<import('../v9Types.js').MountData, 'type'|'contentRef'|'contentSlot'|'onUpdate'|'atomic'|'readOnly'|'uid'|'gid'|'mode'>>}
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
   * A mount with each absent field at its default.
   * @param {MountWire} wire - one mount as submitted
   * @returns {MountData}
   */
  static withDefaults(wire) {
    const d = Mount.DEFAULTS;
    const fields = {
      ...wire,
      type: given(wire.type, d.type),
      contentRef: given(wire.contentRef, d.contentRef),
      onUpdate: given(wire.onUpdate, d.onUpdate),
      readOnly: given(wire.readOnly, d.readOnly),
      uid: given(wire.uid, d.uid),
      gid: given(wire.gid, d.gid),
      mode: given(wire.mode, d.mode),
    };
    return wire.atomic === true
      ? { ...fields, atomic: true, contentSlot: wire.contentSlot }
      : { ...fields, atomic: false, contentSlot: given(wire.contentSlot, d.contentSlot) };
  }

  /** @type {Readonly<MountData>} */
  #fields;

  /**
   * @param {MountData} data - the canonical form, every field present, as
   *   `ComponentPersistentStorage.withDefaults` leaves it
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
    this.#fields = Object.freeze({
      source: data.source,
      destination: data.destination,
      type: data.type,
      contentSlot: data.contentSlot,
      atomic: data.atomic,
      readOnly: data.readOnly,
      uid: data.uid,
      gid: data.gid,
      mode: data.mode,
      contentRef: data.contentRef === null ? null : deepFreeze(structuredClone(data.contentRef)),
      onUpdate: data.onUpdate === null ? null : deepFreeze(structuredClone(data.onUpdate)),
    });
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
   * @param {Mount} other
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
    const d = Mount.DEFAULTS;
    const f = this.#fields;
    const head = {
      source: f.source,
      destination: f.destination,
      ...(f.type === d.type ? {} : { type: f.type }),
      ...(f.contentRef === d.contentRef ? {} : { contentRef: f.contentRef }),
    };
    const onUpdate = f.onUpdate === d.onUpdate ? {} : { onUpdate: f.onUpdate };
    const tail = {
      ...(f.readOnly === d.readOnly ? {} : { readOnly: f.readOnly }),
      ...(f.uid === d.uid ? {} : { uid: f.uid }),
      ...(f.gid === d.gid ? {} : { gid: f.gid }),
      ...(f.mode === d.mode ? {} : { mode: f.mode }),
    };
    // An atomic mount always names its content slot.
    return f.atomic
      ? { ...head, contentSlot: f.contentSlot, ...onUpdate, atomic: true, ...tail }
      : { ...head, ...(f.contentSlot === d.contentSlot ? {} : { contentSlot: f.contentSlot }), ...onUpdate, ...tail };
  }
}

brandClass(Mount, 'Mount');

/** @import { CrossComponentMountData } from '../v9Types.js' */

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
    this.#fields = Object.freeze({ sourceComponent: data.sourceComponent, source: data.source, destination: data.destination });
  }

  /** @returns {string} the sibling component whose volume holds the source */
  get sourceComponent() { return this.#fields.sourceComponent; }
  /** @returns {string} a path on the sibling's volume */
  get source() { return this.#fields.source; }
  /** @returns {string} an absolute path in the container */
  get destination() { return this.#fields.destination; }

  /**
   * @param {CrossComponentMount} other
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
