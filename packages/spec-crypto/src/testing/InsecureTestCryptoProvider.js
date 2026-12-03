import { gcm } from '@noble/ciphers/aes.js';
import { concatBytes, utf8ToBytes } from '@noble/ciphers/utils.js';
import { CryptoProvider, base64ToBytes, bytesToBase64 } from '@runonflux/flux-spec';

/** @typedef {import('./types.js').SealedPayload} SealedPayload */
/** @typedef {import('@runonflux/flux-spec').EncryptedPayload} EncryptedPayload */

/**
 * InsecureTestCryptoProvider — real AES-256-GCM, for tests and fixture generation.
 *
 * NEVER USE THIS TO SEAL ANYTHING REAL. The key below is a hardcoded constant in
 * a public repository and in every published tarball; it protects nothing. It
 * is reachable only through the `/testing` subpath for that reason.
 *
 * It is published because consumers need real sealed specs to test against. A
 * reimplementation that ignores `aad` makes every binding test vacuous while
 * production still enforces it.
 *
 * The key is a literal: nothing in this file derives a key from any input. The
 * only thing shared with production is the wire shape — `AES-256-GCM` with
 * base64 ciphertext, nonce and tag — which the v9 schema states in the open.
 *
 * The nonce is fixed too, which breaks GCM's one-nonce-per-key rule: a committed
 * fixture has to be byte-identical on every run, and this key seals nothing a
 * nonce reuse could expose.
 *
 * Binds the AAD, as `SealedSpecV9` requires for its cleartext metadata and
 * resources summary.
 */
export class InsecureTestCryptoProvider extends CryptoProvider {
  /**
   * 32 bytes of ASCII. Test-only, see above.
   * @type {Uint8Array}
   */
  static KEY = utf8ToBytes('FluxSpecTestKey-NOT-A-REAL-KEY!!');

  /**
   * 12 bytes — GCM's standard nonce length. Fixed, for reproducibility.
   * @type {Uint8Array}
   */
  static NONCE = utf8ToBytes('flux-spec-v9');

  /**
   * @param {Uint8Array} plaintext
   * @param {Uint8Array} [aad]
   * @returns {Promise<SealedPayload>}
   */
  async encrypt(plaintext, aad) {
    const nonce = InsecureTestCryptoProvider.NONCE;
    const sealed = gcm(InsecureTestCryptoProvider.KEY, nonce, aad).encrypt(plaintext);
    // noble returns ciphertext||tag; the sealed wire form carries them apart.
    const split = sealed.length - TAG_BYTES;
    return {
      algorithm: 'AES-256-GCM',
      ciphertext: bytesToBase64(sealed.subarray(0, split)),
      nonce: bytesToBase64(nonce),
      tag: bytesToBase64(sealed.subarray(split)),
    };
  }

  /**
   * @param {EncryptedPayload} encrypted
   * @param {Uint8Array} [aad]
   * @returns {Promise<Uint8Array>}
   */
  async decrypt(encrypted, aad) {
    if (encrypted.algorithm !== 'AES-256-GCM') {
      throw new Error(`InsecureTestCryptoProvider: unsupported algorithm ${encrypted.algorithm}`);
    }
    if (typeof encrypted.nonce !== 'string' || typeof encrypted.tag !== 'string') {
      throw new Error('InsecureTestCryptoProvider: the payload carries no nonce and tag beside its ciphertext');
    }
    const sealed = concatBytes(base64ToBytes(encrypted.ciphertext), base64ToBytes(encrypted.tag));
    const nonce = base64ToBytes(encrypted.nonce);
    return gcm(InsecureTestCryptoProvider.KEY, nonce, aad).decrypt(sealed);
  }
}

/** GCM's tag is 16 bytes; noble appends it to the ciphertext. */
const TAG_BYTES = 16;

// A key or nonce of the wrong length fails inside noble with a message about
// neither, and a fixture regenerated under a silently-edited constant would
// still look plausible. Check the sizes where they are declared.
if (InsecureTestCryptoProvider.KEY.length !== 32) {
  throw new Error(`InsecureTestCryptoProvider: key must be 32 bytes, got ${InsecureTestCryptoProvider.KEY.length}`);
}
if (InsecureTestCryptoProvider.NONCE.length !== 12) {
  throw new Error(`InsecureTestCryptoProvider: nonce must be 12 bytes, got ${InsecureTestCryptoProvider.NONCE.length}`);
}
