/**
 * A value its caller has established is there: an element below a length the
 * caller checked, a capture group its pattern makes take part in every match, an
 * entry the caller has just looked up or set.
 *
 * @template T
 * @param {T|undefined} value
 * @returns {T}
 * @throws {Error} when it is not there
 */
export function present(value) {
  if (value === undefined) throw new Error('a value its caller established is not there');
  return value;
}
