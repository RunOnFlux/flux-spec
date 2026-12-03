import { brandClass } from '../identity.js';
import { CODES } from '../errorCodes.js';
import { ValidationError } from '../ValidationError.js';
import { canonicalJson } from '../canonicalJson.js';
import { buildSpecViewAad } from '../transport/aad.js';
import { SPEC_VIEW_INFO, TRANSPORT_INFO } from '../transport/constants.js';
import { VIEW_MECHANISM } from '../viewMechanism.js';
import { FluxAppSpecBase, upgradeDraftOf } from './FluxAppSpecBase.js';
import { PRIVATE_SUBMISSION } from './privateSubmission.js';

/** @typedef {import('../types.js').AppComponent} AppComponent */
/** @typedef {import('./FluxAppSpecBase.js').SpecBlob} SpecBlob */
/** @typedef {import('./FluxAppSpecBase.js').WithComponents} WithComponents */
/** @typedef {import('./FluxAppSpecV9.js').FluxAppSpecV9} FluxAppSpecV9 */
/** @typedef {import('./privateSubmission.js').ValidationContext} ValidationContext */
/** @typedef {import('../provider/CryptoProvider.js').CryptoProvider} CryptoProvider */

/**
 * The spec an OpenedSpec holds: FluxAppSpecV9, or a v1-v8 class flux-spec-backend
 * defines. A member only some versions have is undefined on the others; the
 * legacy members are typed by the versions that define them.
 * @typedef {WithComponents
 *   & Partial<Pick<FluxAppSpecV9, 'assignment'|'activation'|'network'|'marketplace'|'referral'
 *     |'telemetry'|'content'|'grants'|'dependencies'|'matchesTemplate'|'arcaneRequiredFeatures'>>
 *   & {contacts?: string[]|import('./FluxAppSpecV9.js').V9Contacts, enterprise?: string,
 *     staticip?: boolean, geolocation?: string[], datacenter?: boolean, expire?: number,
 *     nodes?: string[]}} HeldSpec
 */

/**
 * A held spec read for the members only v9 has, which a version without them
 * answers with a TypeError.
 * @typedef {HeldSpec & Pick<FluxAppSpecV9, 'matchesTemplate'|'arcaneRequiredFeatures'>} V9HeldSpec
 */

/**
 * A version's class read for its `deserialize` door, which every version with a
 * private form defines.
 * @typedef {typeof FluxAppSpecBase & {deserialize(doc: SpecBlob, context?: ValidationContext): FluxAppSpecBase}} DeserializingClass
 */

/**
 * The sealed spec a private spec was opened from: a SealedSpecV8 or SealedSpecV9,
 * which flux-spec-backend defines.
 * @typedef {{reencryptFrom(spec: FluxAppSpecBase, cryptoProvider: CryptoProvider, doc?: SpecBlob): Promise<SealedSpec>}} SealedSpec
 */

/**
 * The sealed class a private channel stores a spec as.
 * @typedef {{fromSpec(spec: FluxAppSpecBase, cryptoProvider: CryptoProvider): Promise<SealedSpec>}} SealedForm
 */

/**
 * The sealed class each private channel stores a spec as, registered by the package that holds it.
 * Asked with a version's viewMechanism, which is null for a version with no private form.
 * @type {Map<?string, SealedForm>}
 */
const sealedForms = new Map();

/**
 * OpenedSpec — a private app's spec, readable: `isEncrypted`, not `sealed`.
 *
 * Obtained two ways, and no other: `SealedSpecV8.decrypt()` or
 * `SealedSpecV9.decrypt()` open a sealed spec; `OpenedSpec.fromSubmission()`
 * validates a new private spec under the private rules. Wraps a real spec
 * class instance (FluxAppSpecV8 or FluxAppSpecV9) and answers for it: the
 * version's whole public surface is delegated, so a caller asks this object
 * rather than reaching past it.
 *
 * - `.seal(provider)` → the spec sealed for storage, by the version's sealed class
 * - `.sealForTransport(...)` → the spec sealed to an attested node key, for submission
 * - `.sealForView(...)` → the canonical form sealed to the owner's viewer key
 * - `.validateContents()` → run the version's rules without producing a blob
 *
 * **The raw instance does not leave, so there is nothing here to serialize.**
 * The inner spec is private and no member hands it out. `serialize` and
 * `allSerializations` are not delegated, and openedSpecIsComplete.test.js pins
 * that in both directions — a new member on any spec class fails until it is
 * delegated or recorded as withheld.
 *
 * `toCanonical()` stays available on purpose: it is the signing and hashing
 * form and it stays in memory.
 */
