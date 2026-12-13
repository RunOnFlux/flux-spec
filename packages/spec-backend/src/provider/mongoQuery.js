/**
 * A StorageProvider query and change (see StorageProvider.js) as MongoDB reads
 * them, for a provider over MongoDB. Each query is one Mongo filter that holds
 * for exactly the records queryMatches (./query.js) says it holds for.
 *
 * The port compares an absent field with nothing: `{ f: null }` holds only for
 * a field present and null, `{ f: { ne: null } }` for a field absent or not
 * null, `{ f: { in: [null, ...] } }` for one present and listed. Mongo reads an
 * absent field as null in each of those, so they are translated to filters that
 * answer as the port does. A path through an array of objects is not a port
 * query: the port reads no further than the array. `startsWith` is an anchored
 * regular expression of the escaped prefix, which an index on the field serves.
 */

import {
  assertAddOrSet, assertChange, assertIndex, assertMergeWrite, isOperatorObject, isQuery, orderValue, valueAt,
} from './query.js';

/** @import { StorageQuery } from './types.js' */
/** @import { StorageChange } from './types.js' */
/** @import { MongoFilter } from './types.js' */
/** @import { MongoUpdate } from './types.js' */
/** @import { StorageIndex } from './types.js' */
/** @import { MongoIndex } from './types.js' */
/** @import { MongoWrite } from './types.js' */
/** @import { NewerWrite } from './types.js' */
/** @import { AddOrSetWrite } from './types.js' */
/** @import { MergeOrderField } from './types.js' */
/** @import { MergeWrite } from './types.js' */
/** @import { MongoMergeWrite } from './types.js' */

const PRESENT_AND_NULL = { $type: 'null' };

// A filter no stored document satisfies: every stored document has an id.
const NOTHING = { _id: { $exists: false } };

/**
 * @param {string} field
 * @param {unknown} condition
 * @returns {MongoFilter[]}
 */
function clausesFor(field, condition) {
  if (!isOperatorObject(condition)) {
    return [{ [field]: condition === null ? PRESENT_AND_NULL : condition }];
  }
  return Object.entries(condition).map(([op, operand]) => {
    switch (op) {
      case 'in': {
        if (!Array.isArray(operand)) throw new Error('toMongoFilter: in takes a list');
        const values = operand.filter((value) => value !== null);
        if (values.length === operand.length) return { [field]: { $in: values } };
        return { $or: [{ [field]: { $in: values } }, { [field]: PRESENT_AND_NULL }] };
      }
      case 'ne':
        return { [field]: operand === null ? { $not: PRESENT_AND_NULL } : { $ne: operand } };
      case 'exists':
        return { [field]: { $exists: operand } };
      case 'startsWith':
        if (typeof operand !== 'string') throw new Error('toMongoFilter: startsWith takes a string');
        // consensus: starts-with-escaped
        return { [field]: { $regex: `^${operand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}` } };
      default:
        return { [field]: { [`$${op}`]: operand } };
    }
  });
}

/**
 * A query as a Mongo filter.
 * @param {StorageQuery} [query]
 * @returns {MongoFilter}
 */
export function toMongoFilter(query = {}) {
  /** @type {MongoFilter[]} */
  const clauses = [];
  for (const [field, condition] of Object.entries(query)) {
    if (field === 'or') {
      if (!Array.isArray(condition) || !condition.every(isQuery)) throw new Error('toMongoFilter: or takes a list of queries');
      clauses.push(condition.length ? { $or: condition.map(toMongoFilter) } : NOTHING);
    } else clauses.push(...clausesFor(field, condition));
  }
  const [first, ...rest] = clauses;
  if (!first) return {};
  if (rest.length === 0) return first;
  return { $and: clauses };
}

/**
 * A change as a Mongo update, or null for a change that changes nothing.
 * @param {StorageChange} [change]
 * @returns {?MongoUpdate}
 */
export function toMongoUpdate(change = {}) {
  assertChange(change, 'toMongoUpdate');
  const {
    set = {}, unset = [], inc = {}, max = {},
  } = change;
  /** @type {MongoUpdate} */
  const update = {};
  if (Object.keys(set).length) update.$set = set;
  if (unset.length) update.$unset = Object.fromEntries(unset.map((field) => [field, '']));
  if (Object.keys(inc).length) update.$inc = inc;
  if (Object.keys(max).length) update.$max = max;
  return Object.keys(update).length ? update : null;
}

/**
 * A declared index as a MongoDB index model: its fields ascending, in order;
 * `where` as the partial filter, a null condition as a field present and null;
 * an expiry as a TTL index's `expireAfterSeconds`.
 * @param {StorageIndex} index
 * @returns {MongoIndex}
 */
export function toMongoIndex(index) {
  assertIndex(index, 'toMongoIndex');
  const {
    fields, unique, where, expireAfterSeconds,
  } = index;
  /** @type {MongoIndex} */
  const model = { key: Object.fromEntries(fields.map((field) => [field, /** @type {const} */ (1)])) };
  if (unique) model.unique = true;
  if (where !== undefined) {
    // consensus: index-where-null-present
    model.partialFilterExpression = Object.fromEntries(Object.entries(where).map(([field, value]) => [field, value === null ? PRESENT_AND_NULL : value]));
  }
  if (expireAfterSeconds !== undefined) model.expireAfterSeconds = expireAfterSeconds;
  return model;
}

