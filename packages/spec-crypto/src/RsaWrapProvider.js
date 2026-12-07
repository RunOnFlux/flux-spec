import { CryptoProvider, base64ToBytes, bytesToBase64 } from '@runonflux/flux-spec';

/** @import { RsaWrappedBlob } from './types.js' */
/** @import { EncryptedPayload } from '@runonflux/flux-spec' */

const RSA_BLOCK_BYTES = 256;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const AES_KEY_BYTES = 32;

/**
 * RsaWrapProvider — a client's end of a v8 private app's channel
 * (`VIEW_MECHANISM.RSA_WRAP`), both ways, under the node key for one app and owner.
 *
 * Sealing: pass it as the seal of the private spec's message (`appEventFor`), or
 * to `SealedSpecV8.fromSpec(spec, provider)`. `encrypt` writes the blob nodes open:
 *
 *   base64( RSA-OAEP-SHA256( UTF-8 of base64(AES-256 key) )   256 bytes (RSA-2048)
 *           ‖ nonce                                          12 bytes
 *           ‖ AES-256-GCM ciphertext ‖ tag                   tag 16 bytes )
 *
 * The RSA block wraps the base64 TEXT of the AES key: the node base64-decodes
 * what its RSA decryption returns to get the key.
 *
 * Viewing: `viewKey()` is the `enterprise-key` header of an owner's
 * `GET /apps/appspecifications/:name/true`, a one-off AES key wrapped the same
 * way. The node answers with the stored record, its `enterprise` the spec's
 * contents sealed under that key as `nonce ‖ ciphertext ‖ tag`, with no RSA block
 * because this provider holds the key. Read the answer as a `RegisteredSpec` and
 * `decrypt` its spec with this provider: the result is the owner's `OpenedSpec`.
 *
 * The public key comes from a node (`POST /apps/getpublickey` with the owner and
 * app name, under a user session). The key differs per owner: seal to the owner
 * the spec names, and view under the app's ORIGINAL owner, the owner of its latest
 * registration message (`GET /apps/apporiginalowner/:name`), which is the key a
 * node unwraps a view key with.
 *
 * v8 binds no authenticated data, so an `aad` is refused rather than bound into
 * bytes no node would check. WebCrypto only: runs in Node and in browsers.
 */
export class RsaWrapProvider extends CryptoProvider {
  /** @type {CryptoKey} */
  #publicKey;

  /** @type {?CryptoKey} the AES key of the last `viewKey()`, which only this provider can use */
  #viewKey = null;

  /**
   * @param {CryptoKey} publicKey - an RSA-OAEP SHA-256 public key with `encrypt` usage
   */
  constructor(publicKey) {
    super();
    if (!publicKey || publicKey.type !== 'public' || publicKey.algorithm?.name !== 'RSA-OAEP') {
      throw new Error('RsaWrapProvider: publicKey must be an RSA-OAEP public CryptoKey; use fromPublicKey');
    }
    this.#publicKey = publicKey;
    Object.freeze(this);
  }

  /**
   * Import a node's public key as `/apps/getpublickey` returns it: PEM, or base64
   * of the DER SubjectPublicKeyInfo.
   *
   * @param {string} key
   * @returns {Promise<RsaWrapProvider>}
   */
  static async fromPublicKey(key) {
    if (typeof key !== 'string' || key.trim() === '') {
      throw new Error('RsaWrapProvider: the public key must be a PEM or base64 DER string');
    }
    const body = key.replace(/-----(BEGIN|END) PUBLIC KEY-----/g, '').replace(/\s+/g, '');
    const publicKey = await globalThis.crypto.subtle.importKey(
      'spki', base64ToBytes(body), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt'],
    );
    return new RsaWrapProvider(publicKey);
  }

