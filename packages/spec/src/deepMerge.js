/**
 * Deep-merge a sparse `override` onto a `base`, returning a fresh value
 * (neither input is mutated). Plain objects merge key-by-key; everything else
 * — arrays, scalars, null — replaces wholesale.
 *
 * This is the marketplace tier model: a template's base spec plus a config's
 * sparse overrides (instances + per-component hardware) deep-merge into the
 * effective deployed spec. The frontend builds the deploy spec this way and
 * FluxOS recomputes the same merge to verify, so the two must agree.
 *
 *   deepMerge({ a: 1, c: { x: 1, y: 2 } }, { c: { y: 9 } })
 *     -> { a: 1, c: { x: 1, y: 9 } }
 *
 * Arrays replace rather than concatenate or index-merge, so an override array
 * fully defines the field (e.g. a tier's port list IS the port list).
 *
 * @param {unknown} base - any structured-cloneable value
 * @param {unknown} override - any structured-cloneable value
 * @returns {unknown} a fresh value; the inputs are untouched
 */
export function deepMerge(base, override) {
  if (!isPlainObject(base) || !isPlainObject(override)) {
    return structuredClone(override);
  }
  /** @type {Record<string, unknown>} */
  const out = structuredClone(base);
  // Every key is data: an own `__proto__` written by assignment would replace the
  // prototype rather than add a key.
  for (const key of Object.keys(override)) {
    const value = deepMerge(Object.hasOwn(out, key) ? out[key] : undefined, override[key]);
    Object.defineProperty(out, key, { value, writable: true, enumerable: true, configurable: true });
  }
  return out;
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
