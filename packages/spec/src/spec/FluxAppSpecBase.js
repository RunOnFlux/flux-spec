import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { validateSchema } from '../schema.js';
import { deepFreeze } from '../deepFreeze.js';
import { canonicalJson } from '../canonicalJson.js';
import { sumResourceTotals } from '../resourceTotals.js';
import { emptyFeatureSummary } from '../featureSummary.js';
import { ValidationPurpose, assertKnownPurpose } from '../ValidationPurpose.js';
import { deepEqual, omit } from '../compare.js';
import { ValidationError } from '../ValidationError.js';
import { assertWireBounds } from '../inputGuards.js';
import { CanonicalInvariantError } from '../CanonicalInvariantError.js';
import { CODES } from '../errorCodes.js';
import { PricingModel } from '../PricingModel.js';
import { submissionContext } from './privateSubmission.js';
import { VIEW_MECHANISM } from '../viewMechanism.js';
import {
  isExpiredByHeight, remainingSecondsByHeight, remainingSecondsAtTime, subscriptionSeconds, expiryByHeight, termEndTimeByHeight,
} from '../expiry.js';
import { requireChain } from '../Chain.js';
import { brandClass, sharedKey, reportDuplicateCopy } from '../identity.js';
import { DomainObject } from '../DomainObject.js';
import { finishDraft } from './SpecDraft.js';

/** @typedef {import('../types.js').AppComponent} AppComponent */
/** @typedef {import('./privateSubmission.js').ValidationContext} ValidationContext */
/** @typedef {import('./SpecDraft.js').UnresolvedRegion} UnresolvedRegion */

/**
 * A spec document as plain JSON: any object until the version's schema has
 * judged it.
 * @typedef {Record<string, unknown>} SpecBlob
 */

/**
 * A validated spec document: every version carries its version, name and owner.
 * @typedef {SpecBlob & {version: number, name: string, owner: string}} SpecDocument
 */

/**
 * One validation error, in the shared contract errorEntry.js defines.
 * @typedef {import('../types.js').ErrorEntryInput} ErrorEntry
 */

/**
 * An app-level dependency edge, in the one vocabulary every version answers in.
 * @typedef {{strength: string, after: boolean, condition: string, network: boolean, onRemove: string}} DependencyEdge
 */

/**
 * A spec of a version that has components; each version class defines the getter.
 * @typedef {FluxAppSpecBase & {components?: Object<string, AppComponent>}} WithComponents
 */

/**
 * What an upgrade needs beyond the spec.
 * @typedef {Object} UpgradeOptions
 * @property {number} [confirmationHeight] - the height the spec was last
 *   confirmed at; required for a spec that states its term in blocks
 * @property {function(string): Promise<unknown>} [resolveStorageRef] - fetches the
 *   payload, any JSON value, a Flux Storage link holds; required for a spec
 *   that has one
 */

/**
 * What an upgrade answers: the document in the next version's shape, what it
 * changed, the geolocation entries it could not carry, and whether it inlined
 * values the spec kept in Flux Storage.
 * @typedef {{document: SpecDocument, warnings: string[],
 *   unresolvedRegions: UnresolvedRegion[], inlinedSecrets: boolean}} UpgradeResult
 */

/**
 * The upgrade from one version to the next.
 * @typedef {function(FluxAppSpecBase, UpgradeOptions): Promise<UpgradeResult>} Upgrade
 */

/**
 * The fields a version's message is built from.
 * @typedef {Object} MessageFields
 * @property {string} type - "fluxappregister" or "fluxappupdate"
 * @property {import('../types.js').AppSpec} spec
 * @property {number} timestamp - milliseconds since epoch
 * @property {boolean} [extend] - whether a v9+ message buys a new term
 */

/**
 * The seal a private spec's channel takes: under the enterprise key an
 * EnterpriseSealProvider, under the HPKE view a TransportCryptoProvider and
 * the AttestedTransportKey it seals to.
 * @typedef {{provider: object, recipient?: object}} MessageSeal
 */

/**
 * How a version's message is built: `build` for a spec carried as it is,
 * cleartext or already sealed; `seal` for a private spec, absent for a version
 * with no private form.
 * @typedef {{build(fields: MessageFields): import('../types.js').AppMessage,
 *   seal?(fields: MessageFields, seal: MessageSeal): Promise<import('../types.js').AppMessage>}} MessageBuilder
 */

/**
 * globalThis, read for the slots `sharedKey` names.
 * @typedef {{[key: symbol]: unknown}} SharedSlots
 */

const REGISTRY_KEY = sharedKey('versionRegistry');
/**
 * Registry of version classes. Populated by each version class calling
 * FluxAppSpecBase.registerVersion() at module load time.
 *
 * Held on globalThis, not in this module. V1-V8 live in flux-spec-backend and register
 * into whichever copy of this package they resolve; V9 lives here. A nested second copy
 * therefore leaves one registry holding V9 alone, and every legacy version resolves to
 * undefined — v9 traffic works, everything on chain today does not.
 * @type {Map<number, typeof FluxAppSpecBase>}
 */
const versionRegistry = /** @type {Map<number, typeof FluxAppSpecBase>} */ (/** @type {SharedSlots} */ (globalThis)[REGISTRY_KEY]
  ?? (/** @type {SharedSlots} */ (globalThis)[REGISTRY_KEY] = new Map()));

