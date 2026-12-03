import { UpdatePolicy } from '@runonflux/flux-spec';
import { recoverSigners } from '../signature/verify.js';

/** @typedef {import('./types.js').SignatureVerifier} SignatureVerifier */
/** @typedef {import('./types.js').SignatureVerdict} SignatureVerdict */
/** @typedef {import('./types.js').PriorState} PriorState */
/** @typedef {import('./types.js').AppEventMessage} AppEventMessage */

/**
 * Who may sign an app event, and whether it was signed by one of them.
 *
 * A registration is self-signed: nothing precedes it, so the owner its spec
 * names is the authority. An update is signed by the owner the app already has,
 * which the caller supplies as `previousState.owner`. The owner named in an
 * update is where ownership is going, never the authority for the change:
 * honouring it would let anyone take over any app by naming themselves and
 * signing. A transfer is the outgoing owner signing a spec that names the
 * incoming one.
 *
 * The caller supplies what only chain state can answer, as signer lists:
 *   - `updateSigners` may also sign an update (support keys, a named race);
 *   - `renewalSigners` may sign an update only when it renews the app without
 *     changing its content (UpdatePolicy.extensionSignerPermitted);
 *   - `extraSigners` may sign any event.
 *
 * The signature verifier is the caller's too, so the caller chooses whether a
 * legacy spelling of a signature is accepted.
 *
 * @param {AppEventMessage} event - SignedAppEvent, ConfirmedAppEvent, SignedAppEventLegacy or ConfirmedAppEventLegacy
 * @param {Object} opts
 * @param {SignatureVerifier} opts.verifyFn
 * @param {?PriorState} [opts.previousState] - the app as it stands; required for an update
 * @param {string[]} [opts.extraSigners]
 * @param {string[]} [opts.updateSigners]
 * @param {string[]} [opts.renewalSigners]
 * @returns {Promise<SignatureVerdict & {authority: string[]}>} `authority`
 *   lists every signer the event was checked against
 * @throws {Error} for an update when previousState names no owner — without
 *   the owner on record there is no authority to check against
 */
export async function authorizeAppEvent(event, {
  verifyFn, previousState = null, extraSigners = [], updateSigners = [], renewalSigners = [],
}) {
  const signers = [...extraSigners];
  if (event.isUpdate) {
    if (!previousState || !previousState.owner) {
      throw new Error(
        `Flux App ${event.spec.name} update cannot be authorized: no registration to update`,
      );
    }
    signers.push(previousState.owner, ...updateSigners);
  } else {
    signers.push(event.spec.owner);
  }

  const result = await event.verifySignature(verifyFn, signers);
  if (result.valid) return { ...result, authority: signers };

  if (event.isUpdate && renewalSigners.length > 0) {
    const verdict = await event.assessRenewal(previousState);
    if (UpdatePolicy.extensionSignerPermitted(verdict)) {
      const renewal = await event.verifySignature(verifyFn, renewalSigners);
      return { ...renewal, authority: [...signers, ...renewalSigners] };
    }
  }

  return { valid: false, signer: null, authority: signers };
}

/**
 * Every address an app event's signature recovers to, over each of its signed
 * forms. Pass them to `verifierFromRecovered` for a `verifyFn` that authorizes
 * without further curve arithmetic.
 *
 * A message the chain carries is judged on who signed it, not on how its
 * signature is spelled: pass `allowLegacyEncoding` for one (see
 * `verifySignature`).
 *
 * @param {AppEventMessage} event - SignedAppEvent, ConfirmedAppEvent, SignedAppEventLegacy or ConfirmedAppEventLegacy
 * @param {{allowLegacyEncoding?: boolean, curve?: import('../signature/verify.js').RecoveryCurve}} [options]
 * @returns {Promise<string[]>}
 */
export async function recoverEventSigners(event, options = {}) {
  /** @type {Set<string>} */
  const found = new Set();
  for (const payload of event.signaturePayloads()) {
    for (const address of await recoverSigners(payload, event.signature, options)) found.add(address);
  }
  return [...found];
}
