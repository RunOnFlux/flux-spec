import { canonicalNodeAddress, requireChain } from '@runonflux/flux-spec';
import { RegisteredSpec, REGISTERED_CHECKS } from './RegisteredSpec.js';
import { StorageProvider } from '../provider/StorageProvider.js';
import { RecordStore } from '../provider/RecordStore.js';
import { asError } from '@runonflux/flux-spec/internal';
import {
  required, optional, listOf, isString, isNumber,
} from '../provider/fieldChecks.js';

/**
 * The fields the registry stores beside each record so that every query it
 * answers is an indexed comparison. Computed from the record on every write,
 * taken off on every read: a record never sees them, and a record served as it
 * was registered does not carry them.
 *
 *   nameKey          the name in lower case: names are unique regardless of case
 *   expiresAtHeight  where a v1-v8 term ends (`expiresAt().height`)
 *   expiresAtTime    where a v9 term ends (`expiresAt().time`)
 *   pinTargets       the nodes the placement pins the app to, each as
 *                    `ip:<canonical node address>`, `outpoint:<txid:vout>` or
 *                    `operator:<key>`; absent when it pins the app to none
 */
export const REGISTRY_DERIVED_FIELDS = Object.freeze(/** @type {const} */ (['nameKey', 'expiresAtHeight', 'expiresAtTime', 'pinTargets']));

/**
 * The fields a row stored before the record kept only its own carries: the
 * version the app was registered with. Taken off on read.
 */
export const REGISTRY_LEGACY_FIELDS = Object.freeze(/** @type {const} */ (['registrationVersion']));

/** @import { Chain } from '@runonflux/flux-spec' */
/** @import { AppFilter } from './types.js' */
/** @import { StorageIndex, StorageQuery } from '../provider/types.js' */
/** @import { RegisteredOwnFields } from './RegisteredSpec.js' */
/** @import { FieldChecks } from '../provider/fieldChecks.js' */

/**
 * The fields a registry record holds beside the spec's own: the registered
 * spec's, the app's name and the derived fields.
 * @typedef {RegisteredOwnFields & {name: string, nameKey?: string, expiresAtHeight?: number,
 *   expiresAtTime?: number, pinTargets?: string[]}} RegistryFields
 */

/** @type {FieldChecks<RegistryFields>} */
const STORED_CHECKS = Object.freeze({
  ...REGISTERED_CHECKS,
  name: required(isString),
  nameKey: optional(isString),
  expiresAtHeight: optional(isNumber),
  expiresAtTime: optional(isNumber),
  pinTargets: optional(listOf(isString)),
});

/**
 * @param {'ip'|'outpoint'|'operator'} kind
 * @param {?string} value
 * @returns {string}
 */
function pinTarget(kind, value) {
  return `${kind}:${value}`;
}

/**
 * @param {?import('@runonflux/flux-spec').Placement} placement
 * @returns {string[]}
 */
function pinTargetsOf(placement) {
  if (!placement || !placement.hasTargets()) return [];
  return [
    ...placement.targetIps.map((ip) => pinTarget('ip', canonicalNodeAddress(ip))),
    ...placement.targetOutpoints.map((outpoint) => pinTarget('outpoint', outpoint)),
    ...placement.targetOperators.map((operator) => pinTarget('operator', operator)),
  ];
}

/**
 * The network's current record of each app: one RegisteredSpec per name,
 * stored through a StorageProvider.
 */
export class AppRegistry {
  /** @type {string} */
  static STORE = 'appSpecs';

  /** @type {readonly StorageIndex[]} */
  static INDEXES = Object.freeze([
    { fields: ['nameKey'] },
    { fields: ['identity'] },
    { fields: ['hash'] },
    { fields: ['owner'] },
    { fields: ['expiresAtHeight'] },
    { fields: ['expiresAtTime'] },
    { fields: ['pinTargets'] },
  ]);

  /** @type {StorageProvider} */
  #provider;

  /** @type {RecordStore<RegistryFields>} */
  #records;