const MESSAGES_KEY = sharedKey('messageRegistry');
/**
 * How each version's message is built, registered beside the version classes
 * and held on globalThis for the same reason: v9 here, v1-v8 by
 * flux-spec-backend.
 * @type {Map<number, MessageBuilder>}
 */
const messageRegistry = /** @type {Map<number, MessageBuilder>} */ (/** @type {SharedSlots} */ (globalThis)[MESSAGES_KEY]
  ?? (/** @type {SharedSlots} */ (globalThis)[MESSAGES_KEY] = new Map()));

/**
 * How a version's message is built, or undefined when nothing loaded has
 * registered it.
 *
 * @param {number} version
 * @returns {MessageBuilder|undefined}
 */
export function messageBuilderFor(version) {
  return messageRegistry.get(version);
}

const UPGRADES_KEY = sharedKey('upgradeRegistry');
/**
 * The upgrade from each version to the next, registered beside the version
 * classes and held on globalThis for the same reason. Every version but the
 * current one has an entry.
 * @type {Map<number, Upgrade>}
 */
const upgradeRegistry = /** @type {Map<number, Upgrade>} */ (/** @type {SharedSlots} */ (globalThis)[UPGRADES_KEY]
  ?? (/** @type {SharedSlots} */ (globalThis)[UPGRADES_KEY] = new Map()));

/**
 * Upgrade a spec to a draft of the current version. The draft is private when
 * the caller says the spec is, or when the upgrade inlined values a legacy spec
 * kept in Flux Storage.
 *
 * @param {FluxAppSpecBase} spec
 * @param {UpgradeOptions} options
 * @param {boolean} encrypted - whether the spec is a private app's
 * @returns {Promise<import('./SpecDraft.js').SpecDraft|import('./SpecDraft.js').OpenedSpecDraft>}
 */
export async function upgradeDraftOf(spec, { confirmationHeight, resolveStorageRef }, encrypted) {
  const upgrade = upgradeRegistry.get(spec.version);
  if (!upgrade) {
    throw new Error(`upgradeDraft: a version ${spec.version} spec is the current version; there is nothing to upgrade it to`);
  }
  const upgraded = await upgrade(spec, { confirmationHeight, resolveStorageRef });
  return finishDraft(upgraded, {
    VersionClass: /** @type {typeof FluxAppSpecBase} */ (versionRegistry.get(upgraded.document.version)),
    encrypted: encrypted || upgraded.inlinedSecrets,
  });
}

/**
 * Abstract base class for all Flux app spec versions.
 *
 * Each version is a sibling, not a child of the previous version. They all
 * implement the same base interface but each independently defines its own
 * schema, serialization order, and deserialization logic.
 *
 * Shared logic (schema-driven validation, canonicalization, serialization)
 * lives here. Version-specific logic lives in the version class.
 *
 * Instances are immutable after construction — fields are stored in a frozen
 * private object, accessed via getters only. All transformations return new
 * instances.
 *
 * **Construction and validation are separate steps.** The constructor is
 * faithful, not corrective: it stores what it is handed and validates nothing,
 * so a document is never quietly normalised on its way to the content hash — a
 * tampered one has to fail signature verification rather than be tidied into
 * something that verifies.
 *
 * Use `fromSubmission()` for user input. `fromCanonical()` takes a document
 * already in canonical form — in practice our own `toCanonical()` output being
 * round-tripped. It is NOT the entry point for a stored or gossiped document:
 * both the wire and storage forms are sparse (`serialize()`), and canonical
 * exists for signing and content hashing, where every field must be present.
 * Both paths construct and then run the schema and `validateSemantics()`,
 * throwing `ValidationError` on either, and both apply `inputBounds` first.
 * An instance built with `new` has been through neither and is unvalidated;
 * `validateSemantics()` alone does not make it valid, because it assumes the
 * schema has run. A spec from outside the library comes through a door.
 */

export class FluxAppSpecBase extends DomainObject {
  /**
   * Cleartext spec — always false. Encrypted specs use SealedSpecBase,
   * whose own getter answers true.
   *
   * A getter, not a field, because a field is writable: anything holding a
   * spec could set it and the object would then answer questions about
   * itself with something no constructor decided. Neither flag is inside the
   * content hash, so the lie would survive with the signature intact. The
   * answer is not stored because it is not state — it is which class this is,
   * which the instance already knows by existing.
   *
   * The wrapper classes derive theirs (OpenedSpec from the spec it
   * holds) because theirs genuinely varies; this one cannot.
   */
  /** @returns {false} */
  get isEncrypted() { return false; }

  /** Contents readable — a cleartext spec is never sealed. `sealed` answers
   * "can you be read right now?" (guards); `isEncrypted` answers "is this an
   * encrypted app?" (routing/fees). An OpenedSpec is
   * isEncrypted && !sealed — the two questions differ exactly there.
   * @returns {false} */
  get sealed() { return false; }

  /** @type {Readonly<SpecBlob>} */
  #fields;

  /** @type {?import('../Chain.js').Chain} */
  #chain;

