/**
 * Maps of a component's parts by name: a port by its name, a mount by its
 * destination. A map is a frozen plain object of part objects, and compares
 * and forms itself through its parts.
 */

/**
 * Refuse a part's canonical form that is missing a field.
 * @param {string} className
 * @param {Record<string, unknown>} data
 * @param {readonly string[]} fields
 * @throws {TypeError} naming the first field missing
 */
export function assertCanonical(className, data, fields) {
  for (const field of fields) {
    if (data[field] === undefined) {
      throw new TypeError(`${className}: ${field} is missing from the canonical form`);
    }
  }
}

/**
 * A frozen map of `Part.from` over each entry of a plain map.
 * @template D, P
 * @param {Record<string, D>|null|undefined} entries - each part's canonical form, by key
 * @param {{from: (data: D) => P}} Part
 * @returns {Readonly<Record<string, P>>}
 */
export function mapOf(entries, Part) {
  /** @type {Record<string, P>} */
  const out = {};
  for (const [key, value] of Object.entries(entries ?? {})) out[key] = Part.from(value);
  return Object.freeze(out);
}

/**
 * The same map with each part replaced by one of its forms.
 * @template {'toCanonical'|'serialize'} F
 * @template {Record<F, () => object>} P
 * @param {Readonly<Record<string, P>>} parts
 * @param {F} form
 * @returns {Record<string, ReturnType<P[F]>>}
 */
export function formsOf(parts, form) {
  return /** @type {Record<string, ReturnType<P[F]>>} */ (
    Object.fromEntries(Object.entries(parts).map(([key, part]) => [key, part[form]()])));
}

/**
 * The same keys and, key by key, parts that are equal.
 * @param {Readonly<Record<string, {equals(other: unknown): boolean}>>} mine
 * @param {Readonly<Record<string, unknown>>} theirs
 * @returns {boolean}
 */
export function mapsEqual(mine, theirs) {
  const keys = Object.keys(mine);
  if (keys.length !== Object.keys(theirs).length) return false;
  return Object.entries(mine).every(([key, part]) => part.equals(theirs[key]));
}

/**
 * The same values in the same order.
 * @param {readonly unknown[]} mine
 * @param {readonly unknown[]} theirs
 * @returns {boolean}
 */
export function arraysEqual(mine, theirs) {
  return mine.length === theirs.length && mine.every((value, i) => value === theirs[i]);
}
