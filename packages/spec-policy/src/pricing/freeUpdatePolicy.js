import { APP_EVENT_TYPE, LEGACY_APP_EVENT_TYPE, Placement } from '@runonflux/flux-spec';

/**
 * Free-update policy check for v9 specs.
 *
 * Given an old and new spec plus a history of recent update events,
 * decides whether the proposed update qualifies as free (no FLUX
 * charge to the owner). All conditions must pass for the update to
 * be free:
 *
 *   1. The term must not grow (a longer term is more time on the
 *      network). A shorter or equal term is free.
 *   2. Instance count must not change.
 *   3. Placement must be equal between old and new, compared whole.
 *   4. No metered quantity increases: resource totals, ports, and every
 *      feature, read off the price breakdowns the caller supplies. Even
 *      a quantity with a zero fee today counts, so an owner cannot add a
 *      currently-free thing during a free update and keep it when its fee
 *      turns on.
 *   5. Rate limiting: max 5 updates in 24h, 8 in 48h, 10 in 120h.
 *
 * Every input is one a sealed spec states in the clear — the term, instances,
 * placement, and the resource and feature summaries the breakdowns are built
 * from — so a sealed update and a readable one are graded by the same rule,
 * on every node, without the contents.
 */

/** @import { FreeUpdateCheckResult } from './types.js' */

/**
 * Check whether a v9 spec update qualifies as free.
 *
 * @param {Object} opts
 * @param {import('./types.js').PriceableSpec} opts.oldSpec - currently registered v9 spec, CONSTRUCTED — a
 *   FluxAppSpecV9, or an OpenedSpec delegating to one. Not a
 *   serialized document: rule 3 compares Placement objects, and a serialized
 *   spec has no `placement` at all (it is a defaulted field that materialises
 *   only on the instance).
 * @param {import('./types.js').PriceableSpec} opts.newSpec - proposed v9 spec, same shape as oldSpec
 * @param {number} opts.oldTermSeconds - the prior term's length, as the old spec answers it
 *   (`termSeconds`)
 * @param {number} opts.newTermSeconds - the proposed term's length, as the new spec answers it
 * @param {Map<string, number>|undefined} opts.oldMetered - every quantity the pricer
 *   meters for the prior spec (meteredQuantities of its price breakdown).
 *   Supplied by the caller so the encryption flag is honoured — the rule never
 *   re-derives it from the spec.
 * @param {Map<string, number>|undefined} opts.newMetered - the same for the proposed spec.
 * @param {import('./types.js').AppEvent[]} opts.recentEvents
 *   The app's events confirmed before the update being checked. The rate
 *   limit counts the update events among them (`fluxappupdate` or
 *   `zelappupdate`); registration events do not consume the allowance.
 *   The update being checked must not be in the list: it would count
 *   against itself.
 * @param {number|undefined} opts.asOf - the confirming block's time in milliseconds.
 *   The rate-limit windows end here, so every node asks the same question
 *   about the same message; a node's own clock would give each node its own
 *   window, and a node replaying the chain later would see an empty one.
 * @returns {FreeUpdateCheckResult}
 */
