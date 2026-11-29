import { brandClass } from '@runonflux/flux-spec';

/**
 * StorageProvider — the port through which flux-spec's record collections store
 * and find records. A host implements it over its storage engine; a collection
 * never knows what that engine is.
 *
 * `store` is a logical name (e.g. "appSpecs"); the implementation maps it to the
 * engine's concept of a collection or table. A record is a plain object, returned
 * without any field the engine adds of its own (a document id).
 *
 * A query is a plain object; every condition must hold:
 *
 *   { field: value }                       the field equals value
 *   { 'a.b': value }                       a nested field, by dotted path
 *   { field: { in: [v1, v2] } }            the field equals one of the values; an
 *                                          array field matches when it holds one
 *   { field: { ne: value } }               the field does not equal value
 *   { field: { exists: true|false } }      the field is present, or absent
 *   { field: { gt|gte|lt|lte: value } }    a range; several may be combined
 *   { or: [query, query, ...] }            at least one of the queries holds
 *
 * An equality condition on an array field holds when the array holds the value.
 * `queryMatches` in ./query.js states the meaning exactly, and an implementation
 * answers every query as it does.
 *
 * A change sets and unsets fields by dotted path: `{ set: { 'a.b': 1 } }` sets
 * `b` inside `a`, creating `a` when it is absent, and leaves `a`'s other fields.
 *
 * Indexes: a collection declares the fields it finds records by, and whether
 * their combination is unique; the implementation creates whatever index
 * serves them.
 */
export class StorageProvider {
  constructor() {
    if (new.target === StorageProvider) {
      throw new Error('StorageProvider is abstract — use a concrete implementation');
    }
  }

  /**
   * Records matching a query.
   *
   * @param {string} store
   * @param {Object} [query]
   * @param {{ fields?: string[], sort?: Object<string, 1|-1>, limit?: number }} [options]
   *   fields: only these top-level fields are returned; sort: by field, 1 ascending,
   *   -1 descending, in key order; limit: at most this many
   * @returns {Promise<Object[]>}
   */
  async find(store, query, options) {
    throw new Error('Not implemented: find');
  }

  /**
   * The first record matching a query, or null.
   *
   * @param {string} store
   * @param {Object} query
   * @param {{ fields?: string[], sort?: Object<string, 1|-1> }} [options]
   * @returns {Promise<Object|null>}
   */
  async findOne(store, query, options) {
    throw new Error('Not implemented: findOne');
  }

  /**
   * How many records match a query.
   *
   * @param {string} store
   * @param {Object} [query]
   * @returns {Promise<number>}
   */
  async count(store, query) {
    throw new Error('Not implemented: count');
  }

  /**
   * Adds records.
   *
   * @param {string} store
   * @param {Object[]} records
   * @returns {Promise<void>}
   */
  async insert(store, records) {
    throw new Error('Not implemented: insert');
  }

  /**
   * Replaces the record matching a query with `record`; with `upsert`, adds it
   * when none matches.
   *
   * @param {string} store
   * @param {Object} query
   * @param {Object} record
   * @param {{ upsert?: boolean }} [options]
   * @returns {Promise<void>}
   */
  async replace(store, query, record, options) {
    throw new Error('Not implemented: replace');
  }

  /**
   * Sets and unsets fields, by dotted path, on every record matching a query.
   *
   * @param {string} store
   * @param {Object} query
   * @param {{ set?: Object<string, *>, unset?: string[] }} change
   * @returns {Promise<number>} how many records matched the query
   */
  async update(store, query, change) {
    throw new Error('Not implemented: update');
  }

  /**
   * Applies a list of changes, each as `update` applies it, in one call to the
   * engine.
   *
   * @param {string} store
   * @param {Array<{ query: Object, change: { set?: Object<string, *>, unset?: string[] } }>} changes
   * @returns {Promise<number>} how many records the queries matched, summed
   */
  async updateEach(store, changes) {
    throw new Error('Not implemented: updateEach');
  }

  /**
   * Removes every record matching a query.
   *
   * @param {string} store
   * @param {Object} query
   * @returns {Promise<number>} how many records were removed
   */
  async remove(store, query) {
    throw new Error('Not implemented: remove');
  }

  /**
   * Makes the engine able to find records by each declared set of fields, and
   * refuse a second record with the same values where the set is unique.
   *
   * @param {string} store
   * @param {Array<{ fields: string[], unique?: boolean }>} indexes
   * @returns {Promise<void>}
   */
  async ensureIndexes(store, indexes) {
    throw new Error('Not implemented: ensureIndexes');
  }
}

brandClass(StorageProvider, 'StorageProvider');
