import { assertWireBounds } from '@runonflux/flux-spec';
import {
  buildIngressAttestMessage,
  MAX_INGRESS_ATTESTATION_BYTES,
} from '../signature/ingressAttestation.js';
import { assertSealedEnvelope } from '../signature/ingressSeal.js';
import { openIngressNote } from '../signature/ingressNote.js';

/** @import { SealProvider } from '@runonflux/flux-spec' */
/** @import { IngressAttestationFields } from './types.js' */
/** @import { SignatureVerifier } from './types.js' */

/**
 * IngressAttestation — a node's signed record of where an app register/update
 * entered the network.
 *
 * This is a standalone record, not part of the app-message envelope. It is
 * keyed by (hash, node): every ingress node that saw a given submission
 * produces its own attestation, so records never collide or need merging. The
 * signed content binds the app-message hash, so an attestation cannot be lifted
 * onto a different message.
 *
 * The observed source address and asserted headers travel sealed to a fluxteam
 * key (the `sealed` envelope); the node signs over that ciphertext. Any node can
 * verify and relay the record without decrypting it — only fluxteam can read the
 * source. See signature/ingressSeal.js for the sealing scheme.
 */
export class IngressAttestation {
  /** @type {string} */
  #hash;
  /** @type {number} */
  #observedAt;
  /** @type {string} */
  #node;
  /** @type {Readonly<IngressAttestationFields['sealed']>} */
  #sealed;
  /** @type {string} */
  #signature;

  /**
   * Construct from a network message or storage document.
   *
   * @param {IngressAttestationFields} doc
   * @returns {IngressAttestation}
   */
  static deserialize(doc) {
    // A peer sends these, so the wire form is bounded at the door, before the parse,
    // the construction and the signature rebuild.
    assertWireBounds(doc, MAX_INGRESS_ATTESTATION_BYTES, 'ingress attestation');

    return new IngressAttestation({
      hash: doc.hash,
      observedAt: doc.observedAt,
      node: doc.node,
      sealed: doc.sealed,
      signature: doc.signature,
    });
  }

  /** @param {IngressAttestationFields} fields */
  constructor(fields) {
    this.#hash = fields.hash;
    this.#observedAt = fields.observedAt;
    this.#node = fields.node;
    this.#sealed = fields.sealed;
    this.#signature = fields.signature;

    this.#validate();

    this.#sealed = { ...this.#sealed };
    Object.freeze(this.#sealed);
    Object.freeze(this);
  }

  #validate() {
    /** @param {unknown} v */
    const nonEmptyString = (v) => typeof v === 'string' && v.length > 0;

    if (!nonEmptyString(this.#hash)) {
      throw new Error('IngressAttestation: hash must be a non-empty string');
    }
    if (typeof this.#observedAt !== 'number' || !Number.isFinite(this.#observedAt) || this.#observedAt <= 0) {
      throw new Error('IngressAttestation: observedAt must be a positive number');
    }
    if (!nonEmptyString(this.#node)) {
      throw new Error('IngressAttestation: node must be a non-empty string');
    }
    if (!nonEmptyString(this.#signature)) {
      throw new Error('IngressAttestation: signature must be a non-empty string');
    }
    // Structural check only — the ciphertext is authenticated when fluxteam unseals.
    assertSealedEnvelope(this.#sealed);
  }

  get hash() { return this.#hash; }
  get observedAt() { return this.#observedAt; }
  get node() { return this.#node; }
  get sealed() { return this.#sealed; }
  get signature() { return this.#signature; }

  /**
   * The exact string the ingress node signed.
   * @returns {string}
   */
  get attestationPayload() {
    return buildIngressAttestMessage({
      hash: this.#hash,
      observedAt: this.#observedAt,
      node: this.#node,
      sealed: this.#sealed,
    });
  }

  /**
   * Verify the attestation signature against the attesting node's public key.
   *
   * @param {SignatureVerifier} verifyFn - (message, publicKey, signature) => boolean
   * @returns {Promise<boolean>}
   */
  async verify(verifyFn) {
    return await verifyFn(this.attestationPayload, this.#node, this.#signature) === true;
  }

  /**
   * Open the sealed note with the fluxteam key it was sealed to.
   *
   * The note is covered by the signature only as ciphertext, so what it says is
   * only ever the observed source and the asserted headers: the node and the
   * message it attests to are this record's own signed fields.
   *
   * @overload
   * @param {Uint8Array} recipientPrivateKey - 32-byte x25519 private key
   * @param {{provider: SealProvider}} opts
   * @returns {ReturnType<typeof openIngressNote>}
   * @throws {Error} when the envelope does not open under this key
   * @throws {ValidationError} when what it holds is not an ingress note
   */
  /**
   * @param {Uint8Array} recipientPrivateKey
   * @param {{provider?: SealProvider|undefined}} [opts] - absent only from an untyped caller, refused where it is opened
   * @returns {ReturnType<typeof openIngressNote>}
   */
  async open(recipientPrivateKey, { provider } = {}) {
    return openIngressNote(this.#sealed, recipientPrivateKey, { provider });
  }

  /**
   * Serialize for broadcast or storage.
   * @returns {IngressAttestationFields}
   */
  serialize() {
    return {
      hash: this.#hash,
      observedAt: this.#observedAt,
      node: this.#node,
      sealed: {
        v: this.#sealed.v,
        alg: this.#sealed.alg,
        kid: this.#sealed.kid,
        epk: this.#sealed.epk,
        n: this.#sealed.n,
        ct: this.#sealed.ct,
      },
      signature: this.#signature,
    };
  }
}
