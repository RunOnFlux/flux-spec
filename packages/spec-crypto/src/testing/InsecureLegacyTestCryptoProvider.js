import { gcm } from '@noble/ciphers/aes.js';
import { concatBytes } from '@noble/ciphers/utils.js';
import { CryptoProvider, base64ToBytes, bytesToBase64 } from '@runonflux/flux-spec';
import { InsecureTestCryptoProvider } from './InsecureTestCryptoProvider.js';

/** @typedef {import('../types.js').EnterpriseBlob} EnterpriseBlob */
/** @typedef {import('@runonflux/flux-spec').EncryptedPayload} EncryptedPayload */

const NONCE_BYTES = 12;
const TAG_BYTES = 16;

/**
 * InsecureLegacyTestCryptoProvider — the v8 counterpart. TEST-ONLY, same
 * hardcoded key, same warning: NEVER seal anything real with this.
 *
 * It exists because v8 and v9 store a sealed spec differently, and a test
 * provider that ignores the difference produces a fixture that cannot survive
 * the round trip it is supposed to stand in for.
 *
 * v9 stores the whole `encrypted` object — algorithm, ciphertext, nonce and tag
 * as separate fields — so `InsecureTestCryptoProvider` can return them
 * separately and everything comes back. v8's wire form has exactly ONE opaque
 * string, `enterprise`, and `SealedSpecV8.deserialize` rebuilds
 * `{ algorithm, ciphertext }` from it and nothing else. A nonce and tag returned
 * alongside are simply dropped at storage, and the spec comes back undecryptable.
 *
 * Production already solves this: FluxOSLegacyCryptoProvider packs the wrapped
 * key, nonce and tag INSIDE the blob and unpacks them on the way back, which is
 * why two providers exist there too. This mirrors that with a simpler layout —
 * nonce || tag || ciphertext, base64 — so a v8 enterprise fixture round-trips
 * through serialize/deserialize the way a real one does.
 *
 * v8 seals with no AAD (its shape predates the binding), which is why `aad` is
 * accepted and passed through rather than required.
 */
export class InsecureLegacyTestCryptoProvider extends CryptoProvider {
  /**
   * @param {Uint8Array} plaintext
   * @param {Uint8Array} [aad]
   * @returns {Promise<EnterpriseBlob>}
   */
  async encrypt(plaintext, aad) {
    const nonce = InsecureTestCryptoProvider.NONCE;
    const key = InsecureTestCryptoProvider.KEY;
    const sealed = gcm(key, nonce, aad).encrypt(plaintext);
    const split = sealed.length - TAG_BYTES;
    return {
      algorithm: 'AES-256-GCM',
      ciphertext: bytesToBase64(concatBytes(nonce, sealed.subarray(split), sealed.subarray(0, split))),
    };
  }

  /**
   * @param {EncryptedPayload} encrypted
   * @param {Uint8Array} [aad]
   * @returns {Promise<Uint8Array>}
   */
  async decrypt(encrypted, aad) {
    const blob = base64ToBytes(encrypted.ciphertext);
    if (blob.length < NONCE_BYTES + TAG_BYTES) {
      throw new Error('InsecureLegacyTestCryptoProvider: blob too short to carry a nonce and tag');
    }
    const nonce = blob.subarray(0, NONCE_BYTES);
    const tag = blob.subarray(NONCE_BYTES, NONCE_BYTES + TAG_BYTES);
    const ciphertext = blob.subarray(NONCE_BYTES + TAG_BYTES);
    const key = InsecureTestCryptoProvider.KEY;
    return gcm(key, nonce, aad).decrypt(concatBytes(ciphertext, tag));
  }
}
