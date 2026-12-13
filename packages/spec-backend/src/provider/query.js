/**
 * The meaning of a StorageProvider query (see StorageProvider.js): whether a
 * record satisfies it. Every implementation answers every query as this does.
 */

/** @import { StorageRecord } from './types.js' */
/** @import { StorageQuery } from './types.js' */
/** @import { StorageChange } from './types.js' */
/** @import { MergeOrderField } from './types.js' */
/** @import { MergeWrite } from './types.js' */
/** @import { StorageIndex } from './types.js' */

/** @typedef {'gt'|'gte'|'lt'|'lte'} RangeOperator */

const OPERATORS = new Set(['in', 'ne', 'exists', 'gt', 'gte', 'lt', 'lte', 'startsWith']);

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
      case 'startsWith':
        if (typeof operand !== 'string') throw new Error('queryMatches: startsWith takes a string');
        return candidates(value).some((v) => typeof v === 'string' && v.startsWith(operand));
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
 * How two stored values order, as MongoDB orders them: by kind first (absent or
 * null, then numbers, then strings, then other objects, then booleans, then
 * Dates), then by value within a kind. Two other objects order as equal.
 * @param {unknown} a
 * @param {unknown} b
 * @returns {number} negative, zero or positive
 */
export function compareValues(a, b) {
  /** @param {unknown} v */
  const kind = (v) => {
    if (v === undefined || v === null) return 0;
    if (typeof v === 'number') return 1;
    if (typeof v === 'string') return 2;
    if (typeof v === 'boolean') return 4;
    if (v instanceof Date) return 5;
    return 3;
  };
  if (kind(a) !== kind(b)) return kind(a) - kind(b);
  if (typeof a === 'number' && typeof b === 'number') return (a < b && -1) || (a > b && 1) || 0;
  if (typeof a === 'string' && typeof b === 'string') return (a < b && -1) || (a > b && 1) || 0;
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  if (a instanceof Date && b instanceof Date) return compareValues(a.getTime(), b.getTime());
  return 0;
}

/**
 * A `mergeNewer` order field's value in a record: the field's, or the order's
 * `absent` where the record holds it absent or null.
 * @param {StorageRecord|null} record
 * @param {MergeOrderField} orderField
 * @returns {unknown}
 */
export function orderValue(record, { field, absent }) {
  const value = record === null ? undefined : valueAt(record, field);
  return value === undefined || value === null ? absent : value;
}

/**
 * Whether a `mergeNewer` record is newer than the record held: the first order
 * field whose values differ decides, and a record equal on every field is not
 * newer. With no record held, every order field counts as absent.
 * @param {readonly MergeOrderField[]} order
 * @param {StorageRecord} record
 * @param {StorageRecord|null} held
 * @returns {boolean}
 */
export function isNewerThan(order, record, held) {
  const decided = order
    .map((orderField) => compareValues(orderValue(record, orderField), orderValue(held, orderField)))
    .find((difference) => difference !== 0);
  // consensus: merge-newer-strictly-newer
  return decided !== undefined && decided > 0;
}

/**
 * Sets a field by dotted path, creating the objects it runs through.
 * @param {StorageRecord} record
 * @param {string} path
 * @param {unknown} value
 */
function setPath(record, path, value) {
  const keys = path.split('.');
  /** @type {StorageRecord} */
  let node = record;
  for (const key of keys.slice(0, -1)) {
    const next = node[key];
    if (next === null || typeof next !== 'object') node[key] = {};
    node = /** @type {StorageRecord} */ (node[key]);
  }
  node[String(keys[keys.length - 1])] = value;
}

/**
 * A query's identity key: its fields and values, when every condition is an
 * equality on a value; null otherwise.
 * @param {StorageQuery} query
 * @param {readonly string[]} fields - the query's fields, sorted
 * @param {(field: string) => unknown} valueOf
 * @returns {?string}
 */
function identityKey(query, fields, valueOf) {
  const parts = [];
  for (const field of fields) {
    const value = valueOf(field);
    if (value === undefined || field === 'or' || isOperatorObject(query[field])) return null;
    parts.push(value instanceof Date ? `d${value.getTime()}` : `j${JSON.stringify(value)}`);
  }
  return `${fields.join('\u0000')}\u0001${parts.join('\u0000')}`;
}

/**
 * The answers a `mergeNewer` call gives, from the records its writes' queries
 * matched before it: each write applied in turn, as mergeNewer applies it, to
 * the record its query matches among `held` and those the writes before it
 * wrote. `held` needs only the fields the queries and the order name.
 * @param {readonly MergeOrderField[]} order
 * @param {readonly MergeWrite[]} writes
 * @param {readonly StorageRecord[]} held
 * @returns {boolean[]} per write, whether its record was newer
 */
