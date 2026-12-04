import { RegisteredSpec } from './RegisteredSpec.js';
import {
  readFields, optional, orNull, listOf, tableOf, shapeOf, isString, isNumber, isBoolean,
} from '../provider/fieldChecks.js';

/**
 * HostedInstance — this node's record of an app instance it runs: the app as
 * registered, which named replica this instance is, and whether a removal of
 * it is in progress. What the node created for the instance is a record of its
 * own, InstanceResources, related to this one by the instance's name and replica.
 *
 * The fields the record stores beside the registered record's, in a stored
 * document that holds them flat. The record writes exactly these and takes
 * exactly these off, so the registered record sees only its own. No spec field
 * of any version shares a name with one of these.
 */
export const HOSTED_FIELDS = Object.freeze(/** @type {const} */ (['replica', 'owed', 'componentKeys', 'formerNames']));

/** @import { Chain } from '@runonflux/flux-spec' */
/** @import { HostedInstanceFields } from './types.js' */
/** @import { OwedRemoval } from './types.js' */
/** @import { FieldChecks } from '../provider/fieldChecks.js' */

/**
 * A hosted instance's own fields, as a stored record holds them beside the
 * registered record's.
 * @typedef {{replica?: ?string, owed?: ?OwedRemoval, componentKeys?: ?Record<string, string>,
 *   formerNames?: Record<string, string[]>}} HostedOwnFields
 */

/**
 * The check for each of a hosted instance's own fields in a stored record.
 * @type {FieldChecks<HostedOwnFields>}
 */
export const HOSTED_CHECKS = Object.freeze({
  replica: optional(orNull(isString)),
  owed: optional(orNull(shapeOf({
    since: isNumber, reason: orNull(isString), force: isBoolean, broadcast: isBoolean,
  }))),
  componentKeys: optional(orNull(tableOf(isString))),
  formerNames: optional(tableOf(listOf(isString))),
});

/**
 * @param {unknown} componentKeys
 * @returns {asserts componentKeys is Map<string, string>}
 */
function assertComponentKeys(componentKeys) {
  if (!(componentKeys instanceof Map)) throw new TypeError('HostedInstance: componentKeys is a Map of component name to key, or null');
  for (const [name, key] of componentKeys) {
    if (typeof key !== 'string' || key === '') throw new TypeError(`HostedInstance: componentKeys holds no key for component ${name}`);
  }
}

/**
 * @param {unknown} formerNames
 * @returns {asserts formerNames is Map<string, string[]>}
 */
function assertFormerNames(formerNames) {
  if (!(formerNames instanceof Map)) throw new TypeError('HostedInstance: formerNames is a Map of component key to names');
  for (const [key, names] of formerNames) {
    if (!Array.isArray(names) || names.length === 0 || names.some((name) => typeof name !== 'string' || name === '')) {
      throw new TypeError(`HostedInstance: formerNames holds no list of names for component ${key}`);
    }
  }
}

export class HostedInstance {
  /** @type {RegisteredSpec} */
  #record;

  /** @type {?string} */
  #replica;

  /** @type {?Readonly<OwedRemoval>} */
  #owed;

  /** @type {?Map<string, string>} */
  #componentKeys;

  /** @type {Map<string, string[]>} */
  #formerNames;

  /**
   * @param {HostedInstanceFields} opts
   */
  constructor({
    record, replica = null, owed = null, componentKeys = null, formerNames = new Map(),
  }) {
    if (!(record instanceof RegisteredSpec)) {
      throw new Error('HostedInstance requires a RegisteredSpec record');
    }
    if (componentKeys !== null) assertComponentKeys(componentKeys);
    assertFormerNames(formerNames);
    this.#record = record;
    this.#replica = replica;
    this.#owed = owed === null ? null : Object.freeze(structuredClone(owed));
    this.#componentKeys = componentKeys === null ? null : new Map(componentKeys);
    this.#formerNames = new Map([...formerNames].map(([key, names]) => [key, [...names]]));
    Object.freeze(this);
  }

  /**
   * Create from a stored document: HOSTED_FIELDS and the registered
   * record's fields, flat. A store's own fields are the store's to take off
   * before this is called.
   * @param {object} doc
   * @param {{chain?: Chain|undefined}} [context] - the chain the record is on, which a v1-v8 record's door requires
   * @returns {HostedInstance}
   */
  static deserialize(doc, context = {}) {
    /** @param {string} key */
    const isOwn = (key) => HOSTED_FIELDS.some((known) => known === key);
    const own = readFields(doc, HOSTED_CHECKS, HOSTED_FIELDS, 'HostedInstance: a stored record');
    const rest = Object.fromEntries(Object.entries(doc).filter(([key]) => !isOwn(key)));
    return new HostedInstance({
      record: RegisteredSpec.deserialize(rest, context),
      replica: own.replica ?? null,
      owed: own.owed ?? null,
      componentKeys: own.componentKeys == null ? null : new Map(Object.entries(own.componentKeys)),
      formerNames: new Map(Object.entries(own.formerNames ?? {})),
    });
  }

  get record() { return this.#record; }

  get replica() { return this.#replica; }

  get owed() { return this.#owed; }

  /** @returns {Map<string, string>|null} a copy: each component's key by name, or null when none was derived */
  get componentKeys() { return this.#componentKeys === null ? null : new Map(this.#componentKeys); }

  /** @returns {Map<string, string[]>} a copy: each renamed component's former names by key */
  get formerNames() { return new Map([...this.#formerNames].map(([key, names]) => [key, [...names]])); }

  /**
   * The names a component held before its current one, oldest first.
   * @param {string} name - the component's current name
   * @returns {string[]}
   */
  formerNamesOf(name) {
    const key = this.#componentKeys === null ? name : this.#componentKeys.get(name);
    return key === undefined ? [] : [...(this.#formerNames.get(key) ?? [])];
  }

  get spec() { return this.#record.spec; }

  get name() { return this.#record.name; }

  get identity() { return this.#record.identity; }

  get uuid() { return this.#record.uuid; }

  get hash() { return this.#record.hash; }

  get height() { return this.#record.height; }

  get owner() { return this.#record.owner; }

  get version() { return this.#record.version; }

  get isEncrypted() { return this.#record.isEncrypted; }

  get placement() { return this.#record.placement; }

  /**
   * The record's own document, as its store keeps it: the registered record's
   * form and HOSTED_FIELDS, flat. Never served: what a route serves of a
   * hosted instance is its registered record, `record.serialize()`.
   * @returns {import('@runonflux/flux-spec').SpecBlob}
   */
  serialize() {
    /** @type {import('@runonflux/flux-spec').SpecBlob & {replica?: ?string, owed?: ?OwedRemoval,
     *   componentKeys?: Record<string, string>, formerNames?: Record<string, string[]>}} */
    const doc = this.#record.serialize();
    doc.replica = this.#replica;
    doc.owed = this.#owed === null ? null : structuredClone(this.#owed);
    if (this.#componentKeys !== null) doc.componentKeys = Object.fromEntries(this.#componentKeys);
    if (this.#formerNames.size > 0) doc.formerNames = Object.fromEntries(this.formerNames);
    return doc;
  }
}
