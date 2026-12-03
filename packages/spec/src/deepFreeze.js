/**
 * Recursively freeze a plain object or array. Used at module load time to
 * build deeply-immutable DEFAULTS constants for v9 classes — a single frozen
 * instance is allocated once per module and shared across all accesses.
 *
 * Handles plain objects, arrays, and their nested combinations. Does not
 * traverse prototypes (only own enumerable keys) since DEFAULTS shapes are
 * always literal object expressions. Primitives pass through unchanged.
 *
 * Idempotent — freezing an already-frozen object is a no-op.
 *
 * @template T
 * @param {T} value
 * @returns {Readonly<T>}
 */
export function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  for (const key of Object.keys(value)) {
    deepFreeze(/** @type {Record<string, unknown>} */ (value)[key]);
  }
  return Object.freeze(value);
}
