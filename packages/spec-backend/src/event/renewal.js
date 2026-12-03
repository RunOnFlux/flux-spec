import { RenewalVerdict } from '@runonflux/flux-spec';

/** @typedef {import('./types.js').RenewalVerdictName} RenewalVerdictName */

/**
 * Renewal assessment for v9 (envelope version 2) events — shared by
 * SignedAppEvent and ConfirmedAppEvent.
 *
 * The explicit `extend` flag is the renewal intent and the contentHash is the
 * cleartext-canonical content identity (stable across re-encryption), so no
 * decryption is needed and the check works identically on every node. A v9
 * event is therefore never UNVERIFIABLE.
 *
 * @param {boolean} extend - the event's extend flag
 * @param {string} contentHash - the event's contentHash
 * @param {?string} [priorContentHash] - contentHash of the prior confirmed spec, if there is one
 * @returns {RenewalVerdictName}
 */
export function assessV2Renewal(extend, contentHash, priorContentHash) {
  if (extend === true && priorContentHash && contentHash === priorContentHash) {
    return RenewalVerdict.UNCHANGED;
  }
  return RenewalVerdict.CHANGED;
}
