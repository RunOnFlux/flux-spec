import { StorageProvider } from '../provider/StorageProvider.js';
import { queryMatches, valueAt } from '../provider/query.js';

// The object a dotted path's last key lives in, created along the way.
function parentOf(record, path) {
  const keys = path.split('.');
  let node = record;
  for (const key of keys.slice(0, -1)) {
    if (node[key] === null || typeof node[key] !== 'object') node[key] = {};
    node = node[key];
  }
  return { node, key: keys[keys.length - 1] };
}

function setAt(record, path, value) {
  const { node, key } = parentOf(record, path);
  node[key] = value;
}

function unsetAt(record, path) {
  const keys = path.split('.');
  let node = record;
  for (const key of keys.slice(0, -1)) {
    if (node[key] === null || typeof node[key] !== 'object') return;
    node = node[key];
  }
  delete node[keys[keys.length - 1]];
}

/**
 * A StorageProvider held in memory, for tests: answers every query by
 * queryMatches, and records the indexes collections declare.
 */
export class InMemoryStorageProvider extends StorageProvider {
  #stores = new Map();

  /** @type {Map<string, Array<{ fields: string[] }>>} the indexes each store was asked for */
  indexes = new Map();

  #records(store) {
    if (!this.#stores.has(store)) this.#stores.set(store, []);
    return this.#stores.get(store);
  }

  /**
   * @param {string} store
   * @param {Object} [query]
   * @param {{fields?: string[], sort?: Object, limit?: number}} [options]
   */
  async find(store, query = {}, { fields, sort, limit } = {}) {
    let found = this.#records(store).filter((r) => queryMatches(r, query));
    if (sort) {
      const keys = Object.entries(sort);
      found = [...found].sort((a, b) => {
        for (const [key, dir] of keys) {
          const x = valueAt(a, key); const y = valueAt(b, key);
          if (x < y) return -dir;
          if (x > y) return dir;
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
   * @param {Object} query
   * @param {{fields?: string[], sort?: Object, limit?: number}} [options]
   */
  async findOne(store, query, options = {}) {
    const [first] = await this.find(store, query, { ...options, limit: 1 });
    return first ?? null;
  }

  async count(store, query = {}) {
    return this.#records(store).filter((r) => queryMatches(r, query)).length;
  }

  async insert(store, records) {
    this.#records(store).push(...records.map((r) => structuredClone(r)));
  }

  async replace(store, query, record, { upsert = false } = {}) {
    const records = this.#records(store);
    const i = records.findIndex((r) => queryMatches(r, query));
    if (i >= 0) records[i] = structuredClone(record);
    else if (upsert) records.push(structuredClone(record));
  }

  async update(store, query, { set = {}, unset = [] }) {
    let matched = 0;
    for (const r of this.#records(store)) {
      if (!queryMatches(r, query)) continue;
      matched += 1;
      Object.entries(set).forEach(([path, value]) => setAt(r, path, structuredClone(value)));
      unset.forEach((path) => unsetAt(r, path));
    }
    return matched;
  }

  async updateEach(store, changes) {
    let matched = 0;
    for (const { query, change } of changes) {
      // eslint-disable-next-line no-await-in-loop
      matched += await this.update(store, query, change);
    }
    return matched;
  }

  async remove(store, query) {
    const records = this.#records(store);
    const kept = records.filter((r) => !queryMatches(r, query));
    this.#stores.set(store, kept);
    return records.length - kept.length;
  }

  async ensureIndexes(store, indexes) {
    this.indexes.set(store, indexes);
  }
}
