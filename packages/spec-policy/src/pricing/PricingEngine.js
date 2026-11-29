import { extractPricingInputs } from './extractPricingInputs.js';
import { networkDiscounts, networkFreeUpdate, networkSurcharges } from './networkAdjustments.js';
import { applyAdjustments, applyEntry } from './AdjustmentEntry.js';
import { fiatPrice } from './charmPrice.js';
import { convertMicrodollarsToSats, convertSatsToMicrodollars } from '../chain/RateMessage.js';
import { FEATURE_REGISTRY } from '../features/registry.js';

/**
 * @typedef {Object} FreeUpdateResult
 * @property {boolean} free - true on a free update; false on a refused one
 * @property {boolean} [refused] - the update is free-shaped but its allowance is spent
 * @property {string} reason - human-readable explanation
 */

/**
 * @typedef {Object} PricesInForce
 * @property {Object<string, number>} prices - the price message's values in
 *   force: commodity rates and feature fees
 * @property {number | null} fluxUsdPriceE4 - the FLUX/USD rate in force, or null
 * @property {Object<string, number>} modifiers - the price-modifier values in force
 */

/**
 * @typedef {Object} PricingContext
 * @property {number} height - the height the price is computed at
 * @property {number} duration - the term in seconds (a v9 spec's ttl)
 * @property {number} [asOf] - the confirming block's time in ms; the free-update
 *   rate-limit windows end here, never at the reading node's clock
 * @property {boolean} isEncrypted - whether the spec was submitted encrypted,
 *   a fact the decrypted shape cannot show; drives the encryptedSpec fee
 * @property {Map<string, number>} [oldMetered] - update only: every quantity the
 *   pricer meters for the prior spec (meteredQuantities of its breakdown)
 * @property {Object[]} [recentEvents] - update only: the app's recent applied
 *   updates, which the free-update rate limit counts
 * @property {boolean} [extend] - update only: the event's signed `extend` flag;
 *   a renewal is never free
 */

/**
 * Fallback time basis when a resolved PriceMessage omits standardPeriodSeconds
 * (tag 9). The launch value is the legacy "month" — defaultExpire of 22,000
 * blocks = 88,000 PON blocks x 30s = 2,640,000s (44,000 minutes ~= 30.56 days).
 * The v9 commodity rates are the legacy per-month rates carried over verbatim,
 * so the period they are quoted "per" is this, not a clean 30-day month.
 */
export const DEFAULT_STANDARD_PERIOD_SECONDS = 2_640_000;

/**
 * Smallest period a published price message may quote its rates per.
 *
 * The period is the divisor: price() scales the per-period base by
 * ttl/standardPeriodSeconds, so zero is not a shorter period but an undefined
 * price. The wire refuses a smaller value at both doors — see FIELD_MIN_VALUE in
 * chain/PriceMessage.js, which imports this so the wire format and the pricing
 * model cannot disagree about what a published period may be.
 */
export const MIN_STANDARD_PERIOD_SECONDS = 1;

/**
 * v9 pricing engine.
 *
 * Given a constructed spec, and the on-chain commodity rates, feature fees,
 * FLUX/USD rate and price modifiers in force, produces a structured
 * PriceBreakdown with:
 *
 *   - commodity subtotals (cpu, memory, storage, ports, staticIp)
 *   - feature subtotals (load balancing, placement, lifecycle, security)
 *   - applied surcharges and discounts, the network's rules
 *     (networkAdjustments.js) over the modifiers
 *   - gross and final totals in satoshis
 *
 * The engine is a pure function of its inputs. It reads nothing from
 * the chain, the filesystem, or any database — callers supply resolved
 * rate/fee maps from their fork history at the current height. This
 * keeps the engine deterministic and testable, and lets browser-based
 * cost previews run with hand-crafted rate maps instead of needing a
 * full chain listener.
 *
 * Missing rate/fee tags default to zero. A sparse price message on
 * chain might not set every tag; if the resolved map omits a field,
 * the engine treats it as "free (not yet priced)." This matches the
 * sparse-update semantics of the price message format and avoids
 * erroring out on partial bootstrap states.
 *
 * Unit conventions — commodity rates and feature fees are in USD
 * microdollars (USD × 10^6). The engine computes subtotals in
 * microdollars, applies surcharges and discounts (basis-points
 * factors are unit-agnostic), then converts the final total to FLUX satoshis
 * via the oracle's fluxUsdPriceE4 rate. The output .total is always
 * satoshis. If no oracle rate is available, the FLUX backstop
 * minPriceFluxSats is used as a flat floor.
 */
export class PricingEngine {
  /** @type {Object<string, number>} */
  #rates;
  /** @type {Object<string, number>} */
  #fees;
  /** @type {Object<string, number>} */
  #modifiers;
  /** @type {number | null} */
  #fluxUsdPriceE4;

