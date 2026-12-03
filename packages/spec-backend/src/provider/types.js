// The types this area's public API hands out, declared here so the package entry
// re-exports them whole and a consumer can name them.

/**
 * A record as a store holds it: a plain object whose values are whatever the
 * collection that wrote it stored.
 * @typedef {Record<string, unknown>} StorageRecord
 */

/**
 * A StorageProvider query: each key a field by dotted path, its condition a value
 * or an object of operators; the key `or` a list of queries. StorageProvider.js
 * states the grammar and `queryMatches` its meaning.
 * @typedef {Record<string, unknown>} StorageQuery
 */

/**
 * A change to the records a query matches: fields set and unset by dotted path.
 * @typedef {{set?: Record<string, unknown>, unset?: string[]}} StorageChange
 */

/**
 * One change of an `updateEach` call: the records it applies to, and the change.
 * @typedef {{query: StorageQuery, change: StorageChange}} StorageUpdate
 */

/**
 * How `find` answers. `fields`: only these top-level fields are returned; `sort`:
 * by field, 1 ascending, -1 descending, in key order; `limit`: at most this many.
 * @typedef {{fields?: string[], sort?: Record<string, 1|-1>, limit?: number}} FindOptions
 */

/**
 * How `replace` answers: with `upsert`, adds the record when none matches.
 * @typedef {{upsert?: boolean}} ReplaceOptions
 */

/**
 * A set of fields a collection finds records by, and whether their combination
 * is unique.
 * @typedef {{fields: string[], unique?: boolean}} StorageIndex
 */

/**
 * A MongoDB filter, as `toMongoFilter` writes one.
 * @typedef {Record<string, unknown>} MongoFilter
 */

/**
 * A MongoDB update, as `toMongoUpdate` writes one.
 * @typedef {{$set?: Record<string, unknown>, $unset?: Record<string, ''>}} MongoUpdate
 */

export {};
