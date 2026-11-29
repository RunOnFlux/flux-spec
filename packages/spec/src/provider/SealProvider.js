import { brandClass } from '../identity.js';

/**
 * SealProvider — the primitive half of a sealed box: encrypt to a recipient's
 * public key with a fresh ephemeral key, and open with the recipient's private
 * key.
 *
 * The format around it — the envelope's fields, its version, the authenticated
 * data and the key-derivation `info` that bind a seal to its purpose and its
 * recipient — belongs to whoever defines the envelope (the ingress seal in
 * `@runonflux/flux-spec-backend`). A provider is handed `info` and `aad` and
 * binds both; it decides nothing about what they say.
 *
 * Abstract, and in this package because the format's owner and the
 * implementations live in different packages: implementations import no
 * library from here, and the format imports no cryptography.
 *
 * Bytes are `Uint8Array`.
 */
export class SealProvider {
  constructor() {
    if (new.target === SealProvider) {
      throw new Error('SealProvider is abstract — use a concrete implementation');
    }
  }

  /**
   * The algorithm tag an envelope sealed by this provider carries.
   * @returns {string}
   */
  get alg() {
    throw new Error('Not implemented: alg');
  }

  /**
   * A fresh recipient keypair.
   * @returns {Promise<{publicKey: Uint8Array, privateKey: Uint8Array}>}
   */
  async generateKeypair() {
    throw new Error('Not implemented: generateKeypair');
  }

  /**
   * The public key of a recipient private key, for a format that binds the
   * recipient into its `info`.
   * @param {Uint8Array} privateKey
   * @returns {Promise<Uint8Array>}
   */
  async publicKeyFor(privateKey) {
    throw new Error('Not implemented: publicKeyFor');
  }

  /**
   * Seal bytes to a recipient's public key.
   *
   * @param {Object} args
   * @param {Uint8Array} args.plaintext
   * @param {Uint8Array} args.recipientPublicKey
   * @param {Uint8Array} args.info - key-derivation context; MUST be bound into the key
   * @param {Uint8Array} args.aad - authenticated data; MUST be bound into the ciphertext
   * @returns {Promise<{epk: Uint8Array, n: Uint8Array, ct: Uint8Array}>}
   *   the ephemeral public key, the nonce and the ciphertext with its tag
   */
  async seal({ plaintext, recipientPublicKey, info, aad }) {
    throw new Error('Not implemented: seal');
  }

  /**
   * Open a sealed box with the recipient's private key. Throws when it does not
   * authenticate: a different key, `info` or `aad`, or altered bytes.
   *
   * @param {Object} args
   * @param {Uint8Array} args.epk
   * @param {Uint8Array} args.n
   * @param {Uint8Array} args.ct
   * @param {Uint8Array} args.recipientPrivateKey
   * @param {Uint8Array} args.info
   * @param {Uint8Array} args.aad
   * @returns {Promise<Uint8Array>} the plaintext
   */
  async open({ epk, n, ct, recipientPrivateKey, info, aad }) {
    throw new Error('Not implemented: open');
  }
}

brandClass(SealProvider, 'SealProvider');