  /**
   * An AES-256 key's bytes wrapped for the node: RSA-OAEP over their base64 text.
   *
   * @param {Uint8Array<ArrayBuffer>} aesKey
   * @returns {Promise<Uint8Array<ArrayBuffer>>}
   */
  async #wrap(aesKey) {
    const wrapped = new Uint8Array(await globalThis.crypto.subtle.encrypt(
      { name: 'RSA-OAEP' }, this.#publicKey, new TextEncoder().encode(bytesToBase64(aesKey)),
    ));
    if (wrapped.length !== RSA_BLOCK_BYTES) {
      throw new Error(`RsaWrapProvider: expected a ${RSA_BLOCK_BYTES}-byte RSA block (RSA-2048), got ${wrapped.length}`);
    }
    return wrapped;
  }

  /**
   * Seal plaintext to the node: the blob a v8 private spec stores.
   *
   * @param {Uint8Array<ArrayBuffer>} plaintext
   * @param {undefined} [aad] - refused: a v8 blob binds none
   * @returns {Promise<RsaWrappedBlob>}
   * @override
   */
  async encrypt(plaintext, aad) {
    if (aad !== undefined) {
      throw new Error('RsaWrapProvider: a v8 blob binds no authenticated data');
    }
    if (!(plaintext instanceof Uint8Array)) {
      throw new Error('RsaWrapProvider: plaintext must be a Uint8Array');
    }
    const { subtle } = globalThis.crypto;
    const aesKey = globalThis.crypto.getRandomValues(new Uint8Array(AES_KEY_BYTES));
    const nonce = globalThis.crypto.getRandomValues(new Uint8Array(NONCE_BYTES));

    const wrapped = await this.#wrap(aesKey);
    const gcmKey = await subtle.importKey('raw', aesKey, 'AES-GCM', false, ['encrypt']);
    aesKey.fill(0);
    const sealed = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: nonce }, gcmKey, plaintext));

    const blob = new Uint8Array(wrapped.length + nonce.length + sealed.length);
    blob.set(wrapped);
    blob.set(nonce, wrapped.length);
    blob.set(sealed, wrapped.length + nonce.length);
    return { algorithm: 'AES-256-GCM', ciphertext: bytesToBase64(blob) };
  }

  /**
   * The `enterprise-key` header value for one view: a fresh AES-256 key, wrapped
   * for the node. The provider keeps the key, unexportable, to open the answer;
   * each call replaces it, so an answer opens only with the provider whose last
   * `viewKey()` it was sealed under.
   *
   * @returns {Promise<string>} base64 of the wrapped key
   */
  async viewKey() {
    const aesKey = globalThis.crypto.getRandomValues(new Uint8Array(AES_KEY_BYTES));
    const wrapped = await this.#wrap(aesKey);
    this.#viewKey = await globalThis.crypto.subtle.importKey('raw', aesKey, 'AES-GCM', false, ['decrypt']);
    aesKey.fill(0);
    return bytesToBase64(wrapped);
  }

  /**
   * Open a node's answer to a view: `nonce ‖ ciphertext ‖ tag` under the key of
   * the last `viewKey()`. A blob sealed to the node cannot be opened here: only a
   * node holds the RSA private key.
   *
   * @param {EncryptedPayload} encrypted
   * @param {undefined} [aad] - refused: a v8 view binds none
   * @returns {Promise<Uint8Array>}
   * @override
   */
  async decrypt(encrypted, aad) {
    if (aad !== undefined) {
      throw new Error('RsaWrapProvider: a v8 view binds no authenticated data');
    }
    if (this.#viewKey === null) {
      throw new Error('RsaWrapProvider: no view key; send viewKey() with the view request first');
    }
    /** @type {?Uint8Array<ArrayBuffer>} */
    let bytes = null;
    try {
      if (typeof encrypted?.ciphertext === 'string') bytes = base64ToBytes(encrypted.ciphertext);
    } catch {
      bytes = null;
    }
    if (bytes === null || bytes.length < NONCE_BYTES + TAG_BYTES) {
      throw new Error('RsaWrapProvider: a view is base64 of nonce, ciphertext and tag');
    }
    try {
      return new Uint8Array(await globalThis.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: bytes.subarray(0, NONCE_BYTES) }, this.#viewKey, bytes.subarray(NONCE_BYTES),
      ));
    } catch {
      throw new Error('RsaWrapProvider: the view does not open under this provider\'s view key');
    }
  }
}
