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
 * A change to the records a query matches, each field by dotted path: `set` to a
 * value, `unset`, `inc` by a number (an absent field counts as 0), `max` to the
 * larger of the held value and the one given (an absent field takes the one
 * given). No path is named twice, nor named and run through.
 * @typedef {{set?: Record<string, unknown>, unset?: string[], inc?: Record<string, number>, max?: Record<string, unknown>}} StorageChange
 */

/**
 * One change of an `updateEach` call: the records it applies to, and the change.
 * @typedef {{query: StorageQuery, change: StorageChange}} StorageUpdate
 */

/**
 * One write of `replaceNewer`: the identity it is written as, and the record.
 * @typedef {{query: StorageQuery, record: StorageRecord}} NewerWrite
 */

/**
 * One write of `addOrSet`: the identity it is written as, the record added when
 * none matches, and the fields changed on it either way: `set`, `inc` and `max`
 * as a StorageChange's.
 * @typedef {{query: StorageQuery, add: StorageRecord, set?: Record<string, unknown>, inc?: Record<string, number>,
 *   max?: Record<string, unknown>}} AddOrSetWrite
 */

/**
 * One field of a `mergeNewer` order, and the value it counts as where a record
 * holds it absent or null.
 * @typedef {{field: string, absent: unknown}} MergeOrderField
 */

/**
 * One write of `mergeNewer`: the identity it is written as; the record, whose
 * fields are written as newer or held; `always`, fields set either way; `min`,
 * fields set either way to the smaller of the held value and the one given (an
 * absent or null held value takes the one given).
 * @typedef {{query: StorageQuery, record: StorageRecord, always?: Record<string, unknown>, min?: Record<string, unknown>}} MergeWrite
 */

/**
 * A write of a list of writes, as a MongoDB bulkWrite takes it.
 * @typedef {{updateOne: {filter: MongoFilter, update: Record<string, unknown>|Array<Record<string, unknown>>, upsert: true}}} MongoWrite
 */

/**
 * How `find` and `stream` answer. `fields`: only these top-level fields are returned; `sort`:
 * by field, 1 ascending, -1 descending, in key order; `limit`: at most this many.
 * @typedef {{fields?: string[], sort?: Record<string, 1|-1>, limit?: number}} FindOptions
 */

/**
 * How `replace` answers: with `upsert`, adds the record when none matches.
 * @typedef {{upsert?: boolean}} ReplaceOptions
 */

/**
 * A set of fields a collection finds records by, and whether their combination
 * is unique. `where`: only the records matching these equality conditions are
 * indexed, and only a query that holds the same conditions is answered by it; a
 * null condition holds, as in a query, for a field present and null.
 * `expireAfterSeconds`: on an index of one field, which holds a Date, a record
 * is removed once that many seconds have passed since the Date; a record whose
 * field holds no Date is kept.
 * @typedef {{fields: string[], unique?: boolean, where?: Record<string, string|number|boolean|null>,
 *   expireAfterSeconds?: number}} StorageIndex
 */

/**
 * One stage of a MongoDB aggregation pipeline, in MongoDB's own language.
 * @typedef {Record<string, unknown>} AggregationStage
 */

/**
 * A MongoDB filter, as `toMongoFilter` writes one.
 * @typedef {Record<string, unknown>} MongoFilter
 */

/**
 * A MongoDB index model, as `toMongoIndex` writes one.
 * @typedef {{key: Record<string, 1>, unique?: true, partialFilterExpression?: MongoFilter, expireAfterSeconds?: number}} MongoIndex
 */

/**
 * A MongoDB update, as `toMongoUpdate` writes one.
 * @typedef {{$set?: Record<string, unknown>, $unset?: Record<string, ''>, $inc?: Record<string, number>,
 *   $max?: Record<string, unknown>}} MongoUpdate
 */

/**
 * A `mergeNewer` write as MongoDB takes it: the filter and the update pipeline
 * of one upserting findOneAndUpdate, and the fields of the held document the
 * write is ordered against.
 * @typedef {{filter: MongoFilter, update: Array<Record<string, unknown>>, projection: Record<string, 0|1>}} MongoMergeWrite
 */

/**
 * Whether a value is of type T.
 * @template T
 * @typedef {(value: unknown) => value is T} FieldGuard
 */

/**
 * A check for each field a stored record of type R holds: the guard its value
 * passes, and whether every record holds it, as R states. A guard may admit
 * less than R's field allows, never more.
 *
 * @template {object} R
 * @typedef {{readonly [K in keyof R]-?: {} extends Pick<R, K>
 *   ? {readonly is: FieldGuard<Exclude<R[K], undefined>>, readonly required: false}
 *   : {readonly is: FieldGuard<R[K]>, readonly required: true}}} FieldChecks
 */

/**
 * A whole record as a store hands it out: R's fields, keyed by name.
 * @template {object} R
 * @typedef {Pick<R, keyof R & string>} WholeRecord
 */

export {};
