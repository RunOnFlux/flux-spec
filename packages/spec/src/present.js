/**
 * A value its caller has established is there: an element below a length the
 * caller checked, a capture group its pattern makes take part in every match, an
 * entry the caller has just looked up or set.
 *
 * @template T
 * @param {T|undefined} value
 * @param {string} what - what the value is, for the error when it is not there
 * @returns {T}
 * @throws {Error} when it is not there
 */
export function present(value, what) {
  if (value === undefined) throw new Error(`${what} is not there`);
  return value;
}