export function checkFreeUpdate({
  oldSpec, newSpec, oldTermSeconds, newTermSeconds, oldMetered, newMetered, recentEvents, asOf,
}) {
  if (oldSpec == null || typeof oldSpec !== 'object') {
    throw new TypeError('checkFreeUpdate: oldSpec must be a canonical v9 spec object');
  }
  if (newSpec == null || typeof newSpec !== 'object') {
    throw new TypeError('checkFreeUpdate: newSpec must be a canonical v9 spec object');
  }
  // Rule 0: the version must not change. An update to a new version is a new
  // kind of spec, priced whole against the unused share of the old term; what
  // the rules below compare, metered quantities included, exists only between
  // two specs of one version.
  if (oldSpec.version !== newSpec.version) {
    return { free: false, reason: `version changed (${oldSpec.version} to ${newSpec.version})` };
  }

  if (!(oldMetered instanceof Map) || !(newMetered instanceof Map)) {
    throw new TypeError('checkFreeUpdate: oldMetered and newMetered must be Maps from meteredQuantities');
  }
  if (!Array.isArray(recentEvents)) {
    throw new TypeError('checkFreeUpdate: recentEvents must be an array');
  }
  if (typeof asOf !== 'number' || !Number.isFinite(asOf)) {
    throw new TypeError('checkFreeUpdate: asOf must be a finite number of milliseconds');
  }
  for (const [name, value] of [['oldTermSeconds', oldTermSeconds], ['newTermSeconds', newTermSeconds]]) {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      throw new TypeError(`checkFreeUpdate: ${name} must be a non-negative whole number of seconds, got ${value}`);
    }
  }
  // Refused here rather than in rule 3, where the two shapes fail differently
  // and one of them fails quietly. A serialized spec has no `placement`, so it
  // throws a bare "cannot read properties of undefined" from the middle of the
  // rules; a mix of one constructed and one serialized does not throw at all —
  // Placement.equals answers false for a non-Placement, so the update is
  // reported as changing its placement and BILLED, for a change nobody made.
  //
  // `instanceof` is the right check and not a weak one: brandClass gives
  // Placement a Symbol.hasInstance that tests a shared symbol, so this holds
  // across two copies of the package in one tree. It is scoped by major on
  // purpose — two majors are two wire contracts and must not claim each other's
  // objects, which is why this does not use the duck-typed recognizer the error
  // classes carry.
  if (!(oldSpec.placement instanceof Placement) || !(newSpec.placement instanceof Placement)) {
    throw new TypeError(
      'checkFreeUpdate: oldSpec and newSpec must be constructed specs — placement must be a '
      + 'Placement. A serialized spec has no placement; pass FluxAppSpecV9 or '
      + 'OpenedSpec instances.',
    );
  }

  // Rule 1: the term must not grow — a longer subscription is more time on
  // the network, and time is what an owner pays for.
  //
  // This compares two DURATIONS, which is only half the guard: resubmitting an
  // unchanged spec asks for the same duration while restarting the clock, and
  // that is an extension too. The other half is the caller's, and it is
  // structural rather than a rule here — a free update keeps the app's existing
  // term start, so it cannot move the expiry whatever its term says.
  if (newTermSeconds > oldTermSeconds) {
    return { free: false, reason: 'TTL increased' };
  }

  // Rule 2: instances must match.
  if (newSpec.instances !== oldSpec.instances) {
    return { free: false, reason: 'instances changed' };
  }

  // Rule 3: placement must match, compared whole.
  if (!oldSpec.placement.equals(newSpec.placement)) {
    return { free: false, reason: 'placement changed' };
  }

  // Rule 4: nothing the pricer meters went up, asked of the breakdown the
  // pricer produced so a quantity added to pricing is covered the day it is
  // added. Rates are not consulted: an owner must not add a currently-free
  // thing during a free update and keep it when its fee turns on.
  for (const [quantity, newAmount] of newMetered) {
    const oldAmount = oldMetered.get(quantity) ?? 0;
    if (newAmount > oldAmount) {
      return { free: false, reason: `${quantity} increased` };
    }
  }

  // Rule 5: rate limiting. A rate rejection is a DISTINGUISHED outcome:
  // every spec rule above passed, so the update is free-shaped — it buys
  // nothing — and only the allowance is spent. It carries refused: true so
  // the consumer REFUSES it rather than pricing it; priced, an unchanged
  // spec's cost collapses to the floor and the mandatory floor payment
  // would apply it WITH a term restart the owner never asked for. Money
  // alone must not convert an update that asks for nothing into a purchase.
  const rate = checkRateLimit(recentEvents, asOf);
  if (!rate.ok) {
    return { free: false, refused: true, reason: rate.reason };
  }

  // All rules passed. No proration math, because nothing is being charged and
  // the app keeps the term it already had.
  return {
    free: true,
    reason: 'free update',
  };
}

/**
 * Rate-limit check over recent update events. Returns ok=true if
 * under all limits. Only counts events with type 'fluxappupdate'
 * or 'zelappupdate' — registration events do not consume the
 * update budget.
 *
 * Limits:
 *   - Max 5 updates in the last 24 hours
 *   - Max 8 updates in the last 48 hours
 *   - Max 10 updates in the last 120 hours (5 days)
 *
 * @param {import('./types.js').AppEvent[]} recentEvents
 * @param {number} asOf - milliseconds
 * @returns {{ok: true} | {ok: false, reason: string}}
 */
function checkRateLimit(recentEvents, asOf) {
  // Only what the chain had accepted by the confirming block counts. An event
  // stamped after it is outside every window, so a node that re-reads the
  // chain with later messages already stored answers as it did the first time.
  const updates = recentEvents.filter(
    (e) => e && (e.type === APP_EVENT_TYPE.UPDATE || e.type === LEGACY_APP_EVENT_TYPE.UPDATE) && e.timestamp <= asOf,
  );

  const MS_PER_HOUR = 3600000;

  const in24h = updates.filter((e) => e.timestamp > asOf - 24 * MS_PER_HOUR).length;
  if (in24h >= 5) {
    return { ok: false, reason: `rate limit: ${in24h} updates in 24h (max 5)` };
  }

  const in48h = updates.filter((e) => e.timestamp > asOf - 48 * MS_PER_HOUR).length;
  if (in48h >= 8) {
    return { ok: false, reason: `rate limit: ${in48h} updates in 48h (max 8)` };
  }

  const in120h = updates.filter((e) => e.timestamp > asOf - 120 * MS_PER_HOUR).length;
  if (in120h >= 10) {
    return { ok: false, reason: `rate limit: ${in120h} updates in 120h (max 10)` };
  }

  return { ok: true };
}
