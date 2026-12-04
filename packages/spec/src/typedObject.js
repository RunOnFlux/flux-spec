/**
 * Object.entries, Object.keys and Object.fromEntries keyed as a table's type keys
 * it. For a table whose own enumerable keys are exactly its type's keys: one
 * this library declares, or one built from a list of its keys.
 */

/**
 * @template {string} K
 * @template V
 * @param {Readonly<Record<K, V>>} table
 * @returns {Array<[K, V]>}
 */
export function entriesOf(table) {
  return /** @type {Array<[K, V]>} */ (Object.entries(table));
}

/**
 * @template {string} K
 * @param {Readonly<Record<K, unknown>>} table
 * @returns {K[]}
 */
export function keysOf(table) {
  return /** @type {K[]} */ (Object.keys(table));
}

/**
 * A table with each of `keys`, holding what `valueOf` gives for it.
 *
 * @template {string} K
 * @template V
 * @param {readonly K[]} keys
 * @param {(key: K) => V} valueOf
 * @returns {Record<K, V>}
 */
export function fromKeys(keys, valueOf) {
  return /** @type {Record<K, V>} */ (Object.fromEntries(keys.map((key) => [key, valueOf(key)])));
}

/**
 * Whether `key` is an own property of `table`: a key read from outside data,
 * checked before it indexes the table.
 *
 * @template {object} T
 * @param {T} table
 * @param {PropertyKey} key
 * @returns {key is keyof T}
 */
export function hasOwnKey(table, key) {
  return Object.hasOwn(table, key);
}