export class OpenedSpec {
  /** @type {HeldSpec} */
  #spec;
  /** @type {?SealedSpec} */
  #sealedSpec;

  /**
   * Register the sealed class a private channel stores a spec as. Called by
   * each sealed class at module load, as spec versions register theirs.
   *
   * @param {string} viewMechanism - one of VIEW_MECHANISM
   * @param {SealedForm} SealedClass
   */
  static registerSealedForm(viewMechanism, SealedClass) {
    if (!sealedForms.has(viewMechanism)) sealedForms.set(viewMechanism, SealedClass);
  }

  /**
   * Validate a new private spec and hold it readable: the only door to the
   * private rules, under which fields that must never travel in the clear are
   * allowed. What comes out has no wire form; its routes to bytes are the
   * seals below.
   *
   * @param {SpecBlob} blob - the spec as its owner wrote it
   * @param {ValidationContext} [context] - as FluxAppSpecBase.fromSubmission takes it
   * @returns {OpenedSpec}
   * @throws {ValidationError} as the version's own door does
   * @throws {Error} for a version with no private form
   */
  static fromSubmission(blob, context = {}) {
    const VersionClass = blob && FluxAppSpecBase.getVersionClass(blob.version);
    if (!VersionClass) {
      throw new Error(`OpenedSpec.fromSubmission: no spec class registered for version ${blob && blob.version}`);
    }
    if (VersionClass.prototype.viewMechanism === null) {
      throw new Error(`OpenedSpec.fromSubmission: a version ${blob.version} spec has no private form`);
    }
    const spec = VersionClass.fromSubmission(blob, { ...context, [PRIVATE_SUBMISSION]: true });
    return new OpenedSpec({ spec, sealedSpec: null });
  }

  /**
   * @param {Object} opts
   * @param {import('./FluxAppSpecBase.js').FluxAppSpecBase} opts.spec - Real spec instance (V8 or V9)
   * @param {?SealedSpec} opts.sealedSpec - the sealed spec it was opened from; null for a new private spec
   */
  constructor({ spec, sealedSpec }) {
    this.#spec = spec;
    this.#sealedSpec = sealedSpec;

    // This one holds decrypted customer content and is cached by consumers, so
    // a stray property written onto it would be shared by every reader of the
    // cache entry.
    Object.freeze(this);
  }

