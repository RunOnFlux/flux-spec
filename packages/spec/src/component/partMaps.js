/**
 * Maps of a component's parts by name: a port by its name, a mount by its
 * destination. A map is a frozen plain object of part objects, and compares
 * and forms itself through its parts.
 */

/**
 * Refuse a part's canonical form that is missing a field.
 * @param {string} className
 * @param {Object} data
 * @param {string[]} fields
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
 * @param {Object<string, Object>|null|undefined} entries
 * @param {{from: function(Object): Object}} Part
 * @returns {Object<string, Object>}
 */
export function mapOf(entries, Part) {
  const out = {};
  for (const [key, value] of Object.entries(entries ?? {})) out[key] = Part.from(value);
  return Object.freeze(out);
}

/**
 * The same map with each part replaced by one of its forms.
 * @param {Object<string, Object>} parts
 * @param {'toCanonical'|'serialize'} form
 * @returns {Object<string, Object>}
 */
export function formsOf(parts, form) {
  return Object.fromEntries(Object.entries(parts).map(([key, part]) => [key, part[form]()]));
}

/**
 * The same keys and, key by key, parts that are equal.
 * @param {Object<string, Object>} mine
 * @param {Object<string, Object>} theirs
 * @returns {boolean}
 */
export function mapsEqual(mine, theirs) {
  const keys = Object.keys(mine);
  if (keys.length !== Object.keys(theirs).length) return false;
  return keys.every((key) => mine[key].equals(theirs[key]));
}

/**
 * The same values in the same order.
 * @param {Array} mine
 * @param {Array} theirs
 * @returns {boolean}
 */
export function arraysEqual(mine, theirs) {
  return mine.length === theirs.length && mine.every((value, i) => value === theirs[i]);
}
