/**
 * Arcane attestation — the message a genuine Arcane node signs to
 * prove it validated an encrypted spec and sealed the bytes carrying it.
 *
 * The attestation is an Ed25519 signature, and it is the ONLY basis a
 * non-Arcane node has for trusting an encrypted spec: it holds no key,
 * so it cannot decrypt one, so it can never validate one itself. It verifies the
 * signature against the network attestation public key for the `app` purpose and
 * decides on that alone.
 *
 * ## Why two hashes
 *
 * `contentHash` names WHAT was validated — it is a hash of the decrypted,
 * canonical spec. On its own it is not something a non-decrypting node can act
 * on: that node holds a ciphertext and a fingerprint of the plaintext, and
 * cannot decrypt to compare them. An attestation over `contentHash` alone
 * answers "did a genuine backend validate some spec H" and never "is this
 * message that spec", which is the question the node actually has.
 *
 * `envelopeHash` names the BYTES — a hash of the sealed wire form, which the
 * receiving node has in front of it. Together they say: a genuine backend
 * validated this content, and these are the bytes it produced for it.
 *
 * The owner's signature cannot do this job. A v9 submission is HPKE-encrypted
 * toward the node, and the ingress node validates and then RE-SEALS with the
 * storage key before broadcasting, so the wire bytes do not exist at the moment
 * the owner signs. The attesting backend is the one that sealed them, and is
 * therefore the only party that can name them.
 *
 * ## Why the domain is not in the payload
 *
 * The signer prepends the domain under the `app` purpose and signs with that
 * purpose's own key, so a signature made for one purpose cannot verify under
 * another.
 *
 * So there are two builders and they are not interchangeable:
 *
 *   - `buildArcaneAttestPayload` — what a node SENDS to be signed. No domain.
 *   - `buildArcaneAttestMessage` — the exact bytes a verifier checks the
 *     signature over. Domain included, because verification needs the whole
 *     signed string.
 */

import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import {
  ATTESTATION_PURPOSE, assertDigest, canonicalJson, requireChain, verifyEd25519,
} from '@runonflux/flux-spec';

/**
 * Public domain separator for the `app` attestation purpose. The signer
 * prepends it server-side; verifiers rebuild it. Only the signing key is secret.
 *
 * Versioned `v2`: the signed message carries the envelope hash alongside the
 * content hash.
 */
export const ARCANE_ATTEST_DOMAIN = 'FLUX_ARCANE_ATTEST_v2:';

/** The attestation purpose name for app-spec attestation. */
export const ARCANE_ATTEST_PURPOSE = 'app';

/**
 * Hash of the sealed wire form — the bytes a node stores and relays.
 *
 * Canonicalized before hashing so that key order, which JSON does not fix,
 * cannot make two encodings of one document hash differently. That is the same
 * treatment `contentHash` gives the cleartext, for the same reason.
 *
 * Covers the whole envelope rather than the ciphertext alone: the cleartext
 * metadata and the `resources` and `features` summaries travel in it too, and
 * the summaries are what every node schedules, prices and gates on WITHOUT
 * decrypting — so they are the fields that most need to be verifiable by a
 * node that cannot.
 *
 * @param {Record<string, unknown>} wireDoc - the encrypted spec's serialized wire form
 * @returns {string} hex-encoded SHA-256
 */
export function envelopeHash(wireDoc) {
  return bytesToHex(sha256(utf8ToBytes(canonicalJson(wireDoc))));
}

/**
 * Both halves are fixed-width hex (flux-spec's digest.js), which is what makes
 * concatenating them unambiguous: no separator can be needed, and no pair of
 * inputs can produce the same string as a different pair. Enforced rather than
 * assumed, because that property is the only reason the payload carries no
 * delimiter.
 *
 * The payload a node has signed. Carries NO domain prefix — the signer
 * applies that itself under the `app` purpose.
 *
 * @param {string} contentHash - SHA-256 hex of the canonical cleartext spec
 * @param {string} envelopeDigest - SHA-256 hex of the sealed wire form
 * @returns {string}
 */
export function buildArcaneAttestPayload(contentHash, envelopeDigest) {
  assertDigest(contentHash, 'contentHash');
  assertDigest(envelopeDigest, 'envelopeHash');
  return contentHash + envelopeDigest;
}

/**
 * The exact bytes a verifier checks the signature over: the domain the backend
 * prepended, plus the payload.
 *
 * @param {string} contentHash - SHA-256 hex of the canonical cleartext spec
 * @param {string} envelopeDigest - SHA-256 hex of the sealed wire form
 * @returns {string}
 */
export function buildArcaneAttestMessage(contentHash, envelopeDigest) {
  return ARCANE_ATTEST_DOMAIN + buildArcaneAttestPayload(contentHash, envelopeDigest);
}

/**
 * Verify an Arcane attestation over its signed message, against the chain's
 * `app` attestation key, under the network's Ed25519 rule.
 *
 * @param {Object} args
 * @param {string} args.message - the signed message, as buildArcaneAttestMessage builds it
 * @param {string} args.attestation - the signature, base64
 * @param {import('@runonflux/flux-spec').Chain|null} args.chain - refused by name when absent
 * @param {(signature: Uint8Array, message: Uint8Array, publicKey: Uint8Array) => (boolean|Promise<boolean>)} [args.verify]
 *   (signature, message, publicKey); defaults to verifyEd25519, and must otherwise have
 *   passed assertEd25519Agrees
 * @returns {Promise<boolean>}
 */
export async function verifyArcaneAttestationSignature({
  message, attestation, chain, verify = verifyEd25519,
}) {
  if (typeof verify !== 'function') throw new TypeError('verifyArcaneAttestation: verify must be a function');
  const publicKey = requireChain(chain, 'verifyArcaneAttestation').attestationKey(ATTESTATION_PURPOSE.APP);
  const signature = new Uint8Array(Buffer.from(attestation, 'base64'));
  return await verify(signature, utf8ToBytes(message), publicKey) === true;
}
