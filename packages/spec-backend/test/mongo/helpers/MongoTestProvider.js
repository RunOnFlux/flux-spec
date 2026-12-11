import { StorageProvider } from '../../../src/provider/StorageProvider.js';
import { toMongoIndex } from '../../../src/provider/mongoQuery.js';

/** @import { Db } from 'mongodb' */
/** @import { AggregationStage, StorageIndex, StorageRecord } from '../../../src/provider/types.js' */

/**
 * The StorageProvider operations the store tier uses, over one MongoDB database:
 * each store a collection of the same name.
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
}
