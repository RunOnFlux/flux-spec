import { present } from '@runonflux/flux-spec/internal';
import { StorageProvider } from '../provider/StorageProvider.js';
import {
  assertAddOrSet, assertChange, assertIndex, assertMergeWrite, compareValues, isNewerThan, queryMatches, valueAt,
} from '../provider/query.js';

/** @import { StorageRecord } from '../provider/types.js' */
/** @import { StorageQuery } from '../provider/types.js' */
/** @import { StorageChange } from '../provider/types.js' */
/** @import { StorageUpdate } from '../provider/types.js' */
/** @import { FindOptions } from '../provider/types.js' */
/** @import { ReplaceOptions } from '../provider/types.js' */
/** @import { StorageIndex } from '../provider/types.js' */
/** @import { AggregationStage } from '../provider/types.js' */
/** @import { NewerWrite } from '../provider/types.js' */
/** @import { AddOrSetWrite } from '../provider/types.js' */
/** @import { MergeOrderField } from '../provider/types.js' */
/** @import { MergeWrite } from '../provider/types.js' */

// A dotted path's keys: the objects it walks through, and the last key, which
// `split` always answers.
/** @param {string} path */
function keysOf(path) {
  const keys = path.split('.');
  return { through: keys.slice(0, -1), last: present(keys[keys.length - 1], "a dotted path's last key") };
}

/**
 * @param {unknown} value
 * @returns {value is StorageRecord}
 */
const isNode = (value) => value !== null && typeof value === 'object';

// The object a dotted path's last key lives in, created along the way.
/**
 * @param {StorageRecord} record
 * @param {string} path
 */
function parentOf(record, path) {
  const { through, last } = keysOf(path);
  let node = record;
  for (const key of through) {
    const next = node[key];
    if (isNode(next)) {
      node = next;
    } else {
      /** @type {StorageRecord} */
      const created = {};
      node[key] = created;
      node = created;
    }
  }
  return { node, key: last };
}

/**
 * @param {StorageRecord} record
 * @param {string} path
 * @param {unknown} value
 */
function setAt(record, path, value) {
  const { node, key } = parentOf(record, path);
  node[key] = value;
}

/**
 * @param {StorageRecord} record
 * @param {string} path
 */
function unsetAt(record, path) {
  const { through, last } = keysOf(path);
  let node = record;
  for (const key of through) {
    const next = node[key];
    if (!isNode(next)) return;
    node = next;
  }
  delete node[last];
}

/**
 * Applies a change's parts to a record, as MongoDB applies an update.
 * @param {StorageRecord} record
 * @param {StorageChange} change
 */
function applyChange(record, {
  set = {}, unset = [], inc = {}, max = {},
}) {
  const notNumber = Object.keys(inc).find((path) => valueAt(record, path) !== undefined && typeof valueAt(record, path) !== 'number');
  if (notNumber !== undefined) throw new Error(`InMemoryStorageProvider: inc of ${notNumber}, which holds no number`);
  Object.entries(set).forEach(([path, value]) => setAt(record, path, structuredClone(value)));
  unset.forEach((path) => unsetAt(record, path));
  Object.entries(inc).forEach(([path, by]) => setAt(record, path, Number(valueAt(record, path) ?? 0) + by));
  Object.entries(max).forEach(([path, value]) => {
    const held = valueAt(record, path);
    if (held === undefined || compareValues(value, held) > 0) setAt(record, path, structuredClone(value));
  });
}

/**
 * A StorageProvider held in memory, for tests: answers every query by
 * queryMatches, and records the indexes collections declare; it expires no
 * record. It runs no aggregation pipeline: a collection that aggregates is
 * tested on MongoDB.
 */
export class InMemoryStorageProvider extends StorageProvider {
  /** @type {Map<string, StorageRecord[]>} */
  #stores = new Map();

  /** @type {Map<string, readonly StorageIndex[]>} the indexes each store was asked for */
  indexes = new Map();

