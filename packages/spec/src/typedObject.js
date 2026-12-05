/**
 * A table's entries keyed as its type keys it, for a table this library declares
 * whose own enumerable keys are exactly its type's and which has no list of its
 * keys to loop over instead.
 *
 * @template {string} K
 * @template V
 * @param {Readonly<Record<K, V>>} table
 * @returns {Array<[K, V]>}
 */
export function entriesOf(table) {
  /** @type {Array<[K, V]>} */
  const entries = [];
  for (const key in table) if (Object.hasOwn(table, key)) entries.push([key, table[key]]);
  return entries;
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