  /**
   * Run the version's own rules over the decrypted contents.
   *
   * Same class, same rules as the version's own doors — `deserialize` for
   * gossip and chain replay, `fromSubmission` for a new submission — without a
   * blob leaving the wrapper.
   *
   * The version-activation gate is NOT applied here: activation heights are
   * chain policy and belong to the node, which has `version` from this wrapper.
   * `height` is different: it is the height the contents are judged AT, for
   * the rules a version gates by height, and absent it the current era applies
   * (see `FluxAppSpecBase.fromSubmission`).
   *
   * @param {{purpose?: 'gossip'|'submission', height?: number}} [options]
   * @throws {ValidationError} when the contents break the version's rules, and
   *   on any other purpose, which would otherwise read as gossip and drop the
   *   submission rules
   */
  validateContents({ purpose = 'gossip', height } = {}) {
    if (purpose !== 'gossip' && purpose !== 'submission') {
      throw new ValidationError([{
        path: [],
        code: CODES.UNKNOWN_VALIDATION_PURPOSE,
        message: `Unknown validation purpose "${purpose}"`,
        meta: { purpose, allowed: ['gossip', 'submission'] },
        value: purpose,
      }]);
    }
    const VersionClass = /** @type {DeserializingClass} */ (this.#spec.constructor);
    const blob = this.#spec.serialize();
    // The submission purpose really is a submission — FluxOS holds a v8
    // enterprise blob's contents to submission rules here — so it states the
    // encryption fact this wrapper is the only holder of: these contents came
    // out of an envelope, and are going back into one. The gossip purpose is a
    // read, and `deserialize` already answers under INSPECTION.
    // A read takes the height the way every stored document carries it; a
    // submission takes it in its context, since its document may not carry one.
    if (purpose === 'submission') {
      VersionClass.fromSubmission(blob, { [PRIVATE_SUBMISSION]: true, height, chain: this.#spec.chain });
    } else {
      VersionClass.deserialize(height === undefined ? blob : { ...blob, height }, { chain: this.#spec.chain });
    }
  }


  /**
   * An encrypted app: what this wrapper is. NOT delegated to #spec: the inner
   * spec instance is the cleartext form, so its own isEncrypted is false.
   */
  // eslint-disable-next-line class-methods-use-this
  get isEncrypted() { return true; }

  /**
   * Contents readable — this IS the decrypted view, so never sealed. The pair
   * (isEncrypted: true, sealed: false) is exactly what distinguishes this
   * wrapper: an encrypted app whose contents are currently readable.
   */
  get sealed() { return false; }

  /**
   * The content this app showed in the clear: none. NOT delegated to #spec:
   * the inner spec is the decrypted form, and its contents were published
   * sealed.
   *
   * @returns {import('./FluxAppSpecBase.js').ErrorEntry[]}
   */
  // eslint-disable-next-line class-methods-use-this
  clearContentErrors() { return []; }

  // ── Convenience delegates to the spec ──────────────────────────────

  /** The chain the wrapped spec was checked against. */
  get chain() { return this.#spec.chain; }
  get name() { return this.#spec.name; }
  get version() { return this.#spec.version; }
  get owner() { return this.#spec.owner; }
  get description() { return this.#spec.description; }
  get instances() { return this.#spec.instances; }
  get placement() { return this.#spec.placement; }
  get assignment() { return this.#spec.assignment; }
  get activation() { return this.#spec.activation; }
  get components() { return this.#spec.components; }

  // Pricing asks the spec for its own shape rather than testing its version,
  // so the wrapper has to answer for it like any other delegated fact.
  get pricesFlatPerApp() { return this.#spec.pricesFlatPerApp; }
  get contacts() { return this.#spec.contacts; }

  // The fingerprint of the decrypted content — the value a v9 signature commits
  // to. Delegated: a node holding a decrypted spec reconciles it against the
  // signed hash.
  contentHash() { return this.#spec.contentHash(); }

  /**
   * @returns {never}
   * @throws {TypeError} always: a private spec has no wire form, and no JSON form either
   */
  toJSON() {
    throw new TypeError('OpenedSpec: a private spec has no wire form; seal it, or hash its toCanonical()');
  }

  /**
   * The signing and hashing form, which stays in memory.
   *
   * Distinct from `serialize()`, which is not delegated: `serialize()` means
   * "the wire/storage form", and emitting a decrypted spec's wire form is the
   * mistake this class exists to prevent.
   */
  toCanonical() { return this.#spec.toCanonical(); }

  /**
   * Whether this spec conforms to a marketplace template. Delegated: the
   * marketplace gate runs on every submission, encrypted or not.
   *
   * @param {FluxAppSpecV9} templateSpec - The template's canonical spec.
   * @param {string[]} [userConfigurable] - The locations the user may change.
   * @returns {{ matches: boolean, mismatches: string[], unresolved: string[] }}
   */
  matchesTemplate(templateSpec, userConfigurable = []) {
    return /** @type {V9HeldSpec} */ (this.#spec).matchesTemplate(templateSpec, userConfigurable);
  }

  /**
   * Whether the app's paid life has run out. Delegated: a node holding a
   * decrypted spec still has to expire it.
   *
   * @param {{registeredAt: ?number, height: number}} state
   * @param {{tipBlockTime: number, currentHeight: number}} clock
   * @returns {boolean}
   */
  isExpired(state, clock) { return this.#spec.isExpired(state, clock); }

  /**
   * @param {{registeredAt: ?number, height: number}} state
   * @returns {{height: number}|{time: number}}
   */
  expiresAt(state) { return this.#spec.expiresAt(state); }

  /**
   * The paid term's length in seconds, delegated as `isExpired` is.
   *
   * @param {{registeredAt?: ?number, height: number}} state
   * @returns {number}
   */
  termSeconds(state) { return this.#spec.termSeconds(state); }

  /**
   * Seconds of the paid term left, delegated as `isExpired` is.
   *
   * @param {{registeredAt: ?number, height: number}} state
   * @param {{tipBlockTime: number, currentHeight: number}} clock
   * @returns {number}
   */
  remainingSeconds(state, clock) { return this.#spec.remainingSeconds(state, clock); }

  /**
   * Seconds of the paid term left at a time, delegated as `isExpired` is.
   *
   * @param {{registeredAt: number, height: number}} state
   * @param {number} time - seconds
   * @returns {number}
   */
  remainingSecondsAt(state, time) { return this.#spec.remainingSecondsAt(state, time); }

  /**
   * When the paid term ends, as a time, delegated as `isExpired` is.
   *
   * @param {{registeredAt: ?number, height: number}} state
   * @param {{tipBlockTime: number, currentHeight: number, blockTimeAt?: function(number): (number|Promise<number>)}} clock
   * @returns {number|Promise<number>}
   */
  termEndTime(state, clock) { return this.#spec.termEndTime(state, clock); }

  /** The canonical bytes an owner signs. `toCanonical()` is open here, so the
   * string built from it has no reason not to be. */
  signingPayload() { return this.#spec.signingPayload(); }

  /**
   * Content equality against another spec.
   *
   * Note the asymmetry, which belongs to FluxAppSpecBase.equals rather than to
   * this delegation: it returns false for anything that is not a
   * FluxAppSpecBase, so `decrypted.equals(spec)` compares content while
   * `spec.equals(decrypted)` is false. Compare in this direction, or compare
   * `signingPayload()` on both.
   *
   * @param {FluxAppSpecBase} other
   * @returns {boolean}
   */
  equals(other) { return this.#spec.equals(other); }

  /**
   * The features that force this app onto an Arcane node. Delegated straight
   * through rather than guarded: a version whose class has no such concept
   * throws exactly as it would if the caller had asked the inner spec, and an
   * invented answer would be worse than a missing one.
   *
   * @returns {import('./FluxAppSpecBase.js').ErrorEntry[]}
   */
  arcaneRequiredFeatures() { return /** @type {V9HeldSpec} */ (this.#spec).arcaneRequiredFeatures(); }

  get componentCount() { return this.#spec.componentCount; }
  componentNames() { return this.#spec.componentNames(); }
  componentEntries() { return this.#spec.componentEntries(); }
  firstComponent() { return this.#spec.firstComponent(); }
  /** @param {string} name */
  getComponent(name) { return this.#spec.getComponent(name); }
  hasSyncthing() { return this.#spec.hasSyncthing(); }
  hasActiveStandbySyncthing() { return this.#spec.hasActiveStandbySyncthing(); }
  allImages() { return this.#spec.allImages(); }
  getComponentSecrets() { return this.#spec.getComponentSecrets(); }

  getComponentRepoauth() { return this.#spec.getComponentRepoauth(); }
  reservableHostDiskGb() { return this.#spec.reservableHostDiskGb(); }
  resourceTotals() { return this.#spec.resourceTotals(); }
  featureSummary() { return this.#spec.featureSummary(); }
  get pricingModel() { return this.#spec.pricingModel; }
  get viewMechanism() { return this.#spec.viewMechanism; }

  get enterprise() { return this.#spec.enterprise; }
  get staticip() { return this.#spec.staticip; }
  // Legacy-only fields, undefined on a v9 spec — exactly what the inner spec
  // answers, which is the contract: the wrapper is a complete stand-in for
  // whatever it holds. A decrypted v7/v8 app is the ordinary case here: it is
  // what an encrypted legacy app decrypts to.
  get geolocation() { return this.#spec.geolocation; }
  get datacenter() { return this.#spec.datacenter; }
  get expire() { return this.#spec.expire; }
  get ttl() { return this.#spec.ttl; }
  get nodes() { return this.#spec.nodes; }

  // v9-only; undefined on v1–v8. Read-only views into the decrypted spec — the
  // pricing engine reads network/marketplace/telemetry/dependencies, so they
  // must delegate.
  get network() { return this.#spec.network; }
  get marketplace() { return this.#spec.marketplace; }
  get referral() { return this.#spec.referral; }
  get telemetry() { return this.#spec.telemetry; }
  get content() { return this.#spec.content; }
  get grants() { return this.#spec.grants; }
  get dependencies() { return this.#spec.dependencies; }
  linkedAppNames() { return this.#spec.linkedAppNames(); }
  /** @param {string} appName */
  getDependency(appName) { return this.#spec.getDependency(appName); }
  dependencyNames() { return this.#spec.dependencyNames(); }
  dependencyEntries() { return this.#spec.dependencyEntries(); }

  /** @param {FluxAppSpecBase} otherSpec */
  hasSameComponents(otherSpec) { return this.#spec.hasSameComponents(otherSpec); }
  /**
   * @param {FluxAppSpecBase} other
   * @param {string[]} [ignorePaths] - Top-level fields to remove before compare.
   */
  equalsIgnoring(other, ignorePaths) { return this.#spec.equalsIgnoring(other, ignorePaths); }

  /**
   * The update that ends this app, private as this one is: the version's own
   * cancellation, held in an OpenedSpec so it too reaches bytes only sealed.
   *
   * @returns {OpenedSpec}
   */
  cancellation() {
    return new OpenedSpec({ spec: this.#spec.cancellation(), sealedSpec: null });
  }

  /**
   * This spec upgraded to a draft of the current version, private as this one
   * is: an `OpenedSpecDraft`, whose one route to bytes is its view seal.
   *
   * @param {import('./FluxAppSpecBase.js').UpgradeOptions} [options] - as FluxAppSpecBase.upgradeDraft takes them
   * @returns {Promise<import('./SpecDraft.js').OpenedSpecDraft>}
   */
  upgradeDraft(options = {}) {
    return /** @type {Promise<import('./SpecDraft.js').OpenedSpecDraft>} */ (upgradeDraftOf(this.#spec, options, true));
  }

  /**
   * This spec sealed for storage: by the sealed spec it was opened from,
   * keeping that spec's metadata, or for a new private spec by the sealed class
   * its channel stores it as. A route from the contents to bytes that produces
   * ciphertext by construction.
   *
   * @param {CryptoProvider} cryptoProvider - the storage crypto provider for the spec's version
   * @returns {Promise<SealedSpec>} a SealedSpecV8 or SealedSpecV9
   */
  async seal(cryptoProvider) {
    if (this.#sealedSpec) {
      return this.#sealedSpec.reencryptFrom(this.#spec, cryptoProvider, this.#spec.serialize());
    }
    const SealedClass = sealedForms.get(this.#spec.viewMechanism);
    if (!SealedClass) {
      throw new Error(`OpenedSpec.seal: no sealed form registered for ${this.#spec.viewMechanism}; import @runonflux/flux-spec-backend`);
    }
    return SealedClass.fromSpec(this.#spec, cryptoProvider);
  }

  /**
   * This spec, as submitted, sealed to a node key the network attested: the
   * transport seal of a v9 submission. The spec is serialised and sealed in
   * one step here, so its sparse form never leaves the wrapper in the clear.
   *
   * @param {Object} args
   * @param {import('../transport/TransportCryptoProvider.js').TransportCryptoProvider} args.provider
   * @param {import('../transport/recipient.js').AttestedTransportKey} args.recipient
   * @param {Uint8Array} args.aad - buildTransportAad of the message this submission is in
   * @returns {Promise<import('../transport/TransportEnvelope.js').TransportEnvelope>}
   */
  async sealForTransport({ provider, recipient, aad }) {
    if (this.#spec.viewMechanism !== VIEW_MECHANISM.HPKE_VIEW) {
      throw new Error(`OpenedSpec.sealForTransport: a version ${this.#spec.version} spec is not submitted through the transport seal`);
    }
    const plaintext = new TextEncoder().encode(JSON.stringify(this.#spec.serialize()));
    return provider.seal({
      plaintext, aad, recipient, info: TRANSPORT_INFO,
    });
  }

  /**
   * This spec's canonical form sealed to the viewer key its owner signed: what
   * a node answers an owner who asks to read their private app.
   *
   * @param {Object} args
   * @param {import('../transport/TransportCryptoProvider.js').TransportCryptoProvider} args.provider
   * @param {import('../transport/recipient.js').OwnerAuthorizedViewerKey} args.recipient - the viewer key the owner signed
   * @param {number} args.timestamp - Unix milliseconds; bound into the AAD with the app's name
   * @returns {Promise<import('../transport/TransportEnvelope.js').TransportEnvelope>}
   */
  async sealForView({ provider, recipient, timestamp }) {
    const plaintext = new TextEncoder().encode(canonicalJson(this.#spec.toCanonical()));
    return provider.seal({
      plaintext, aad: buildSpecViewAad({ appName: this.#spec.name, timestamp }), recipient, info: SPEC_VIEW_INFO,
    });
  }
}

brandClass(OpenedSpec, 'OpenedSpec');
