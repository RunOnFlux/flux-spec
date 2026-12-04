import { requireChain } from '@runonflux/flux-spec';
import { HostedInstance, HOSTED_CHECKS } from './HostedInstance.js';
import { RegisteredSpec, REGISTERED_CHECKS } from './RegisteredSpec.js';
import { StorageProvider } from '../provider/StorageProvider.js';
import { RecordStore } from '../provider/RecordStore.js';
import { asError } from '@runonflux/flux-spec/internal';
import {
  required, optional, isString, isObject,
} from '../provider/fieldChecks.js';

/**
 * The field the collection stores beside each record so that a query by name
 * is an indexed comparison: `nameKey`, the name in lower case. Computed on
 * every write, taken off on every read.
 */
export const HOSTED_DERIVED_FIELDS = Object.freeze(/** @type {const} */ (['nameKey']));

/**
 * The fields a record stored before the collection kept only its own carries:
 * the identifiers its containers were named by, the move onto the identity in
 * progress, and the version the app was registered with, which the names the
 * instance's resources record replace. Taken off on read; `legacyMoves` hands the move to
 * the pass that owns it.
 */
export const HOSTED_LEGACY_FIELDS = Object.freeze(/** @type {const} */ (['componentIdentifiers', 'move', 'registrationVersion']));

/** @import { Chain } from '@runonflux/flux-spec' */
/** @import { OwedRemoval } from './types.js' */
/** @import { HostedInstanceFields } from './types.js' */
/** @import { LegacyMove } from './types.js' */
/** @import { StorageIndex } from '../provider/types.js' */
/** @import { RegisteredOwnFields } from './RegisteredSpec.js' */
/** @import { HostedOwnFields } from './HostedInstance.js' */
/** @import { FieldChecks } from '../provider/fieldChecks.js' */

/**
 * The fields a hosted record holds beside the spec's own: the registered
 * spec's, the instance's, the app's name, the derived field and a legacy move.
 * @typedef {RegisteredOwnFields & HostedOwnFields & {name: string, nameKey?: string,
 *   move?: Record<string, unknown>}} HostedRecordFields
 */

/** @type {FieldChecks<HostedRecordFields>} */
const STORED_CHECKS = Object.freeze({
  ...REGISTERED_CHECKS,
  ...HOSTED_CHECKS,
  name: required(isString),
  nameKey: optional(isString),
  move: optional(isObject),
});

/**
 * @param {string} name
 * @param {?string} [replica]
 * @returns {{nameKey: string, replica: ?string}}
 */
function keyOf(name, replica) {
  return { nameKey: String(name).toLowerCase(), replica: replica ?? null };
}

// The instances a read answers with: every instance, or only those whose
// removal is not in progress.
/**
 * @param {Record<string, unknown>} query
 * @param {boolean} includeOwed
 * @returns {Record<string, unknown>}
 */
function standing(query, includeOwed) {
  return includeOwed ? query : { ...query, owed: null };
}

/**
 * This node's hosted instances: one HostedInstance per instance, stored through
 * a StorageProvider. What the node created for an instance is its
 * InstanceResources, in InstanceResourceStore, under the same name and replica.
 *
 * An instance whose removal is in progress is marked owed and stays stored
 * until its teardown finishes. A read answers with the instances this node
 * hosts, which leaves owed ones out, unless asked to include them.
 */
export class HostedInstances {
  /** @type {string} */
  static STORE = 'hostedInstances';

  /** @type {readonly StorageIndex[]} */
  static INDEXES = Object.freeze([
    { fields: ['nameKey', 'replica'], unique: true },
    { fields: ['identity'] },
    { fields: ['owed'] },
  ]);

  /** @type {StorageProvider} */
  #provider;

