/**
 * The prices a customer paying in dollars is quoted.
 *
 * None of this is consensus. A node checks only the FLUX paid on chain; a
 * dollar price is what the fiat rail charges, and the rail pays the network
 * price in FLUX. So a dollar price may end where a customer expects a price to
 * end without moving what any node accepts.
 */

/**
 * Round a USD price up to the next price ending in .49 or .99
 * (1.12 → 1.49, 1.50 → 1.99, 16.00 → 16.49). A price already ending in .49 or
 * .99 is kept, and nothing to pay stays nothing.
 *
 * Whole cents first, so float noise (2.49 × 100 = 249.00000000000003) cannot
 * push a price that already ends in .49 up to .99.
 *
 * @param {number|string} usd - a non-negative price in dollars
 * @returns {string} the rounded price, two decimals
 */
export function roundUpToCharmPrice(usd) {
  const value = Number(usd);
  if (!Number.isFinite(value) || value < 0) {
    throw new TypeError(`roundUpToCharmPrice: price must be a non-negative number, got ${usd}`);
  }
  const cents = Math.round(value * 100);
  if (cents === 0) return '0.00';
  const dollars = Math.floor(cents / 100);
  const charmCents = cents % 100 <= 49 ? 49 : 99;
  return ((dollars * 100 + charmCents) / 100).toFixed(2);
}

/**
 * What a v9 app costs a customer paying in dollars: the network price with the
 * on-chain fiat markup, rounded up to .49/.99. The FLUX price is the network
 * price and is not derived from this.
 *
 * @param {number} networkUsd - the network price in dollars
 * @param {number} fiatMarkupBp - PriceModifierMessage `fiatMarkupBp` in force
 * @returns {number}
 */
export function fiatPrice(networkUsd, fiatMarkupBp) {
  if (!Number.isInteger(fiatMarkupBp) || fiatMarkupBp < 0) {
    throw new TypeError(`fiatPrice: fiatMarkupBp must be a non-negative integer, got ${fiatMarkupBp}`);
  }
  return Number(roundUpToCharmPrice(Number(networkUsd) * (1 + fiatMarkupBp / 10_000)));
}
