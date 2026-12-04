/**
 * A field's value, or its default when the field is absent. A field stated as null
 * keeps null: null is a value.
 *
 * @template T
 * @template D
 * @param {T|undefined} value
 * @param {D} fallback
 * @returns {T|D}
 */
export function given(value, fallback) {
  return value === undefined ? fallback : value;
}