  /** @type {RecordStore<HostedRecordFields>} */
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
      throw new Error('HostedInstances requires a StorageProvider instance');
    }
    this.#provider = provider;
    this.#records = new RecordStore(provider, HostedInstances.STORE, STORED_CHECKS, onUnreadable);
    this.#onUnreadable = onUnreadable;
    this.#chain = requireChain(chain, 'HostedInstances');
  }

  /**
   * The record as the collection stores it: its document and the derived field.
   * @param {HostedInstance} record
   * @returns {import('@runonflux/flux-spec').SpecBlob}
   */
  static toStored(record) {
    return { ...record.serialize(), nameKey: record.name.toLowerCase() };
  }

  /**
   * The record a stored form holds.
   * @param {object} stored
   * @param {Chain} chain - the chain the record is on
   * @returns {HostedInstance}
   */
  static fromStored(stored, chain) {
    /** @type {Record<string, unknown>} */
    const doc = { ...stored };
    for (const field of [...HOSTED_DERIVED_FIELDS, ...HOSTED_LEGACY_FIELDS]) delete doc[field];
    return HostedInstance.deserialize(doc, { chain });
  }

  /**
   * @param {?object} stored
   * @returns {?HostedInstance}
   */
  #read(stored) {
    if (!stored) return null;
    try {
      return HostedInstances.fromStored(stored, this.#chain);
    } catch (error) {
      this.#onUnreadable(stored, asError(error));
      return null;
    }
  }

  /**
   * @param {Record<string, unknown>} query
   * @returns {Promise<?HostedInstance>}
   */
  async #findOne(query) {
    return this.#read(await this.#records.findOne(query));
  }

  /**
   * @param {Record<string, unknown>} query
   * @returns {Promise<HostedInstance[]>}
   */
  async #find(query) {
    const stored = await this.#records.find(query);
    return stored.map((s) => this.#read(s)).filter((record) => record !== null);
  }

  /** Creates the indexes the collection's queries are answered by. */
  async ensureIndexes() {
    await this.#provider.ensureIndexes(HostedInstances.STORE, HostedInstances.INDEXES);
  }

  /**
   * One instance of the app of a name, in any letter case, or null.
   * @param {string} name
   * @param {{includeOwed?: boolean}} [options]
   * @returns {Promise<HostedInstance|null>}
   */
  async byName(name, { includeOwed = false } = {}) {
    return this.#findOne(standing({ nameKey: String(name).toLowerCase() }, includeOwed));
  }

  /**
   * Every instance of the app of a name.
   * @param {string} name
   * @param {{includeOwed?: boolean}} [options]
   * @returns {Promise<HostedInstance[]>}
   */
  async instancesOf(name, { includeOwed = false } = {}) {
    return this.#find(standing({ nameKey: String(name).toLowerCase() }, includeOwed));
  }

  /**
   * The instance of a name running as a replica, null for the loose instance.
   * @param {string} name
   * @param {string|null} replica
   * @param {{includeOwed?: boolean}} [options]
   * @returns {Promise<HostedInstance|null>}
   */
  async byReplica(name, replica, { includeOwed = false } = {}) {
    return this.#findOne(standing(keyOf(name, replica), includeOwed));
  }

  /**
   * @param {string} identity
   * @param {{includeOwed?: boolean}} [options]
   * @returns {Promise<HostedInstance|null>}
   */
  async byIdentity(identity, { includeOwed = false } = {}) {
    return this.#findOne(standing({ identity }, includeOwed));
  }

  /**
   * @param {{includeOwed?: boolean}} [options]
   * @returns {Promise<HostedInstance[]>} every instance
   */
  async all({ includeOwed = false } = {}) {
    return this.#find(standing({}, includeOwed));
  }

  /**
   * The apps this node hosts, one instance per name: what every reader that
   * means "the apps here" reads, where a co-located pair is one app.
   * @param {{includeOwed?: boolean}} [options]
   * @returns {Promise<HostedInstance[]>}
   */
  async apps({ includeOwed = false } = {}) {
    /** @type {Set<string>} */
    const seen = new Set();
    return (await this.all({ includeOwed })).filter((record) => {
      const key = record.name.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  /**
   * The name of every stored record, readable or not, each name once.
   * @param {{includeOwed?: boolean}} [options]
   * @returns {Promise<string[]>}
   */
  async names({ includeOwed = false } = {}) {
    const stored = await this.#records.find(standing({}, includeOwed), { fields: ['name'] });
    return [...new Set(stored.map((s) => s.name))];
  }

  /**
   * The name and replica of every stored record, readable or not, of one name
   * or of all.
   * @param {string|null} [name]
   * @param {{includeOwed?: boolean}} [options]
   * @returns {Promise<Array<{name: string, replica: string|null}>>}
   */
  async keys(name = null, { includeOwed = false } = {}) {
    const query = name === null ? {} : { nameKey: String(name).toLowerCase() };
    const stored = await this.#records.find(standing(query, includeOwed), { fields: ['name', 'replica'] });
    return stored.map((s) => ({ name: s.name, replica: s.replica ?? null }));
  }

  /**
   * The instances whose removal is in progress, of one name or of all.
   * @param {string|null} [name]
   * @returns {Promise<HostedInstance[]>}
   */
  async owed(name = null) {
    const query = name === null ? {} : { nameKey: String(name).toLowerCase() };
    return this.#find({ ...query, owed: { ne: null } });
  }

  /**
   * Stores a record as the instance of its name and replica.
   * @param {HostedInstance} record
   */
  async put(record) {
    await this.#provider.replace(
      HostedInstances.STORE,
      keyOf(record.name, record.replica),
      HostedInstances.toStored(record),
      { upsert: true },
    );
  }

  /**
   * Stores a registered record as every instance's of its name, with the
   * component keys and former names the node derived for it, keeping each instance's replica,
   * its removal owed and a stored identity the record lacks; as the loose
   * instance when the app has none.
   * @param {RegisteredSpec} record
   * @param {Required<Pick<HostedInstanceFields, 'componentKeys'|'formerNames'>>} [opts] -
   *   the record's component keys, stated (null keys each component by its
   *   name), and its components' former names by key, stated
   */
  async updateRecord(record, opts = /** @type {Required<Pick<HostedInstanceFields, 'componentKeys'|'formerNames'>>} */ ({})) {
    if (!('componentKeys' in opts)) throw new Error(`HostedInstances.updateRecord: ${record.name}: state the record's componentKeys`);
    if (!('formerNames' in opts)) throw new Error(`HostedInstances.updateRecord: ${record.name}: state the record's formerNames`);
    const { componentKeys, formerNames } = opts;
    const instances = await this.instancesOf(record.name, { includeOwed: true });
    if (instances.length === 0) {
      await this.put(new HostedInstance({ record, componentKeys, formerNames }));
      return;
    }
    for (const instance of instances) {
      const registered = record.identity === null && instance.identity !== null
        ? RegisteredSpec.deserialize({ ...record.serialize(), identity: instance.identity }, { chain: this.#chain })
        : record;
      // eslint-disable-next-line no-await-in-loop
      await this.put(new HostedInstance({
        record: registered, replica: instance.replica, owed: instance.owed, componentKeys, formerNames,
      }));
    }
  }

  /**
   * Marks an instance's removal in progress, or clears the mark with null.
   * @param {string} name
   * @param {string|null} replica
   * @param {?OwedRemoval} owed
   */
  async markOwed(name, replica, owed) {
    await this.#provider.update(HostedInstances.STORE, keyOf(name, replica), { set: { owed } });
  }

  /**
   * Removes an instance.
   * @param {string} name
   * @param {string|null} replica
   */
  async remove(name, replica) {
    await this.#provider.remove(HostedInstances.STORE, keyOf(name, replica));
  }

  /**
   * Removes every instance of a name.
   * @param {string} name
   */
  async removeAll(name) {
    await this.#provider.remove(HostedInstances.STORE, { nameKey: String(name).toLowerCase() });
  }

  /**
   * Each record whose stored form carries a move onto the identity, with the
   * move. The pass that owns moves takes it from here and puts the record,
   * which stores it without the field.
   * @returns {Promise<LegacyMove[]>}
   */
  async legacyMoves() {
    const stored = (await this.#records.find({ move: { exists: true } }));
    return stored.flatMap((s) => {
      const record = this.#read(s);
      return record === null || s.move === undefined ? [] : [{ record, move: s.move }];
    });
  }

  /**
   * Writes the derived field of every stored record that lacks it, so that the
   * collection's queries find it, with the record's own fields it lacks: a
   * record stored without one is the loose instance with no removal owed.
   * Returns how many were written.
   * @returns {Promise<number>}
   */
  async completeDerivedFields() {
    const stale = (await this.#records.find({ nameKey: { exists: false } }));
    let written = 0;
    for (const stored of stale) {
      const record = this.#read(stored);
      if (!record) continue;
      const replica = stored.replica === undefined ? { exists: false } : stored.replica;
      // eslint-disable-next-line no-await-in-loop
      await this.#provider.update(
        HostedInstances.STORE,
        { name: stored.name, replica, nameKey: { exists: false } },
        { set: { nameKey: record.name.toLowerCase(), replica: stored.replica ?? null, owed: stored.owed ?? null } },
      );
      written += 1;
    }
    return written;
  }
}
