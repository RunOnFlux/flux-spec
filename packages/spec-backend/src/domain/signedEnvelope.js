import { isInstant, isObject, isString } from '../provider/fieldChecks.js';

/** @import { SignedEnvelope } from './types.js' */

/**
 * Whether a value holds what signs a node's message: in version 1 the node's
 * public key, in version 2 its collateral and its runtime key's certificate.
 * @param {unknown} value
 * @returns {value is SignedEnvelope}
 */
export function isSignedEnvelope(value) {
  if (!isObject(value) || !isInstant(value['timestamp']) || !isString(value['signature'])) return false;
  if (value['version'] === 1) return isString(value['pubKey']);
  // consensus: envelope-names-signer
  return value['version'] === 2 && isString(value['from']) && isString(value['cert']);
}

/**
 * The fields that sign a message, alone: what its version names the signer by,
 * and nothing of the other form.
 * @param {SignedEnvelope} signed
 * @returns {SignedEnvelope}
 */
export function envelopeOf(signed) {
  const { version, timestamp, signature } = signed;
  if (version === 2) {
    return {
      version, timestamp, from: signed.from, cert: signed.cert, signature,
    };
  }
  return {
    version, timestamp, pubKey: signed.pubKey, signature,
  };
}

/**
 * The collateral of the node that signed a message: the one a version 2
 * envelope names, otherwise the one its caller resolved, or null.
 * @param {unknown} envelope
 * @param {?string} resolved
 * @returns {?string}
 */
export function signerCollateral(envelope, resolved) {
  // consensus: envelope-collateral-signed
  return isObject(envelope) && envelope['version'] === 2 && isString(envelope['from']) ? envelope['from'] : resolved;
}
