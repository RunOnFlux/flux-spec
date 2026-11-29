import { RegisteredSpec } from './RegisteredSpec.js';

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
export const HOSTED_FIELDS = Object.freeze(['replica', 'owed', 'componentKeys', 'formerNames']);

function assertComponentKeys(componentKeys) {
  if (!(componentKeys instanceof Map)) throw new TypeError('HostedInstance: componentKeys is a Map of component name to key, or null');
  for (const [name, key] of componentKeys) {
    if (typeof key !== 'string' || key === '') throw new TypeError(`HostedInstance: componentKeys holds no key for component ${name}`);
  }
}

function assertFormerNames(formerNames) {
  if (!(formerNames instanceof Map)) throw new TypeError('HostedInstance: formerNames is a Map of component key to names');
  for (const [key, names] of formerNames) {
    if (!Array.isArray(names) || names.length === 0 || names.some((name) => typeof name !== 'string' || name === '')) {
      throw new TypeError(`HostedInstance: formerNames holds no list of names for component ${key}`);
    }
  }
}

export class HostedInstance {
  #record;

  #replica;

  #owed;

  #componentKeys;

  #formerNames;

  /**
   * @param {Object} opts
   * @param {RegisteredSpec} opts.record - the app as registered
   * @param {string|null} [opts.replica] - the named replica this instance runs as
   * @param {{since: number, reason: string, force: boolean, broadcast: boolean}|null} [opts.owed]
   *   a removal in progress
   * @param {Map<string, string>|null} [opts.componentKeys] - each component's key by
   *   name, as this node derived it for the registered record (componentKeysFor):
   *   what the component's container, data and folder are named by. Null when the
   *   node derived none, and each component is then keyed by its name. It holds
   *   component names, which an encrypted app keeps sealed, so it never leaves
   *   the node: the registered record, which is what is served, does not carry it.
   * @param {Map<string, string[]>} [opts.formerNames] - by component key, the names
   *   the component held before its current one, oldest first (formerNamesFor);
   *   a component that never held another name has no entry. Kept on the node
   *   for the same reason as the keys.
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
   * @param {Object} doc
   * @param {{chain: import('@runonflux/flux-spec').Chain}} context - the chain the record is on
   * @returns {HostedInstance}
   */
  static deserialize(doc, context = {}) {
    const own = {};
    const rest = {};
    for (const [key, value] of Object.entries(doc)) {
      if (HOSTED_FIELDS.includes(key)) own[key] = value;
      else rest[key] = value;
    }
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
    return [...(this.#formerNames.get(key) ?? [])];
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
   * @returns {Object}
   */
  serialize() {
    const doc = this.#record.serialize();
    doc.replica = this.#replica;
    doc.owed = this.#owed === null ? null : structuredClone(this.#owed);
    if (this.#componentKeys !== null) doc.componentKeys = Object.fromEntries(this.#componentKeys);
    if (this.#formerNames.size > 0) doc.formerNames = Object.fromEntries(this.formerNames);
    return doc;
  }
}
