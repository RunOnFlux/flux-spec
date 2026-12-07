import { UpdatePolicy, appUpdateSigners, appRenewalSigners } from '@runonflux/flux-spec';
import { recoverSigners } from '../signature/verify.js';

/** @import { SignatureVerifier } from './types.js' */
/** @import { SignatureVerdict } from './types.js' */
/** @import { PriorState } from './types.js' */
/** @import { AppEventMessage } from './types.js' */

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
 * Beside the owner, at the height the event is judged at:
 *   - the support addresses may sign an update when the update's version lets
 *     them (`appUpdateSigners`);
 *   - the renewal addresses may sign an update only when it renews the app
 *     without changing its content (`appRenewalSigners`,
 *     UpdatePolicy.extensionSignerPermitted);
 *   - `extraSigners`, the caller's, may sign any event.
 *
 * The signature verifier is the caller's too, so the caller chooses whether a
 * legacy spelling of a signature is accepted.
 *
 * @param {AppEventMessage} event - SignedAppEvent, ConfirmedAppEvent, SignedAppEventLegacy or ConfirmedAppEventLegacy
 * @param {Object} opts
 * @param {SignatureVerifier} opts.verifyFn
 * @param {?PriorState} [opts.previousState] - the app as it stands; required for an update
 * @param {number} [opts.height] - the height the event is judged at; required for an update
 * @param {string[]} [opts.extraSigners]
 * @returns {Promise<SignatureVerdict & {authority: string[]}>} `authority`
 *   lists every signer the event was checked against
 * @throws {Error} for an update when previousState names no owner — without
 *   the owner on record there is no authority to check against — or no height
 */
export async function authorizeAppEvent(event, {
  verifyFn, previousState = null, height, extraSigners = [],
}) {
  const signers = [...extraSigners];
  /** @type {readonly string[]} */
  let renewalSigners = [];
  if (event.isUpdate) {
    if (!previousState || !previousState.owner) {
      throw new Error(
        `Flux App ${event.spec.name} update cannot be authorized: no registration to update`,
      );
    }
    if (typeof height !== 'number' || !Number.isInteger(height)) {
      throw new Error(`Flux App ${event.spec.name} update cannot be authorized: no height to judge it at`);
    }
    signers.push(previousState.owner, ...appUpdateSigners(event.spec, height));
    renewalSigners = appRenewalSigners(event.spec.chain, height);
  } else {
    signers.push(event.spec.owner);
  }

  const result = await event.verifySignature(verifyFn, signers);
  if (result.valid) return { ...result, authority: signers };

  if (event.isUpdate && renewalSigners.length > 0) {
    const verdict = await event.assessRenewal(previousState);
    if (UpdatePolicy.extensionSignerPermitted(verdict)) {
      const renewal = await event.verifySignature(verifyFn, [...renewalSigners]);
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
 * @param {{allowLegacyEncoding?: boolean|undefined, curve?: import('../signature/types.js').RecoveryCurve|undefined}} [options]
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
