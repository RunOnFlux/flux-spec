/**
 * A caught value as an Error: an Error as it is, anything else thrown named by
 * its kind alone, since turning it into text can throw again or carry what it held.
 *
 * @param {unknown} thrown
 * @returns {Error}
 */
export function asError(thrown) {
  if (thrown instanceof Error) return thrown;
  return new Error(`a value that is not an Error was thrown (${thrown === null ? 'null' : typeof thrown})`);
}