/**
 * A `replaceNewer` write as one write of a MongoDB bulkWrite: an upsert whose
 * update pipeline replaces the held document with the record only when the
 * record's `field` is greater than the held one's. The written count of the
 * bulkWrite is its upserted count plus its modified count.
 * @param {string} field
 * @param {NewerWrite} write
 * @returns {MongoWrite}
 */
export function toMongoNewerWrite(field, { query, record }) {
  if (field.startsWith('$')) throw new Error('toMongoNewerWrite: the ordering field is a field path');
  // consensus: newer-write-strictly-newer
  const isNewer = { $gt: [{ $literal: valueAt(record, field) }, { $ifNull: [`$${field}`, null] }] };
  return {
    updateOne: {
      filter: toMongoFilter(query),
      update: [{ $replaceWith: { $cond: [isNewer, { $mergeObjects: [{ $literal: record }, { _id: '$_id' }] }, '$$ROOT'] } }],
      upsert: true,
    },
  };
}

/**
 * An `addOrSet` write as one write of a MongoDB bulkWrite. The added count of
 * the bulkWrite is its upserted count.
 * @param {AddOrSetWrite} write
 * @returns {MongoWrite}
 */
export function toMongoAddOrSet({
  query, add, set = {}, inc = {}, max = {},
}) {
  assertAddOrSet({
    add, set, inc, max,
  }, 'toMongoAddOrSet');
  return {
    updateOne: {
      filter: toMongoFilter(query),
      update: { $setOnInsert: add, ...toMongoUpdate({ set, inc, max }) },
      upsert: true,
    },
  };
}

/**
 * A `mergeNewer` write as one upserting findOneAndUpdate: its update pipeline
 * decides on the server whether the record is newer than the held document and
 * writes each field as `mergeNewer` states; `projection` names the held fields
 * the write is ordered against, so the caller answers whether it was newer from
 * the document as it was before (`isNewerThan`).
 * @param {readonly MergeOrderField[]} order
 * @param {MergeWrite} write
 * @returns {MongoMergeWrite}
 */
export function toMongoMergeWrite(order, write) {
  assertMergeWrite(order, write, 'toMongoMergeWrite');
  const { query, record, always = {}, min = {} } = write;
  /** @param {unknown} value */
  const literal = (value) => ({ $literal: value });
  /** @param {MergeOrderField} orderField */
  const held = (orderField) => ({ $ifNull: [`$${orderField.field}`, literal(orderField.absent)] });
  /** @param {MergeOrderField} orderField */
  const given = (orderField) => literal(orderValue(record, orderField));
  const isNewer = {
    $or: order.map((orderField, i) => ({
      $and: [
        ...order.slice(0, i).map((before) => ({ $eq: [given(before), held(before)] })),
        // consensus: merge-newer-strictly-newer-on-mongodb
        { $gt: [given(orderField), held(orderField)] },
      ],
    })),
  };
  /** @type {Record<string, unknown>} */
  const fields = {};
  for (const [path, value] of Object.entries(record)) {
    fields[path] = { $cond: [isNewer, literal(value), { $ifNull: [`$${path}`, literal(value)] }] };
  }
  for (const [path, value] of Object.entries(always)) fields[path] = literal(value);
  for (const [path, value] of Object.entries(min)) fields[path] = { $min: [{ $ifNull: [`$${path}`, literal(value)] }, literal(value)] };
  return {
    filter: toMongoFilter(query),
    update: [{ $set: fields }],
    projection: { _id: 0, ...Object.fromEntries(order.map(({ field }) => [field, /** @type {const} */ (1)])) },
  };
}

/**
 * The fields a query names, by their top-level field.
 * @param {StorageQuery} query
 * @returns {string[]}
 */
function rootsOf(query) {
  return Object.entries(query).flatMap(([field, condition]) => (field === 'or' && Array.isArray(condition)
    ? condition.flatMap((q) => (isQuery(q) ? rootsOf(q) : []))
    : [String(field.split('.')[0])]));
}

/**
 * A list of `mergeNewer` writes as one read and one ordered MongoDB bulkWrite:
 * `filter` and `projection` read the documents the writes' queries match, with
 * the fields their answers are decided on, before the bulkWrite runs
 * `operations`; `mergeNewerAnswers` (./query.js) answers each write from them.
 * The documents written are those the writes leave one at a time. Each answer
 * is decided against the documents as the read found them: a write another
 * caller makes to one of them between the read and the bulkWrite is not seen.
 * @param {readonly MergeOrderField[]} order
 * @param {readonly MergeWrite[]} writes
 * @returns {{filter: MongoFilter, projection: Record<string, 0|1>, operations: MongoWrite[]}}
 */
export function toMongoMergeBatch(order, writes) {
  /** @type {MongoWrite[]} */
  const operations = [];
  /** @type {MongoFilter[]} */
  const filters = [];
  // consensus: merge-batch-reads-order-fields
  const roots = new Set(order.map(({ field }) => String(field.split('.')[0])));
  for (const write of writes) {
    const { filter, update } = toMongoMergeWrite(order, write);
    operations.push({ updateOne: { filter, update, upsert: true } });
    filters.push(filter);
    rootsOf(write.query).forEach((root) => roots.add(root));
  }
  return {
    filter: filters.length ? { $or: filters } : NOTHING,
    projection: { _id: 0, ...Object.fromEntries([...roots].map((root) => [root, /** @type {const} */ (1)])) },
    operations,
  };
}
