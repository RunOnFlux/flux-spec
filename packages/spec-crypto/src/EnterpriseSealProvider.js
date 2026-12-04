import { CryptoProvider, base64ToBytes, bytesToBase64 } from '@runonflux/flux-spec';

/** @import { EnterpriseBlob } from './types.js' */

const RSA_BLOCK_BYTES = 256;
const NONCE_BYTES = 12;

/**
 * EnterpriseSealProvider — seals a v8 enterprise (private) app's contents from a
 * client, to the node key for one owner and app.
 *
 * Hand it to `SealedSpecV8.fromSpec(spec, provider)`: the sealed spec's
 * `serialize()` is then the document the owner signs, its `enterprise` field
 * this provider's blob. Nodes open the blob; its layout is:
 *
 *   base64( RSA-OAEP-SHA256( UTF-8 of base64(AES-256 key) )   256 bytes (RSA-2048)
 *           ‖ nonce                                          12 bytes
 *           ‖ AES-256-GCM ciphertext ‖ tag                   tag 16 bytes )
 *
 * The RSA block wraps the base64 TEXT of the AES key: the node base64-decodes
 * what its RSA decryption returns to get the key.
 *
 * The public key comes from a node (`POST /apps/getpublickey` with the owner and
 * app name, under an owner session), so it is correct on whatever chain that node
 * serves. A client cannot open what it seals — only a node holds the private half —
 * so `decrypt` refuses. v8 binds no authenticated data, so an
 * `aad` is refused rather than bound into a blob no node would check.
 *
 * WebCrypto only: runs in Node and in browsers.
 */
export class EnterpriseSealProvider extends CryptoProvider {
  /** @type {CryptoKey} */
  #publicKey;

  /**
   * @param {CryptoKey} publicKey - an RSA-OAEP SHA-256 public key with `encrypt` usage
   */
  constructor(publicKey) {
    super();
    if (!publicKey || publicKey.type !== 'public' || publicKey.algorithm?.name !== 'RSA-OAEP') {
      throw new Error('EnterpriseSealProvider: publicKey must be an RSA-OAEP public CryptoKey; use fromPublicKey');
    }
    this.#publicKey = publicKey;
    Object.freeze(this);
  }

  /**
   * Import a node's public key as `/apps/getpublickey` returns it: PEM, or base64
   * of the DER SubjectPublicKeyInfo.
   *
   * @param {string} key
   * @returns {Promise<EnterpriseSealProvider>}
   */
  static async fromPublicKey(key) {
    if (typeof key !== 'string' || key.trim() === '') {
      throw new Error('EnterpriseSealProvider: the public key must be a PEM or base64 DER string');
    }
    const body = key.replace(/-----(BEGIN|END) PUBLIC KEY-----/g, '').replace(/\s+/g, '');
    const publicKey = await globalThis.crypto.subtle.importKey(
      'spki', /** @type {Uint8Array<ArrayBuffer>} */ (base64ToBytes(body)), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt'],
    );
    return new EnterpriseSealProvider(publicKey);
  }

  /**
   * @param {Uint8Array} plaintext
   * @param {undefined} [aad] - refused: a v8 blob binds none
   * @returns {Promise<EnterpriseBlob>}
   * @override
   */
  async encrypt(plaintext, aad) {
    if (aad !== undefined) {
      throw new Error('EnterpriseSealProvider: a v8 enterprise blob binds no authenticated data');
    }
    if (!(plaintext instanceof Uint8Array)) {
      throw new Error('EnterpriseSealProvider: plaintext must be a Uint8Array');
    }
    const { subtle } = globalThis.crypto;
    const aesKey = globalThis.crypto.getRandomValues(new Uint8Array(32));
    const nonce = globalThis.crypto.getRandomValues(new Uint8Array(NONCE_BYTES));

    const wrapped = new Uint8Array(await subtle.encrypt(
      { name: 'RSA-OAEP' }, this.#publicKey, new TextEncoder().encode(bytesToBase64(aesKey)),
    ));
    if (wrapped.length !== RSA_BLOCK_BYTES) {
      throw new Error(`EnterpriseSealProvider: expected a ${RSA_BLOCK_BYTES}-byte RSA block (RSA-2048), got ${wrapped.length}`);
    }
    const gcmKey = await subtle.importKey('raw', aesKey, 'AES-GCM', false, ['encrypt']);
    const sealed = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: nonce }, gcmKey, /** @type {Uint8Array<ArrayBuffer>} */ (plaintext)));

    const blob = new Uint8Array(wrapped.length + nonce.length + sealed.length);
    blob.set(wrapped);
    blob.set(nonce, wrapped.length);
    blob.set(sealed, wrapped.length + nonce.length);
    return { algorithm: 'AES-256-GCM', ciphertext: bytesToBase64(blob) };
  }

  /**
   * A client cannot open a v8 enterprise blob; only a node holds the key.
   * @returns {Promise<Uint8Array>}
   * @override
   */
  async decrypt() {
    throw new Error('EnterpriseSealProvider: a client cannot open a v8 enterprise blob; only a node holds the key');
  }
}