  /**
   * The prices in force at a price moment, which the network's engine is
   * built from: the rates and fees, the FLUX/USD rate and the price modifiers
   * in force there, each resolved from its chain history. A history that is
   * null contributes nothing: no rates, no FLUX/USD rate, no adjustments.
   * Plain data, so a node can serve it and a client rebuild the same engine
   * with `from`.
   *
   * @param {Object} histories
   * @param {?{resolveAt: function(Object): Object}} histories.prices - PriceMessageHistory
   * @param {?{resolveAt: function(Object): ?Object}} histories.rates - RateMessageHistory
   * @param {?{resolveAt: function(Object): Object}} histories.modifiers - PriceModifierHistory
   * @param {{time: number, height: number}} at - the price moment (see chain/priceMoment.js)
   * @returns {PricesInForce}
   */
  static inForceAt({ prices, rates, modifiers }, at) {
    const rate = rates ? rates.resolveAt(at) : null;
    return {
      prices: prices ? prices.resolveAt(at) : {},
      fluxUsdPriceE4: rate?.fluxUsdPriceE4 ?? null,
      // consensus: prices-in-force-modifiers
      modifiers: modifiers ? modifiers.resolveAt(at) : {},
    };
  }

  /**
   * The engine built from the prices in force (`inForceAt`): the price
   * message's values are both the commodity rates and the feature fees.
   *
   * @param {PricesInForce} inForce
   * @returns {PricingEngine}
   */
  static from({ prices, fluxUsdPriceE4, modifiers }) {
    return new PricingEngine({
      commodityRates: prices,
      // consensus: prices-in-force-feature-fees
      featureFees: prices,
      fluxUsdPriceE4,
      modifiers,
    });
  }

  /**
   * The network's engine at a price moment: `from(inForceAt(histories, at))`.
   *
   * @param {Object} histories - as `inForceAt`
   * @param {{time: number, height: number}} at - the price moment (see chain/priceMoment.js)
   * @returns {PricingEngine}
   */
  static at(histories, at) {
    return PricingEngine.from(PricingEngine.inForceAt(histories, at));
  }

  /**
   * @param {Object} opts
   * @param {Object<string, number>} opts.commodityRates
   *   Map of commodity field name → USD microdollar rate. Sourced
   *   from PriceMessageHistory.resolveAt(at) in typical usage.
   *   Missing keys default to 0.
   * @param {Object<string, number>} opts.featureFees
   *   Map of feature-fee field name → USD microdollar fee. Same
   *   sourcing as commodityRates (both come from the same resolveAt
   *   call). Separated here for clarity in the engine's math.
   * @param {Object<string, number>} opts.modifiers
   *   The price-modifier values in force (PriceModifierHistory.resolveAt):
   *   the network's surcharges, discounts, update discount and fiat markup
   *   are read from them. `{}` applies none.
   * @param {number | null} [opts.fluxUsdPriceE4]
   *   Current FLUX/USD rate in E4-scaled form (price × 10000), resolved
   *   from RateMessageHistory.resolveAt(at).fluxUsdPriceE4. Required
   *   for converting the USD-denominated subtotals to FLUX satoshis.
   *   When null, commodity pricing returns 0 sats and only the FLUX
   *   backstop floor (minPriceFluxSats) applies.
   */
  constructor({
    commodityRates,
    featureFees,
    modifiers,
    fluxUsdPriceE4,
  } = {}) {
    if (commodityRates == null || typeof commodityRates !== 'object') {
      throw new TypeError('PricingEngine: commodityRates must be an object');
    }
    if (featureFees == null || typeof featureFees !== 'object') {
      throw new TypeError('PricingEngine: featureFees must be an object');
    }
    if (modifiers == null || typeof modifiers !== 'object') {
      throw new TypeError('PricingEngine: modifiers must be an object — the price-modifier values in force, {} for none');
    }
    if (
      fluxUsdPriceE4 != null
      && (!Number.isFinite(fluxUsdPriceE4) || fluxUsdPriceE4 < 0)
    ) {
      throw new TypeError(
        'PricingEngine: fluxUsdPriceE4 must be null, undefined, or a non-negative finite number',
      );
    }
    this.#rates = commodityRates;
    this.#fees = featureFees;
    this.#modifiers = modifiers;
    this.#fluxUsdPriceE4 = fluxUsdPriceE4 ?? null;
  }

