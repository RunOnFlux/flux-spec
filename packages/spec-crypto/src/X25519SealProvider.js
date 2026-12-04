import { x25519 } from '@noble/curves/ed25519.js';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { SealProvider } from '@runonflux/flux-spec';

/** @import { SealKeypair } from './types.js' */
/** @import { SealedBox } from './types.js' */

const KEY_BYTES = 32;
const NONCE_BYTES = 24;

/**
 * X25519SealProvider — a sealed box: x25519 ECDH with a fresh ephemeral key,
 * HKDF-SHA256 over the shared secret, XChaCha20-Poly1305.
 *
 * The derived key is salted with the ephemeral public key and takes the caller's
 * `info`, so a ciphertext cannot be reinterpreted under another transcript; the
 * caller's `aad` is authenticated with the ciphertext. A fresh ephemeral key per
 * seal means one message's key leaking says nothing about another's.
 */
export class X25519SealProvider extends SealProvider {
  /**
   * @returns {'x25519-xchacha20poly1305'}
   * @override
   */
  get alg() { return 'x25519-xchacha20poly1305'; }

  /**
   * @returns {Promise<SealKeypair>}
   * @override
   */
  async generateKeypair() {
    const privateKey = x25519.utils.randomSecretKey();
    return { publicKey: x25519.getPublicKey(privateKey), privateKey };
  }

  /**
   * @param {Uint8Array} privateKey
   * @returns {Promise<Uint8Array>}
   * @override
   */
  async publicKeyFor(privateKey) {
    assertKey('privateKey', privateKey);
    return x25519.getPublicKey(privateKey);
  }

  /**
   * @param {Object} args
   * @param {Uint8Array} args.plaintext
   * @param {Uint8Array} args.recipientPublicKey
   * @param {Uint8Array} args.info
   * @param {Uint8Array} args.aad
   * @returns {Promise<SealedBox>}
   * @override
   */
  async seal({ plaintext, recipientPublicKey, info, aad }) {
    assertKey('recipientPublicKey', recipientPublicKey);
    assertBytes({ plaintext, info, aad });
    const ephemeralPrivateKey = x25519.utils.randomSecretKey();
    const epk = x25519.getPublicKey(ephemeralPrivateKey);
    const shared = x25519.getSharedSecret(ephemeralPrivateKey, recipientPublicKey);
    const n = randomBytes(NONCE_BYTES);
    // consensus: x25519-seal-aad
    const ct = xchacha20poly1305(hkdf(sha256, shared, epk, info, KEY_BYTES), n, aad).encrypt(plaintext);
    return { epk, n, ct };
  }

  /**
   * @param {SealedBox & {recipientPrivateKey: Uint8Array, info: Uint8Array, aad: Uint8Array}} args
   * @returns {Promise<Uint8Array>}
   * @override
   */
  async open({ epk, n, ct, recipientPrivateKey, info, aad }) {
    assertKey('recipientPrivateKey', recipientPrivateKey);
    assertKey('epk', epk);
    assertBytes({ ct, info, aad });
    if (!(n instanceof Uint8Array) || n.length !== NONCE_BYTES) {
      throw new Error(`X25519SealProvider: n must be a ${NONCE_BYTES}-byte Uint8Array`);
    }
    const shared = x25519.getSharedSecret(recipientPrivateKey, epk);
    return xchacha20poly1305(hkdf(sha256, shared, epk, info, KEY_BYTES), n, aad).decrypt(ct);
  }
}

/**
 * @param {string} name
 * @param {unknown} key
 */
function assertKey(name, key) {
  if (!(key instanceof Uint8Array) || key.length !== KEY_BYTES) {
    throw new Error(`X25519SealProvider: ${name} must be a ${KEY_BYTES}-byte Uint8Array`);
  }
}

/** @param {Record<string, unknown>} fields */
function assertBytes(fields) {
  for (const [name, value] of Object.entries(fields)) {
    if (!(value instanceof Uint8Array)) throw new Error(`X25519SealProvider: ${name} must be a Uint8Array`);
  }
}
