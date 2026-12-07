import { ed25519 } from '@noble/curves/ed25519.js';
import { asError } from './asError.js';
import { ED25519_VECTORS } from './ed25519Vectors.js';

/**
 * The network's Ed25519 rule — the answer every node and client must reach for
 * an attestation signed by a network attestation key.
 *
 * Ed25519 libraries disagree on unusual signatures: small-order and mixed-order
 * keys, a small-order component in R, non-canonical encodings, and which form of
 * the verification equation they check. A node that relays an encrypted app on
 * one answer and a client that trusts a key on another is the failure this rule
 * exists to prevent. So the rule is stated here, once:
 *
 *   - RFC 8032 strict: canonical encodings of the key and R, and S < L;
 *   - the public key is prime-order (not small-order, no torsion component);
 *   - R is in the prime-order subgroup and is not the identity.
 *
 * OpenSSL refuses an identity R from 3.5 on and accepts it before, so a
 * verifier built on OpenSSL refuses it itself (`hasIdentityR`) before asking.
 *
 * Every network attestation key is an honestly generated prime-order key
 * (`Chain` refuses any other). On such a key the rule gives OpenSSL's answer on
 * every signature tested, including those crafted with the private key, so a
 * node may verify with OpenSSL once its verifier passes `assertEd25519Agrees`.
 */

/**
 * Whether 32 bytes are the canonical encoding of a prime-order point: the only
 * kind of key a network attestation key can be.
 *
 * @param {unknown} publicKey - any value; only 32 bytes can be one
 * @returns {boolean}
 */
export function isPrimeOrderKey(publicKey) {
  if (!(publicKey instanceof Uint8Array) || publicKey.length !== 32) return false;
  try {
    const point = ed25519.Point.fromBytes(publicKey, false);
    return !point.isSmallOrder() && point.isTorsionFree();
  } catch {
    return false;
  }
}

/** The canonical encoding of the identity point: y = 1, x's sign bit clear. */
const IDENTITY_ENCODING = Uint8Array.from({ length: 32 }, (_, i) => (i === 0 ? 1 : 0));

/**
 * Whether a signature's R is the canonical encoding of the identity point,
 * which the rule refuses. A verifier built on OpenSSL asks this first: OpenSSL
 * accepts such an R before 3.5 and refuses it from 3.5 on. Every other
 * encoding of the identity is non-canonical, and every OpenSSL refuses it.
 *
 * @param {unknown} signature - 64 bytes, R ‖ S; any other value answers false
 * @returns {boolean}
 */
export function hasIdentityR(signature) {
  if (!(signature instanceof Uint8Array) || signature.length < 32) return false;
  // consensus: ed25519-identity-encoding
  return IDENTITY_ENCODING.every((byte, i) => signature[i] === byte);
}

/**
 * Verify an Ed25519 signature under the network's rule.
 *
 * @param {Uint8Array} signature - 64 bytes, R ‖ S
 * @param {Uint8Array} message
 * @param {Uint8Array} publicKey - 32 bytes
 * @returns {boolean} false for anything that is not a valid signature under the rule
 * @throws {TypeError} when an argument is not a Uint8Array
 */
export function verifyEd25519(signature, message, publicKey) {
  for (const [name, value] of [['signature', signature], ['message', message], ['publicKey', publicKey]]) {
    if (!(value instanceof Uint8Array)) throw new TypeError(`verifyEd25519: ${name} must be a Uint8Array`);
  }
  if (!isPrimeOrderKey(publicKey)) return false;
  try {
    // Strict decoding refuses a non-canonical R; a torsion-free R has no
    // small-order component, and the identity is the one small-order point that
    // is torsion-free. With a prime-order key, what remains is the equation,
    // which noble checks with S < L.
    const R = ed25519.Point.fromBytes(signature.subarray(0, 32), false);
    // consensus: ed25519-identity-r
    if (R.is0()) return false;
    if (!R.isTorsionFree()) return false;
    return ed25519.verify(signature, message, publicKey);
  } catch {
    return false;
  }
}

/**
 * Prove that a verifier gives the rule's answer on every case a network key can
 * meet, before it is used in place of `verifyEd25519`.
 *
 * Runs the shipped vectors whose key is prime-order — honest signatures,
 * tampering, S ≥ L, a small-order component in R with and without the private
 * key — and throws naming the first disagreement. Vectors with a key the rule
 * refuses are not run: no such key reaches a verifier.
 *
 * @param {function(Uint8Array, Uint8Array, Uint8Array): (boolean|Promise<boolean>)} verify
 *   (signature, message, publicKey)
 * @returns {Promise<void>}
 * @throws {Error} naming the vector the verifier answered differently
 */
export async function assertEd25519Agrees(verify) {
  if (typeof verify !== 'function') throw new TypeError('assertEd25519Agrees: verify must be a function');
  const hex = (/** @type {string} */ h) => Uint8Array.from(h.match(/../g) ?? [], (b) => parseInt(b, 16));
  for (const vector of ED25519_VECTORS) {
    if (!vector.primeOrderKey) continue;
    let answer;
    try {
      answer = await verify(hex(vector.signature), hex(vector.message), hex(vector.publicKey));
    } catch (cause) {
      throw new Error(`assertEd25519Agrees: the verifier threw on "${vector.name}" (${asError(cause).message})`, { cause });
    }
    if (answer !== vector.valid) {
      throw new Error(`assertEd25519Agrees: the verifier answered ${answer} on "${vector.name}", the rule answers ${vector.valid}`);
    }
  }
}
