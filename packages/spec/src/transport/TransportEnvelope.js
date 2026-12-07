import {
  TRANSPORT_ALGORITHM,
  X25519_PUBKEY_BYTES,
  AES_GCM_TAG_BYTES,
  AES_GCM_NONCE_BYTES,
} from './constants.js';
import { bytesToBase64, base64ToBytes } from '../bytes.js';

/**
 * TransportEnvelope — on-wire shape for an HPKE transport payload.
 *
 * Two legs share this shape:
 *
 *   Submission (frontend → node), HPKE EXPORT mode — 4 fields:
 *   {
 *     algorithm:       "HPKE-X25519-HKDF-SHA256-AES256GCM",
 *     encapsulatedKey: base64(<32-byte X25519 ephemeral pubkey>),
 *     nonce:           base64(<12-byte AES-GCM nonce>),
 *     ciphertext:      base64(<ciphertext || GCM-tag>),
 *   }
 *
 *   View (node → frontend), HPKE single-shot seal — 3 fields (HPKE manages
 *   its own nonce internally, so there is none on the wire):
 *   {
 *     algorithm, encapsulatedKey, ciphertext
 *   }
 *
 * So `nonce` is OPTIONAL — present for the export/submission leg, absent for
 * the seal/view leg. `ciphertext` is always raw ciphertext with the 16-byte
 * GCM tag appended (ct || tag).
 *
 * This class represents that shape in JavaScript (raw bytes as `Uint8Array`),
 * validates invariants on construction, and handles the base64 <-> bytes
 * conversion at the wire boundary.
 *
 * **What this class does NOT do**: actually export/seal or open. Crypto
 * primitives live in `TransportCryptoProvider` implementations (hpke-js on the
 * frontend; node-side key export + local AES-256-GCM on the backend). This
 * class only owns shape, not operations.
 */
export class TransportEnvelope {
  /** @type {typeof import('./constants.js').TRANSPORT_ALGORITHM} */
  #algorithm;
  /** @type {Uint8Array} */
  #encapsulatedKey;
  /** @type {Uint8Array | null} */
  #nonce;
  /** @type {Uint8Array} */
  #ciphertext;

  /**
   * @param {Object} fields
   * @param {string} fields.algorithm      - Must equal TRANSPORT_ALGORITHM.
   * @param {Uint8Array} fields.encapsulatedKey - 32-byte X25519 ephemeral pubkey.
   * @param {Uint8Array} [fields.nonce]    - 12-byte AES-GCM nonce; required for the
   *                                         export/submission leg, omitted for the
   *                                         seal/view leg.
   * @param {Uint8Array} fields.ciphertext - Raw ciphertext with the GCM tag
   *                                         appended (ct || tag), minimum
   *                                         AES_GCM_TAG_BYTES in length.
   */
  constructor({ algorithm, encapsulatedKey, nonce, ciphertext }) {
    if (algorithm !== TRANSPORT_ALGORITHM) {
      throw new Error(
        `TransportEnvelope: unknown algorithm '${algorithm}', expected '${TRANSPORT_ALGORITHM}'`
      );
    }
    if (!(encapsulatedKey instanceof Uint8Array)) {
      throw new Error('TransportEnvelope: encapsulatedKey must be a Uint8Array');
    }
    if (encapsulatedKey.length !== X25519_PUBKEY_BYTES) {
      throw new Error(
        `TransportEnvelope: encapsulatedKey must be ${X25519_PUBKEY_BYTES} bytes, got ${encapsulatedKey.length}`
      );
    }
    if (nonce !== undefined && nonce !== null) {
      if (!(nonce instanceof Uint8Array)) {
        throw new Error('TransportEnvelope: nonce must be a Uint8Array');
      }
      if (nonce.length !== AES_GCM_NONCE_BYTES) {
        throw new Error(
          `TransportEnvelope: nonce must be ${AES_GCM_NONCE_BYTES} bytes, got ${nonce.length}`
        );
      }
    }
    if (!(ciphertext instanceof Uint8Array)) {
      throw new Error('TransportEnvelope: ciphertext must be a Uint8Array');
    }
    if (ciphertext.length < AES_GCM_TAG_BYTES) {
      throw new Error(
        `TransportEnvelope: ciphertext must be at least ${AES_GCM_TAG_BYTES} bytes (GCM tag), got ${ciphertext.length}`
      );
    }

    this.#algorithm = algorithm;
    this.#encapsulatedKey = encapsulatedKey;
    this.#nonce = (nonce === undefined || nonce === null) ? null : nonce;
    this.#ciphertext = ciphertext;
  }

  get algorithm() { return this.#algorithm; }
  get encapsulatedKey() { return this.#encapsulatedKey; }
  get nonce() { return this.#nonce; }
  get ciphertext() { return this.#ciphertext; }

  /**
   * Serialise to the on-wire JSON shape. Raw bytes become base64 strings.
   * `nonce` is emitted only when present (export/submission leg).
   *
   * @returns {{ algorithm: string, encapsulatedKey: string, nonce?: string, ciphertext: string }}
   */
  toJSON() {
    const algorithm = this.#algorithm;
    const encapsulatedKey = bytesToBase64(this.#encapsulatedKey);
    if (this.#nonce) {
      const nonce = bytesToBase64(this.#nonce);
      return { algorithm, encapsulatedKey, nonce, ciphertext: bytesToBase64(this.#ciphertext) };
    }
    return { algorithm, encapsulatedKey, ciphertext: bytesToBase64(this.#ciphertext) };
  }

  /**
   * Parse an on-wire JSON object into a validated envelope. `nonce` is optional
   * (present for the export/submission leg, absent for the seal/view leg).
   *
   * @param {unknown} obj - the envelope as received
   * @returns {TransportEnvelope}
   */
  static fromJSON(obj) {
    if (obj === null || typeof obj !== 'object') {
      throw new Error('TransportEnvelope.fromJSON: input must be an object');
    }
    /** @param {string} key @returns {string} */
    const base64 = (key) => {
      const value = Reflect.get(obj, key);
      if (typeof value !== 'string') throw new Error(`TransportEnvelope.fromJSON: field '${key}' must be a base64 string`);
      return value;
    };
    const algorithm = base64('algorithm');
    const encapsulatedKey = base64('encapsulatedKey');
    const ciphertext = base64('ciphertext');
    const nonce = Reflect.get(obj, 'nonce');
    if (nonce !== undefined && typeof nonce !== 'string') {
      throw new Error("TransportEnvelope.fromJSON: field 'nonce' must be a base64 string when present");
    }
    return new TransportEnvelope({
      algorithm,
      encapsulatedKey: base64ToBytes(encapsulatedKey),
      nonce: nonce === undefined ? undefined : base64ToBytes(nonce),
      ciphertext: base64ToBytes(ciphertext),
    });
  }
}
