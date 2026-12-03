import { buildSignaturePayloadV2 } from '../signaturePayload.js';
import { buildTransportAad } from '../transport/aad.js';
import { assertContentHashDigest } from '../digest.js';
import { assertSignature } from './assertSignature.js';

/** @typedef {import('../types.js').AppSpec} AppSpec */
/** @typedef {import('../spec/FluxAppSpecBase.js').SpecBlob} SpecBlob */

/**
 * The spec an event holds, read for the transport seal only an OpenedSpec has.
 * @typedef {(import('../spec/FluxAppSpecBase.js').FluxAppSpecBase & {sealForTransport?: undefined})
 *   | import('../spec/OpenedSpec.js').OpenedSpec} EventSpec
 */

/**
 * A private spec as its sealed message carries it.
 * @typedef {Readonly<{name: string, owner: string,
 *   transportEncrypted: ReturnType<import('../transport/TransportEnvelope.js').TransportEnvelope['toJSON']>}>} SealedSpecification
 */

/**
 * AppEvent — unsigned app event (stage 1 of the three-stage lifecycle).
 *
 * Represents the intent: what operation (register/update), which spec,
 * and whether time is being purchased (extend flag). This is what the
 * frontend constructs before signing.
 *
 * Lifecycle:
 *   AppEvent → sign → SignedAppEvent → chain confirms → ConfirmedAppEvent
 */
export class AppEvent {
  #type;
  /** @type {EventSpec} */
  #spec;
  #version;
  #contentHash;
  #timestamp;
  #extend;
  /** @type {?SealedSpecification} */
  #sealedSpecification = null;

