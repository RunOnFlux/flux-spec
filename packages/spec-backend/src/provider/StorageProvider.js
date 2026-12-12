import { brandClass } from '@runonflux/flux-spec';

/** @import { StorageRecord } from './types.js' */
/** @import { StorageQuery } from './types.js' */
/** @import { StorageChange } from './types.js' */
/** @import { StorageUpdate } from './types.js' */
/** @import { FindOptions } from './types.js' */
/** @import { ReplaceOptions } from './types.js' */
/** @import { StorageIndex } from './types.js' */
/** @import { AggregationStage } from './types.js' */
/** @import { NewerWrite } from './types.js' */
/** @import { AddOrSetWrite } from './types.js' */
/** @import { MergeOrderField } from './types.js' */
/** @import { MergeWrite } from './types.js' */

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
 *   { field: { gt|gte|lt|lte: value } }    a range; several may be combined. A range compares a
 *                                          number with a number, a string with a string and a Date
 *                                          with a Date, as MongoDB does; any other pair is outside it
 *   { field: { startsWith: 'prefix' } }    the field is a string that begins with the prefix
 *   { or: [query, query, ...] }            at least one of the queries holds
 *
 * An equality condition on an array field holds when the array holds the value.
 * `queryMatches` in ./query.js states the meaning exactly, and an implementation
 * answers every query as it does.
 *
 * A change sets and unsets fields by dotted path: `{ set: { 'a.b': 1 } }` sets
 * `b` inside `a`, creating `a` when it is absent, and leaves `a`'s other fields.
 * `inc` adds a number to a field (an absent one counts as 0; one holding
 * anything but a number refuses the write), `max` keeps the larger of the held
 * value and the one given, ordered as `find` sorts.
 *
 * Ordered writes: `replaceNewer` keeps, for each identity, the record whose
 * ordering field is greatest, whichever order the writes arrive in; `addOrSet`
 * adds a record once and changes only named fields of it after; `mergeNewer`
 * writes each field of the newest record and fills the held record's gaps from
 * an older one. A write's
 * query names one record's identity by equality on the fields of a unique
 * index, so two writes of one identity at once leave one record.
 *
 * Indexes: a collection declares the fields it finds records by, whether
 * their combination is unique, the records it covers, and when a record
 * expires; the implementation creates whatever index serves them and removes
 * an expired record in its own time.
 *
 * Aggregation: a collection that derives its answer from many records at once
 * hands the engine a MongoDB aggregation pipeline (MongoDB 8.0's language, its
 * values as the records hold them: a Date is a Date). An implementation over
 * MongoDB runs it on the store's collection; one over another engine answers
 * it as MongoDB 8.0 would, or refuses it.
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
   * @param {StorageQuery} [query]
   * @param {FindOptions} [options]
   * @returns {Promise<StorageRecord[]>}
   */
  async find(store, query, options) {
    throw new Error('Not implemented: find');
  }

  /**
   * The first record matching a query, or null.
   *
   * @param {string} store
   * @param {StorageQuery} query
   * @param {Omit<FindOptions, 'limit'>} [options]
   * @returns {Promise<StorageRecord|null>}
   */
  async findOne(store, query, options) {
    throw new Error('Not implemented: findOne');
  }

  /**
   * Records matching a query, one at a time in the order `find` answers them,
   * without holding them all at once.
   *
   * @param {string} store
   * @param {StorageQuery} [query]
   * @param {FindOptions} [options]
   * @returns {AsyncIterable<StorageRecord>}
   */
  stream(store, query, options) {
    throw new Error('Not implemented: stream');
  }

  /**
   * How many records match a query.
   *
   * @param {string} store
   * @param {StorageQuery} [query]
   * @returns {Promise<number>}
   */
  async count(store, query) {
    throw new Error('Not implemented: count');
  }

  /**
   * Adds records.
   *
   * @param {string} store
   * @param {readonly StorageRecord[]} records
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
   * @param {StorageQuery} query
   * @param {StorageRecord} record
   * @param {ReplaceOptions} [options]
   * @returns {Promise<void>}
   */
  async replace(store, query, record, options) {
    throw new Error('Not implemented: replace');
  }

  /**
   * Sets and unsets fields, by dotted path, on every record matching a query.
   *
   * @param {string} store
   * @param {StorageQuery} query
   * @param {StorageChange} change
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
   * @param {readonly StorageUpdate[]} changes
   * @returns {Promise<number>} how many records the queries matched, summed
   */
  async updateEach(store, changes) {
    throw new Error('Not implemented: updateEach');
  }

  /**
   * Writes each record as the record its query matches, unless the record held
   * there holds `field` with a value at least as large: an older or equal write
   * never replaces a newer record. Values are ordered as a range compares them
   * (a Date with a Date); a held record without the field is older than any
   * write. A record is added when none matches. Each record holds its query's
   * fields with the values the query names.
   *
   * @param {string} store
   * @param {string} field
   * @param {readonly NewerWrite[]} writes
   * @returns {Promise<number>} how many records were added or replaced
   */
  async replaceNewer(store, field, writes) {
    throw new Error('Not implemented: replaceNewer');
  }

  /**
   * For each write, adds `add` with `set`'s fields when no record matches its
   * query; otherwise sets `set`'s fields, by dotted path, on the record that
   * does and leaves its other fields. `add` holds the query's fields with the
   * values the query names, and no field a path of `set` names or runs
   * through; a write that does is refused.
   *
   * @param {string} store
   * @param {readonly AddOrSetWrite[]} writes
   * @returns {Promise<number>} how many records were added
   */
  async addOrSet(store, writes) {
    throw new Error('Not implemented: addOrSet');
  }

  /**
   * For each write, in order: whether its record is newer than the record its
   * query matches, by `order`: the first order field whose values differ
   * decides, a field held absent or null counting as its `absent` value, and a
   * record equal on every field is not newer. A newer record's fields replace
   * the held record's; an older or equal one's fill only the held fields that
   * are absent or null. The held record's other fields are kept. `always` is
   * set and `min` lowered either way. With no record matching, every order field
   * counts as absent and the record is added. Each record holds its query's
   * fields with the values the query names. An implementation may answer a list
   * of several writes from the records as they stood when the call read them, so
   * a write another caller makes to one of them meanwhile can leave an answer
   * stale; the records written are the same either way.
   *
   * @param {string} store
   * @param {readonly MergeOrderField[]} order
   * @param {readonly MergeWrite[]} writes
   * @returns {Promise<boolean[]>} per write, whether its record was newer
   */
  async mergeNewer(store, order, writes) {
    throw new Error('Not implemented: mergeNewer');
  }

  /**
   * Removes every record matching a query.
   *
   * @param {string} store
   * @param {StorageQuery} query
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
   * @param {readonly StorageIndex[]} indexes
   * @returns {Promise<void>}
   */
  async ensureIndexes(store, indexes) {
    throw new Error('Not implemented: ensureIndexes');
  }

  /**
   * The documents a MongoDB aggregation pipeline outputs over a store's records,
   * in its output order, each as the pipeline shapes it: the engine's document
   * id appears only where a stage puts it there.
   *
   * @param {string} store
   * @param {readonly AggregationStage[]} pipeline
   * @returns {Promise<StorageRecord[]>}
   */
  async aggregate(store, pipeline) {
    throw new Error('Not implemented: aggregate');
  }
}

brandClass(StorageProvider, 'StorageProvider');
