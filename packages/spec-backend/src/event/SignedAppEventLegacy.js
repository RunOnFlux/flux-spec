import {
  buildSignaturePayload, canonicalJson, RenewalVerdict, UpdatePolicy,
} from '@runonflux/flux-spec';
import { computeMessageHash } from '../signature/signaturePayload.js';
import { SealedSpecBase } from '../domain/SealedSpecBase.js';
import { deserializeSpec } from '../domain/deserializeSpec.js';
import { assertLegacyMessageBounds } from './eventBounds.js';

/** @typedef {import('@runonflux/flux-spec').SpecBlob} SpecBlob */
/** @typedef {import('@runonflux/flux-spec').FluxAppSpecBase} FluxAppSpecBase */
/** @typedef {import('../types.js').StoredSpec} StoredSpec */
/** @typedef {import('../spec/types.js').LegacyReadContext} LegacyReadContext */
/** @typedef {import('./types.js').StoredLegacyMessage} StoredLegacyMessage */
/** @typedef {import('./types.js').SignedLegacyMessage} SignedLegacyMessage */
/** @typedef {import('./types.js').SignedLegacyFields} SignedLegacyFields */
/** @typedef {import('./types.js').SignatureVerifier} SignatureVerifier */
/** @typedef {import('./types.js').SignatureVerdict} SignatureVerdict */
/** @typedef {import('./types.js').HashVerdict} HashVerdict */
/** @typedef {import('./types.js').PriorState} PriorState */
/** @typedef {import('./types.js').RenewalVerdictName} RenewalVerdictName */

/**
 * A spec as a legacy message carries it: one whose field order changed over
 * time answers every historical form.
 * @typedef {StoredSpec & {allSerializations?: () => SpecBlob[]}} SignedSpec
 */

/**
 * Whether two specs' wire forms differ in nothing but `expire`: every other
 * field, a sealed spec's ciphertext included, byte for byte. Nothing is
 * decrypted, so every node answers alike whatever keys it holds; a sealed spec
 * and a cleartext one always differ.
 *
 * @param {StoredSpec} priorSpec
 * @param {StoredSpec} newSpec
 * @returns {boolean}
 */
function wireUnchangedButExpire(priorSpec, newSpec) {
  const { expire: priorExpire, ...prior } = priorSpec.serialize();
  const { expire: newExpire, ...next } = newSpec.serialize();
  return canonicalJson(prior) === canonicalJson(next);
}

/**
 * The forms a legacy message's hash and signature are computed over. Most
 * versions have one, the canonical form; versions whose field order changed
 * over time answer every historical form through allSerializations().
 *
 * @param {SignedSpec} spec - the spec the message carries
 * @returns {Array<SpecBlob|null>}
 */
function signedForms(spec) {
  if (typeof spec.allSerializations === 'function') return spec.allSerializations();
  return [spec.toCanonical()];
}

/**
 * The fields of a v1-v8 message as signed, read from a stored or gossiped
 * document. The spec is judged at the document's height when it carries one,
 * on the chain given.
 *
 * @param {StoredLegacyMessage} doc
 * @param {LegacyReadContext} [context] - `chain` is required
 * @returns {SignedLegacyFields}
 */
export function signedLegacyFields(doc, context = {}) {
  const specBlob = doc.appSpecifications || doc.zelAppSpecifications;

  if (!specBlob || typeof specBlob.version !== 'number') {
    throw new Error('SignedAppEventLegacy: missing or invalid appSpecifications');
  }

  const spec = deserializeSpec(specBlob, { chain: context.chain, height: doc.height });
  // A spec answers null when it has no canonical form to give. A legacy
  // message signs over that form, so such a spec cannot be carried by one:
  // its hash and signature would bind nothing of what it contains.
  if (signedForms(spec).some((form) => form == null)) {
    throw new Error('SignedAppEventLegacy: this spec has no canonical form for a legacy message to sign over');
  }

  return {
    originalType: doc.type,
    spec,
    version: doc.version,
    hash: doc.hash,
    timestamp: doc.timestamp,
    signature: doc.signature,
  };
}

/**
 * SignedAppEventLegacy — a signed v1-v8 message (envelope version 1): what is
 * gossiped and held in the pool until its payment confirms. Frozen and
 * read-only. A confirmed one is a ConfirmedAppEventLegacy.
 *
 * Wraps a CanonicalSpec (v1-v8) plus the message envelope (type, timestamp,
 * signature, hash).
 *
 * The `type` getter normalizes zel* → flux* for consuming code. The original
 * type is preserved privately for signature/hash verification (the signature
 * was computed over the original string).
 */
export class SignedAppEventLegacy {
  /** @type {string} */
  #originalType;
  /** @type {SignedSpec} */
  #spec;
  /** @type {number} */
  #version;
  /** @type {string} */
  #hash;
  /** @type {number} */
  #timestamp;
  /** @type {string} */
  #signature;

  /**
   * Construct from a network message or a stored document.
   *
   * @param {StoredLegacyMessage} doc - the message document
   * @param {LegacyReadContext} [context] - the chain the message is on, required
   * @returns {SignedAppEventLegacy}
   */
  static deserialize(doc, context = {}) {
    assertLegacyMessageBounds(doc);
    return new SignedAppEventLegacy(signedLegacyFields(doc, context));
  }

  /** @param {SignedLegacyFields} fields */
  constructor({ originalType, spec, version, hash, timestamp, signature }) {
    this.#originalType = originalType;
    this.#spec = spec;
    this.#version = version;
    this.#hash = hash;
    this.#timestamp = timestamp;
    this.#signature = signature;
    // A subclass adds its own fields after this returns, and freezes itself.
    if (new.target === SignedAppEventLegacy) Object.freeze(this);
  }

