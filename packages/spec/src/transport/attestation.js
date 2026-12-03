import { sha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes, concatBytes } from '../bytes.js';
import { ATTESTATION_PURPOSE, requireChain } from '../Chain.js';
import { verifyEd25519 } from '../ed25519.js';
import { mintAttestedTransportKey } from './recipient.js';
import {
  TRANSPORT_ATTEST_DOMAIN,
  X25519_PUBKEY_BYTES,
  ED25519_SIGNATURE_BYTES,
} from './constants.js';

/**
 * Transport-pubkey attestation helpers.
 *
 * `/v2/transportPublicKey` returns `{ publicKey, timestamp, attestation }`.
 * `attestation` is an Ed25519 signature by the network attestation key over:
 *
 *   SHA-256(
 *     "FLUX_TRANSPORT_PUBKEY_v1"        // domain separator, 24 ASCII bytes
 *     || len_be32(appName) || appName   // UTF-8 bytes, length-prefixed
 *     || publicKey                      // raw 32 bytes (X25519 pubkey)
 *     || len_be32(fluxID)  || fluxID    // UTF-8 bytes, length-prefixed
 *     || timestamp_be64                 // big-endian uint64 unix seconds
 *   )
 *
 * The two variable fields carry their byte lengths so the message has exactly
 * one reading: bare concatenation would let a byte slide between appName,
 * publicKey and fluxID and one signature vouch for two triples. This is the
 * only cryptographic gate between "some node served us a pubkey" and "this is
 * the app's real key", so it has to mean one thing.
 *
 * Byte-level agreement between the signer and the verifier is load-bearing. This module owns that message construction so every caller
 * produces identical bytes.
 *
 * The signature is checked under the network's Ed25519 rule (`verifyEd25519`),
 * against the chain's `default` attestation key. A caller may supply a faster
 * verifier once it has passed `assertEd25519Agrees`.
 */

/**
 * Big-endian uint32 byte length, written ahead of a variable-length field.
 *
 * @param {number} length
 * @returns {Uint8Array} 4 bytes
 */
function lengthPrefix(length) {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, length, false); // big-endian, as the timestamp
  return out;
}

/**
 * Build the raw attestation message bytes (pre-SHA-256).
 *
 * Exposed primarily for tests and debugging — production callers should
 * use {@link attestationDigest} instead.
 *
 * @param {Object} fields
 * @param {string} fields.appName     - v9 appName, UTF-8.
 * @param {Uint8Array} fields.publicKey - 32-byte X25519 pubkey returned by the node.
 * @param {string} fields.fluxID      - Owner's flux/ETH address, UTF-8.
 * @param {number} fields.timestamp   - Unix seconds, non-negative integer (as returned by the node).
 * @returns {Uint8Array} Concatenated message bytes.
 */
export function attestationMessage({ appName, publicKey, fluxID, timestamp }) {
  if (typeof appName !== 'string' || appName.length === 0) {
    throw new Error('attestationMessage: appName must be a non-empty string');
  }
  if (typeof fluxID !== 'string' || fluxID.length === 0) {
    throw new Error('attestationMessage: fluxID must be a non-empty string');
  }
  if (!(publicKey instanceof Uint8Array) || publicKey.length !== X25519_PUBKEY_BYTES) {
    throw new Error(
      `attestationMessage: publicKey must be a ${X25519_PUBKEY_BYTES}-byte Uint8Array`
    );
  }
  if (!Number.isInteger(timestamp) || timestamp < 0) {
    throw new Error('attestationMessage: timestamp must be a non-negative integer');
  }

  const domainBytes = utf8ToBytes(TRANSPORT_ATTEST_DOMAIN);
  const appNameBytes = utf8ToBytes(appName);
  const fluxIDBytes = utf8ToBytes(fluxID);
  const timestampBytes = new Uint8Array(8);
  new DataView(timestampBytes.buffer).setBigUint64(0, BigInt(timestamp), false); // big-endian

  return concatBytes(
    domainBytes,
    lengthPrefix(appNameBytes.length),
    appNameBytes,
    publicKey,
    lengthPrefix(fluxIDBytes.length),
    fluxIDBytes,
    timestampBytes,
  );
}

/**
 * Compute the 32-byte SHA-256 digest the network attestation key signs and
 * that verifiers must re-derive to check the signature.
 *
 * @param {Parameters<typeof attestationMessage>[0]} fields - Same as {@link attestationMessage}.
 * @returns {Uint8Array} 32-byte digest.
 */
