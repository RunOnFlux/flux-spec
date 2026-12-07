import {
  InstanceResources, COMPONENT_RESOURCE_FIELDS, RESOURCES_DOCUMENT_CHECKS, isSyncFolder,
} from './InstanceResources.js';
import { StorageProvider } from '../provider/StorageProvider.js';
import { RecordStore } from '../provider/RecordStore.js';
import { required, listOf, isString } from '../provider/fieldChecks.js';
import { asError } from '@runonflux/flux-spec/internal';

/**
 * The fields the collection stores beside each record so that every query it
 * answers is an indexed comparison. Computed on every write, taken off on
 * every read.
 *
 *   nameKey       the instance's name in lower case
 *   identifiers   every container identifier the record holds, so that the
 *                 container-to-app lookup is a membership query
 *   syncFolderIds the id of every syncthing folder the record holds, so that
 *                 the folder-to-component lookup is one too
 */
export const RESOURCES_DERIVED_FIELDS = Object.freeze(/** @type {const} */ (['nameKey', 'identifiers', 'syncFolderIds']));

/** @import { ComponentResourceBlock } from './types.js' */
/** @import { NewBlockFacts } from './types.js' */
/** @import { StoredInstanceResources } from './types.js' */
/** @import { InstanceResourcesFields } from './types.js' */
/** @import { StorageIndex } from '../provider/types.js' */
/** @import { FieldChecks } from '../provider/fieldChecks.js' */

/**
 * A stored record's fields: the document's and the derived fields.
 * @typedef {InstanceResourcesFields & {nameKey: string, identifiers: string[], syncFolderIds: string[]}} StoredResourcesFields
 */

/** @type {FieldChecks<StoredResourcesFields>} */
const STORED_CHECKS = Object.freeze({
  ...RESOURCES_DOCUMENT_CHECKS,
  nameKey: required(isString),
  identifiers: required(listOf(isString)),
  syncFolderIds: required(listOf(isString)),
});

/**
 * @param {string} name
 * @param {?string} [replica]
 * @returns {{nameKey: string, replica: ?string}}
 */
function keyOf(name, replica) {
  return { nameKey: String(name).toLowerCase(), replica: replica ?? null };
}

/**
 * @param {Record<string, ComponentResourceBlock>|undefined} components
 * @returns {string[]}
 */
function identifiersOf(components) {
  return Object.values(components ?? {}).map((block) => block.identifier);
}

/**
 * @param {Record<string, ComponentResourceBlock>|undefined} components
 * @returns {string[]}
 */
function syncFolderIdsOf(components) {
  return Object.values(components ?? {}).flatMap((block) => (block.syncFolder ? [block.syncFolder.id] : []));
}

/**
 * This node's InstanceResources: one per hosted instance, stored through a
 * StorageProvider and keyed as the instance's HostedInstance is, by name and
 * replica.
 *
 * One writer, the install path, writes a record in the order it provisions:
 * `put` an empty record, dated, when the instance's install starts, `setNetwork`
 * before the network is created, `addComponent` when the node starts on a
 * component, then `setComponent` for each entry before the step that uses it.
 */
export class InstanceResourceStore {
  /** @type {string} */
  static STORE = 'instanceResources';

  /** @type {readonly StorageIndex[]} */
  static INDEXES = Object.freeze([
    { fields: ['nameKey', 'replica'], unique: true },
    { fields: ['identifiers'] },
    { fields: ['syncFolderIds'] },
  ]);

  /** @type {StorageProvider} */
  #provider;

  /** @type {RecordStore<StoredResourcesFields>} */
  #records;

  /** @type {(stored: object, error: Error) => void} */
  #onUnreadable;

  /**
   * @param {StorageProvider} provider
   * @param {{ onUnreadable?: ((stored: object, error: Error) => void)|undefined }} [options]
   *   told of each stored record that cannot be read; the record is left out
   */
  constructor(provider, { onUnreadable = () => {} } = {}) {
    if (!(provider instanceof StorageProvider)) {
      throw new Error('InstanceResourceStore requires a StorageProvider instance');
    }
    this.#provider = provider;
    this.#records = new RecordStore(provider, InstanceResourceStore.STORE, STORED_CHECKS, onUnreadable);
    this.#onUnreadable = onUnreadable;
  }

