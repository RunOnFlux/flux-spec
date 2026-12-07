import {
  CipherSuite, DhkemX25519HkdfSha256, HkdfSha256, Aes256Gcm,
} from '@hpke/core';
import { gcm } from '@noble/ciphers/aes.js';
import { randomBytes } from '@noble/hashes/utils.js';
import {
  TransportCryptoProvider,
  TransportEnvelope,
  TRANSPORT_ALGORITHM,
  TRANSPORT_EXPORT_LABEL,
  AES_GCM_NONCE_BYTES,
} from '@runonflux/flux-spec';

/** @import { TransportSealArgs } from './types.js' */

const EXPORT_KEY_BYTES = 32;
const encode = (/** @type {string} */ text) => new TextEncoder().encode(text);

/**
 * HpkeTransportProvider — a client's side of the v9 transport channel, both
 * directions, as a node opens and seals them:
 *
 *   - seal (client → node): a submission sealed to a node's attested X25519
 *     transport key. HPKE in export mode agrees a key under
 *     TRANSPORT_EXPORT_LABEL, and the plaintext is AES-256-GCM'd under it with
 *     a fresh 12-byte nonce, which the envelope carries. The base class admits
 *     only a TransportRecipient, so a client seals only to a key the network
 *     attested (`verifyTransportPubkeyAttestation`).
 *   - open (node → client): a view sealed to this provider's throwaway X25519
 *     key, which the app's owner signs (`buildViewerKeyMessage`) and the client
 *     presents. HPKE single-shot, so the envelope carries no nonce.
 *
 * The suite is TRANSPORT_ALGORITHM's — DHKEM(X25519, HKDF-SHA256),
 * HKDF-SHA256, AES-256-GCM — on @hpke/core, the library the node uses. Each
 * provider holds its own key pair, made by `create` and kept in memory only, so
 * one provider is one viewing session.
 */
export class HpkeTransportProvider extends TransportCryptoProvider {
  /** @type {CipherSuite} */
  #suite;

  /** @type {CryptoKey} */
  #privateKey;

  /** @type {Uint8Array} */
  #publicKey;

  /**
   * A provider with a fresh throwaway key pair.
   *
   * @returns {Promise<HpkeTransportProvider>}
   */
  static async create() {
    const kem = new DhkemX25519HkdfSha256();
    const suite = new CipherSuite({ kem, kdf: new HkdfSha256(), aead: new Aes256Gcm() });
    const keyPair = await suite.kem.generateKeyPair();
    const publicKey = new Uint8Array(await suite.kem.serializePublicKey(keyPair.publicKey));
    return new HpkeTransportProvider(suite, keyPair.privateKey, publicKey);
  }

  /**
   * @private
   * @param {CipherSuite} suite
   * @param {CryptoKey} privateKey
   * @param {Uint8Array} publicKey
   */
  constructor(suite, privateKey, publicKey) {
    super();
    if (!suite || !privateKey || !(publicKey instanceof Uint8Array)) {
      throw new Error('HpkeTransportProvider: use HpkeTransportProvider.create()');
    }
    this.#suite = suite;
    this.#privateKey = privateKey;
    this.#publicKey = publicKey;
  }

  /**
   * The throwaway key a node seals a view to: what the owner signs and the
   * request carries in `flux-transport-pubkey`.
   *
   * @returns {Uint8Array} 32 bytes, a fresh copy
   */
  get publicKey() {
    return Uint8Array.from(this.#publicKey);
  }

  /**
   * @param {TransportSealArgs} args
   * @returns {Promise<TransportEnvelope>}
   * @override
   */
  async sealToKey({ plaintext, aad, publicKey, info }) {
    assertBytes({ plaintext, aad });
    const recipientPublicKey = await this.#suite.kem.deserializePublicKey(publicKey);
    const sender = await this.#suite.createSenderContext({ recipientPublicKey, info: encode(info) });
    const key = new Uint8Array(await sender.export(encode(TRANSPORT_EXPORT_LABEL), EXPORT_KEY_BYTES));
    const nonce = randomBytes(AES_GCM_NONCE_BYTES);
    return new TransportEnvelope({
      algorithm: TRANSPORT_ALGORITHM,
      encapsulatedKey: new Uint8Array(sender.enc),
      nonce,
      ciphertext: gcm(key, nonce, aad).encrypt(plaintext),
    });
  }

  /**
   * Open a view sealed to this provider's key.
   *
   * @param {Object} args
   * @param {TransportEnvelope} args.envelope
   * @param {Uint8Array} args.aad - `buildSpecViewAad` of the response's appName and timestamp
   * @param {string} args.info - SPEC_VIEW_INFO
   * @returns {Promise<Uint8Array>} plaintext
   * @throws {Error} when the envelope is a submission (it carries a nonce), or
   *   does not open under this key, `info` and `aad`
   * @override
   */
  async open({ envelope, aad, info }) {
    if (!(envelope instanceof TransportEnvelope)) {
      throw new Error('HpkeTransportProvider.open: envelope must be a TransportEnvelope');
    }
    assertBytes({ aad });
    if (envelope.nonce !== null) {
      throw new Error('HpkeTransportProvider.open: the envelope is a submission sealed to a node, not a view sealed to this key');
    }
    try {
      const recipient = await this.#suite.createRecipientContext({
        recipientKey: this.#privateKey,
        enc: envelope.encapsulatedKey,
        info: encode(info),
      });
      return new Uint8Array(await recipient.open(envelope.ciphertext, aad));
    } catch (cause) {
      throw new Error('HpkeTransportProvider.open: the envelope does not open under this key, info and aad', { cause });
    }
  }
}

/** @param {Record<string, unknown>} fields */
function assertBytes(fields) {
  for (const [name, value] of Object.entries(fields)) {
    if (!(value instanceof Uint8Array)) {
      throw new Error(`HpkeTransportProvider: ${name} must be a Uint8Array`);
    }
  }
}