export function attestationDigest(fields) {
  const msg = attestationMessage(fields);
  return sha256(msg);
}

/**
 * Verify a transport-pubkey attestation against the hardcoded network
 * attestation pubkey.
 *
 * Re-derives the digest from the spec-defined byte layout and delegates
 * the Ed25519 check to `verifyEd25519` or the caller's verifier. This is the
 * check the frontend performs before trusting a fetched transport pubkey,
 * and it is the only cryptographic gate between "any Flux node served us
 * a pubkey" and "we trust this pubkey is the app's real X25519 key".
 *
 * A verifier passed in has the shape
 *
 *   (sig: Uint8Array, msg: Uint8Array, pubkey: Uint8Array) => boolean | Promise<boolean>
 *
 * and must have passed `assertEd25519Agrees`.
 *
 * Resolves to the `AttestedTransportKey` a client may seal to iff the
 * signature verifies inside the window, and to null otherwise. Any
 * validation failure on the inputs (length, type) throws synchronously
 * before calling the verifier.
 *
 * @param {Object} fields
 * @param {string} fields.appName
 * @param {string} fields.fluxID
 * @param {Uint8Array} fields.publicKey         - 32 bytes (X25519).
 * @param {number} fields.timestamp             - Unix seconds (from the node's response).
 * @param {Uint8Array} fields.attestation       - 64-byte Ed25519 signature (from the node's response).
 * @param {import('../Chain.js').Chain} fields.chain - the chain whose `default` attestation
 *                                                key signed it.
 * @param {number|null} fields.maxAgeMs         - Freshness window in milliseconds, or null
 *                                                for no freshness check. REQUIRED - see below.
 * @param {number} [fields.now]                 - Reference time in ms since epoch; defaults
 *                                                to Date.now(). Present so the window is
 *                                                testable without moving the clock.
 * @param {function(Uint8Array, Uint8Array, Uint8Array): (boolean|Promise<boolean>)} [ed25519Verify]
 *   (signature, message, publicKey); defaults to `verifyEd25519`.
 * @returns {Promise<import('./recipient.js').AttestedTransportKey|null>}
 */
export async function verifyTransportPubkeyAttestation(fields, ed25519Verify = verifyEd25519) {
  const {
    appName, fluxID, publicKey, timestamp, attestation, chain, now,
  } = fields;

  if (typeof ed25519Verify !== 'function') {
    throw new Error('verifyTransportPubkeyAttestation: ed25519Verify must be a function');
  }

  // Stated, never defaulted: a caller says what freshness it wants, and `null`
  // makes declining the check a visible choice.
  if (!('maxAgeMs' in fields)) {
    throw new Error(
      'verifyTransportPubkeyAttestation: requires an explicit maxAgeMs (null to skip the freshness check)',
    );
  }
  const { maxAgeMs } = fields;
  if (maxAgeMs !== null && (typeof maxAgeMs !== 'number' || !Number.isFinite(maxAgeMs) || maxAgeMs <= 0)) {
    throw new Error('verifyTransportPubkeyAttestation: maxAgeMs must be a positive number or null');
  }
  if (!(attestation instanceof Uint8Array) || attestation.length !== ED25519_SIGNATURE_BYTES) {
    throw new Error(
      `verifyTransportPubkeyAttestation: attestation must be a ${ED25519_SIGNATURE_BYTES}-byte Uint8Array`
    );
  }
  const attestationPubkey = requireChain(chain, 'verifyTransportPubkeyAttestation')
    .attestationKey(ATTESTATION_PURPOSE.DEFAULT);

  // Checked before the signature, because a stale attestation is untrustworthy
  // whether or not its signature is good, and the cheap check should come first.
  //
  // The window is symmetric: an attestation from the future is as wrong as one
  // from the past. It cannot be forged - the timestamp is inside what the network
  // key signed - but an attesting node with a fast clock would otherwise mint
  // attestations that stay valid past their intended life, and one bound is
  // easier to reason about than two.
  if (maxAgeMs !== null) {
    const reference = typeof now === 'number' ? now : Date.now();
    const ageMs = reference - timestamp * 1000; // timestamp is unix SECONDS
    if (ageMs > maxAgeMs || ageMs < -maxAgeMs) return null;
  }

  const digest = attestationDigest({ appName, publicKey, fluxID, timestamp });
  const result = await ed25519Verify(attestation, digest, attestationPubkey);
  return result === true
    ? mintAttestedTransportKey({
      publicKey, appName, fluxID, timestamp,
    })
    : null;
}