  /**
   * The record as the collection stores it: its document and the derived fields.
   * @param {InstanceResources} resources
   * @returns {StoredInstanceResources}
   */
  static toStored(resources) {
    return {
      ...resources.serialize(),
      nameKey: resources.name.toLowerCase(),
      identifiers: resources.identifiers(),
      syncFolderIds: resources.syncFolderIds(),
    };
  }

  /**
   * The record a stored form holds.
   * @param {object} stored
   * @returns {InstanceResources}
   */
  static fromStored(stored) {
    /** @type {Record<string, unknown>} */
    const doc = { ...stored };
    for (const field of RESOURCES_DERIVED_FIELDS) delete doc[field];
    return InstanceResources.deserialize(doc);
  }

  /**
   * @param {?object} stored
   * @returns {?InstanceResources}
   */
  #read(stored) {
    if (!stored) return null;
    try {
      return InstanceResourceStore.fromStored(stored);
    } catch (error) {
      this.#onUnreadable(stored, asError(error));
      return null;
    }
  }

  /**
   * @param {string} name
   * @param {?string} replica
   * @returns {Promise<StoredResourcesFields>}
   */
  async #stored(name, replica) {
    const stored = (await this.#records.findOne(keyOf(name, replica)));
    if (!stored) throw new Error(`InstanceResourceStore: no resources for ${name}${replica ? ` (${replica})` : ''}`);
    return stored;
  }

  /** Creates the indexes the collection's queries are answered by. */
  async ensureIndexes() {
    await this.#provider.ensureIndexes(InstanceResourceStore.STORE, InstanceResourceStore.INDEXES);
  }

  /**
   * The record of the instance of a name, in any letter case, and replica.
   * @param {string} name
   * @param {string|null} replica
   * @returns {Promise<InstanceResources|null>}
   */
  async byInstance(name, replica) {
    return this.#read(await this.#records.findOne(keyOf(name, replica)));
  }

  /**
   * The record of every instance of a name.
   * @param {string} name
   * @returns {Promise<InstanceResources[]>}
   */
  async instancesOf(name) {
    const stored = await this.#records.find({ nameKey: String(name).toLowerCase() });
    return stored.map((s) => this.#read(s)).filter((record) => record !== null);
  }

  /**
   * The record one of whose containers has an identifier.
   * @param {string} identifier
   * @returns {Promise<InstanceResources|null>}
   */
  async byIdentifier(identifier) {
    return this.#read(await this.#records.findOne({ identifiers: identifier }));
  }

  /**
   * The record one of whose components shares its data under a syncthing
   * folder id. The component's block is the record's `blockOfSyncFolder`.
   * @param {string} folderId
   * @returns {Promise<InstanceResources|null>}
   */
  async bySyncFolderId(folderId) {
    return this.#read(await this.#records.findOne({ syncFolderIds: folderId }));
  }

  /** @returns {Promise<InstanceResources[]>} every record */
  async all() {
    const stored = await this.#records.find({});
    return stored.map((s) => this.#read(s)).filter((record) => record !== null);
  }

  /**
   * The name and replica of every stored record, readable or not.
   * @returns {Promise<Array<{name: string, replica: string|null}>>}
   */
  async keys() {
    const stored = await this.#records.find({}, { fields: ['name', 'replica'] });
    return stored.map((s) => ({ name: s.name, replica: s.replica ?? null }));
  }

  /**
   * Stores a record as the instance's, replacing one already there.
   * @param {InstanceResources} resources
   */
  async put(resources) {
    await this.#provider.replace(
      InstanceResourceStore.STORE,
      keyOf(resources.name, resources.replica),
      InstanceResourceStore.toStored(resources),
      { upsert: true },
    );
  }

  /**
   * Dates when this node took the instance: when a rebuild recreates its
   * volumes, and once for a record stored before records were dated.
   * @param {string} name
   * @param {string|null} replica
   * @param {Date} placedAt
   */
  async setPlacedAt(name, replica, placedAt) {
    if (!(placedAt instanceof Date && Number.isFinite(placedAt.getTime()))) {
      throw new Error(`InstanceResourceStore: ${name}: placedAt is a date`);
    }
    await this.#stored(name, replica);
    await this.#provider.update(InstanceResourceStore.STORE, keyOf(name, replica), { set: { placedAt } });
  }

  /**
   * Names the instance's docker network.
   * @param {string} name
   * @param {string|null} replica
   * @param {{name: string}} network
   */
  async setNetwork(name, replica, network) {
    if (typeof network?.name !== 'string' || !network.name) throw new Error(`InstanceResourceStore: ${name}: a network is named`);
    await this.#stored(name, replica);
    await this.#provider.update(InstanceResourceStore.STORE, keyOf(name, replica), { set: { network: { name: network.name } } });
  }

  /**
   * Adds a component's block, with the names the node knows when it starts
   * on the component. A block already there under the same identifier is left
   * as it is; one under another identifier is refused.
   * @param {string} name
   * @param {string|null} replica
   * @param {string} component - the component's key
   * @param {NewBlockFacts} facts
   * @returns {Promise<boolean>} whether the block was added
   */
  async addComponent(name, replica, component, facts) {
    const block = InstanceResources.newBlock(facts);
    const stored = await this.#stored(name, replica);
    const existing = stored.components && Object.hasOwn(stored.components, component) ? stored.components[component] : undefined;
    if (existing) {
      if (existing.identifier !== block.identifier) {
        throw new Error(`InstanceResourceStore: ${name}: ${component} is ${existing.identifier}, not ${block.identifier}`);
      }
      return false;
    }
    await this.#provider.update(InstanceResourceStore.STORE, keyOf(name, replica), {
      set: {
        [`components.${component}`]: block,
        identifiers: [...identifiersOf(stored.components), block.identifier],
        syncFolderIds: syncFolderIdsOf({ ...stored.components, [component]: block }),
      },
    });
    return true;
  }

  /**
   * Writes one entry of a component's block, other than its identifier. The
   * block must be there.
   * @param {string} name
   * @param {string|null} replica
   * @param {string} component - the component's key
   * @param {F} field - one of COMPONENT_RESOURCE_FIELDS
   * @param {ComponentResourceBlock[F]} value
   * @template {Exclude<keyof ComponentResourceBlock, 'identifier'>} F
   */
  async setComponent(name, replica, component, field, value) {
    /** @type {string} */
    const named = field;
    if (!COMPONENT_RESOURCE_FIELDS.includes(field) || named === 'identifier') {
      throw new Error(`InstanceResourceStore: not a component block entry: ${field}`);
    }
    const stored = await this.#stored(name, replica);
    if (!stored.components || !Object.hasOwn(stored.components, component) || !stored.components[component]) {
      throw new Error(`InstanceResourceStore: ${name}: no block for ${component}`);
    }
    /** @type {Record<string, unknown> & {syncFolderIds?: string[]}} */
    const set = { [`components.${component}.${field}`]: value };
    if (field === 'syncFolder') {
      if (value !== null && !isSyncFolder(value)) throw new Error(`InstanceResourceStore: ${name}: a syncFolder is an id and a path, or null`);
      set.syncFolderIds = syncFolderIdsOf({
        ...stored.components,
        [component]: { ...stored.components[component], syncFolder: value },
      });
    }
    await this.#provider.update(InstanceResourceStore.STORE, keyOf(name, replica), { set });
  }

  /**
   * Removes a component's block: the component has left the instance.
   * @param {string} name
   * @param {string|null} replica
   * @param {string} component - the component's key
   */
  async removeComponent(name, replica, component) {
    const stored = await this.#stored(name, replica);
    const { [component]: gone, ...rest } = stored.components ?? {};
    await this.#provider.update(InstanceResourceStore.STORE, keyOf(name, replica), {
      unset: [`components.${component}`],
      set: { identifiers: identifiersOf(rest), syncFolderIds: syncFolderIdsOf(rest) },
    });
  }

  /**
   * Removes an instance's record.
   * @param {string} name
   * @param {string|null} replica
   */
  async remove(name, replica) {
    await this.#provider.remove(InstanceResourceStore.STORE, keyOf(name, replica));
  }

  /**
   * Removes the record of every instance of a name.
   * @param {string} name
   */
  async removeAll(name) {
    await this.#provider.remove(InstanceResourceStore.STORE, { nameKey: String(name).toLowerCase() });
  }
}
