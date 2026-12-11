/**
 * The meaning of a StorageProvider query (see StorageProvider.js): whether a
 * record satisfies it. Every implementation answers every query as this does.
 */

/** @import { StorageRecord } from './types.js' */
/** @import { StorageQuery } from './types.js' */

/** @typedef {'gt'|'gte'|'lt'|'lte'} RangeOperator */

const OPERATORS = new Set(['in', 'ne', 'exists', 'gt', 'gte', 'lt', 'lte']);

/**
 * A field of a record by dotted path, or undefined. The field holds whatever the
 * record's writer stored there.
 * @param {StorageRecord} record
 * @param {string} path
 * @returns {unknown}
 */
export function valueAt(record, path) {
  /** @type {unknown} */
  let value = record;
  for (const key of path.split('.')) {
    if (value === null || typeof value !== 'object') return undefined;
    value = Reflect.get(value, key);
  }
  return value;
}

/**
 * Whether a condition is operators rather than a value to compare against. A
 * condition object is either all operators or a value; one that mixes an
 * operator with another key states neither, and is refused.
 * @param {unknown} condition
 * @returns {condition is Record<string, unknown>}
 */
export function isOperatorObject(condition) {
  if (condition === null || typeof condition !== 'object' || Array.isArray(condition)) return false;
  const keys = Object.keys(condition);
  const operators = keys.filter((key) => OPERATORS.has(key));
  if (operators.length && operators.length !== keys.length) {
    throw new Error(`a query condition mixes operators with ${keys.filter((k) => !OPERATORS.has(k)).join(', ')}`);
  }
  return operators.length > 0;
}

/**
 * @param {unknown} a
 * @param {unknown} b
 */
function equals(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

// An array field holds its elements: a condition on it holds when it holds for
// the array itself or for one of its elements.
/** @param {unknown} value */
function candidates(value) {
  return Array.isArray(value) ? [value, ...value] : [value];
}

/**
 * Whether `value` stands in a range relation to `bound`. A range compares a
 * number with a number, a string with a string and a Date with a Date, as
 * MongoDB does; any other pair is outside every range.
 * @param {unknown} value
 * @param {RangeOperator} op
 * @param {unknown} bound
 * @returns {boolean}
 */
function inRange(value, op, bound) {
  if (typeof value === 'number' && typeof bound === 'number') {
    return relates(value === bound ? 0 : (value < bound && -1) || (value > bound && 1) || Number.NaN, op);
  }
  if (typeof value === 'string' && typeof bound === 'string') {
    return relates(value === bound ? 0 : (value < bound && -1) || 1, op);
  }
  if (value instanceof Date && bound instanceof Date) return inRange(value.getTime(), op, bound.getTime());
  return false;
}

/**
 * Whether a comparison's outcome satisfies a range operator; NaN satisfies none.
 * @param {number} difference - negative, zero or positive
 * @param {RangeOperator} op
 * @returns {boolean}
 */
function relates(difference, op) {
  switch (op) {
    case 'gt': return difference > 0;
    case 'gte': return difference >= 0;
    case 'lt': return difference < 0;
    case 'lte': return difference <= 0;
    default: return false;
  }
}

/**
 * @param {unknown} value
 * @param {unknown} condition
 * @returns {boolean}
 */
function holds(value, condition) {
  if (!isOperatorObject(condition)) return candidates(value).some((v) => equals(v, condition));
  return Object.entries(condition).every(([op, operand]) => {
    switch (op) {
      case 'in':
        if (!Array.isArray(operand)) throw new Error('queryMatches: in takes a list');
        return operand.some((o) => candidates(value).some((v) => equals(v, o)));
      case 'ne': return !candidates(value).some((v) => equals(v, operand));
      case 'exists': return (value !== undefined) === operand;
      case 'gt':
      case 'gte':
      case 'lt':
      case 'lte':
        return candidates(value).some((v) => inRange(v, op, operand));
      default: throw new Error(`queryMatches: unknown operator ${op}`);
    }
  });
}

/**
 * Whether a value is a query: an object of conditions.
 * @param {unknown} value
 * @returns {value is StorageQuery}
 */
export function isQuery(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Whether a record satisfies a query.
 * @param {StorageRecord} record
 * @param {StorageQuery} [query]
 * @returns {boolean}
 */
export function queryMatches(record, query = {}) {
  return Object.entries(query).every(([field, condition]) => {
    if (field === 'or') {
      if (!Array.isArray(condition)) throw new Error('queryMatches: or takes a list of queries');
      return condition.some((q) => {
        if (!isQuery(q)) throw new Error('queryMatches: or takes a list of queries');
        return queryMatches(record, q);
      });
    }
    return holds(valueAt(record, field), condition);
  });
}

/**
 * Refuses an addOrSet write whose `add` holds a field one of its `set` paths
 * names or runs through.
 * @param {{add: Record<string, unknown>, set?: Record<string, unknown>}} write
 * @param {string} who - the refuser, for the error
 */
export function assertAddOrSet({ add, set = {} }, who) {
  const clash = Object.keys(set).find((path) => Object.keys(add).some((field) => path === field || path.startsWith(`${field}.`)));
  if (clash !== undefined) throw new Error(`${who}: ${clash} is both added and set`);
}
