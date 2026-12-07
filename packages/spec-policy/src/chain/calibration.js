/**
 * Bootstrap rate calibration.
 *
 * The on-chain commodity rates (PriceMessage 0x02, tags 1-7) are USD microdollars
 * set ~5% below the operational USD sticker price, so a fiat payer's markup lands
 * back on sticker. This derives those tag values from the current operational
 * sticker rates, so a launch (or governance) re-pull is a mechanical recompute
 * rather than hand-arithmetic, and the rounding happens once, here.
 *
 *   onChain = round(stickerUsdMicrodollars / (1 + fiatMarkupBp / 10000))
 *
 * The divisor is the same fiatMarkupBp published in the PriceModifierMessage
 * (0x04), so the calibration and the on-chain markup cannot drift apart: at the
 * default 500 bp, fiat = rate x 1.05 = sticker.
 */

const DEFAULT_FIAT_MARKUP_BP = 500;

/**
 * Convert an operational USD sticker rate to its on-chain value in USD
 * microdollars, discounted by the fiat markup so a fiat payer lands back on
 * sticker.
 *
 * @param {number} stickerUsd - operational USD price (e.g. 0.15 for $0.15)
 * @param {number} [fiatMarkupBp=500] - markup basis points (matches the 0x04 tag)
 * @returns {number} integer USD microdollars
 */
export function fluxNativeMicrodollars(stickerUsd, fiatMarkupBp = DEFAULT_FIAT_MARKUP_BP) {
  if (!Number.isFinite(stickerUsd) || stickerUsd < 0) {
    throw new TypeError(`fluxNativeMicrodollars: stickerUsd must be a non-negative number, got ${stickerUsd}`);
  }
  if (!Number.isInteger(fiatMarkupBp) || fiatMarkupBp < 0) {
    throw new TypeError(`fluxNativeMicrodollars: fiatMarkupBp must be a non-negative integer, got ${fiatMarkupBp}`);
  }
  const divisor = 1 + fiatMarkupBp / 10000;
  return Math.round((stickerUsd * 1e6) / divisor);
}

/**
 * Sticker input key -> PriceMessage tag name, for the USD rates that scale by the
 * fiat markup. minPriceFluxSats (a FLUX-satoshi backstop, not USD) and
 * standardPeriodSeconds (a period, not a rate) are deliberately NOT here — they
 * are carried over unchanged, not calibrated.
 */
export const COMMODITY_RATE_TAGS = Object.freeze({
  cpu: 'cpuRate',
  memory: 'memoryRate',
  storage: 'storageRate',
  stdPort: 'stdPortRate',
  premPort: 'premPortRate',
  staticIp: 'staticIpRate',
  minPrice: 'minPrice',
});

/**
 * Calibrate the commodity rate tags from operational USD sticker rates.
 * Only the sticker keys present are calibrated; an unknown key is rejected so a
 * typo can't silently leave a rate stale.
 *
 * @param {Record<string, number>} stickerUsd - operational USD rates keyed by the
 *   COMMODITY_RATE_TAGS inputs (cpu, memory, storage, stdPort, premPort, staticIp,
 *   minPrice)
 * @param {Object} [opts]
 * @param {number} [opts.fiatMarkupBp=500]
 * @returns {import('./types.js').PriceFields} PriceMessage tag name -> microdollar value
 */
export function calibrateCommodityRates(stickerUsd, { fiatMarkupBp = DEFAULT_FIAT_MARKUP_BP } = {}) {
  if (stickerUsd == null || typeof stickerUsd !== 'object') {
    throw new TypeError('calibrateCommodityRates: stickerUsd must be an object of USD rates');
  }
  for (const key of Object.keys(stickerUsd)) {
    if (!Object.hasOwn(COMMODITY_RATE_TAGS, key)) {
      throw new Error(`calibrateCommodityRates: unknown sticker rate "${key}" (expected one of ${Object.keys(COMMODITY_RATE_TAGS).join(', ')})`);
    }
  }
  /** @type {import('./types.js').PriceFields} */
  const out = {};
  for (const [input, tagName] of Object.entries(COMMODITY_RATE_TAGS)) {
    const sticker = stickerUsd[input];
    if (sticker === undefined) continue;
    out[tagName] = fluxNativeMicrodollars(sticker, fiatMarkupBp);
  }
  return out;
}
