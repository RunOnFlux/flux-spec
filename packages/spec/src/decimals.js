/**
 * How many decimals a number states, read off its shortest decimal form: 0.25
 * states two, 100 states none. A value below 1e-6 prints in exponent form and
 * reads as stating none; every reader of this also holds a floor above that.
 *
 * @param {number} value
 * @returns {number}
 */
export function decimalsOf(value) {
  return (String(value).split('.')[1] || '').length;
}