  /** @type {(stored: object, error: Error) => void} */
  #onUnreadable;

  /** @type {Chain} */
  #chain;

  /**
   * @overload
   * @param {StorageProvider} provider
   * @param {{ chain: Chain, onUnreadable?: ((stored: object, error: Error) => void)|undefined }} options
   *   `chain` is the chain every record held is on;
   *   told of each stored record that cannot be read; the record is left out
   */
  /**
   * @param {StorageProvider} provider
   * @param {{ chain?: Chain|undefined, onUnreadable?: ((stored: object, error: Error) => void)|undefined }} [options]
   *   absent only from an untyped caller, whose missing chain is refused below
   */
  constructor(provider, { chain, onUnreadable = () => {} } = {}) {
    if (!(provider instanceof StorageProvider)) {
      throw new Error('AppRegistry requires a StorageProvider instance');
    }
    this.#provider = provider;
    this.#records = new RecordStore(provider, AppRegistry.STORE, STORED_CHECKS, onUnreadable);
    this.#onUnreadable = onUnreadable;
    this.#chain = requireChain(chain, 'AppRegistry');
  }

  /**
   * The record as the registry stores it: the record's own stored form and the
   * derived fields.
   * @param {RegisteredSpec} record
   * @returns {import('@runonflux/flux-spec').SpecBlob}
   */
  static toStored(record) {
    /** @type {import('@runonflux/flux-spec').SpecBlob & {nameKey?: string, expiresAtHeight?: number, expiresAtTime?: number, pinTargets?: string[]}} */
    const stored = record.serialize();
    stored.nameKey = record.name.toLowerCase();
    const end = record.expiresAt();
    if (end.height !== undefined) stored.expiresAtHeight = end.height;
    else stored.expiresAtTime = end.time;
    const pinTargets = pinTargetsOf(record.placement);
    if (pinTargets.length) stored.pinTargets = pinTargets;
    return stored;
  }

  /**
   * The record a stored form holds.
   * @param {object} stored
   * @param {Chain} chain - the chain the record is on
   * @returns {RegisteredSpec}
   */
  static fromStored(stored, chain) {
    /** @type {Record<string, unknown>} */
    const doc = { ...stored };
    for (const field of [...REGISTRY_DERIVED_FIELDS, ...REGISTRY_LEGACY_FIELDS]) delete doc[field];
    return RegisteredSpec.deserialize(doc, { chain });
  }

  /**
   * @param {?object} stored
   * @returns {?RegisteredSpec}
   */
  #read(stored) {
    if (!stored) return null;
    try {
      return AppRegistry.fromStored(stored, this.#chain);
    } catch (error) {
      this.#onUnreadable(stored, asError(error));
      return null;
    }
  }

