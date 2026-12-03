/**
 * Cross-update invariants for app specs.
 *
 * Some fields are fixed at an app's first registration and must never change
 * on a subsequent update or extend, and an update's components must continue
 * the version it updates as their `renamedFrom` says. These are *two-spec*
 * invariants — they compare an incoming spec against the app's previous
 * on-chain spec — so they cannot live in the stateless single-spec validators
 * (`FluxAppSpecV9.validateSemantics` / `documentValidator`), which only ever
 * see one document.
 *
 * FluxOS owns retrieval of the previous spec (it has the chain/DB); this
 * module is the home for the *rules* it enforces, kept in the spec library so
 * they are unit-testable and reused identically by FluxOS, the frontend, and
 * jetpack instead of being reimplemented in each.
 *
 * Contract: the caller must pass comparable cleartext specs. For enterprise
 * (encrypted) apps, decrypt both at the perimeter first (FluxOS `resolveSpec`)
 * before calling — an encrypted wrapper hides the fields these rules read.
 */

import { CODES, ValidationError, componentContinuations } from '@runonflux/flux-spec';

/** @typedef {import('@runonflux/flux-spec').FluxAppSpecBase} FluxAppSpecBase */
/** @typedef {import('@runonflux/flux-spec').ErrorEntryInput} ErrorEntryInput */

/**
 * Reads `referral` from any spec shape — a v9 class instance (getter), a
 * plain canonical object, or a legacy v1-v8 spec that has no referral field
 * at all. Absent → null (legacy specs predate the referral field).
 *
 * @param {?FluxAppSpecBase} spec
 * @returns {string|null}
 */
function readReferral(spec) {
  const value = spec == null ? undefined : /** @type {{referral?: ?string}} */ (spec).referral;
  return value === undefined ? null : value;
}

/**
 * Throws if an update violates any registration-locked invariant.
 *
 * Call only on the update/extend path — i.e. when a previous spec exists.
 * First registration (no previous spec) is unconstrained and must not call
 * this.
 *
 * @param {FluxAppSpecBase} priorSpec - the app's previous (currently-confirmed) spec
 * @param {FluxAppSpecBase} newSpec - the incoming update spec
 * @throws {ValidationError} if an immutable field changed, or a component's
 *   `renamedFrom` continues no single component of the prior spec
 */
export function assertUpdateInvariants(priorSpec, newSpec) {
  /** @type {ErrorEntryInput[]} */
  const errors = [];

  // referral is set at first registration only — it cannot be added, changed,
  // or removed on an update/extend. Anti-gaming: an owner must not be able to
  // swap referrers, or strip attribution, after the app is established.
  const priorReferral = readReferral(priorSpec);
  const newReferral = readReferral(newSpec);
  if (priorReferral !== newReferral) {
    errors.push({
      path: ['referral'],
      code: CODES.REFERRAL_IMMUTABLE,
      message: 'referral cannot be changed after registration',
      // Both ends, because "it changed" is not actionable on its own — the
      // caller has to be able to show the owner what it changed FROM.
      meta: { from: priorReferral, to: newReferral },
      value: newReferral,
    });
  }

  // Each component naming `renamedFrom` must continue exactly one component of
  // the version it updates; nodes key the update's components by that rule,
  // and refuse to install a version it refuses.
  try {
    componentContinuations(newSpec, priorSpec.componentNames());
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error;
    errors.push(...error.errors);
  }

  if (errors.length > 0) {
    throw new ValidationError(errors);
  }
}
