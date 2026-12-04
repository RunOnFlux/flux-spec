import { concatBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { SealProvider } from '@runonflux/flux-spec';

/**
 * Ingress-attestation sealing — public-key encryption of the sensitive fields
 * (observed source address + asserted client headers) so only fluxteam can read
 * them, while every node can still store, gossip, and integrity-verify the
 * attestation without being able to decrypt it.
 *
 * Scheme: x25519 ECDH → HKDF-SHA256 → XChaCha20-Poly1305, sealed-box style.
 * Each seal generates a fresh ephemeral keypair, so the ciphertext carries no
 * reusable sender key: one message's ephemeral leaking tells you nothing about
 * any other. The recipient (fluxteam) holds the long-lived private key offline;
 * its public half is baked into FluxOS and identified by `kid`, so a compromised
 * key is rotated by shipping a new key while old records stay readable via the
 * retained private key their `kid` names.
 *
 * This module owns the envelope — its fields, version and algorithm tag, the
 * authenticated data, and the key-derivation `info` — and every node checks an
 * envelope's shape with no key and no cryptography. Sealing and opening are a
 * `SealProvider`'s (`X25519SealProvider` in `@runonflux/flux-spec-crypto`), given
 * that `info` and authenticated data.
 *
 * The node signs the SEALED envelope (see signature/ingressAttestation.js), not
 * the plaintext — attestation integrity is verifiable everywhere; the source is
 * readable only by fluxteam.
 */

/** @import { SealPurpose } from './types.js' */
/** @import { SealedEnvelope } from './types.js' */

const SEAL_DOMAIN = 'FLUX_INGRESS_SEAL_v1';

/**
 * What a sealed envelope holds. Every envelope is sealed to the one fluxteam key
 * whatever it carries, so the purpose is bound into the authenticated data: an
 * envelope sealed for one purpose does not open as another, whatever its
 * plaintext looks like. The opener names the purpose it expects.
 * @type {Readonly<{INGRESS_NOTE: 'ingress-note', PLAYGROUND_AUDIT: 'playground-audit'}>}
 */
export const SEAL_PURPOSE = Object.freeze({
  /** An ingress attestation's note: the observed source and asserted headers. */
  INGRESS_NOTE: 'ingress-note',
  /** A playground session record's identifying half. */
  PLAYGROUND_AUDIT: 'playground-audit',
});

/** @type {Set<unknown>} */
const PURPOSES = new Set(Object.values(SEAL_PURPOSE));

/**
 * @param {unknown} purpose
 * @returns {asserts purpose is SealPurpose}
 */
function assertPurpose(purpose) {
  if (!PURPOSES.has(purpose)) {
    throw new Error(`ingress seal: purpose must be one of ${[...PURPOSES].join(', ')}, got ${purpose}`);
  }
}

/**
 * Algorithm tag stamped into every envelope; drives crypto agility on the read side.
 * @type {'x25519-xchacha20poly1305'}
 */
export const INGRESS_SEAL_ALG = 'x25519-xchacha20poly1305';

/**
 * Current envelope version.
 * @type {1}
 */
export const INGRESS_SEAL_VERSION = 1;

const X25519_KEY_LEN = 32;
const NONCE_LEN = 24;

/**
 * @param {unknown} provider
 * @returns {asserts provider is SealProvider}
 */
function assertProvider(provider) {
  if (!(provider instanceof SealProvider)) {
    throw new Error('ingress seal: provider must be a SealProvider');
  }
  if (provider.alg !== INGRESS_SEAL_ALG) {
    throw new Error(`ingress seal: provider seals ${provider.alg}, the envelope is ${INGRESS_SEAL_ALG}`);
  }
}

/**
 * @param {Uint8Array} bytes
 * @returns {string}
 */
function toBase64(bytes) {
  return Buffer.from(bytes).toString('base64');
}

/**
 * @param {string} str
 * @returns {Uint8Array}
 */
function fromBase64(str) {
  return new Uint8Array(Buffer.from(str, 'base64'));
}

/**
 * The key-derivation context: the domain and the recipient's public key, so a
 * ciphertext cannot be reinterpreted under a different recipient or protocol.
 * @param {Uint8Array} recipientPublicKey
 * @returns {Uint8Array}
 */
function derivationInfo(recipientPublicKey) {
  return concatBytes(utf8ToBytes(SEAL_DOMAIN), recipientPublicKey);
}

/**
 * @param {SealPurpose} purpose
 * @param {string} alg
 * @param {string} kid
 * @returns {Uint8Array}
 */
function additionalData(purpose, alg, kid) {
  return utf8ToBytes(`${SEAL_DOMAIN}|${purpose}|${alg}|${kid}`);
}

/**
 * Structural check for a sealed envelope. Verifies the shape and algorithm, not
 * the ciphertext — that is authenticated on unseal. Callers that only carry the
 * envelope (a node relaying an attestation it cannot decrypt) use this to reject
 * malformed records without holding any key.
 *
 * @param {unknown} sealed - judged whatever its shape
 * @throws {Error} when the envelope is malformed or the algorithm is unknown
 * @returns {true}
 */
export function assertSealedEnvelope(sealed) {
  if (!sealed || typeof sealed !== 'object') {
    throw new Error('ingress seal: sealed must be an object');
  }
  const envelope = /** @type {Record<string, unknown> & Partial<Record<'v'|'alg', unknown>>} */ (sealed);
  if (envelope.v !== INGRESS_SEAL_VERSION) {
    throw new Error(`ingress seal: unsupported envelope version ${envelope.v}`);
  }
  if (envelope.alg !== INGRESS_SEAL_ALG) {
    throw new Error(`ingress seal: unsupported algorithm ${envelope.alg}`);
  }
  for (const field of ['kid', 'epk', 'n', 'ct']) {
    const value = envelope[field];
    if (typeof value !== 'string' || value.length === 0) {
      throw new Error(`ingress seal: ${field} must be a non-empty string`);
    }
  }
  return true;
}

/**
 * Seal a plaintext to a recipient's x25519 public key.
 *
 * @param {string|Uint8Array} plaintext - the bytes to protect (JSON string in practice)
 * @param {Uint8Array} recipientPublicKey - 32-byte x25519 public key
 * @param {Object} [opts]
 * @param {string} [opts.kid] - identifier of the recipient key, carried in the envelope; required
 * @param {SealPurpose} [opts.purpose] - bound into the authenticated data; required
 * @param {SealProvider} [opts.provider] - seals `x25519-xchacha20poly1305`; required
 * @returns {Promise<SealedEnvelope>}
 */
export async function seal(plaintext, recipientPublicKey, { kid, purpose, provider } = {}) {
  assertProvider(provider);
  if (!(recipientPublicKey instanceof Uint8Array) || recipientPublicKey.length !== X25519_KEY_LEN) {
    throw new Error(`ingress seal: recipientPublicKey must be a ${X25519_KEY_LEN}-byte Uint8Array`);
  }
  if (typeof kid !== 'string' || kid.length === 0) {
    throw new Error('ingress seal: kid must be a non-empty string');
  }
  assertPurpose(purpose);
  const message = typeof plaintext === 'string' ? utf8ToBytes(plaintext) : plaintext;
  if (!(message instanceof Uint8Array)) {
    throw new Error('ingress seal: plaintext must be a string or Uint8Array');
  }

  const { epk, n, ct } = await provider.seal({
    plaintext: message,
    recipientPublicKey,
    info: derivationInfo(recipientPublicKey),
    aad: additionalData(purpose, INGRESS_SEAL_ALG, kid),
  });

  return {
    v: INGRESS_SEAL_VERSION,
    alg: INGRESS_SEAL_ALG,
    kid,
    epk: toBase64(epk),
    n: toBase64(n),
    ct: toBase64(ct),
  };
}

/**
 * Unseal an envelope with the recipient's x25519 private key. Held by fluxteam
 * only; the private key never touches a node. Throws if the envelope is
 * malformed or the ciphertext fails authentication (tamper, wrong key, or an
 * envelope sealed for a different purpose).
 *
 * @param {SealedEnvelope} sealed - the envelope produced by seal(); its shape is checked
 * @param {Uint8Array} recipientPrivateKey - 32-byte x25519 private key
 * @param {{purpose?: SealPurpose|undefined, provider?: SealProvider|undefined}} [opts] - the purpose the
 *   envelope must have been sealed for, and the provider that opens it; both required
 * @returns {Promise<Uint8Array>} the recovered plaintext bytes
 */
export async function unseal(sealed, recipientPrivateKey, { purpose, provider } = {}) {
  assertProvider(provider);
  assertPurpose(purpose);
  assertSealedEnvelope(sealed);
  if (!(recipientPrivateKey instanceof Uint8Array) || recipientPrivateKey.length !== X25519_KEY_LEN) {
    throw new Error(`ingress seal: recipientPrivateKey must be a ${X25519_KEY_LEN}-byte Uint8Array`);
  }

  const epk = fromBase64(sealed.epk);
  const n = fromBase64(sealed.n);
  if (epk.length !== X25519_KEY_LEN) {
    throw new Error(`ingress seal: epk must decode to ${X25519_KEY_LEN} bytes`);
  }
  if (n.length !== NONCE_LEN) {
    throw new Error(`ingress seal: n must decode to ${NONCE_LEN} bytes`);
  }

  return provider.open({
    epk,
    n,
    ct: fromBase64(sealed.ct),
    recipientPrivateKey,
    info: derivationInfo(await provider.publicKeyFor(recipientPrivateKey)),
    aad: additionalData(purpose, sealed.alg, sealed.kid),
  });
}
