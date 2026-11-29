import {
  CipherSuite, DhkemX25519HkdfSha256, HkdfSha256, Aes256Gcm,
} from '@hpke/core';
import { ed25519 } from '@noble/curves/ed25519.js';
import {
  Chain,
  TRANSPORT_ATTESTATION_MAX_AGE_MS,
  attestationDigest,
  base64ToBytes,
  bytesToBase64,
  verifyTransportPubkeyAttestation,
} from '@runonflux/flux-spec';
import { exportSubmissionKey, openSubmission, sealView } from '../transportNode.js';

/**
 * TestTransportNode — an ArcaneOS node's side of the v9 transport channel, for
 * testing a client against.
 *
 * It holds an X25519 transport key and an Ed25519 attestation key, and its
 * `chain` names that attestation key as the network's, so a client checking
 * the key it offers with `verifyTransportPubkeyAttestation` on `chain` accepts
 * it as it would a real node's. The chain takes mainnet's block times and
 * follows its rule heights. It opens submissions and seals views with the node functions
 * this package exports, so a test built on it exercises the same code a node
 * runs.
 *
 * Unlike a real node, it offers one transport key for every app and owner.
 * Generated fresh, never stored: a test key protects nothing real.
 */
export class TestTransportNode {
  #privateKey;
  #publicKey;
  #attestationKey;
  #chain;

  /**
   * @param {{name?: string}} [options] - the test chain's name
   * @returns {Promise<TestTransportNode>}
   */
  static async create({ name = 'transport-test' } = {}) {
    const hpke = new CipherSuite({ kem: new DhkemX25519HkdfSha256(), kdf: new HkdfSha256(), aead: new Aes256Gcm() });
    const keyPair = await hpke.kem.generateKeyPair();
    const publicKey = new Uint8Array(await hpke.kem.serializePublicKey(keyPair.publicKey));
    const attestationKey = ed25519.utils.randomSecretKey();
    const [pow, pon] = Chain.MAIN.blockTimes;
    const chain = new Chain({
      name,
      powBlockSeconds: pow.seconds,
      ponBlockSeconds: pon.seconds,
      ponActivationHeight: pon.fromHeight,
      rulesOf: Chain.MAIN.name,
      attestationKeys: { default: bytesToBase64(ed25519.getPublicKey(attestationKey)) },
    });
    return new TestTransportNode(keyPair.privateKey, publicKey, attestationKey, chain);
  }

  constructor(privateKey, publicKey, attestationKey, chain) {
    this.#privateKey = privateKey;
    this.#publicKey = publicKey;
    this.#attestationKey = attestationKey;
    this.#chain = chain;
    Object.freeze(this);
  }

  /** The chain whose attestation key signs this node's transport key. */
  get chain() { return this.#chain; }

  /**
   * The transport key for an app and owner, as a node's
   * `GET /apps/transportpubkey/:appname?fluxid=` answers it.
   *
   * @param {{appName: string, fluxID: string, timestamp?: number}} fields -
   *   `timestamp` in unix seconds, now when absent
   * @returns {{publicKey: string, timestamp: number, attestation: string}} base64 key and attestation
   */
  offer({ appName, fluxID, timestamp = Math.floor(Date.now() / 1000) }) {
    const digest = attestationDigest({
      appName, fluxID, publicKey: this.#publicKey, timestamp,
    });
    return {
      publicKey: bytesToBase64(this.#publicKey),
      timestamp,
      attestation: bytesToBase64(ed25519.sign(digest, this.#attestationKey)),
    };
  }

  /**
   * The key a client seals to, checked as a client checks it.
   *
   * @param {{appName: string, fluxID: string}} fields
   * @returns {Promise<import('@runonflux/flux-spec').AttestedTransportKey>}
   */
  async attestedKey({ appName, fluxID }) {
    const offered = this.offer({ appName, fluxID });
    return verifyTransportPubkeyAttestation({
      appName,
      fluxID,
      publicKey: base64ToBytes(offered.publicKey),
      timestamp: offered.timestamp,
      attestation: base64ToBytes(offered.attestation),
      chain: this.#chain,
      maxAgeMs: TRANSPORT_ATTESTATION_MAX_AGE_MS,
    });
  }

  /**
   * Open a submission sealed to this node's transport key.
   *
   * @param {{envelope: import('@runonflux/flux-spec').TransportEnvelope, aad: Uint8Array}} args
   * @returns {Promise<Uint8Array>} plaintext
   */
  async open({ envelope, aad }) {
    const key = await exportSubmissionKey({ privateKey: this.#privateKey, encapsulatedKey: envelope.encapsulatedKey });
    return openSubmission({ envelope, aad, key });
  }

  /**
   * Seal an answer to a viewer's key.
   *
   * @param {{plaintext: Uint8Array, aad: Uint8Array, publicKey: Uint8Array, info: string}} args
   * @returns {Promise<import('@runonflux/flux-spec').TransportEnvelope>}
   */
  sealView(args) {
    return sealView(args);
  }
}
