import { assertSignature, buildSignaturePayload } from '@runonflux/flux-spec';

/** The envelope version a v1-v8 message is carried in. */
const LEGACY_ENVELOPE_VERSION = 1;

/**
 * AppEventLegacy — an unsigned v1-v8 message (envelope version 1): what an
 * owner signs to register or update an app. Signed, it is a
 * SignedAppEventLegacy; paid for, a ConfirmedAppEventLegacy.
 *
 * The owner signs the type, the envelope version, the spec's canonical form
 * and the timestamp as one text. A v1-v8 message has no `extend` flag: the
 * term it buys is the spec's own `expire`.
 */
export class AppEventLegacy {
  #type;
  #spec;
  #timestamp;

  /**
   * @param {Object} fields
   * @param {string} fields.type - "fluxappregister" or "fluxappupdate"
   * @param {Object} fields.spec - a v1-v8 spec instance, cleartext or sealed
   * @param {number} fields.timestamp - milliseconds since epoch
   */
  constructor({ type, spec, timestamp }) {
    // A private v8 spec is sealed before its owner signs it, and the signature
    // covers the sealed form; readable, it has no form this message may carry.
    if (spec && spec.isEncrypted && !spec.sealed) {
      throw new Error('AppEventLegacy: a private spec is signed sealed; build its message with appEventFor and a seal');
    }
    // A legacy message signs over the spec's canonical form, so a spec with
    // none cannot be carried by one.
    if (!spec || typeof spec.toCanonical !== 'function' || spec.toCanonical() == null) {
      throw new Error('AppEventLegacy: this spec has no canonical form for a legacy message to sign over');
    }
    this.#type = type;
    this.#spec = spec;
    this.#timestamp = timestamp;
    Object.freeze(this);
  }

  get type() { return this.#type; }
  get version() { return LEGACY_ENVELOPE_VERSION; }
  get spec() { return this.#spec; }
  get timestamp() { return this.#timestamp; }

  get isRegistration() { return this.#type === 'fluxappregister'; }
  get isUpdate() { return this.#type === 'fluxappupdate'; }

  /** The text the owner signs. */
  get signaturePayload() {
    return buildSignaturePayload(this.#type, LEGACY_ENVELOPE_VERSION, this.#spec.toCanonical(), this.#timestamp);
  }

  /**
   * The message a node takes at its register or update door: this event with
   * the owner's signature over `signaturePayload`, its spec in the canonical
   * form the signature covers.
   *
   * @param {string} signature - the owner's signature, base64
   * @returns {{type: string, version: number, appSpecification: Object,
   *   timestamp: number, signature: string}}
   */
  submission(signature) {
    assertSignature(signature, 'AppEventLegacy');
    return {
      type: this.#type,
      version: LEGACY_ENVELOPE_VERSION,
      appSpecification: this.#spec.toCanonical(),
      timestamp: this.#timestamp,
      signature,
    };
  }

  /**
   * What a node's verify route takes to check this message before it is
   * signed: the spec, in the canonical form the signature will cover.
   *
   * @returns {Object}
   */
  verifyRequest() {
    return this.#spec.toCanonical();
  }
}

/**
 * How a v1-v8 message is built: each legacy version registers it
 * (FluxAppSpecBase.registerMessage). `build` takes a spec carried as it is,
 * cleartext or sealed by its owner.
 */
export const LEGACY_MESSAGE = Object.freeze({
  build: ({ type, spec, timestamp }) => new AppEventLegacy({ type, spec, timestamp }),
});

/**
 * How a v8 message is built: as a v1-v8 one, and a private v8 spec sealed to
 * the node key under the enterprise key, its signature over the sealed form.
 */
export const V8_MESSAGE = Object.freeze({
  ...LEGACY_MESSAGE,
  seal: async ({ type, spec, timestamp }, { provider }) => new AppEventLegacy({
    type, spec: await spec.seal(provider), timestamp,
  }),
});
