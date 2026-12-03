import { canonicalJson } from './canonicalJson.js';

/**
 * Deep equality comparison via canonical serialization. Key order doesn't
 * matter — both sides are canonicalized before comparison.
 *
 * Uses the same serializer as the signing path so that "these two specs are
 * equal" and "these two specs hash the same" can never disagree. A
 * comparison that ignored a key the hash covers (or vice versa) would report
 * two materially different specs as identical.
 *
 * @param {unknown} a - any JSON-representable value
 * @param {unknown} b - any JSON-representable value
 * @returns {boolean}
 * @throws {TypeError} If either side is not representable as JSON.
 */
export function deepEqual(a, b) {
  if (a === b) return true;
  if (a == null && b == null) return true;
  if (a == null || b == null) return false;
  return canonicalJson(a) === canonicalJson(b);
}

/**
 * Return a new object containing every top-level key of `obj` except those
 * named in `keys`. Does not mutate the input, and does not deep-copy —
 * kept-key values are shared references with the original.
 *
 * Used for building projections ahead of `deepEqual`, e.g.
 * `deepEqual(omit(a, ['ttl']), omit(b, ['ttl']))` asks "is everything
 * except `ttl` the same?"
 *
 * Top-level only. If nested-path omission is needed later, extend this
 * helper rather than adding a second one.
 *
 * @template {object} T
 * @param {T} obj
 * @param {string[]} keys - Top-level field names to exclude.
 * @returns {Partial<T>} `obj` itself when no key is named
 */
export function omit(obj, keys) {
  if (!keys || keys.length === 0) return obj;
  const skip = new Set(keys);
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const key of Object.keys(obj)) {
    if (!skip.has(key)) out[key] = /** @type {Record<string, unknown>} */ (obj)[key];
  }
  return /** @type {Partial<T>} */ (out);
}