  /**
   * What a fee costs a customer paying in dollars: its FLUX at the FLUX/USD
   * rate, with the fiat markup in force, rounded up to .49/.99 (charmPrice.js).
   * Null with no FLUX/USD rate. Display only: a node checks the FLUX paid.
   *
   * @param {number|bigint} feeSats
   * @returns {number|null}
   */
  fiatPriceOf(feeSats) {
    if (!this.#fluxUsdPriceE4) return null;
    return fiatPrice((Number(feeSats) / 1e8) * (this.#fluxUsdPriceE4 / 10000), this.#modifiers.fiatMarkupBp || 0);
  }

  /**
   * Price a single spec at a given context (height, duration, fluxid).
   *
   * @param {Object} spec - a constructed v9 spec
   * @param {PricingContext} ctx
   * @returns {Promise<PriceBreakdown>}
   */
  async price(spec, ctx) {
    if (spec == null || typeof spec !== 'object') {
      throw new TypeError('PricingEngine.price: spec must be a constructed v9 spec');
    }
    if (ctx == null || typeof ctx !== 'object') {
      throw new TypeError('PricingEngine.price: ctx must be a PricingContext object');
    }

    // duration (ttl, seconds) is load-bearing: it scales the per-period base.
    // Require it explicitly rather than defaulting — a silent default would
    // misprice. ttl=0 is the cancellation signal, handled below. Absence is its
    // own refusal; the shape is the one every count of seconds here answers to.
    if (ctx.duration == null) {
      throw new TypeError('PricingEngine.price: ctx.duration is required — the ttl in seconds');
    }
    const duration = wholeSecondsOrZero(ctx.duration, 'duration');

    const standardPeriodSeconds = standardPeriodOrDefault(this.#rates);

    // Whether the spec is sealed is a fact about the submission the decrypted
    // shape cannot show, and encryption is a priced feature: the caller states
    // it, never the engine.
    if (typeof ctx.isEncrypted !== 'boolean') {
      throw new TypeError('PricingEngine.price: ctx.isEncrypted is required — true for a sealed spec, false for cleartext');
    }
    const inputs = extractPricingInputs(spec, { isEncrypted: ctx.isEncrypted });
    const commodity = this.#computeCommodity(inputs);
    const features = this.#computeFeatures(inputs);

    // Per-period gross, before duration scaling. Kept for audit; the line-item
    // commodity/feature breakdowns stay per-period too.
    const gross = commodity.subtotal + features.subtotal;

    // ttl=0 is cancellation, not a duration: releasing resources, priced free.
    // Never scaled (would be x0 anyway) and never floored at minPrice.
    if (duration === 0) {
      return this.#zeroBreakdown(commodity, features, gross, standardPeriodSeconds, ctx);
    }

    // Duration scaling: rates are quoted per standardPeriodSeconds, so scale the
    // time-metered base by ttl/standardPeriodSeconds before any adjustment.
    // BigInt for the subtotal x ttl product — it can exceed 2^53 for large
    // specs, even though the post-divide result fits a Number safely.
    const scaledCommodity = scaleToDuration(commodity.subtotal, duration, standardPeriodSeconds);
    const scaledFeatures = scaleToDuration(features.subtotal, duration, standardPeriodSeconds);
    // consensus: feature-subtotal-in-gross
    const scaledGross = scaledCommodity + scaledFeatures;

    const surcharges = networkSurcharges(spec, this.#modifiers);
    const discounts = networkDiscounts(duration, this.#modifiers);

    // Adjustments (incl. the 0x04 duration-bucket discount) apply to the SCALED
    // base, so a long commitment scales the base up, then takes its % off.
    let adjustedTotal;
    if (surcharges.length > 0 || discounts.length > 0) {
      const surcharged = applySurchargesDetailed(scaledCommodity, scaledFeatures, surcharges);
      adjustedTotal = applyAdjustments(surcharged.commodity, surcharged.features, discounts, 'subtract');
    } else {
      adjustedTotal = scaledGross;
    }

    // USD floor: minPrice is in microdollars (same unit as all rates).
    // Convert the adjusted total from microdollars to satoshis via oracle.
    const minPriceMicrodollars = rateOrZero(this.#rates, 'minPrice');
    const preFloorMicrodollars = adjustedTotal;
    const adjustedMicrodollars = Math.max(preFloorMicrodollars, minPriceMicrodollars);

    // Convert to satoshis. If no oracle rate, total is 0 sats —
    // the FLUX backstop below will carry.
    const totalSats = this.#fluxUsdPriceE4 != null
      ? convertMicrodollarsToSats(adjustedMicrodollars, this.#fluxUsdPriceE4)
      : 0;

    // FLUX backstop: minPriceFluxSats is the only field in satoshis.
    // Used when the oracle is unavailable.
    const minPriceFluxSats = rateOrZero(this.#rates, 'minPriceFluxSats');
    const total = Math.max(totalSats, minPriceFluxSats);

    return {
      commodity,
      features,
      surcharges,
      discounts,
      grossMicrodollars: gross,
      durationSeconds: duration,
      standardPeriodSeconds,
      scaledCommodityMicrodollars: scaledCommodity,
      scaledFeatureMicrodollars: scaledFeatures,
      scaledGrossMicrodollars: scaledGross,
      preFloorMicrodollars,
      adjustedMicrodollars,
      minPriceMicrodollars,
      total,
      minPriceFluxSats,
      fluxUsdPriceE4: this.#fluxUsdPriceE4,
      ratesHeight: typeof ctx.height === 'number' ? ctx.height : null,
    };
  }

  /**
   * Price an update with proration credit for unused time on the prior
   * registration. Mirrors the legacy update rule:
   *
   *   chargeable = (newScaled - credit) x (1 - updateDiscountBp/10000)
   *   credit     = oldScaled x min(1, remainingSeconds/oldTtl)
   *
   * floored at minPrice and converted to sats once. newScaled is priced here
   * at the current rates (this engine); oldScaled is priced by the caller at
   * the OLD registration height's rates and passed via ctx (the engine holds
   * only current rates). Both are the pre-floor figure (preFloorMicrodollars),
   * matching legacy which never floors the credit component.
   *
   * The credit and update discount are exposed as explicit scalar fields
   * rather than AdjustmentEntrys: their apply order (discount on the net,
   * after the credit) is not expressible in the flat/percent AdjustmentEntry
   * model, so synthetic entries would mislead anyone re-applying them.
   *
   * Returns the FreeUpdateResult as-is when the network's free-update rule
   * (networkAdjustments.js) rules the update free or refuses it, and a free
   * cancellation result when ttl=0. Two updates are never free, because each buys a new term: a renewal (`extend`), and an update to
   * an app whose term has ended (remainingSeconds 0).
   *
   * @param {Object} oldSpec
   * @param {Object} newSpec
   * @param {PricingContext} ctx
   *   In addition to the price() ctx, an update reads:
   *     oldScaledPriceMicrodollars - a v9 old spec priced at prevHeight rates,
   *       scaled to its own ttl (pre-minPrice-floor microdollars); or
   *     oldTermPriceFluxSats - a v1-v8 old spec's term priced in FLUX by the
   *       legacy engine at prevHeight (LegacyPricingEngine.termPrice), valued
   *       at this engine's FLUX/USD rate
   *     remainingSeconds - unused seconds left on the prior term (spec.remainingSeconds)
   *     oldTtl - the prior term's length in seconds (spec.termSeconds)
   *     extend - the event's signed `extend` flag: the owner renews, buying a
   *       new term from this update's block
   *     oldMetered - Map of every quantity the pricer meters for the prior spec
   *       (meteredQuantities of the old breakdown the caller already prices). The
   *       new spec's map is derived here from its own breakdown; the free-update
   *       rule compares them.
   * @returns {Promise<FreeUpdateResult | PriceBreakdown>}
   */
  async priceUpdate(oldSpec, newSpec, ctx) {
    // Price the new spec up front so the free-update check reads the quantities
    // the pricer already metered (with the real encryption flag), rather than
    // re-deriving them from a bare spec. newBreakdown is reused for the
    // proration below, so this stays a single price() call. The old spec's map
    // rides in via ctx.oldMetered, computed by the caller from the old breakdown
    // it already prices for the unused-time credit.
    const newBreakdown = await this.price(newSpec, ctx);
    // A free update keeps the term it supersedes. A renewal asks for a new
    // term, and once the term has ended - no time left, which is also why it
    // earns no credit below - there is nothing to keep: either update buys a
    // new term and is never free.
    if (ctx.extend !== undefined && typeof ctx.extend !== 'boolean') {
      throw new TypeError('PricingEngine: extend must be a boolean');
    }
    const termEnded = wholeSecondsOrZero(ctx.remainingSeconds, 'remainingSeconds') === 0;
    const buysTerm = termEnded || ctx.extend === true;
    const free = buysTerm ? null : networkFreeUpdate(oldSpec, newSpec, {
      ...ctx,
      newMetered: meteredQuantities(newBreakdown),
    });
    if (free && free.free) return free;

    // Cancellation: an explicit ttl=0 update releases resources and costs
    // nothing. Special-cased so it stays free even when a free-update rule
    // (placement/resource match) would otherwise have failed - or when the
    // free allowance is spent: releasing resources is never rate-limited.
    if (ctx.duration === 0) {
      return { free: true, reason: 'cancellation' };
    }

    // Free-shaped but the allowance is spent: the refusal travels as-is. It
    // is deliberately not priced - an unchanged spec's arithmetic collapses
    // to the floor, and the mandatory floor payment would apply it WITH a
    // term restart the owner never asked for.
    if (free && free.refused) return free;

    const newScaled = newBreakdown.preFloorMicrodollars;

    if (ctx.oldScaledPriceMicrodollars != null && ctx.oldTermPriceFluxSats != null) {
      throw new TypeError(
        'PricingEngine: ctx carries the old term\'s price in one unit, oldScaledPriceMicrodollars or oldTermPriceFluxSats, not both',
      );
    }
    const oldTermSats = nonNegativeNumberOrZero(ctx.oldTermPriceFluxSats, 'oldTermPriceFluxSats');
    // A term bought in FLUX is worth, in the update's pricing, what that FLUX
    // is worth at the rate the update is priced at.
    const oldScaled = ctx.oldTermPriceFluxSats != null
      ? convertSatsToMicrodollars(oldTermSats, this.#fluxUsdPriceE4 ?? 0)
      : nonNegativeNumberOrZero(ctx.oldScaledPriceMicrodollars, 'oldScaledPriceMicrodollars');
    const remainingSeconds = wholeSecondsOrZero(ctx.remainingSeconds, 'remainingSeconds');
    const oldTtl = wholeSecondsOrZero(ctx.oldTtl, 'oldTtl');
    const updateDiscountBp = resolveUpdateDiscountBp(ctx, this.#modifiers);

    // Credit = unused fraction of the old subscription, at the old rates.
    // BigInt: oldScaled x remainingSeconds can exceed 2^53.
    let creditMicrodollars = 0;
    if (oldTtl > 0 && remainingSeconds > 0) {
      const cappedRemaining = Math.min(remainingSeconds, oldTtl);
      creditMicrodollars = Number(
        bigDivRound(BigInt(Math.round(oldScaled)) * BigInt(cappedRemaining), BigInt(oldTtl)),
      );
    }

    // Discount applies to the net (new minus credit), matching legacy
    // (appPrice - credit) x 0.9. The net cannot go negative.
    const net = Math.max(0, newScaled - creditMicrodollars);
    const chargeableMicrodollars = Number(
      bigDivRound(BigInt(Math.round(net)) * BigInt(10000 - updateDiscountBp), 10000n),
    );

    const minPriceMicrodollars = rateOrZero(this.#rates, 'minPrice');
    const adjustedMicrodollars = Math.max(chargeableMicrodollars, minPriceMicrodollars);

    const totalSats = this.#fluxUsdPriceE4 != null
      ? convertMicrodollarsToSats(adjustedMicrodollars, this.#fluxUsdPriceE4)
      : 0;
    const minPriceFluxSats = rateOrZero(this.#rates, 'minPriceFluxSats');
    const total = Math.max(totalSats, minPriceFluxSats);

    return {
      ...newBreakdown,
      isUpdate: true,
      newScaledMicrodollars: newScaled,
      oldScaledMicrodollars: oldScaled,
      creditMicrodollars,
      updateDiscountBp,
      remainingSeconds,
      oldTtl,
      chargeableMicrodollars,
      adjustedMicrodollars,
      total,
    };
  }

  /**
   * Build a zero-cost PriceBreakdown for a ttl=0 cancellation. Same shape as
   * price() returns, with the scaled/adjusted amounts at zero and no minPrice
   * floor — a cancellation is free, not floored.
   *
   * @param {CommodityBreakdown} commodity
   * @param {FeatureBreakdown} features
   * @param {number} gross - per-period gross (unscaled), for audit
   * @param {number} standardPeriodSeconds
   * @param {PricingContext} ctx
   * @returns {PriceBreakdown}
   */
  #zeroBreakdown(commodity, features, gross, standardPeriodSeconds, ctx) {
    return {
      commodity,
      features,
      surcharges: [],
      discounts: [],
      grossMicrodollars: gross,
      durationSeconds: 0,
      standardPeriodSeconds,
      scaledCommodityMicrodollars: 0,
      scaledFeatureMicrodollars: 0,
      scaledGrossMicrodollars: 0,
      preFloorMicrodollars: 0,
      adjustedMicrodollars: 0,
      minPriceMicrodollars: rateOrZero(this.#rates, 'minPrice'),
      total: 0,
      minPriceFluxSats: rateOrZero(this.#rates, 'minPriceFluxSats'),
      fluxUsdPriceE4: this.#fluxUsdPriceE4,
      ratesHeight: typeof ctx.height === 'number' ? ctx.height : null,
      isCancellation: true,
    };
  }

  /**
   * Compute the commodity subtotal section of the breakdown.
   * @param {import('./extractPricingInputs.js').PricingInputs} inputs
   * @returns {CommodityBreakdown}
   */
  #computeCommodity(inputs) {
    const cpuRate = rateOrZero(this.#rates, 'cpuRate');
    const memoryRate = rateOrZero(this.#rates, 'memoryRate');
    const storageRate = rateOrZero(this.#rates, 'storageRate');
    const stdPortRate = rateOrZero(this.#rates, 'stdPortRate');
    const premPortRate = rateOrZero(this.#rates, 'premPortRate');
    const staticIpRate = rateOrZero(this.#rates, 'staticIpRate');

    // Pro rata: the rate is per 0.1 core and per 100 MB, the quantity is
    // whole millicores and whole megabytes, and the one division rounds to
    // the microdollar.
    const cpu = {
      units: inputs.cpuUnits,
      rate: cpuRate,
      // consensus: pro-rata-cpu
      subtotal: Number(bigDivRound(BigInt(inputs.cpuMillicores) * BigInt(cpuRate), 100n)),
    };
    const memory = {
      units: inputs.memoryUnits,
      rate: memoryRate,
      // consensus: pro-rata-memory
      subtotal: Number(bigDivRound(BigInt(inputs.memoryMb) * BigInt(memoryRate), 100n)),
    };
    const storage = {
      units: inputs.storageUnits,
      rate: storageRate,
      subtotal: inputs.storageUnits * storageRate,
    };
    const ports = {
      standard: {
        count: inputs.stdPortCount,
        rate: stdPortRate,
        subtotal: inputs.stdPortCount * stdPortRate,
      },
      premium: {
        count: inputs.premPortCount,
        rate: premPortRate,
        subtotal: inputs.premPortCount * premPortRate,
      },
    };
    // Static IP scales with instances: if a 3-instance app has
    // staticIp, it needs 3 IPs.
    const staticIp = {
      present: inputs.staticIp,
      rate: staticIpRate,
      subtotal: inputs.staticIp ? staticIpRate * inputs.instances : 0,
    };

    const subtotal =
      cpu.subtotal +
      memory.subtotal +
      storage.subtotal +
      ports.standard.subtotal +
      ports.premium.subtotal +
      staticIp.subtotal;

    return { cpu, memory, storage, ports, staticIp, subtotal };
  }

  /**
   * Compute the feature breakdown — fully derived from the feature registry.
   * Every entry projects into exactly one normalized leaf under byKey, and the
   * subtotal is their reduce, so a defined fee can never go unsummed. The leaf is
   * one schema for every feature: flat features carry units 0|1, perUnit features
   * the count; subtotal is always units x unitFee.
   *
   * @param {import('./extractPricingInputs.js').PricingInputs} inputs
   * @returns {FeatureBreakdown}
   */
  #computeFeatures(inputs) {
    const fees = this.#fees;
    const byKey = {};
    let subtotal = 0;
    for (const entry of FEATURE_REGISTRY) {
      const unitFee = rateOrZero(fees, entry.feeTagName);
      const units = entry.units(inputs);
      const leafSubtotal = units * unitFee;
      byKey[entry.key] = {
        kind: entry.feeKind,
        group: entry.group,
        applies: units > 0,
        units,
        unitFee,
        subtotal: leafSubtotal,
      };
      subtotal += leafSubtotal;
    }
    return { byKey, subtotal };
  }
}

/**
 * Every quantity the pricer meters for a spec, read off the breakdown it
 * already produced.
 *
 * The free-update rule needs "did anything the network charges for go up".
 * Reading the breakdown answers it with no second copy of what the pricer
 * meters: a quantity added to pricing is covered the day it is added, and a
 * per-unit feature compares by count (one domain to fifty is an increase).
 *
 * Rates are not consulted: a quantity whose rate is zero is still metered, and
 * rates are governance data that change without a release.
 *
 * @param {PriceBreakdown} breakdown - a full price() result
 * @returns {Map<string, number>} quantity name -> amount
 */
export function meteredQuantities(breakdown) {
  if (breakdown == null || typeof breakdown !== 'object'
    || breakdown.commodity == null || breakdown.features == null) {
    throw new TypeError('meteredQuantities: breakdown must be a PriceBreakdown');
  }
  const { commodity, features } = breakdown;
  const out = new Map([
    ['cpu', commodity.cpu.units],
    ['memory', commodity.memory.units],
    ['storage', commodity.storage.units],
    ['standardPorts', commodity.ports.standard.count],
    ['premiumPorts', commodity.ports.premium.count],
    // A boolean the pricer multiplies by the instance count. Instances are
    // already required to match exactly, so its own 0 -> 1 is the whole change.
    ['staticIp', commodity.staticIp.present ? 1 : 0],
  ]);
  for (const [key, leaf] of Object.entries(features.byKey)) {
    // units subsumes `applies` — a feature the old spec did not use is 0 here,
    // so a newly added feature is an increase like any other.
    out.set(`feature:${key}`, leaf.units);
  }
  return out;
}

/**
 * The set of feature keys a priced spec actually uses, read off a
 * FeatureBreakdown's per-feature `applies` flags.
 *
 * This is the single way to recover "which features does this spec use" from a
 * price result. Consumers (e.g. the free-update rule) reuse the breakdown the
 * pricer already computed instead of re-deriving the feature set from a bare
 * spec, which would lose the encryption context.
 *
 * @param {FeatureBreakdown} features - the `features` field of a PriceBreakdown
 * @returns {Set<string>}
 */
export function usedFeatureKeys(features) {
  if (features == null || typeof features !== 'object' || features.byKey == null) {
    throw new TypeError('usedFeatureKeys: features must be a FeatureBreakdown with a byKey map');
  }
  const used = new Set();
  for (const [key, leaf] of Object.entries(features.byKey)) {
    if (leaf && leaf.applies) used.add(key);
  }
  return used;
}

/**
 * Safely pull a rate from a rate map, defaulting missing entries to 0.
 * Rejects non-number values loudly so a corrupt fork history surfaces
 * immediately instead of silently contaminating subtotals.
 *
 * @param {Object<string, number>} map
 * @param {string} key
 * @returns {number}
 */
function rateOrZero(map, key) {
  if (!(key in map)) return 0;
  const value = map[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(
      `PricingEngine: rate/fee "${key}" must be a finite number, got ${value}`,
    );
  }
  if (value < 0) {
    throw new TypeError(
      `PricingEngine: rate/fee "${key}" must be non-negative, got ${value}`,
    );
  }
  if (!Number.isInteger(value)) {
    throw new TypeError(
      `PricingEngine: rate/fee "${key}" must be a whole microdollar, got ${value}`,
    );
  }
  return value;
}

/**
 * The time basis the rates are quoted per, from a resolved rate map.
 *
 * Absent means "use the launch default" rather than "free": a sparse price message
 * need not carry tag 9, and the rates it does carry are the legacy per-month ones.
 *
 * Present means the foundation chose the basis, and the basis is a divisor — so it
 * must be a whole number of seconds, at least one. The wire refuses anything else
 * at either door, so a map carrying one came from a caller, and it gets the class
 * every other bad rate map gets.
 *
 * @param {Object<string, number>} map
 * @returns {number}
 */
function standardPeriodOrDefault(map) {
  const key = 'standardPeriodSeconds';
  if (!(key in map)) return DEFAULT_STANDARD_PERIOD_SECONDS;
  const value = rateOrZero(map, key);
  if (!Number.isInteger(value) || value < MIN_STANDARD_PERIOD_SECONDS) {
    throw new TypeError(
      `PricingEngine: ${key} must be a whole number of seconds, at least `
      + `${MIN_STANDARD_PERIOD_SECONDS} — it is the period every price is scaled by, `
      + `got ${value}`,
    );
  }
  return value;
}

/**
 * Integer division with round-half-up, matching the engine's Math.round
 * convention at the other stage boundaries. Operands are non-negative
 * BigInts; the +denominator/2 bias rounds halves up. Determinism comes from
 * exact integer arithmetic — no floating point.
 *
 * @param {bigint} numerator
 * @param {bigint} denominator - must be > 0
 * @returns {bigint}
 */
function bigDivRound(numerator, denominator) {
  // consensus: big-div-round-half-up
  return (numerator + denominator / 2n) / denominator;
}

/**
 * Scale a per-period microdollar amount by duration/standardPeriodSeconds.
 * The numerator (amount x duration) can exceed 2^53 for large specs, so the
 * multiply happens in BigInt; the quotient is back in safe Number range.
 *
 * @param {number} amountMicrodollars - integer per-period microdollars
 * @param {number} durationSeconds - ttl, > 0 (ttl=0 is handled upstream)
 * @param {number} standardPeriodSeconds - the period the rates are quoted per
 * @returns {number} scaled microdollars (integer)
 */
function scaleToDuration(amountMicrodollars, durationSeconds, standardPeriodSeconds) {
  const scaled = bigDivRound(
    BigInt(Math.round(amountMicrodollars)) * BigInt(durationSeconds),
    BigInt(standardPeriodSeconds),
  );
  return Number(scaled);
}

/**
 * Coerce an optional non-negative numeric ctx field to a number, defaulting
 * absent/null to 0. Rejects negatives and non-finite values loudly.
 *
 * @param {number | null | undefined} value
 * @param {string} name - field name for error messages
 * @returns {number}
 */
function nonNegativeNumberOrZero(value, name) {
  if (value == null) return 0;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new TypeError(
      `PricingEngine: ctx.${name} must be a non-negative finite number, got ${value}`,
    );
  }
  return value;
}

/**
 * Coerce an optional count of seconds from the pricing context, defaulting
 * absent/null to 0. Whole, non-negative, finite.
 *
 * Whole because these reach the BigInt arithmetic unrounded. A price carries a
 * fraction and is rounded on the way in; a count of seconds cannot, so one that
 * does is a caller's mistake and is refused here, naming the field.
 *
 * @param {number | null | undefined} value
 * @param {string} name - field name for error messages
 * @returns {number}
 */
function wholeSecondsOrZero(value, name) {
  if (value == null) return 0;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new TypeError(
      `PricingEngine: ctx.${name} must be a non-negative whole number of seconds, got ${value}`,
    );
  }
  return value;
}

/**
 * The update discount (basis points) in force: modifiers.updateDiscountBp,
 * 0 when no message has set it. Must be an integer in 0-10000. A caller that
 * passes it in ctx is refused: the value is the network's, not the caller's.
 *
 * @param {PricingContext} ctx
 * @param {Object<string, number>} modifiers - the price-modifier values in force
 * @returns {number} basis points (1000 = 10%)
 */
function resolveUpdateDiscountBp(ctx, modifiers) {
  if (ctx.updateDiscountBp !== undefined) {
    throw new TypeError('PricingEngine: the update discount is a price modifier, read from modifiers.updateDiscountBp, not ctx');
  }
  // consensus: update-discount-from-modifiers
  const bp = modifiers.updateDiscountBp;
  if (bp == null) return 0;
  if (!Number.isInteger(bp) || bp < 0 || bp > 10000) {
    throw new TypeError(
      `PricingEngine: modifiers.updateDiscountBp must be an integer in 0-10000, got ${bp}`,
    );
  }
  return bp;
}

/**
 * Apply surcharges and return the adjusted commodity/feature subtotals
 * so discounts can be applied to them.
 *
 * @param {number} commoditySubtotal
 * @param {number} featureSubtotal
 * @param {import('./AdjustmentEntry.js').AdjustmentEntry[]} surcharges
 * @returns {{commodity: number, features: number}}
 */
function applySurchargesDetailed(commoditySubtotal, featureSubtotal, surcharges) {
  let c = commoditySubtotal;
  let f = featureSubtotal;
  for (const s of surcharges) {
    const next = applyEntry(c, f, s, 'add');
    c = next.c;
    f = next.f;
  }
  return { commodity: c, features: f };
}

/**
 * @typedef {Object} CommodityBreakdown
 * @property {{units: number, rate: number, subtotal: number}} cpu
 * @property {{units: number, rate: number, subtotal: number}} memory
 * @property {{units: number, rate: number, subtotal: number}} storage
 * @property {Object} ports
 * @property {{present: boolean, rate: number, subtotal: number}} staticIp
 * @property {number} subtotal
 */

/**
 * @typedef {Object} FeatureLeaf
 * @property {'flat'|'perUnit'} kind - pricing nature: flat fee vs count x rate
 * @property {string} group - billing/display bucket (loadBalancing, placement, …)
 * @property {boolean} applies - whether the feature is in use (units > 0)
 * @property {number} units - pricing quantity: flat -> 0|1, perUnit -> the count
 * @property {number} unitFee - on-chain fee per unit (USD microdollars)
 * @property {number} subtotal - units x unitFee
 */

/**
 * @typedef {Object} FeatureBreakdown
 * @property {Object<string, FeatureLeaf>} byKey - one normalized leaf per feature,
 *   keyed by registry feature key; projected one-to-one from FEATURE_REGISTRY.
 * @property {number} subtotal - sum of every leaf subtotal (per-period microdollars)
 */

/**
 * @typedef {Object} PriceBreakdown
 * @property {CommodityBreakdown} commodity
 * @property {FeatureBreakdown} features
 * @property {import('./AdjustmentEntry.js').AdjustmentEntry[]} surcharges
 * @property {import('./AdjustmentEntry.js').AdjustmentEntry[]} discounts
 * @property {number} grossMicrodollars
 *   commodity.subtotal + features.subtotal, per-period and pre-scaling/
 *   adjustments (USD × 10^6). Line-item breakdowns are also per-period.
 * @property {number} durationSeconds
 *   The ttl the spec was priced for (ctx.duration). 0 for a cancellation.
 * @property {number} standardPeriodSeconds
 *   The period the commodity/feature rates are quoted per (PriceMessage tag 9,
 *   or the launch default). The scale factor is durationSeconds/this.
 * @property {number} scaledCommodityMicrodollars
 *   commodity.subtotal scaled by durationSeconds/standardPeriodSeconds.
 * @property {number} scaledFeatureMicrodollars
 *   features.subtotal scaled by durationSeconds/standardPeriodSeconds.
 * @property {number} scaledGrossMicrodollars
 *   scaledCommodity + scaledFeature — the duration-scaled base the adjustment
 *   stages operate on.
 * @property {number} preFloorMicrodollars
 *   Total after surcharges and discounts, before the USD floor (microdollars).
 * @property {number} adjustedMicrodollars
 *   After surcharges, discounts, and USD floor (microdollars). This is the amount converted to satoshis via the oracle rate.
 * @property {number} minPriceMicrodollars
 *   USD-denominated floor from PriceMessage tag 7 (microdollars).
 * @property {number} total
 *   Final price in FLUX satoshis after oracle conversion and backstop.
 * @property {number} minPriceFluxSats
 *   FLUX-denominated backstop from PriceMessage tag 8 (satoshis).
 *   Applied when the oracle is unavailable or converts to too few sats.
 * @property {number | null} fluxUsdPriceE4
 *   The FLUX/USD E4-scaled rate used for conversion, or null if no
 *   rate was available. Echoed back for audit/UI transparency.
 * @property {number | null} ratesHeight
 *   Block height at which the rates were intended to apply
 *   (from ctx.height), or null if not specified.
 */