  /**
   * @param {Record<string, unknown>} query
   * @returns {Promise<?RegisteredSpec>}
   */
  async #findOne(query) {
    return this.#read(await this.#records.findOne(query));
  }

  /**
   * @param {Record<string, unknown>} query
   * @param {Omit<import('../provider/types.js').FindOptions, 'fields'>} [options]
   * @returns {Promise<RegisteredSpec[]>}
   */
  async #find(query, options) {
    const stored = await this.#records.find(query, options);
    return stored.map((s) => this.#read(s)).filter((record) => record !== null);
  }

  /** Creates the indexes the registry's queries are answered by. */
  async ensureIndexes() {
    await this.#provider.ensureIndexes(AppRegistry.STORE, AppRegistry.INDEXES);
  }

  /**
   * @param {string} name - in any letter case
   * @returns {Promise<RegisteredSpec|null>}
   */
  async byName(name) {
    return this.#findOne({ nameKey: String(name).toLowerCase() });
  }

  /**
   * @param {string[]} names - in any letter case
   * @returns {Promise<RegisteredSpec[]>}
   */
  async byNames(names) {
    if (!names.length) return [];
    return this.#find({ nameKey: { in: names.map((n) => String(n).toLowerCase()) } });
  }

  /**
   * @param {string} identity
   * @returns {Promise<RegisteredSpec|null>}
   */
  async byIdentity(identity) {
    return this.#findOne({ identity });
  }

  /**
   * The records matching every stated field; all records when none is stated.
   * @param {AppFilter} [fields]
   * @returns {Promise<RegisteredSpec[]>}
   */
  async find({ hash, owner, name } = {}) {
    /** @type {StorageQuery & {hash?: string, owner?: string, nameKey?: string}} */
    const query = {};
    if (hash !== undefined) query.hash = hash;
    if (owner !== undefined) query.owner = owner;
    if (name !== undefined) query.nameKey = String(name).toLowerCase();
    return this.#find(query);
  }

  /** @returns {Promise<RegisteredSpec[]>} every record */
  async all() {
    return this.#find({});
  }

  /**
   * How many records are stored, readable or not, without reading one.
   * @returns {Promise<number>}
   */
  async count() {
    return this.#provider.count(AppRegistry.STORE, {});
  }

  /**
   * The name of every stored record, readable or not.
   * @returns {Promise<string[]>}
   */
  async names() {
    const stored = await this.#records.find({}, { fields: ['name'] });
    return stored.map((s) => s.name);
  }

  /**
   * The records whose term ends after the given margin past the given clock:
   * past `height + marginBlocks` for a term that ends at a height, past
   * `time + marginSeconds` for one that ends at a time. By name.
   *
   * @param {{ height: number, time: number, marginBlocks: number, marginSeconds: number }} clock
   * @returns {Promise<RegisteredSpec[]>}
   */
  async alive({
    height, time, marginBlocks, marginSeconds,
  }) {
    return this.#find({
      or: [
        { expiresAtHeight: { gt: height + marginBlocks } },
        { expiresAtTime: { gt: time + marginSeconds } },
      ],
    }, { sort: { nameKey: 1 } });
  }

  /**
   * The records whose placement pins the app to this node: by its address,
   * its collateral outpoint or its operator.
   *
   * @param {{ ip?: string, outpoint?: string, operator?: string }} node
   * @returns {Promise<RegisteredSpec[]>}
   */
  async pinnedTo({ ip, outpoint, operator }) {
    /** @type {string[]} */
    const targets = [];
    if (ip) targets.push(pinTarget('ip', canonicalNodeAddress(ip)));
    if (outpoint) targets.push(pinTarget('outpoint', outpoint));
    if (operator) targets.push(pinTarget('operator', operator));
    if (!targets.length) return [];
    return this.#find({ pinTargets: { in: targets } });
  }

  /**
   * The records whose placement pins the app to at least one node.
   * @returns {Promise<RegisteredSpec[]>}
   */
  async pinned() {
    return this.#find({ pinTargets: { exists: true } });
  }

  /**
   * Stores a record as the current one for its name.
   * @param {RegisteredSpec} record
   */
  async put(record) {
    await this.#provider.replace(
      AppRegistry.STORE,
      { nameKey: record.name.toLowerCase() },
      AppRegistry.toStored(record),
      { upsert: true },
    );
  }

  /**
   * Removes the record for a name.
   * @param {string} name - in any letter case
   */
  async remove(name) {
    await this.#provider.remove(AppRegistry.STORE, { nameKey: String(name).toLowerCase() });
  }

  /**
   * Rewrites every stored record that lacks its derived fields, so that the
   * registry's queries find it. Returns how many were rewritten.
   * @returns {Promise<number>}
   */
  async completeDerivedFields() {
    const stale = (await this.#records.find({ nameKey: { exists: false } }));
    let rewritten = 0;
    for (const stored of stale) {
      const record = this.#read(stored);
      if (!record) continue;
      // eslint-disable-next-line no-await-in-loop
      await this.#provider.replace(AppRegistry.STORE, { name: stored.name, nameKey: { exists: false } }, AppRegistry.toStored(record));
      rewritten += 1;
    }
    return rewritten;
  }
}
