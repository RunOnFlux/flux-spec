import {
  assertContentHashDigest, buildSignaturePayloadV2, ValidationError, CODES, contentManifestFrom,
  SealedSpecBase,
  APP_EVENT_TYPE,
} from '@runonflux/flux-spec';
import { computeMessageHashV2 } from '../signature/signaturePayload.js';
import { buildArcaneAttestMessage, envelopeHash, verifyArcaneAttestationSignature } from '../signature/arcaneAttestation.js';
import { deserializeSpec } from '../domain/deserializeSpec.js';
import { assessV2Renewal } from './renewal.js';
import { assertMessageBounds } from './eventBounds.js';

/** @import { FluxAppSpecBase } from '@runonflux/flux-spec' */
/** @import { OpenedSpec } from '@runonflux/flux-spec' */
/** @import { CryptoProvider } from '@runonflux/flux-spec' */
/** @import { ContentManifest, SealedContentManifest } from '@runonflux/flux-spec' */
/** @import { StoredSpec } from '../types.js' */
/** @import { StoredMessage } from './types.js' */
/** @import { SignedMessage } from './types.js' */
/** @import { SignedEventFields } from './types.js' */
/** @import { SignatureVerifier } from './types.js' */
/** @import { SignatureVerdict } from './types.js' */
/** @import { HashVerdict } from './types.js' */
/** @import { PriorState } from './types.js' */
/** @import { RenewalVerdictName } from './types.js' */

/**
 * SignedAppEvent — signed app event (stage 2 of the three-stage lifecycle).
 *
 * An AppEvent that has been signed by the owner's wallet. This is what
 * gets broadcast to the network and stored temporarily before chain
 * confirmation.
 *
 * Lifecycle:
 *   AppEvent → sign → SignedAppEvent → chain confirms → ConfirmedAppEvent
 */
export class SignedAppEvent {
  /** @type {string} */
  #type;
  /** @type {StoredSpec} */
  #spec;
  /** @type {number} */
  #version;
  /** @type {string} */
  #contentHash;
  /** @type {number} */
  #timestamp;
  /** @type {boolean} */
  #extend;
  /** @type {string} */
  #signature;
  /** @type {string} */
  #hash;
  /** @type {?string|undefined} */
  #arcaneAttestation;
  /** @type {?(ContentManifest|SealedContentManifest)} */
  #contentManifest;

  /**
   * Construct from a network message or temporary storage document.
   *
   * @param {StoredMessage} doc
   * @param {{chain: import('@runonflux/flux-spec').Chain}} context - the chain the message
   *   is on, which its spec is built with
   * @returns {SignedAppEvent}
   */
  static deserialize(doc, context) {
    assertMessageBounds(doc);
    const specBlob = doc.appSpecifications;

    if (!specBlob || Number(specBlob.version) < 9) {
      throw new Error('SignedAppEvent: requires a v9+ spec');
    }

    const spec = deserializeSpec(specBlob, { chain: context?.chain });

    return new SignedAppEvent({
      type: doc.type,
      spec,
      version: doc.version,
      contentHash: doc.contentHash,
      timestamp: doc.timestamp,
      extend: doc.extend === undefined ? false : doc.extend,
      signature: doc.signature,
      hash: doc.hash,
      arcaneAttestation: doc.arcaneAttestation,
      contentManifest: doc.contentManifest,
    });
  }