  /**
   * @param {Object} fields
   * @param {string} fields.type - "fluxappregister" or "fluxappupdate"
   * @param {AppSpec} fields.spec - a cleartext FluxAppSpecV9, or the OpenedSpec of a private one
   * @param {number} fields.version - Envelope version (2 for v9)
   * @param {string} fields.contentHash - SHA-256 of canonical spec JSON
   * @param {number} fields.timestamp - Milliseconds since epoch
   * @param {boolean} [fields.extend] - True = pay for TTL, false = config only.
   *   Required to be true on a registration, which always pays TTL; defaults
   *   to false on an update.
   */
  constructor(fields) {
    // The event carries the spec its signature authorises; a value that cannot
    // answer for its content is not a spec of any version.
    if (!fields.spec || typeof fields.spec.contentHash !== 'function') {
      throw new Error('AppEvent: spec must be a spec instance');
    }
    this.#type = fields.type;
    this.#spec = fields.spec;
    this.#version = fields.version;
    this.#contentHash = fields.contentHash;
    this.#timestamp = fields.timestamp;
    this.#extend = fields.extend === undefined ? false : fields.extend;

    if (this.#type === 'fluxappregister' && this.#extend !== true) {
      throw new Error('AppEvent: registration must have extend=true');
    }
    // The payload below is built by concatenation, so a hash that is not a
    // digest would be signed as the text "null". Refused here, at the one
    // door every construction path goes through.
    assertContentHashDigest(this.#contentHash);

    Object.freeze(this);
  }

  /**
   * The unsigned message that registers or updates an app with `spec`, signed
   * over its content hash.
   *
   * @throws {TypeError} for a sealed container, which has no content hash an owner can sign
   *
   * @param {Object} fields
   * @param {string} fields.type - "fluxappregister" or "fluxappupdate"
   * @param {AppSpec} fields.spec - a cleartext spec, or the OpenedSpec of a private one
   * @param {number} fields.timestamp - milliseconds since epoch
   * @param {boolean} [fields.extend]
   * @returns {AppEvent}
   */
  static of({
    type, spec, timestamp, extend,
  }) {
    // A sealed container answers null, because the hash is over the cleartext it
    // hides, and null is not something an owner can sign: the owner signs the
    // cleartext and the node seals it afterwards.
    const contentHash = spec.contentHash();
    if (contentHash === null) {
      throw new TypeError(
        'AppEvent.of: a sealed container has no owner-signable content hash — '
        + 'build the message from the cleartext spec or its OpenedSpec',
      );
    }
    return new AppEvent({
      type, spec, version: 2, contentHash, timestamp, extend,
    });
  }

  get type() { return this.#type; }
  get version() { return this.#version; }
  /** @returns {AppSpec} */
  get spec() { return this.#spec; }
  get contentHash() { return this.#contentHash; }
  get timestamp() { return this.#timestamp; }
  get extend() { return this.#extend; }

  get isRegistration() { return this.#type === 'fluxappregister'; }
  get isUpdate() { return this.#type === 'fluxappupdate'; }

  get isEncrypted() { return this.#spec.isEncrypted; }

  /**
   * Build the signature payload.
   * type + "2" + contentHash + timestamp + (extend ? "1" : "0")
   */
  get signaturePayload() {
    return buildSignaturePayloadV2(
      this.#type, this.#version, this.#contentHash, this.#timestamp, this.#extend,
    );
  }

  /**
   * The message a node takes at its register or update door: this event with
   * the owner's signature over `signaturePayload`, its spec in the sparse form
   * a submission carries.
   *
   * @param {string} signature - the owner's signature, base64
   * @returns {{type: string, version: number, appSpecification: SpecBlob,
   *   contentHash: string, timestamp: number, extend: boolean, signature: string}}
   */
  submission(signature) {
    assertSignature(signature, 'AppEvent');
    return { ...this.verifyRequest(), signature };
  }

  /**
   * What a node's verify route takes to check this message before it is
   * signed: the submission without its signature.
   *
   * @returns {{type: string, version: number, appSpecification: SpecBlob,
   *   contentHash: string, timestamp: number, extend: boolean}}
   */
  verifyRequest() {
    return {
      type: this.#type,
      version: this.#version,
      appSpecification: this.#wireSpecification(),
      contentHash: this.#contentHash,
      timestamp: this.#timestamp,
      extend: this.#extend,
    };
  }

  /**
   * This message with its private spec sealed to a node key the network
   * attested, bound to the message's content hash, time and type. The sealed
   * message's bodies carry `{ name, owner, transportEncrypted }` and nothing
   * else of the spec.
   *
   * @param {import('../transport/TransportCryptoProvider.js').TransportCryptoProvider} provider
   * @param {import('../transport/recipient.js').AttestedTransportKey} recipient
   * @returns {Promise<AppEvent>}
   */
  async sealedTo(provider, recipient) {
    if (typeof this.#spec.sealForTransport !== 'function') {
      throw new Error('AppEvent.sealedTo: only a private spec (an OpenedSpec) is sealed for transport');
    }
    if (this.#sealedSpecification !== null) {
      throw new Error('AppEvent.sealedTo: this message is already sealed');
    }
    const envelope = await this.#spec.sealForTransport({
      provider,
      recipient,
      aad: buildTransportAad({ contentHash: this.#contentHash, timestamp: this.#timestamp, type: this.#type }),
    });
    const sealed = new AppEvent({
      type: this.#type,
      spec: this.#spec,
      version: this.#version,
      contentHash: this.#contentHash,
      timestamp: this.#timestamp,
      extend: this.#extend,
    });
    sealed.#sealedSpecification = Object.freeze({
      name: this.#spec.name, owner: this.#spec.owner, transportEncrypted: envelope.toJSON(),
    });
    return sealed;
  }

  /**
   * The spec as this message carries it: sparse in the clear, or sealed for a private app.
   * @returns {SpecBlob}
   */
  #wireSpecification() {
    if (this.#sealedSpecification !== null) return this.#sealedSpecification;
    if (this.#spec.isEncrypted) {
      throw new Error('AppEvent: a private spec is carried sealed; build its message with appEventFor and a seal');
    }
    return /** @type {import('../spec/FluxAppSpecBase.js').FluxAppSpecBase} */ (this.#spec).serialize();
  }
}
