/**
 * Unified adjustment entry shape for surcharges and discounts.
 *
 * The network's surcharges and discounts (networkAdjustments.js) are
 * arrays of AdjustmentEntry values. The PricingEngine applies surcharges
 * first (additive to gross), then discounts (subtractive from the
 * surcharged total).
 *
 * Three entry types cover all practical pricing adjustments:
 *
 *   - basisPoints: scales the target subtotal by value/10000 (500 = 5%)
 *   - flat:        adds or subtracts a fixed microdollar amount
 *   - perUnit:     adds or subtracts value × units microdollars
 *
 * @typedef {Object} AdjustmentEntry
 * @property {string} name
 *   Stable identifier, e.g. "duration-180d", "instance-tier-2".
 * @property {'basisPoints' | 'flat' | 'perUnit'} type
 * @property {number} value
 *   Meaning depends on type: basis points (0-10000) for basisPoints,
 *   microdollar amount for flat, microdollar rate per unit for perUnit.
 *   The engine applies every entry to a microdollar subtotal and converts
 *   the total to satoshis afterwards.
 * @property {number} [units]
 *   Required when type is perUnit. Count of units to multiply by
 *   (e.g., instances above a threshold).
 * @property {'commodity' | 'features' | 'total'} target
 *   Which subtotal the adjustment applies to.
 * @property {string} reason
 *   Human-readable explanation shown in UI breakdowns.
 */

const VALID_TARGETS = new Set(['commodity', 'features', 'total']);
const VALID_TYPES = new Set(['basisPoints', 'flat', 'perUnit']);

// A discount caps at 100% (10000 bp) — past it the price would go negative. A
// surcharge is a markup with no natural 100% ceiling, so it gets a generous
// sanity bound (catch publishing typos) rather than a hard cap.
// PriceModifierMessage imports both to bound the matching on-chain fields at the
// same values, so the wire format and the pricing model can't disagree.
export const MAX_DISCOUNT_BASIS_POINTS = 10000;
export const MAX_SURCHARGE_BASIS_POINTS = 100000;

/**
 * Validate a single AdjustmentEntry. Throws TypeError on bad shape.
 *
 * @param {AdjustmentEntry} entry
 * @param {string} direction - "surcharge" or "discount", for error messages
 */
export function validateAdjustmentEntry(entry, direction) {
  if (!entry || typeof entry !== 'object') {
    throw new TypeError(`${direction}: entry must be an object`);
  }
  if (!VALID_TYPES.has(entry.type)) {
    throw new TypeError(
      `${direction} "${entry.name}": unknown type "${entry.type}"`,
    );
  }
  if (!Number.isFinite(entry.value) || entry.value < 0) {
    throw new TypeError(
      `${direction} "${entry.name}": value must be a non-negative finite number, got ${entry.value}`,
    );
  }
  if (entry.type === 'basisPoints') {
    const maxBp = direction === 'surcharge' ? MAX_SURCHARGE_BASIS_POINTS : MAX_DISCOUNT_BASIS_POINTS;
    if (entry.value > maxBp) {
      throw new TypeError(
        `${direction} "${entry.name}": basisPoints value must be 0-${maxBp}, got ${entry.value}`,
      );
    }
  }
  if (entry.type === 'perUnit') {
    if (!Number.isFinite(entry.units) || entry.units < 0) {
      throw new TypeError(
        `${direction} "${entry.name}": perUnit entry requires non-negative finite units, got ${entry.units}`,
      );
    }
  }
  if (!VALID_TARGETS.has(entry.target)) {
    throw new Error(
      `${direction} "${entry.name}": unknown target "${entry.target}"`,
    );
  }
}

/**
 * Compute the microdollar amount a single adjustment entry produces
 * against a given subtotal.
 *
 * @param {AdjustmentEntry} entry
 * @param {number} subtotal - the target subtotal to adjust against
 * @returns {number} positive microdollar amount (caller decides sign)
 */
export function computeAdjustmentAmount(entry, subtotal) {
  switch (entry.type) {
    case 'basisPoints':
      return subtotal * entry.value / 10000;
    case 'flat':
      return entry.value;
    case 'perUnit':
      return entry.value * entry.units;
    default:
      throw new Error(`Unknown adjustment type: ${entry.type}`);
  }
}

/**
 * Apply ONE adjustment entry to the (commodity, feature) subtotals and return
 * the new pair. This is the single per-entry rule both pipeline stages share —
 * surcharges (`add`) and discounts (`subtract`) — so the two can never diverge:
 *   - commodity / features : add or subtract the amount to that subtotal
 *   - total                : distribute the amount across both subtotals in
 *                            proportion to their current share (a whole-price
 *                            adjustment then touches both the same way a
 *                            per-subtotal one would). Degenerate 0+0 -> commodity.
 *
 * @param {number} c - commodity subtotal
 * @param {number} f - feature subtotal
 * @param {AdjustmentEntry} entry
 * @param {'add' | 'subtract'} direction
 * @returns {{ c: number, f: number }}
 */
export function applyEntry(c, f, entry, direction) {
  validateAdjustmentEntry(entry, direction === 'add' ? 'surcharge' : 'discount');
  const sign = direction === 'add' ? 1 : -1;
  const amount = sign * computeAdjustmentAmount(entry, resolveSubtotal(entry.target, c, f));

  if (entry.target === 'commodity') {
    return { c: c + amount, f };
  }
  if (entry.target === 'features') {
    return { c, f: f + amount };
  }
  const total = c + f;
  if (total <= 0) {
    return { c: c + amount, f };
  }
  return { c: c + amount * (c / total), f: f + amount * (f / total) };
}

/**
 * Apply a list of adjustment entries to commodity and feature subtotals,
 * returning the rounded adjusted total. Surcharges add, discounts subtract;
 * entries apply in list order, each through the shared per-entry rule.
 *
 * @param {number} commoditySubtotal
 * @param {number} featureSubtotal
 * @param {AdjustmentEntry[]} entries
 * @param {'add' | 'subtract'} direction
 * @returns {number} the adjusted total
 */
export function applyAdjustments(commoditySubtotal, featureSubtotal, entries, direction) {
  let c = commoditySubtotal;
  let f = featureSubtotal;
  for (const entry of entries) {
    const next = applyEntry(c, f, entry, direction);
    c = next.c;
    f = next.f;
  }
  return Math.round(c + f);
}

function resolveSubtotal(target, commodity, features) {
  if (target === 'commodity') return commodity;
  if (target === 'features') return features;
  return commodity + features;
}
