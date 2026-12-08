import { APP_EVENT_TYPE } from './appEventType.js';
import { buildSignaturePayload } from '../signaturePayload.js';
import { CryptoProvider } from '../provider/CryptoProvider.js';
import { OpenedSpec } from '../spec/OpenedSpec.js';
import { assertSignature } from './assertSignature.js';
import { ValidationPurpose } from '../ValidationPurpose.js';

/** @import { SpecDocument, MessageBuilder, LegacyEventFields } from '../spec/types.js' */

/** The envelope version a v1-v8 message is carried in. */
const LEGACY_ENVELOPE_VERSION = /** @type {const} */ (1);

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
  /** @type {LegacyEventFields['type']} */
  #type;
  /** @type {LegacyEventFields['spec']} */
  #spec;
  /** @type {number} */
  #timestamp;

  /**
   * @param {LegacyEventFields} fields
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
  /** @returns {1} */
  get version() { return LEGACY_ENVELOPE_VERSION; }
  get spec() { return this.#spec; }
  get timestamp() { return this.#timestamp; }

  get isRegistration() { return this.#type === APP_EVENT_TYPE.REGISTER; }
  get isUpdate() { return this.#type === APP_EVENT_TYPE.UPDATE; }

  /**
   * The text the owner signs.
   * @returns {string}
   */
  get signaturePayload() {
    return buildSignaturePayload(this.#type, LEGACY_ENVELOPE_VERSION, this.#canonical(), this.#timestamp);
  }

  /**
   * The spec's canonical form, which the constructor has seen is there.
   * @returns {SpecDocument}
   */
  #canonical() {
    const canonical = this.#spec.toCanonical();
    if (canonical === null) throw new Error('AppEventLegacy: this spec has no canonical form for a legacy message to sign over');
    return canonical;
  }

  /**
   * The message a node takes at its register or update door: this event with
   * the owner's signature over `signaturePayload`, its spec in the canonical
   * form the signature covers.
   *
   * @param {string} signature - the owner's signature, base64
   * @returns {{type: 'fluxappregister'|'fluxappupdate', version: 1, appSpecification: SpecDocument,
   *   timestamp: number, signature: string}}
   */
  submission(signature) {
    assertSignature(signature, 'AppEventLegacy');
    return {
      type: this.#type,
      version: LEGACY_ENVELOPE_VERSION,
      appSpecification: this.#canonical(),
      timestamp: this.#timestamp,
      signature,
    };
  }

  /**
   * What a node's verify route takes to check this message before it is
   * signed: the spec, in the canonical form the signature will cover.
   *
   * @returns {SpecDocument}
   */
  verifyRequest() {
    return this.#canonical();
  }
}

/**
 * The spec a v1-v8 message carries. A v1-v8 message buys the term its spec's
 * `expire` states, counted from the block it confirms in; an update that keeps
 * the term it replaces carries the blocks left to that term's end, so the app
 * ends where it did.
 *
 * @param {import('../spec/types.js').MessageFields} fields
 * @returns {import('../types.js').AppSpec}
 * @throws {Error} when the term has ended, has no end block, cannot be kept
 *   across a block-time change, or the version's spec states no term: such an
 *   update buys a new term (`extend: true`)
 */
function legacySpecFor(fields) {
  if (fields.type !== APP_EVENT_TYPE.UPDATE || fields.extend) return fields.spec;
  const { spec, updating, height } = fields;
  const end = updating.expiresAtHeight;
  if (end === null) throw new Error('the registration an update keeps the term of has no end block');
  const expire = end - height;
  if (expire < 1) {
    throw new Error(`the term the update replaces ended at block ${end}; an update now buys a new term (extend: true)`);
  }
  const VersionClass = spec._versionClass();
  const kept = spec instanceof OpenedSpec
    ? VersionClass.fromPrivateSubmission(
      { ...spec.toCanonical(), expire },
      { purpose: ValidationPurpose.REGISTRATION, chain: spec.chain, height },
    )
    : VersionClass.deserialize({ ...spec.serialize(), expire }, { chain: spec.chain });
  if (kept.expiresAt({ registeredAt: null, height }).height !== end) {
    throw new Error(`a version ${spec.version} spec cannot end at block ${end} from block ${height}: it states no term, or the blocks cross a block-time change; buy a new term (extend: true)`);
  }
  return kept;
}

/**
 * How a v1-v7 message is built: each such version's `message`. `build` takes
 * a spec carried as it is, cleartext or sealed by its owner.
 * @type {Readonly<MessageBuilder>}
 */
export const LEGACY_MESSAGE = Object.freeze({
  build: (fields) => new AppEventLegacy({ type: fields.type, spec: legacySpecFor(fields), timestamp: fields.timestamp }),
});

/**
 * How a v8 message is built: as a v1-v8 one, and a private v8 spec sealed to
 * the node key under the enterprise key, its signature over the sealed form.
 * @type {Readonly<MessageBuilder>}
 */
export const V8_MESSAGE = Object.freeze({
  ...LEGACY_MESSAGE,
  seal: async (fields, { provider }) => {
    if (!(fields.spec instanceof OpenedSpec)) throw new TypeError('V8_MESSAGE.seal: a private spec is sealed from its OpenedSpec');
    if (!(provider instanceof CryptoProvider)) {
      throw new TypeError('V8_MESSAGE.seal: a v8 private spec is sealed by the enterprise key\'s CryptoProvider');
    }
    const spec = /** @type {OpenedSpec} */ (legacySpecFor(fields));
    return new AppEventLegacy({ type: fields.type, spec: await spec.seal(provider), timestamp: fields.timestamp });
  },
});
