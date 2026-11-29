/**
 * The meaning of a StorageProvider query (see StorageProvider.js): whether a
 * record satisfies it. Every implementation answers every query as this does.
 */

const OPERATORS = new Set(['in', 'ne', 'exists', 'gt', 'gte', 'lt', 'lte']);

/**
 * A field of a record by dotted path, or undefined.
 * @param {Object} record
 * @param {string} path
 * @returns {*}
 */
export function valueAt(record, path) {
  let value = record;
  for (const key of path.split('.')) {
    if (value === null || typeof value !== 'object') return undefined;
    value = value[key];
  }
  return value;
}

/**
 * Whether a condition is operators rather than a value to compare against. A
 * condition object is either all operators or a value; one that mixes an
 * operator with another key states neither, and is refused.
 * @param {*} condition
 * @returns {boolean}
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

function equals(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

// An array field holds its elements: a condition on it holds when it holds for
// the array itself or for one of its elements.
function candidates(value) {
  return Array.isArray(value) ? [value, ...value] : [value];
}

function holds(value, condition) {
  if (!isOperatorObject(condition)) return candidates(value).some((v) => equals(v, condition));
  return Object.entries(condition).every(([op, operand]) => {
    switch (op) {
      case 'in': return operand.some((o) => candidates(value).some((v) => equals(v, o)));
      case 'ne': return !candidates(value).some((v) => equals(v, operand));
      case 'exists': return (value !== undefined) === operand;
      case 'gt': return candidates(value).some((v) => v !== undefined && v !== null && v > operand);
      case 'gte': return candidates(value).some((v) => v !== undefined && v !== null && v >= operand);
      case 'lt': return candidates(value).some((v) => v !== undefined && v !== null && v < operand);
      case 'lte': return candidates(value).some((v) => v !== undefined && v !== null && v <= operand);
      default: throw new Error(`queryMatches: unknown operator ${op}`);
    }
  });
}

/**
 * Whether a record satisfies a query.
 * @param {Object} record
 * @param {Object} [query]
 * @returns {boolean}
 */
export function queryMatches(record, query = {}) {
  return Object.entries(query).every(([field, condition]) => {
    if (field === 'or') return condition.some((q) => queryMatches(record, q));
    return holds(valueAt(record, field), condition);
  });
}