  /** @param {SignedEventFields} fields */
  constructor(fields) {
    this.#type = fields.type;
    this.#spec = fields.spec;
    this.#version = fields.version;
    this.#contentHash = fields.contentHash;
    this.#timestamp = fields.timestamp;
    this.#extend = fields.extend === undefined ? false : fields.extend;
    this.#signature = fields.signature;
    this.#hash = fields.hash;
    this.#arcaneAttestation = fields.arcaneAttestation;
    // The content manifest a spec update carries, when it carries one: the file
    // list covering the slots the new spec declares, signed by the owner before
    // the spec. It rides beside the attestation, outside the signed text, so the
    // message hash and signature are the same with or without it; every node
    // holds it with the message and stores it as the app's manifest only when
    // the update applies.
    this.#contentManifest = null;
    if (fields.contentManifest !== undefined && fields.contentManifest !== null) {
      try {
        this.#contentManifest = contentManifestFrom(fields.contentManifest);
      } catch (error) {
        if (!ValidationError.isValidationError(error)) throw error;
        throw new ValidationError(error.errors.map((e) => ({ ...e, path: ['contentManifest', ...e.path] })));
      }
    }

    // `extend` is the renewal intent and is read twice: the signed payload
    // encodes it and `assessV2Renewal` compares it to `true`. An absent flag
    // takes the default; a flag that is present is held to its type, so an
    // explicit null is refused rather than read as no extension. A non-boolean
    // would read one way coerced and another compared strictly, so only a
    // boolean is accepted: one type, one reading.
    if (typeof this.#extend !== 'boolean') {
      throw new ValidationError([{
        path: ['extend'],
        code: CODES.WRONG_TYPE,
        message: 'extend must be a boolean',
        meta: { expected: 'boolean', actual: typeof this.#extend },
        value: this.#extend,
      }]);
    }
    if (this.#type === APP_EVENT_TYPE.REGISTER && this.#extend !== true) {
      throw new Error('SignedAppEvent: registration must have extend=true');
    }
    // Before the reconcile below: for a sealed spec that reconcile is deferred
    // to after decrypt, so this is the only thing standing between an absent
    // hash and a signable payload containing the text "null".
    assertContentHashDigest(this.#contentHash);

    // A v9 signature commits to a content hash, not to the spec: the signed
    // payload is type + version + contentHash + timestamp + extend. So a
    // signature that verifies proves only that its owner authorised the spec
    // whose fingerprint is contentHash — it says nothing about the spec
    // actually attached. So for a cleartext spec the constructor reconciles
    // them and refuses a mismatch: an event that exists is one whose content
    // matches what was signed, with nothing for a caller to remember. A sealed
    // spec cannot be hashed without decrypting — it answers null — and is
    // reconciled after decrypt, separately bound by the arcane attestation
    // over (contentHash, envelopeHash). The spec says which case this is;
    // nothing here sniffs its class. A value that cannot answer at all is not
    // a spec, and would skip both checks.
    if (!this.#spec || typeof this.#spec.contentHash !== 'function') {
      throw new ValidationError([{
        path: ['spec'],
        code: CODES.WRONG_TYPE,
        message: `SignedAppEvent: spec must be a spec instance`,
      }]);
    }
    const actual = this.#spec.contentHash();
    if (actual !== null && actual !== this.#contentHash) {
      throw new ValidationError([{
        path: ['contentHash'],
        code: CODES.CONTENT_HASH_MISMATCH,
        message: 'contentHash does not match the spec carried by this event',
        meta: { signed: this.#contentHash, actual },
      }]);
    }

    // An attestation vouches for a sealed envelope. An event whose spec is in
    // the clear has none to vouch for, and carries no attestation.
    if (this.#arcaneAttestation != null && !this.requiresArcaneAttestation()) {
      throw new ValidationError([{
        path: ['arcaneAttestation'],
        code: CODES.UNSUPPORTED_COMBINATION,
        message: 'an event whose spec is not sealed carries no arcane attestation',
      }]);
    }

    Object.freeze(this);
  }

  get type() { return this.#type; }
  get version() { return this.#version; }
  get spec() { return this.#spec; }
  get contentHash() { return this.#contentHash; }
  get timestamp() { return this.#timestamp; }
  get extend() { return this.#extend; }
  get signature() { return this.#signature; }
  get hash() { return this.#hash; }
  get arcaneAttestation() { return this.#arcaneAttestation; }
  /**
   * The manifest the update carries, or null.
   * @returns {?(ContentManifest|SealedContentManifest)}
   */
  get contentManifest() { return this.#contentManifest; }

  get isRegistration() { return this.#type === APP_EVENT_TYPE.REGISTER; }
  get isUpdate() { return this.#type === APP_EVENT_TYPE.UPDATE; }

  /** @returns {boolean} */
  get isEncrypted() { return this.#spec instanceof SealedSpecBase; }

  /**
   * Assess whether this update is a content-unchanged renewal (so a
   * usersToExtend signer may authorize it — see UpdatePolicy.extensionSignerPermitted).
   * v9: the explicit extend flag + cleartext-canonical contentHash, no decryption.
   *
   * @param {?PriorState} previousState - prior confirmed state
   * @returns {Promise<RenewalVerdictName>}
   */
  async assessRenewal(previousState) {
    return assessV2Renewal(this.#extend, this.#contentHash, previousState ? previousState.contentHash : null);
  }

  /**
   * Build the signature payload.
   * type + "2" + contentHash + timestamp + (extend ? "1" : "0")
   * @returns {string}
   */
  get signaturePayload() {
    return buildSignaturePayloadV2(
      this.#type, this.#version, this.#contentHash, this.#timestamp, this.#extend,
    );
  }

  /**
   * Every text this event's signature may cover: its one signature payload, or
   * none when a field cannot be encoded into one (no signature covers it).
   * @returns {string[]}
   */
  signaturePayloads() {
    try {
      return [this.signaturePayload];
    } catch {
      return [];
    }
  }

  /**
   * Verify the message hash.
   *
   * An object, not a bare boolean, and the distinction matters more than it
   * reads: an object is always truthy, so a caller following a `{boolean}`
   * contract writes `if (!event.verifyHash())` and that check never fires — a
   * tampered message passes, silently, through the function whose job is to
   * catch it. The opposite mistake is loud, because `.valid` on a boolean is
   * undefined and everything fails at once.
   *
   * @returns {HashVerdict}
   */
  verifyHash() {
    // A signature that does not decode to 65 bytes cannot have produced this
    // hash, so the answer is `false` — not a throw. This method exists to give
    // callers a verdict on untrusted input; a gossiped message with a
    // malformed signature must be refused, not turned into an exception on the
    // path that was asked to judge it.
    let computed;
    try {
      computed = computeMessageHashV2(
        this.#type, this.#version, this.#contentHash, this.#timestamp, this.#extend, this.#signature,
      );
    } catch {
      return { valid: false };
    }
    const valid = computed === this.#hash;
    return { valid };
  }

  /**
   * Verify the signature against authorized signers.
   *
   * @param {SignatureVerifier} verifyFn
   * @param {string[]} signers
   * @returns {Promise<SignatureVerdict>}
   */
  async verifySignature(verifyFn, signers) {
    if (!signers || signers.length === 0) {
      throw new Error('SignedAppEvent.verifySignature: signers array is required');
    }

    // A payload that cannot be encoded is a message no signature can cover, so
    // the answer is `false` — not a throw. This method judges untrusted input:
    // a gossiped event carrying a field the encoding cannot express must be
    // refused, not turned into an exception on the path asked to judge it.
    let payload;
    try {
      payload = this.signaturePayload;
    } catch {
      return { valid: false, signer: null };
    }

    for (const signer of signers) {
      if (await verifyFn(payload, signer, this.#signature) === true) {
        return { valid: true, signer };
      }
    }

    return { valid: false, signer: null };
  }

  /**
   * Verify contentHash against the spec (non-encrypted only).
   * @returns {boolean}
   */
  verifyContentHash() {
    const actual = this.#spec.contentHash();
    if (actual === null) {
      throw new Error('Cannot verify contentHash on a sealed spec — use verifyContentHashFromDecrypted()');
    }
    return actual === this.#contentHash;
  }

  /**
   * Decrypt the sealed spec and reconcile it against the signed contentHash.
   *
   * Belt and braces rather than the load-bearing check: an encrypted v9 message
   * is already bound by its arcane attestation, an Ed25519 signature by the
   * network attestation key over BOTH the contentHash and a hash of the
   * envelope.
   *
   * What this adds is that the node which will actually RUN the app checks the
   * content against the owner's signature itself, rather than inheriting the
   * conclusion from a receipt. The cleartext half of this is enforced in the
   * constructor; a sealed spec cannot be hashed without opening it, so it is
   * enforced here instead, in one call, so that the safe path is also the
   * convenient one.
   *
   * @param {CryptoProvider} cryptoProvider - Version-specific decrypt interface
   * @returns {Promise<OpenedSpec>}
   * @throws {ValidationError} CONTENT_HASH_MISMATCH if the content is not what was signed
   */
  async decryptAndVerify(cryptoProvider) {
    if (!(this.#spec instanceof SealedSpecBase)) {
      throw new Error(
        'decryptAndVerify: spec is not encrypted — a cleartext spec is reconciled at construction',
      );
    }

    const decrypted = await this.#spec.decrypt(cryptoProvider);
    const actual = decrypted.contentHash();

    if (actual !== this.#contentHash) {
      throw new ValidationError([{
        path: ['contentHash'],
        code: CODES.CONTENT_HASH_MISMATCH,
        message: 'decrypted content does not match the contentHash this event was signed over',
        meta: { signed: this.#contentHash, actual },
      }]);
    }

    return decrypted;
  }

  /**
   * Verify contentHash against a decrypted spec.
   * @param {FluxAppSpecBase|OpenedSpec} cleartextSpec
   * @returns {boolean}
   */
  verifyContentHashFromDecrypted(cleartextSpec) {
    return cleartextSpec.contentHash() === this.#contentHash;
  }

  /**
   * Verify the Arcane attestation against the network attestation public key
   * for the `app` purpose.
   *
   * Rebuilds the signed message from BOTH halves: the contentHash carried on
   * the event, and a hash computed over the encrypted spec's own wire form. The
   * second half is the point — it is the only one a node that cannot open the
   * spec can compute for itself, so it is the only one that can tell such a
   * node whether the bytes it is about to store and relay are the bytes that
   * were validated.
   *
   * Only an event with a sealed spec carries an attestation, and an event that
   * carries none answers false rather than throwing: the caller is a gate, and
   * a gate asking "is this attested" about something that needs no attestation
   * has its answer.
   *
   * Async, and awaited, like every other verify on these classes. A sync
   * verifier works unchanged — `await` on a boolean is that boolean.
   *
   * The return is a Promise, and a Promise is truthy. A caller writing
   * `if (!event.verifyArcaneAttestation(...))` without awaiting has a gate that
   * never fires.
   *
   * @param {import('@runonflux/flux-spec').Chain} chain - the chain whose `app` attestation key signed it
   * @param {{verify?: (function(Uint8Array, Uint8Array, Uint8Array): (boolean|Promise<boolean>))|undefined}} [opts]
   *   a verifier that has passed assertEd25519Agrees; defaults to verifyEd25519
   * @returns {Promise<boolean>}
   */
  async verifyArcaneAttestation(chain, { verify } = {}) {
    if (!this.#arcaneAttestation) return false;
    const message = buildArcaneAttestMessage(
      this.#contentHash,
      envelopeHash(this.#spec.serialize()),
    );
    return verifyArcaneAttestationSignature({
      message, attestation: this.#arcaneAttestation, chain, verify,
    });
  }

  /**
   * Whether this event must carry a valid Arcane attestation to be accepted.
   * Encrypted v9 events do; cleartext events do not.
   * @returns {boolean}
   */
  requiresArcaneAttestation() {
    return this.isEncrypted;
  }

  /**
   * Serialize for broadcast or temporary storage.
   * @returns {SignedMessage}
   */
  serialize() {
    return {
      type: this.#type,
      version: this.#version,
      appSpecifications: this.#spec.serialize(),
      contentHash: this.#contentHash,
      hash: this.#hash,
      timestamp: this.#timestamp,
      extend: this.#extend,
      signature: this.#signature,
      ...(this.#arcaneAttestation === undefined ? {} : { arcaneAttestation: this.#arcaneAttestation }),
      ...(this.#contentManifest === null ? {} : { contentManifest: this.#contentManifest.serialize() }),
    };
  }
}
