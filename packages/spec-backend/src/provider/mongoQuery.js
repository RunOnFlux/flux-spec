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
 * query: the port reads no further than the array.
 */

import { isOperatorObject, isQuery } from './query.js';

/** @import { StorageQuery } from './types.js' */
/** @import { StorageChange } from './types.js' */
/** @import { MongoFilter } from './types.js' */
/** @import { MongoUpdate } from './types.js' */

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
 * A change as a Mongo update, or null for a change that sets and unsets nothing.
 * @param {StorageChange} [change]
 * @returns {?MongoUpdate}
 */
export function toMongoUpdate({ set = {}, unset = [] } = {}) {
  /** @type {MongoUpdate} */
  const update = {};
  if (Object.keys(set).length) update.$set = set;
  if (unset.length) update.$unset = Object.fromEntries(unset.map((field) => [field, '']));
  return Object.keys(update).length ? update : null;
}
