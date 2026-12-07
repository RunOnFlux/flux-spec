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
 * The same map with each part replaced by its canonical form.
 * @template C
 * @param {Readonly<Record<string, {toCanonical: () => C}>>} parts
 * @returns {Record<string, C>}
 */
export function canonicalsOf(parts) {
  /** @type {Record<string, C>} */
  const out = {};
  for (const [key, part] of Object.entries(parts)) out[key] = part.toCanonical();
  return out;
}

/**
 * The same map with each part replaced by its sparse form.
 * @template W
 * @param {Readonly<Record<string, {serialize: () => W}>>} parts
 * @returns {Record<string, W>}
 */
export function wiresOf(parts) {
  /** @type {Record<string, W>} */
  const out = {};
  for (const [key, part] of Object.entries(parts)) out[key] = part.serialize();
  return out;
}

/**
 * The same keys and, key by key, parts that are equal.
 * @template {{equals(other: T): boolean}} T
 * @param {Readonly<Record<string, T>>} mine
 * @param {Readonly<Record<string, T>>} theirs
 * @returns {boolean}
 */
export function mapsEqual(mine, theirs) {
  const keys = Object.keys(mine);
  if (keys.length !== Object.keys(theirs).length) return false;
  return Object.entries(mine).every(([key, part]) => {
    const other = theirs[key];
    return other !== undefined && part.equals(other);
  });
}

/**
 * Two parts a component may leave out the same: both absent, or both present
 * and equal.
 * @template {{equals(other: T): boolean}} T
 * @param {T|null} mine
 * @param {T|null} theirs
 * @returns {boolean}
 */
export function partsEqual(mine, theirs) {
  if (mine === null || theirs === null) return mine === theirs;
  return mine.equals(theirs);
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