  // ── Getters ─────────────────────────────────────────────────────────

  /**
   * Normalized type — consuming code always sees flux*
   * @returns {string}
   */
  get type() {
    if (this.#originalType === 'zelappregister') return 'fluxappregister';
    if (this.#originalType === 'zelappupdate') return 'fluxappupdate';
    return this.#originalType;
  }

  /** AppEvent version — always 1 for v1-v8 specs */
  get version() { return this.#version; }
  /** @returns {StoredSpec} */
  get spec() { return this.#spec; }
  get hash() { return this.#hash; }
  get timestamp() { return this.#timestamp; }
  get signature() { return this.#signature; }

  get isRegistration() { return this.type === 'fluxappregister'; }
  get isUpdate() { return this.type === 'fluxappupdate'; }

  /**
   * Whether the spec in this event is encrypted.
   * Type-based check: encrypted specs are SealedSpecBase instances
   * (v8 → SealedSpecV8). Cleartext specs are never encrypted.
   * @returns {boolean}
   */
  get isEncrypted() {
    return this.#spec instanceof SealedSpecBase;
  }

  /**
   * Whether this event must carry a valid Arcane attestation to be accepted.
   * Always false for v1-8: legacy encrypted (v8 enterprise) events carry no
   * attestation.
   * @returns {boolean}
   */
  requiresArcaneAttestation() {
    return false;
  }

  /**
   * Assess whether this legacy (v1-8) update is a content-unchanged renewal (so
   * a usersToExtend signer may authorize it — see UpdatePolicy.extensionSignerPermitted).
   *
   * Cleartext specs compare directly, ignoring the expiry clock. A sealed (v8
   * enterprise) spec on either side is unchanged only when the two wire forms
   * are identical but for `expire`, ciphertext included: nothing is decrypted,
   * so a node that holds the key and one that does not reach the same verdict.
   *
   * @param {?PriorState} previousState - prior confirmed state
   * @returns {Promise<RenewalVerdictName>}
   */
  async assessRenewal(previousState) {
    const priorSpec = previousState ? previousState.spec : null;
    if (!priorSpec) return RenewalVerdict.CHANGED;

    if (priorSpec.sealed || this.#spec.sealed) {
      return wireUnchangedButExpire(priorSpec, this.#spec)
        ? RenewalVerdict.UNCHANGED
        : RenewalVerdict.CHANGED;
    }

    // Neither is sealed, so both are cleartext specs.
    return UpdatePolicy.contentUnchangedForRenewal(
      /** @type {FluxAppSpecBase} */ (priorSpec), /** @type {FluxAppSpecBase} */ (this.#spec),
    )
      ? RenewalVerdict.UNCHANGED
      : RenewalVerdict.CHANGED;
  }


  // ── Verification ────────────────────────────────────────────────────

  /**
   * Returns all possible serialized forms of the spec. Most versions
   * return [toCanonical()]. Versions with historical field ordering
   * changes (v1-v3, v7) return multiple via allSerializations().
   * @returns {SpecBlob[]}
   */
  #getSerializations() {
    // signedLegacyFields, the door a stored or gossiped message is read through,
    // refuses a spec with no canonical form.
    return /** @type {SpecBlob[]} */ (signedForms(this.#spec));
  }

  /**
   * Every text this event's signature may cover, one per signed form. The hash
   * and the signature may be over different forms, so a signer is whoever any
   * one of them recovers to.
   * @returns {string[]}
   */
  signaturePayloads() {
    return this.#getSerializations().map((serialized) => buildSignaturePayload(
      this.#originalType, this.#version, serialized, this.#timestamp,
    ));
  }

  /**
   * Verify the message hash. Tries all field orderings.
   * @returns {HashVerdict}
   */
  verifyHash() {
    for (const serialized of this.#getSerializations()) {
      const hash = computeMessageHash(
        this.#originalType, this.#version, serialized, this.#timestamp, this.#signature,
      );
      if (hash === this.#hash) {
        return { valid: true };
      }
    }
    return { valid: false };
  }

  /**
   * Verify the message signature against a list of authorized signers.
   *
   * Tries each field ordering with each signer. The hash and signature
   * may use different orderings — the hash was recomputed when the spec
   * was reformatted, but the signature is over the original payload the
   * user signed.
   *
   * @param {SignatureVerifier} verifyFn - injected wallet crypto
   * @param {string[]} signers - Addresses to try, in priority order.
   *   Caller decides who's authorized (e.g. [owner, previousOwner, teamAddr]).
   * @returns {Promise<SignatureVerdict>}
   */
  async verifySignature(verifyFn, signers) {
    if (!signers || signers.length === 0) {
      throw new Error('SignedAppEventLegacy.verifySignature: signers array is required');
    }

    for (const payload of this.signaturePayloads()) {
      for (const signer of signers) {
        if (await verifyFn(payload, signer, this.#signature) === true) {
          return { valid: true, signer };
        }
      }
    }

    return { valid: false, signer: null };
  }

  // ── Serialization ──────────────────────────────────────────────────

  /**
   * The message as signed, in the form it is gossiped and stored.
   * @returns {SignedLegacyMessage}
   */
  serialize() {
    return {
      type: this.#originalType,
      version: this.#version,
      appSpecifications: this.#spec.serialize(),
      hash: this.#hash,
      timestamp: this.#timestamp,
      signature: this.#signature,
    };
  }
}
