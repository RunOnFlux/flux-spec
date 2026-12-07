import { assert } from 'chai';
import { CryptoProvider, bytesToBase64, base64ToBytes } from '../../src/index.js';

/** @typedef {import('../../src/provider/types.js').EncryptedPayload} EncryptedPayload */

const TAG_BYTES = 16;

/**
 * AES-256-GCM through WebCrypto, binding the AAD; records the byte arrays it is handed.
 */
export class WebCryptoProvider extends CryptoProvider {
  /** @type {Uint8Array[]} */
  handed = [];

  /** @param {CryptoKey} key */
  constructor(key) {
    super();
    this.key = key;
  }

  /**
   * @override
   * @param {Uint8Array<ArrayBuffer>} plaintext
   * @param {Uint8Array} [aad]
   * @returns {Promise<EncryptedPayload>}
   */
  async encrypt(plaintext, aad) {
    assert.exists(aad, 'a v9 container is sealed under an AAD');
    this.handed.push(plaintext, aad);
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const sealed = new Uint8Array(await globalThis.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: new Uint8Array(aad) }, this.key, plaintext,
    ));
    return {
      algorithm: 'AES-256-GCM',
      ciphertext: bytesToBase64(sealed.subarray(0, sealed.length - TAG_BYTES)),
      nonce: bytesToBase64(iv),
      tag: bytesToBase64(sealed.subarray(sealed.length - TAG_BYTES)),
    };
  }

  /**
   * @override
   * @param {EncryptedPayload} encrypted
   * @param {Uint8Array} [aad]
   * @returns {Promise<Uint8Array>}
   */
  async decrypt(encrypted, aad) {
    const { nonce, tag } = encrypted;
    if (nonce === undefined || tag === undefined || aad === undefined) throw new Error('an AES-GCM container carries its nonce, tag and AAD');
    const body = base64ToBytes(encrypted.ciphertext);
    const tagBytes = base64ToBytes(tag);
    const joined = new Uint8Array(body.length + tagBytes.length);
    joined.set(body);
    joined.set(tagBytes, body.length);
    return new Uint8Array(await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(nonce), additionalData: new Uint8Array(aad) }, this.key, joined,
    ));
  }
}

/** @returns {Promise<WebCryptoProvider>} a provider under a fresh AES-256 key */
export async function freshWebCryptoProvider() {
  const key = await globalThis.crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return new WebCryptoProvider(key);
}
