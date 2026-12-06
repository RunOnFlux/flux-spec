import { assert, expect } from 'chai';
// The package entry, with flux-spec-backend not loaded: what a browser has.
import {
  Chain, CryptoProvider, FluxAppSpecV9, SealedSpecV9, bytesToBase64, base64ToBytes,
} from '../../src/index.js';

/** @typedef {import('../../src/provider/types.js').EncryptedPayload} EncryptedPayload */

const TAG_BYTES = 16;

/**
 * AES-256-GCM through WebCrypto, binding the AAD; records the byte arrays it is handed.
 */
class WebCryptoProvider extends CryptoProvider {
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

const privateDocument = () => ({
  version: 9,
  name: 'sealedapp',
  description: 'a private app sealed without the backend',
  owner: '196GJWyLxzAw3MirTT7Bqs2iGpUQio29GH',
  instances: 3,
  ttl: 2592000,
  contacts: { email: ['admin@example.com'] },
  components: {
    web: {
      name: 'web', description: 'Web', image: 'nginx:latest', cpu: 0.5, memory: 300, rootFsGb: 2, imageAuth: 'registryuser:hunter2',
    },
  },
});

describe('a private v9 spec seals with only the spec package loaded', () => {
  /** @type {WebCryptoProvider} */
  let provider;
  before(async () => {
    const key = await globalThis.crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    provider = new WebCryptoProvider(key);
  });

  it('seals a new private spec as its version\'s sealed class, and opens back to the same spec', async () => {
    const opened = FluxAppSpecV9.fromPrivateSubmission(privateDocument(), { chain: Chain.MAIN });
    const sealed = await opened.seal(provider);
    assert.instanceOf(sealed, SealedSpecV9);
    expect(sealed.name).to.equal('sealedapp');
    expect(sealed.chain).to.equal(Chain.MAIN);
    expect(JSON.stringify(sealed.serialize())).to.not.include('hunter2');

    const reopened = await sealed.decrypt(provider);
    expect(reopened.toCanonical()).to.deep.equal(opened.toCanonical());
  });

  it('reseals an opened spec by the sealed spec it came from', async () => {
    const opened = FluxAppSpecV9.fromPrivateSubmission(privateDocument(), { chain: Chain.MAIN });
    const resealed = await (await (await opened.seal(provider)).decrypt(provider)).seal(provider);
    assert.instanceOf(resealed, SealedSpecV9);
    expect((await resealed.decrypt(provider)).toCanonical()).to.deep.equal(opened.toCanonical());
  });

  it('hands the provider plain Uint8Arrays, which a browser has', async () => {
    const opened = FluxAppSpecV9.fromPrivateSubmission(privateDocument(), { chain: Chain.MAIN });
    provider.handed.length = 0;
    await opened.seal(provider);
    expect(provider.handed).to.have.lengthOf(2);
    for (const bytes of provider.handed) expect(bytes.constructor).to.equal(Uint8Array);
  });
});
