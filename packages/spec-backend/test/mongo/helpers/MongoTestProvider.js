import { StorageProvider } from '../../../src/provider/StorageProvider.js';
import {
  toMongoAddOrSet, toMongoFilter, toMongoIndex, toMongoNewerWrite, toMongoUpdate,
} from '../../../src/provider/mongoQuery.js';

/** @import { Db } from 'mongodb' */
/** @import { AddOrSetWrite, AggregationStage, FindOptions, NewerWrite, StorageChange, StorageIndex, StorageQuery, StorageRecord } from '../../../src/provider/types.js' */

/**
 * The StorageProvider operations the store tier uses, over one MongoDB database:
 * each store a collection of the same name. Every query, change and write is
 * the package's own translation (mongoQuery.js).
 */
export class MongoTestProvider extends StorageProvider {
  /** @type {Db} */
  #db;

  /** @param {Db} db */
  constructor(db) {
    super();
    this.#db = db;
  }

  /**
   * @param {string} store
   * @param {readonly AggregationStage[]} pipeline
   * @returns {Promise<StorageRecord[]>}
   * @override
   */
  async aggregate(store, pipeline) {
    return this.#db.collection(store).aggregate([...pipeline]).toArray();
  }

  /**
   * @param {string} store
   * @param {readonly StorageIndex[]} indexes
   * @returns {Promise<void>}
   * @override
   */
  async ensureIndexes(store, indexes) {
    await this.#db.collection(store).createIndexes(indexes.map(toMongoIndex));
  }

  /**
   * @param {string} store
   * @param {StorageQuery} [query]
   * @param {FindOptions} [options]
   * @returns {Promise<StorageRecord[]>}
   * @override
   */
  async find(store, query, { fields, sort, limit } = {}) {
    /** @type {Record<string, 0|1>} */
    const projection = { _id: 0 };
    if (fields) for (const field of fields) projection[field] = 1;
    let cursor = this.#db.collection(store).find(toMongoFilter(query), { projection });
    if (sort) cursor = cursor.sort(sort);
    if (limit !== undefined) cursor = cursor.limit(limit);
    return cursor.toArray();
  }

  /**
   * @param {string} store
   * @param {StorageQuery} query
   * @param {Omit<FindOptions, 'limit'>} [options]
   * @returns {Promise<StorageRecord|null>}
   * @override
   */
  async findOne(store, query, options = {}) {
    const [first] = await this.find(store, query, { ...options, limit: 1 });
    return first ?? null;
  }

  /**
   * @param {string} store
   * @param {readonly StorageRecord[]} records
   * @returns {Promise<void>}
   * @override
   */
  async insert(store, records) {
    if (records.length) await this.#db.collection(store).insertMany(records.map((record) => ({ ...record })));
  }

  /**
   * @param {string} store
   * @param {StorageQuery} [query]
   * @returns {Promise<number>}
   * @override
   */
  async count(store, query) {
    return this.#db.collection(store).countDocuments(toMongoFilter(query));
  }

  /**
   * @param {string} store
   * @param {StorageQuery} query
   * @param {StorageChange} change
   * @returns {Promise<number>}
   * @override
   */
  async update(store, query, change) {
    const update = toMongoUpdate(change);
    if (!update) return this.count(store, query);
    return (await this.#db.collection(store).updateMany(toMongoFilter(query), update)).matchedCount;
  }

  /**
   * @param {string} store
   * @param {StorageQuery} query
   * @returns {Promise<number>}
   * @override
   */
  async remove(store, query) {
    return (await this.#db.collection(store).deleteMany(toMongoFilter(query))).deletedCount;
  }

  /**
   * @param {string} store
   * @param {string} field
   * @param {readonly NewerWrite[]} writes
   * @returns {Promise<number>}
   * @override
   */
  async replaceNewer(store, field, writes) {
    if (writes.length === 0) return 0;
    const result = await this.#db.collection(store).bulkWrite(writes.map((write) => toMongoNewerWrite(field, write)), { ordered: true });
    return result.upsertedCount + result.modifiedCount;
  }

  /**
   * @param {string} store
   * @param {readonly AddOrSetWrite[]} writes
   * @returns {Promise<number>}
   * @override
   */
  async addOrSet(store, writes) {
    if (writes.length === 0) return 0;
    const result = await this.#db.collection(store).bulkWrite(writes.map(toMongoAddOrSet), { ordered: true });
    return result.upsertedCount;
  }
}