  /**
   * @param {SpecBlob} fields - Validated, fully-populated field values.
   * @param {?import('../Chain.js').Chain} [chain] - the chain the spec was
   *   checked against; every v1-v8 door supplies it, v9 needs none
   */
  constructor(fields, chain = null) {
    super();
    this.#chain = chain === null ? null : requireChain(chain, this.constructor.name);
    if (new.target === FluxAppSpecBase) {
      throw new Error('FluxAppSpecBase is abstract — use a version class');
    }
    // Deep, not shallow. A shallow freeze locks the bag and leaves everything
    // nested inside it writable — and the nested values are what the signed
    // content hash is taken over.
    this.#fields = deepFreeze({ ...fields });
  }

  /**
   * The chain this spec was checked against: its heights are positions on it.
   * Not part of the document, so not in either of its forms or its content hash.
   * Null for a version whose rules read no height.
   *
   * @returns {?import('../Chain.js').Chain}
   */
  get chain() { return this.#chain; }

  // ── Abstract interface (must be overridden) ─────────────────────────────

  /**
   * Returns the lenient submission schema for this version. Used to validate
   * raw user input before fillDefaults() runs. Defaultable fields are not
   * required here — fillDefaults() populates them before construction.
   *
   * Subclasses must override. Subclasses that don't use JSON Schema (legacy
   * v1-v8) override to return null explicitly.
   *
   * @returns {?Record<string, unknown>} a JSON Schema document
   */
  static get submissionSchema() {
    throw new Error('Not implemented: submissionSchema');
  }

  /**
   * Returns the strict canonical schema for this version. Every field always
   * present, no defaults. Used as an invariant check after fillDefaults() to
   * confirm the class-side defaults produce the canonical shape, and by
   * callers (frontend, CLI, tests) to verify arbitrary blobs are already in
   * canonical form.
   *
   * Subclasses must override. Subclasses that don't use JSON Schema (legacy
   * v1-v8) override to return null explicitly.
   *
   * @returns {?Record<string, unknown>} a JSON Schema document
   */
  static get canonicalSchema() {
    throw new Error('Not implemented: canonicalSchema');
  }

  /**
   * Returns the spec version number for this class.
   * @returns {number}
   */
  static get specVersion() {
    throw new Error('Not implemented: specVersion');
  }

  /**
   * Semantic validation — the rules JSON Schema cannot express: a value
   * against another value in the same document (port↔loadBalancing key
   * matching, dependsOn cycles, hostPort uniqueness), totals across
   * components (per-app resource caps), and rules whose input is derived.
   *
   * It is the second half of validation and assumes the schema has already
   * run: on a document the schema would refuse it can pass a broken value or
   * throw. The doors run both, in that order.
   *
   * Optional context lets callers opt in to checks that depend on information
   * the spec class doesn't carry (e.g. whether the spec will be submitted as
   * encrypted, which is needed for the imageAuth-requires-encryption check).
   * `fromSubmission` passes its caller's context; `fromCanonical` reads under
   * INSPECTION unless told otherwise. Through either door `encrypted` is true
   * only for a spec OpenedSpec.fromSubmission is validating.
   *
   * @param {Object} [context]
   * @param {string} [context.purpose] - which question is being asked; see
   *   ValidationPurpose. Defaults to REGISTRATION, the strict one.
   * @param {boolean} [context.encrypted] - under REGISTRATION only: whether this
   *   spec will be broadcast sealed. Fields that must never travel in the clear
   *   are refused unless this says true, and silence counts as false. The other
   *   purposes do not publish anything, so they never ask.
   * @returns {ErrorEntry[]} Entries in the shared contract — see
   *   errorEntry.js. `fromSubmission`/`fromCanonical` hand them to
   *   `ValidationError` unchanged, so an entry missing a `path` or a `code`
   *   fails there rather than reaching a consumer.
   */
  validateSemantics(context = {}) {
    return [];
  }

  /**
   * The content this spec shows in the clear, one error per occurrence. Only
   * v9 carries content; every other version shows none.
   *
   * @returns {ErrorEntry[]}
   */
  clearContentErrors() {
    return [];
  }

  // ── Version registry ────────────────────────────────────────────────────

  /**
   * Register a version class in the factory registry.
   * Called by each version class at module load time.
   *
   * @param {typeof FluxAppSpecBase} versionClass
   */
  static registerVersion(versionClass) {
    const existing = versionRegistry.get(versionClass.specVersion);
    if (existing === versionClass) return;
    if (existing) {
      // Same version from a different class object: a second copy of the package. First
      // registration wins, so the answer is at least stable for the life of the process.
      reportDuplicateCopy(`version ${versionClass.specVersion} registered twice`);
      return;
    }
    versionRegistry.set(versionClass.specVersion, versionClass);
  }

  /**
   * Factory — returns the correct version class for a given version number.
   *
   * @param {unknown} version - any value; a value no version registered answers undefined
   * @returns {typeof FluxAppSpecBase | undefined}
   */
  static getVersionClass(version) {
    return versionRegistry.get(/** @type {number} */ (version));
  }

  /**
   * Register how a version's message is built. Called beside registerVersion
   * by each version.
   *
   * @param {number} version
   * @param {MessageBuilder} builder - `build` takes `{ type, spec, timestamp,
   *   extend }` for a spec carried as it is, cleartext or already sealed, and
   *   answers its unsigned message; `seal` takes the same fields for a private
   *   spec and the seal its channel takes, and answers its message with the
   *   spec sealed
   */
  static registerMessage(version, builder) {
    const existing = messageRegistry.get(version);
    if (existing === builder) return;
    if (existing) {
      reportDuplicateCopy(`message for version ${version} registered twice`);
      return;
    }
    messageRegistry.set(version, builder);
  }

  /**
   * Register the upgrade from a version to the next. Called beside
   * registerVersion by each version that has a successor.
   *
   * @param {number} version
   * @param {Upgrade} upgrade - takes a
   *   spec of `version` and `{ confirmationHeight, resolveStorageRef }`, answers
   *   `{ document, warnings, unresolvedRegions, inlinedSecrets }`
   */
  static registerUpgrade(version, upgrade) {
    const existing = upgradeRegistry.get(version);
    if (existing === upgrade) return;
    if (existing) {
      reportDuplicateCopy(`upgrade from version ${version} registered twice`);
      return;
    }
    upgradeRegistry.set(version, upgrade);
  }

  // ── Construction ────────────────────────────────────────────────────────

  /**
   * Maximum serialized size of raw input, applied by BOTH construction paths
   * immediately after the depth check.
   *
   * Declared as data rather than applied by each version: one applier means a
   * version cannot be capped at one door and open at the other.
   *
   * Null is the default and is not merely "opted out": a legacy version is
   * FROZEN. Its specs are already on chain and every node re-validates them on
   * sync, so a cap that rejected one historical spec would fork that node off
   * the network. A cap may only be set on a version before it has ever
   * accepted anything.
   *
   * @returns {number|null}
   */
  static get maxInputBytes() { return null; }

  /**
   * Construct from untrusted user input. No type coercion — rejects
   * incorrect types. Full schema + structural validation. Returns a valid
   * instance or throws.
   *
   * @template {FluxAppSpecBase} T
   * @this {{new (fields: SpecBlob): T} & typeof FluxAppSpecBase}
   * @param {SpecBlob} blob - Raw user input.
   * @param {ValidationContext} [context] - Validation context, forwarded to
   *   `validateSemantics`. `context.purpose` names WHICH question is being
   *   asked (a `ValidationPurpose` value; default REGISTRATION, the strict
   *   one). An unknown purpose is refused here, never treated as a weaker
   *   question. `context.height` is the chain height the submission is judged
   *   at. The frozen versions gate some of their rules by height and read an
   *   unstated height as the current era, the loosest they have ever had; v9
   *   has no height-gated rule and does not read it.
   * @returns {T}
   * @throws {ValidationError}
   */
  static fromSubmission(blob, context = {}) {
    assertKnownPurpose(context.purpose);
    const blobBytes = assertWireBounds(blob, this.maxInputBytes, 'spec');

    // Validate raw input against the lenient submission schema —
    // catches unknown properties, type errors, constraint violations.
    // Legacy versions that opt out of JSON Schema return null and are
    // validated by their own deserialize/fromSubmission overrides.
    const submissionSchema = this.submissionSchema;
    if (submissionSchema) {
      const inputErrors = validateSchema(blob, submissionSchema, undefined, blobBytes);
      if (inputErrors.length > 0) {
        throw new ValidationError(inputErrors);
      }
    }

    // Fill defaults for missing optional fields. Schema validates shape,
    // code fills defaults (per JSON Schema spec — defaults are annotations)
    const withDefaults = this.fillDefaults(structuredClone(blob));
    // Derive materialized projections from their source-of-truth fields — e.g.
    // the cleartext placement identity-set, `mode`, and `instances` from the
    // (sealed) assignment. Submission-only, on purpose: `fromCanonical` must
    // VERIFY the signed projections against the source, never recompute them
    // (recomputing would silently mask tampering). Distinct from fillDefaults,
    // which only materializes absent fields to their static defaults.
    const derived = this.derive(withDefaults);
    const instance = new this(derived);

    // Semantic validation (cross-field + single-field rules beyond schema)
    const semanticErrors = instance.validateSemantics(submissionContext(context, 'FluxAppSpecBase.fromSubmission'));
    if (semanticErrors.length > 0) {
      throw new ValidationError(semanticErrors);
    }

    // Canonical invariant check — verify fillDefaults() produced the
    // canonical shape. Failure here indicates a bug in fillDefaults or
    // the class itself, not a user input error. Skipped for legacy
    // versions that don't define a canonical schema, and for SESSION
    // purpose: the canonical form is the wire/storage shape a session spec
    // never becomes, and its required placement-family fields are the same
    // requirements the session question exempts. Registration submissions
    // and every stored-spec path keep the check at full strength.
    //
    // Validated against `toCanonical()` (the full-fields view) rather than
    // `serialize()`, which on v9+ returns the sparse wire form and would
    // legitimately be missing defaulted fields.
    const canonicalSchema = context.purpose === ValidationPurpose.SESSION
      ? null : this.canonicalSchema;
    if (canonicalSchema) {
      const canonicalErrors = validateSchema(instance.toCanonical(), canonicalSchema);
      if (canonicalErrors.length > 0) {
        throw new CanonicalInvariantError(canonicalErrors);
      }
    }

    return instance;
  }

  /**
   * Construct from a blob that is already in canonical form. Validates
   * against the strict canonical schema, skips fillDefaults (every field
   * is expected to be present), still runs structural validation.
   *
   * Use this when ingesting output from a prior `toCanonical()` call — e.g.
   * roundtrip tests, exports, snapshots. Do NOT use for user-submitted input;
   * use `fromSubmission` instead.
   *
   * @template {FluxAppSpecBase} T
   * @this {{new (fields: SpecBlob): T} & typeof FluxAppSpecBase}
   * @param {SpecBlob} blob - Canonical blob.
   * @param {ValidationContext} [context] - forwarded to `validateSemantics`;
   *   `purpose` defaults to INSPECTION
   * @returns {T}
   * @throws {ValidationError}
   */
  static fromCanonical(blob, context = {}) {
    const schema = this.canonicalSchema;
    if (!schema) {
      throw new Error(`${this.name} does not support canonical ingestion`);
    }

    assertWireBounds(blob, this.maxInputBytes, 'spec');

    const canonicalErrors = validateSchema(blob, schema);
    if (canonicalErrors.length > 0) {
      throw new ValidationError(canonicalErrors);
    }

    // No fillDefaults — canonical form is already complete. Clone to keep
    // the caller's blob isolated from internal state.
    const instance = new this(structuredClone(blob));

    // Semantic validation still applies — rules beyond JSON Schema. Canonical
    // form is a document that already exists, so it is read under INSPECTION
    // unless the caller says otherwise: submission-only rules answer a question
    // nobody is asking here.
    const semanticErrors = instance.validateSemantics({
      purpose: ValidationPurpose.INSPECTION, ...submissionContext(context, 'FluxAppSpecBase.fromCanonical'),
    });
    if (semanticErrors.length > 0) {
      throw new ValidationError(semanticErrors);
    }

    return instance;
  }

  /**
   * Fill defaults for missing optional fields. Override in version classes
   * to define version-specific defaults. Returns the mutated blob.
   *
   * @param {SpecBlob} blob - Cloned user input.
   * @returns {SpecBlob}
   */
  static fillDefaults(blob) {
    return blob;
  }

  /**
   * Derive materialized projections from their source-of-truth fields, on the
   * post-fillDefaults blob, before construction. Runs on the submission path
   * only (see `fromSubmission`) — never on `fromCanonical`, where the signed
   * projections are verified rather than recomputed. A projection is filled
   * only when absent; an authored value is left untouched so `validateSemantics`
   * can reject an inconsistent one. Override in version classes; default no-op.
   *
   * @param {SpecBlob} blob - Cloned, defaulted blob.
   * @returns {SpecBlob}
   */
  static derive(blob) {
    return blob;
  }

  // ── Field access ────────────────────────────────────────────────────────

  /**
   * Read a field value by name. Used internally by getters.
   * @template [T=unknown]
   * @param {string} name
   * @returns {T} the field's value; the calling getter names its type
   */
  _field(name) {
    return /** @type {T} */ (this.#fields[name]);
  }

  /**
   * Returns the full internal fields object (shallow copy).
   * @returns {SpecBlob}
   */
  _fields() {
    return { ...this.#fields };
  }

  // ── Common getters (base interface) ─────────────────────────────────────
  // These provide uniform access across all versions. Version classes may
  // override to map legacy field names (e.g. ram → memory, repotag → image).

  /** @returns {number} */
  get version() { return this._field('version'); }
  /** @returns {string} */
  get name() { return this._field('name'); }
  /** @returns {string} */
  get description() { return this._field('description'); }
  /** @returns {string} */
  get owner() { return this._field('owner'); }
  /** @returns {number} */
  get instances() { return this._field('instances'); }
  /** @returns {number|undefined} */
  get ttl() { return this._field('ttl'); }

  /**
   * Has this app reached the end of its paid life?
   *
   * The DEFAULT is the v1-v8 block-based rule; v9 overrides it with the
   * time-based one. It lives on the version class rather than behind a
   * `version >= 9` branch at the call site so that a spec which cannot answer
   * raises instead of falling into the other version's arithmetic.
   *
   * @param {{registeredAt: ?number, height: number}} state - RegisteredSpec state
   * @param {{tipBlockTime: number, currentHeight: number}} clock - chain now
   * @returns {boolean}
   */
  isExpired(state, clock) {
    return isExpiredByHeight({
      height: state.height, expire: this._field('expire'), currentHeight: clock.currentHeight, chain: /** @type {import('../Chain.js').Chain} */ (this.#chain),
    });
  }

  /**
   * Where this app's paid term ends, as a value a store can hold and compare:
   * `{ height }` or `{ time }`, the end `isExpired` measures against.
   *
   * @param {{registeredAt: ?number, height: number}} state
   * @returns {{height: number}|{time: number}}
   */
  expiresAt(state) {
    return expiryByHeight({ height: state.height, expire: this._field('expire'), chain: /** @type {import('../Chain.js').Chain} */ (this.#chain) });
  }

  /**
   * When this app's paid term ends, as a time in seconds. The default is
   * v1-v8's: the term ends at a height, and its time is that height's block
   * time, read from the caller's chain once the height has been mined
   * (`clock.blockTimeAt`) and projected from the tip at the block rate while
   * it has not. v9 overrides it with its time-based term.
   *
   * @param {{registeredAt: ?number, height: number}} state
   * @param {{tipBlockTime: number, currentHeight: number, blockTimeAt?: function(number): (number|Promise<number>)}} clock
   * @returns {number|Promise<number>} a promise when the term has ended and
   *   `clock.blockTimeAt` answers with one
   */
  termEndTime(state, clock) {
    return termEndTimeByHeight({ height: state.height, expire: this._field('expire'), chain: /** @type {import('../Chain.js').Chain} */ (this.#chain) }, clock);
  }

  /**
   * The length of this app's paid term in seconds, from the height it was
   * mined at. Every version answers in seconds, so a caller never reads
   * `expire` or `ttl` itself. The default is v1-v8's: `expire` blocks, or the
   * default lifetime, across every block-rate change; v9 overrides it.
   *
   * @param {{registeredAt?: ?number, height: number}} state
   * @returns {number}
   */
  termSeconds(state) {
    return subscriptionSeconds({ height: state.height, expire: this._field('expire'), chain: /** @type {import('../Chain.js').Chain} */ (this.#chain) });
  }

  /**
   * Seconds of this app's paid term left at a chain position; 0 once it has
   * expired. The default is v1-v8's block-based rule; v9 overrides it.
   *
   * @param {{registeredAt: ?number, height: number}} state
   * @param {{tipBlockTime: number, currentHeight: number}} clock
   * @returns {number}
   */
  remainingSeconds(state, clock) {
    return remainingSecondsByHeight({
      height: state.height, expire: this._field('expire'), currentHeight: clock.currentHeight, chain: /** @type {import('../Chain.js').Chain} */ (this.#chain),
    });
  }

  /**
   * Seconds of this app's paid term left at `time`, the term read as its start
   * (`state.registeredAt`) plus `termSeconds`: what an update priced at `time`
   * is credited. Every version answers alike, so a v1-v8 term replaced by a v9
   * update is credited by the same rule as a v9 term.
   *
   * @param {{registeredAt: number, height: number}} state
   * @param {number} time - seconds
   * @returns {number}
   */
  remainingSecondsAt(state, time) {
    return remainingSecondsAtTime({ registeredAt: state.registeredAt, termSeconds: this.termSeconds(state), time });
  }

  /**
   * The update that ends this app: a new spec of the same version, identical
   * but for its term, for the owner to sign. This spec is unchanged.
   *
   * Every version implements it, because each says "end now" in its own term
   * field, and a version with no term field to shorten refuses. It does not
   * judge the result as a submission; `fromSubmission` answers that, with the
   * caller's context.
   *
   * @returns {FluxAppSpecBase}
   * @throws {Error} for a version that cannot express a cancellation
   */
  cancellation() {
    throw new Error('Not implemented: cancellation');
  }

  /**
   * This spec upgraded to a draft of the current version, for its owner to
   * finish and sign. A `SpecDraft`, or an `OpenedSpecDraft` when the upgrade
   * inlined values the spec kept in Flux Storage: those were kept off chain
   * because they are secret.
   *
   * @param {UpgradeOptions} [options]
   * @returns {Promise<import('./SpecDraft.js').SpecDraft|import('./SpecDraft.js').OpenedSpecDraft>}
   * @throws {Error} for the current version, and for a spec with no faithful form in the next
   */
  upgradeDraft(options = {}) {
    return upgradeDraftOf(this, options, false);
  }

  /** @returns {import('../placement/Placement.js').Placement} */
  get placement() { return this._field('placement'); }

  /** @returns {number} */
  get componentCount() {
    return Object.keys(/** @type {WithComponents} */ (this).components || {}).length;
  }

  /** @returns {string[]} */
  componentNames() {
    return Object.keys(/** @type {WithComponents} */ (this).components || {});
  }

  /**
   * Whether both specs name the same components, in any order.
   *
   * @param {FluxAppSpecBase} otherSpec
   * @returns {boolean}
   * @throws {Error} for anything that is not a FluxAppSpecBase
   */
  hasSameComponents(otherSpec) {
    if (!(otherSpec instanceof FluxAppSpecBase)) {
      throw new Error('hasSameComponents requires a FluxAppSpecBase instance');
    }
    const ours = Object.keys(/** @type {WithComponents} */ (this).components || {});
    const theirs = Object.keys(/** @type {WithComponents} */ (otherSpec).components || {});
    if (ours.length !== theirs.length) return false;
    const theirSet = new Set(theirs);
    return ours.every((name) => theirSet.has(name));
  }

  /** @returns {[string, AppComponent][]} */
  componentEntries() {
    return Object.entries(/** @type {WithComponents} */ (this).components || {});
  }

  /** @returns {AppComponent|undefined} */
  firstComponent() {
    const vals = Object.values(/** @type {WithComponents} */ (this).components || {});
    return vals.length > 0 ? vals[0] : undefined;
  }

  /**
   * @param {string} name
   * @returns {AppComponent|undefined}
   */
  getComponent(name) {
    return (/** @type {WithComponents} */ (this).components || {})[name];
  }

  /**
   * Names of the apps this app links to for network sharing, normalized.
   * Derived from the network-bearing dependency edges: v9 declares typed
   * edges in the dependencies field; v8 carries them in a legacy free-text
   * description token — both override the edge accessors below, and this
   * projection rides them. Every other version has no such concept and
   * reports none.
   * @returns {string[]}
   */
  linkedAppNames() {
    return this.dependencyEntries()
      .filter(([, edge]) => edge.network === true)
      .map(([appName]) => appName);
  }

  // ── App-level dependency edges — normalized accessor family ─────────────
  // One vocabulary across spec versions: a consumer (the FluxOS relationship
  // resolver above all) reads edges through these and never learns which
  // spelling carried them — v9's typed field, v8's description DSL, or
  // nothing. Base answers: no edges.

  /**
   * The edge to one target app, or undefined when none is declared.
   * @param {string} appName
   * @returns {DependencyEdge|undefined}
   */
  getDependency(appName) { // eslint-disable-line no-unused-vars
    return undefined;
  }

  /** @returns {string[]} target app names, empty when none */
  dependencyNames() {
    return [];
  }

  /** @returns {Array<[string, DependencyEdge]>} [appName, edge] pairs */
  dependencyEntries() {
    return [];
  }

  /**
   * True if any component uses activeStandby syncthing replication.
   * @returns {boolean}
   */
  hasActiveStandbySyncthing() {
    return Object.values(/** @type {WithComponents} */ (this).components || {}).some(
      (c) => c.hasActiveStandbySyncthing(),
    );
  }

  /**
   * True if any component has syncthing replication enabled (any mode).
   * @returns {boolean}
   */
  hasSyncthing() {
    return Object.values(/** @type {WithComponents} */ (this).components || {}).some(
      (c) => c.hasSyncthing(),
    );
  }

  /** @returns {string[]} each component's image */
  allImages() {
    return Object.values(/** @type {WithComponents} */ (this).components || {}).map((c) => c.image);
  }

  // v7 components carry PGP-encrypted secrets and repository credentials that
  // require cross-app conflict checking.
  getComponentSecrets() { return []; }

  getComponentRepoauth() { return []; }

  /**
   * Total host storage footprint in GB: sum of each component's
   * `reservableHostDiskGb()` (persistentStorage.sizeGb + rootFsGb
   * + swap.sizeGb). rootFsGb is the container root filesystem budget
   * (image + writable layer). This is what the node has to reserve to
   * run the full app.
   * @returns {number}
   */
  reservableHostDiskGb() {
    return Object.values(/** @type {WithComponents} */ (this).components || {})
      .reduce((sum, c) => sum + c.reservableHostDiskGb(), 0);
  }

  /**
   * How big this app is, in the one shape every spec type answers in.
   *
   * A readable spec computes it from its own components; a sealed one returns
   * the cleartext summary it carries, or null where its format has none. So a
   * caller asks any spec the same question and branches on "I cannot tell"
   * rather than on which kind of spec it happens to be holding.
   *
   * @returns {import('../resourceTotals.js').ResourceTotals|null}
   */
  resourceTotals() {
    return sumResourceTotals(/** @type {WithComponents} */ (this).components || {});
  }

  /**
   * What this app uses of the features v9 prices and gates, in the shape
   * `featureSummary` defines. A v1-v8 spec uses none of them, so it answers the
   * empty summary; v9 counts its own components.
   *
   * @returns {import('../featureSummary.js').FeatureSummary|null}
   */
  featureSummary() {
    return emptyFeatureSummary();
  }

  /**
   * The economics this spec is priced under. CHAIN_FLOOR here, the v1-v8
   * answer; v9 declares UNIFIED. See PricingModel.
   *
   * A spec keeps the model it was born into for life, so this is the spec's
   * fact to state and nobody else's to derive.
   *
   * @returns {string} a PricingModel value
   */
  get pricingModel() {
    return PricingModel.CHAIN_FLOOR;
  }

  /**
   * The channel this version's private specs travel, one of VIEW_MECHANISM:
   * how a private one is sealed and how its owner reads it back. null here: a
   * version with no private form. v8 and v9 declare theirs.
   *
   * @returns {?string}
   */
  get viewMechanism() {
    return null;
  }

  /**
   * Whether this version is priced as one flat figure for the whole app.
   *
   * v1-v3 were: they had no node pinning, no static IP and no instance count,
   * so there was nothing to charge a scope fee, a static IP fee or an instance
   * multiple for. v4 introduced all three and began quoting three instances as
   * the unit, which is why its figure is a third of the whole.
   *
   * Stated by the spec rather than derived from its version number, for the
   * same reason pricingModel is: a pricer that tests `version <= 3` silently
   * puts every future version on the v4 side of a branch it was never
   * considered for, and nothing says so.
   *
   * @returns {boolean}
   */
  get pricesFlatPerApp() {
    return false;
  }

  // ── Validation ──────────────────────────────────────────────────────────

  /**
   * Validate a raw blob against this version's submission schema. Does not
   * construct an instance — use this for pre-flight checks (e.g. frontend
   * inline errors) before calling fromSubmission().
   *
   * Only available on version classes that define a schema (v9+).
   *
   * @param {SpecBlob} blob - Raw input to validate.
   * @returns {{valid: boolean, errors: import('../types.js').ErrorEntry[]}}
   */
  static validateSchema(blob) {
    const schema = this.submissionSchema;
    if (!schema) {
      throw new Error(`${this.name} does not support schema validation`);
    }
    const errors = validateSchema(blob, schema);
    return { valid: errors.length === 0, errors };
  }

  /**
   * Validate a blob against this version's canonical schema. Every field
   * must be present, no defaults allowed. Use this to confirm a blob is
   * already in canonical form (e.g. before signing, after fillDefaults,
   * in roundtrip tests).
   *
   * Only available on version classes that define a canonical schema (v9+).
   *
   * @param {SpecBlob} blob - Blob to validate.
   * @returns {{valid: boolean, errors: import('../types.js').ErrorEntry[]}}
   */
  static validateCanonical(blob) {
    const schema = this.canonicalSchema;
    if (!schema) {
      throw new Error(`${this.name} does not support canonical schema validation`);
    }
    const errors = validateSchema(blob, schema);
    return { valid: errors.length === 0, errors };
  }

  // ── Serialization ───────────────────────────────────────────────────────
  //
  // Every version class implements two emission methods against the same
  // in-memory state:
  //
  //   toCanonical() — full canonical form used for signing and contentHash.
  //                   Every field present, byte-deterministic.
  //
  //   serialize()   — wire/storage form. For v1-v8 this equals toCanonical()
  //                   (no sparse↔canonical distinction — those versions
  //                   don't run fillDefaults and have no defaultable fields
  //                   at the class level). For v9+ this is the sparse
  //                   projection: fields equal to their default are omitted,
  //                   inverse of fillDefaults().
  //
  // Both are abstract on the base class; the relationship between them
  // differs per version.

  /**
   * Returns the canonical plain object — full canonical form, every field
   * present.
   *
   * Key order carries no meaning here. The canonical byte order is produced
   * by `signingPayload()`, because a JavaScript object cannot hold it: the
   * language enumerates integer-like keys first in ascending numeric order,
   * whatever order they were inserted in. Sorting an object and trusting the
   * result to survive to the wire is the mistake `canonicalJson` exists to
   * prevent.
   *
   * Must be implemented by every version class.
   *
   * @returns {SpecDocument}
   */
  toCanonical() {
    throw new Error('Not implemented: toCanonical');
  }

  /**
   * Returns the canonical JSON string used for signing and content hashing —
   * RFC 8785 (JSON Canonicalization Scheme) over the canonical object.
   *
   * `canonicalJson` enforces the value-type rules this depends on rather than
   * assuming them: `BigInt`, `NaN`, `Infinity`, `undefined`, functions and
   * any value carrying a `toJSON` all throw instead of being silently
   * substituted. `JSON.stringify` encodes NaN and Infinity as `null` and
   * drops an `undefined` member entirely, either of which would sign a
   * document that differs from the one in memory.
   *
   * Two assumptions remain, and neither is enforceable here:
   *
   *   1. No floating-point arithmetic runs on user-supplied numbers between
   *      `fromSubmission` and `signingPayload`. We store what the user typed;
   *      we don't compute. `0.1 + 0.2 === 0.30000000000000004` and the
   *      serialized form would depend on IEEE 754 order of operations.
   *   2. All strings are either ASCII or Unicode NFC-normalized. RFC 8785
   *      does not normalize Unicode; two NFC/NFD variants of the same string
   *      hash differently. v9's schema patterns constrain strings enough that
   *      this is not a practical concern today.
   *
   * @returns {string}
   */
  signingPayload() {
    return canonicalJson(this.toCanonical());
  }

  /**
   * Returns SHA-256 hex digest of the signing payload.
   * Used as contentHash in ConfirmedAppEvent.
   *
   * @returns {string}
   */
  contentHash() {
    return bytesToHex(sha256(utf8ToBytes(this.signingPayload())));
  }

  /**
   * Returns a plain object representation of this spec — the wire/storage
   * form. For v9+ this is the sparse projection (inverse of fillDefaults);
   * for v1-v8 this equals toCanonical() because legacy versions don't have
   * a defaults layer.
   *
   * Must be implemented by every version class.
   *
   * @returns {SpecDocument}
   */
  serialize() {
    throw new Error('Not implemented: serialize');
  }

  // ── Comparison ──────────────────────────────────────────────────────────

  /**
   * Structural equality — same version, same signing payload.
   *
   * @param {FluxAppSpecBase} other
   * @returns {boolean}
   */
  equals(other) {
    if (!(other instanceof FluxAppSpecBase)) return false;
    return this.signingPayload() === other.signingPayload();
  }

  /**
   * Semantic equality with a set of top-level fields removed from both
   * sides before comparison. Answers "are these two specs equivalent,
   * modulo the listed fields?"
   *
   * Uses `toCanonical()` (the full canonical view) — not `serialize()` —
   * because the question is about semantic content, not wire bytes. Two
   * specs where the user typed a defaulted field explicitly in one and
   * omitted it in the other are canonically identical and this method
   * will report them equal.
   *
   * `ignorePaths` are top-level field names. No dot-path / nested support;
   * extend `omit` in compare.js if that's ever needed.
   *
   * @param {FluxAppSpecBase} other
   * @param {string[]} [ignorePaths] - Top-level fields to remove before compare.
   * @returns {boolean}
   */
  equalsIgnoring(other, ignorePaths = []) {
    if (!(other instanceof FluxAppSpecBase)) return false;
    const a = omit(this.toCanonical(), ignorePaths);
    const b = omit(other.toCanonical(), ignorePaths);
    return deepEqual(a, b);
  }
}

brandClass(FluxAppSpecBase, 'FluxAppSpecBase');
