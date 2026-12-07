import crypto from 'crypto';
import { buildSignaturePayload, buildSignaturePayloadV2 } from '@runonflux/flux-spec';
import { signatureBytes } from './canonical.js';

/**
 * Compute the message hash for a legacy app event.
 *
 * messageHash = SHA-256(signaturePayload + signature)
 *
 * @param {string} type
 * @param {number} appEventVersion
 * @param {Record<string, unknown>} formattedSpec
 * @param {number} timestamp
 * @param {string} signature
 * @returns {string} hex-encoded SHA-256 hash
 */
export function computeMessageHash(type, appEventVersion, formattedSpec, timestamp, signature) {
  const payload = buildSignaturePayload(type, appEventVersion, formattedSpec, timestamp);
  // consensus: legacy-message-hash
  const toHash = payload + signature;
  return crypto.createHash('sha256').update(toHash).digest('hex');
}

/**
 * Compute the message hash for a v9 app event.
 *
 * messageHash = SHA-256(utf8(signaturePayload) || signatureBytes)
 *
 * The signature enters as BYTES. A signature has many textual spellings that
 * decode to the same bytes — a dropped `=`, a leading space, the base64url
 * alphabet, the signature written twice — and a hash over the text makes each
 * spelling a separate message. Reading the bytes collapses all of them to one
 * identity by construction. `canonical.js` requires the canonical spelling at
 * ingress so that a message has one stored spelling.
 *
 * FluxOS derives this hash by calling here, so there is one definition. Frozen
 * once any v9 message is on chain.
 *
 * @param {string} type
 * @param {number} appEventVersion
 * @param {string} contentHash
 * @param {number} timestamp
 * @param {boolean} extend
 * @param {string} signature - either encoding; the bytes are what is hashed
 * @returns {string} hex-encoded SHA-256 hash
 * @throws {Error} when the signature is not a 65-byte signature in either
 *   encoding — a hash over the wrong input is worse than no hash
 */
export function computeMessageHashV2(type, appEventVersion, contentHash, timestamp, extend, signature) {
  const payload = buildSignaturePayloadV2(type, appEventVersion, contentHash, timestamp, extend);
  return crypto.createHash('sha256')
    .update(Buffer.from(payload, 'utf8'))
    // consensus: v9-message-hash-signature-bytes
    .update(signatureBytes(signature))
    .digest('hex');
}