export function mergeNewerAnswers(order, writes, held) {
  /** @type {StorageRecord[]} */
  const known = held.map((record) => structuredClone(record));
  /** @type {Map<string, StorageRecord>} */
  const byIdentity = new Map();
  const shapes = new Set(writes.map(({ query }) => Object.keys(query).sort().join('\u0000')));
  const index = (/** @type {StorageRecord} */ record) => {
    for (const shape of shapes) {
      const fields = shape.split('\u0000');
      const key = identityKey(Object.fromEntries(fields.map((field) => [field, null])), fields, (field) => valueAt(record, field));
      if (key !== null && !byIdentity.has(key)) byIdentity.set(key, record);
    }
  };
  known.forEach(index);
  return writes.map(({
    query, record, always = {}, min = {},
  }) => {
    const fields = Object.keys(query).sort();
    const key = identityKey(query, fields, (field) => query[field]);
    const found = (key === null ? known.find((candidate) => queryMatches(candidate, query)) : byIdentity.get(key)) ?? null;
    const newer = isNewerThan(order, record, found);
    /** @type {StorageRecord} */
    const merged = found ?? {};
    // An upsert starts from its query's equality fields.
    if (found === null && key !== null) {
      for (const field of fields) if (query[field] !== null) setPath(merged, field, query[field]);
    }
    for (const [path, value] of Object.entries(record)) {
      const was = valueAt(merged, path);
      // consensus: merge-batch-older-fills-gaps
      if (newer || was === undefined || was === null) setPath(merged, path, value);
    }
    for (const [path, value] of Object.entries(always)) setPath(merged, path, value);
    for (const [path, value] of Object.entries(min)) {
      const was = valueAt(merged, path);
      if (was === undefined || was === null || compareValues(value, was) < 0) setPath(merged, path, value);
    }
    // consensus: merge-batch-sees-earlier-writes
    if (found === null) {
      known.push(merged);
      if (key !== null) byIdentity.set(key, merged);
      else index(merged);
    }
    return newer;
  });
}

/**
 * The paths a change names, each with the part that names it. A change that
 * names one path twice, or a path and one it runs through, is refused.
 * @param {StorageChange} change
 * @param {string} who - the refuser, for the error
 * @returns {string[]}
 */
export function assertChange({
  set = {}, unset = [], inc = {}, max = {},
}, who) {
  const paths = [...Object.keys(set), ...unset, ...Object.keys(inc), ...Object.keys(max)];
  paths.forEach((path, i) => {
    const clash = paths.find((other, j) => j !== i && (other === path || other.startsWith(`${path}.`)));
    if (clash !== undefined) throw new Error(`${who}: ${clash === path ? path : `${path} and ${clash}`} changed twice`);
  });
  Object.entries(inc).forEach(([path, by]) => {
    if (typeof by !== 'number' || !Number.isFinite(by)) throw new Error(`${who}: inc of ${path} is not a number`);
  });
  return paths;
}

/**
 * Refuses an addOrSet write whose `add` holds a field one of its changed paths
 * names or runs through, or whose changes name one path twice.
 * @param {{add: Record<string, unknown>, set?: Record<string, unknown>, inc?: Record<string, number>, max?: Record<string, unknown>}} write
 * @param {string} who - the refuser, for the error
 */
export function assertAddOrSet({
  add, set = {}, inc = {}, max = {},
}, who) {
  const paths = assertChange({ set, inc, max }, who);
  const clash = paths.find((path) => Object.keys(add).some((field) => path === field || path.startsWith(`${field}.`)));
  if (clash !== undefined) throw new Error(`${who}: ${clash} is both added and set`);
}

/**
 * Refuses an index the port cannot declare: `where` of anything but equality
 * conditions, or an expiry that is not a whole number of seconds over one field.
 * @param {StorageIndex} index
 * @param {string} who - the refuser, for the error
 */
export function assertIndex({ fields, where, expireAfterSeconds }, who) {
  if (where !== undefined && !Object.values(where).every((value) => value === null || ['string', 'number', 'boolean'].includes(typeof value))) {
    throw new Error(`${who}: where holds equality conditions only`);
  }
  if (expireAfterSeconds === undefined) return;
  if (fields.length !== 1) throw new Error(`${who}: an expiring index is over one field`);
  if (!Number.isSafeInteger(expireAfterSeconds) || expireAfterSeconds < 0) {
    throw new Error(`${who}: expireAfterSeconds is a whole number of seconds`);
  }
}

/**
 * Refuses a `mergeNewer` write the port cannot take: an empty order, a field
 * that is not a path, or a path the write writes twice.
 * @param {readonly MergeOrderField[]} order
 * @param {MergeWrite} write
 * @param {string} who - the refuser, for the error
 */
export function assertMergeWrite(order, { record, always = {}, min = {} }, who) {
  if (order.length === 0) throw new Error(`${who}: an order names at least one field`);
  const written = [...Object.keys(record), ...Object.keys(always), ...Object.keys(min)];
  for (const path of [...order.map(({ field }) => field), ...written]) {
    if (path.startsWith('$')) throw new Error(`${who}: ${path} is not a field path`);
  }
  const twice = written.find((path, i) => written.indexOf(path) !== i);
  if (twice !== undefined) throw new Error(`${who}: ${twice} is written twice`);
}