  /**
   * @param {string} store
   * @returns {StorageRecord[]}
   */
  #records(store) {
    const held = this.#stores.get(store);
    if (held) return held;
    /** @type {StorageRecord[]} */
    const records = [];
    this.#stores.set(store, records);
    return records;
  }

  /**
   * Sorted as MongoDB sorts the fields' values (compareValues).
   * @param {string} store
   * @param {StorageQuery} [query]
   * @param {FindOptions} [options]
   * @returns {Promise<StorageRecord[]>}
   * @override
   */
  async find(store, query = {}, { fields, sort, limit } = {}) {
    let found = this.#records(store).filter((r) => queryMatches(r, query));
    if (sort) {
      const keys = Object.entries(sort);
      found = [...found].sort((a, b) => {
        for (const [key, dir] of keys) {
          const order = compareValues(valueAt(a, key), valueAt(b, key));
          if (order !== 0) return order * dir;
        }
        return 0;
      });
    }
    if (limit !== undefined) found = found.slice(0, limit);
    return found.map((r) => {
      const copy = structuredClone(r);
      if (!fields) return copy;
      return Object.fromEntries(fields.filter((f) => f in copy).map((f) => [f, copy[f]]));
    });
  }

  /**
   * @param {string} store
   * @param {StorageQuery} query
   * @param {FindOptions} [options]
   * @returns {Promise<StorageRecord|null>}
   * @override
   */
  async findOne(store, query, options = {}) {
    const [first] = await this.find(store, query, { ...options, limit: 1 });
    return first ?? null;
  }

  /**
   * @param {string} store
   * @param {StorageQuery} [query]
   * @param {FindOptions} [options]
   * @returns {AsyncIterable<StorageRecord>}
   * @override
   */
  async* stream(store, query = {}, options = {}) {
    yield* await this.find(store, query, options);
  }

  /**
   * @param {string} store
   * @param {StorageQuery} [query]
   * @returns {Promise<number>}
   * @override
   */
  async count(store, query = {}) {
    return this.#records(store).filter((r) => queryMatches(r, query)).length;
  }

  /**
   * @param {string} store
   * @param {readonly StorageRecord[]} records
   * @returns {Promise<void>}
   * @override
   */
  async insert(store, records) {
    this.#records(store).push(...records.map((r) => structuredClone(r)));
  }

  /**
   * @param {string} store
   * @param {StorageQuery} query
   * @param {StorageRecord} record
   * @param {ReplaceOptions} [options]
   * @returns {Promise<void>}
   * @override
   */
  async replace(store, query, record, { upsert = false } = {}) {
    const records = this.#records(store);
    const i = records.findIndex((r) => queryMatches(r, query));
    if (i >= 0) records[i] = structuredClone(record);
    else if (upsert) records.push(structuredClone(record));
  }

  /**
   * @param {string} store
   * @param {StorageQuery} query
   * @param {StorageChange} change
   * @returns {Promise<number>}
   * @override
   */
  async update(store, query, change) {
    assertChange(change, 'InMemoryStorageProvider.update');
    let matched = 0;
    for (const r of this.#records(store)) {
      if (!queryMatches(r, query)) continue;
      matched += 1;
      applyChange(r, change);
    }
    return matched;
  }

  /**
   * @param {string} store
   * @param {readonly StorageUpdate[]} changes
   * @returns {Promise<number>}
   * @override
   */
  async updateEach(store, changes) {
    let matched = 0;
    for (const { query, change } of changes) {
      // eslint-disable-next-line no-await-in-loop
      matched += await this.update(store, query, change);
    }
    return matched;
  }

  /**
   * @param {string} store
   * @param {string} field
   * @param {readonly NewerWrite[]} writes
   * @returns {Promise<number>}
   * @override
   */
  async replaceNewer(store, field, writes) {
    let written = 0;
    for (const { query, record } of writes) {
      const records = this.#records(store);
      const i = records.findIndex((r) => queryMatches(r, query));
      const held = i >= 0 ? records[i] : undefined;
      // consensus: newer-write-strictly-newer-in-memory
      const newer = held === undefined || compareValues(valueAt(record, field), valueAt(held, field)) > 0;
      if (newer) {
        if (i >= 0) records[i] = structuredClone(record);
        else records.push(structuredClone(record));
        written += 1;
      }
    }
    return written;
  }

  /**
   * @param {string} store
   * @param {readonly AddOrSetWrite[]} writes
   * @returns {Promise<number>}
   * @override
   */
  async addOrSet(store, writes) {
    writes.forEach((write) => assertAddOrSet(write, 'InMemoryStorageProvider.addOrSet'));
    let added = 0;
    for (const {
      query, add, set = {}, inc = {}, max = {},
    } of writes) {
      const held = this.#records(store).find((r) => queryMatches(r, query));
      if (held === undefined) {
        const record = structuredClone(add);
        applyChange(record, { set, inc, max });
        this.#records(store).push(record);
        added += 1;
      } else {
        applyChange(held, { set, inc, max });
      }
    }
    return added;
  }

  /**
   * @param {string} store
   * @param {readonly MergeOrderField[]} order
   * @param {readonly MergeWrite[]} writes
   * @returns {Promise<boolean[]>}
   * @override
   */
  async mergeNewer(store, order, writes) {
    writes.forEach((write) => assertMergeWrite(order, write, 'InMemoryStorageProvider.mergeNewer'));
    return writes.map(({
      query, record, always = {}, min = {},
    }) => {
      const records = this.#records(store);
      const found = records.find((r) => queryMatches(r, query));
      const held = found ?? {};
      const newer = isNewerThan(order, record, found ?? null);
      for (const [path, value] of Object.entries(record)) {
        if (newer || valueAt(held, path) === undefined || valueAt(held, path) === null) setAt(held, path, structuredClone(value));
      }
      for (const [path, value] of Object.entries(always)) setAt(held, path, structuredClone(value));
      for (const [path, value] of Object.entries(min)) {
        const was = valueAt(held, path);
        if (was === undefined || was === null || compareValues(value, was) < 0) setAt(held, path, structuredClone(value));
      }
      if (found === undefined) records.push(held);
      return newer;
    });
  }

  /**
   * @param {string} store
   * @param {StorageQuery} query
   * @returns {Promise<number>}
   * @override
   */
  async remove(store, query) {
    const records = this.#records(store);
    const kept = records.filter((r) => !queryMatches(r, query));
    this.#stores.set(store, kept);
    return records.length - kept.length;
  }

  /**
   * @param {string} store
   * @param {readonly StorageIndex[]} indexes
   * @returns {Promise<void>}
   * @override
   */
  async ensureIndexes(store, indexes) {
    indexes.forEach((index) => assertIndex(index, 'InMemoryStorageProvider.ensureIndexes'));
    this.indexes.set(store, indexes);
  }

  /**
   * @param {string} store
   * @param {readonly AggregationStage[]} pipeline
   * @returns {Promise<never>}
   * @override
   */
  async aggregate(store, pipeline) {
    throw new Error(`InMemoryStorageProvider runs no aggregation pipeline (store ${store}, ${pipeline.length} stages)`);
  }
}
