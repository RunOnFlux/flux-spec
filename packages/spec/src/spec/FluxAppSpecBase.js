import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { isLegacyMarketplaceName } from '../appSigners.js';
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
import { submissionContext, PRIVATE_SUBMISSION } from './privateSubmission.js';
import { VIEW_MECHANISM } from '../viewMechanism.js';
import {
  isExpiredByHeight, remainingSecondsByHeight, remainingSecondsAtTime, subscriptionSeconds, expiryByHeight, termEndTimeByHeight,
} from '../expiry.js';
import { requireChain } from '../Chain.js';
import { brandClass } from '../identity.js';
import { DomainObject } from '../DomainObject.js';
import { present } from '../present.js';
import { finishDraft } from './SpecDraft.js';
import { OpenedSpec } from './OpenedSpec.js';

/** @import { AppComponent, TermExpiry } from '../types.js' */
/** @import { ValidationContext } from './types.js' */
/** @import { UnresolvedRegion } from './types.js' */

/** @import { SpecBlob } from './types.js' */
/** @import { FluxAppSpecBaseFields } from './types.js' */

/** @import { AppSpecClass } from '../types.js' */

/** @import { SpecDocument } from './types.js' */

/** @import { ErrorEntryInput } from '../types.js' */

/** @import { DependencyEdge } from '../v9Types.js' */

/** @import { UpgradeOptions } from './types.js' */

/** @import { Upgrade } from './types.js' */


/** @import { MessageFields } from './types.js' */

/** @import { MessageSeal } from './types.js' */

/** @import { MessageBuilder } from './types.js' */
/** @import { ChainClock, ExpiryClock, TermEndClock } from '../types.js' */


/**
 * A member every version provides; the base has nothing to answer it with.
 *
 * @param {string} member
 * @returns {never}
 */
function versionProvides(member) {
  throw new Error(`Not implemented: ${member} — each spec version provides it`);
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

/**
 * @template {FluxAppSpecBaseFields} [F=FluxAppSpecBaseFields] - what the version stores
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

  /** @type {Readonly<F>} */
  #fields;

  /** @type {import('../Chain.js').Chain} */
  #chain;

  /**
   * @param {F} fields - what the version stores, validated
   * @param {import('../Chain.js').Chain} chain - the network the spec is on
   */
  constructor(fields, chain) {
    super();
    if (new.target === FluxAppSpecBase) {
      throw new Error('FluxAppSpecBase is abstract — use a version class');
    }
    this.#chain = requireChain(chain, this.constructor.name);
    // Deep, not shallow. A shallow freeze locks the bag and leaves everything
    // nested inside it writable — and the nested values are what the signed
    // content hash is taken over.
    this.#fields = deepFreeze({ ...fields });
  }

  /**
   * The network this spec is on: its heights are positions on it. Not part of
   * the document, so not in either of its forms or its content hash.
   *
   * @returns {import('../Chain.js').Chain}
   */
  get chain() { return this.#chain; }

  // ── Abstract interface (must be overridden) ─────────────────────────────

  /**
   * Returns the lenient submission schema for this version. Used to validate
   * raw user input before withDefaults() runs. Defaultable fields are not
   * required here — withDefaults() populates them before construction.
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
   * present, no defaults. Used as an invariant check after withDefaults() to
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
   * only for a spec fromPrivateSubmission is validating.
   *
   * @param {Object} [context]
   * @param {string} [context.purpose] - which question is being asked; see
   *   ValidationPurpose. Defaults to REGISTRATION, the strict one.
   * @param {boolean} [context.encrypted] - under REGISTRATION only: whether this
   *   spec will be broadcast sealed. Fields that must never travel in the clear
   *   are refused unless this says true, and silence counts as false. The other
   *   purposes do not publish anything, so they never ask.
   * @returns {ErrorEntryInput[]} Entries in the shared contract — see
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
   * @returns {ErrorEntryInput[]}
   */
  clearContentErrors() {
    return [];
  }

  // ── Version ────────────────────────────────────────────────────────────

  /**
   * How this version's message is built: `build` takes `{ type, spec,
   * timestamp, extend }` for a spec carried as it is, cleartext or already
   * sealed, and answers its unsigned message; `seal` takes the same fields for
   * a private spec and the seal its channel takes, and answers its message with
   * the spec sealed.
   *
   * @returns {MessageBuilder}
   */
  static get message() {
    throw new Error('Not implemented: message');
  }

  /**
   * Validate a new private spec of this version and hold it readable: the only
   * door to the private rules, under which fields that must never travel in the
   * clear are allowed. What comes out has no wire form; its routes to bytes are
   * its seals.
   *
   * @param {SpecBlob} blob - the spec as its owner wrote it
   * @param {ValidationContext} [context] - as fromSubmission takes it
   * @returns {OpenedSpec}
   * @throws {ValidationError} as this version's own door does
   * @throws {Error} for a version with no private form
   */
  static fromPrivateSubmission(blob, context = {}) {
    if (this.viewMechanism === null) {
      throw new Error(`fromPrivateSubmission: a version ${this.specVersion} spec has no private form`);
    }
    return new OpenedSpec({ spec: this.fromSubmission(blob, { ...context, [PRIVATE_SUBMISSION]: true }), sealedSpec: null });
  }

  /**
   * This spec's own version class, for the doors and statics it answers.
   *
   * @returns {AppSpecClass}
   */
  // eslint-disable-next-line class-methods-use-this
  _versionClass() {
    throw new Error('Not implemented: _versionClass');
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
   * This version built from untrusted user input: held to its submission
   * schema, defaulted, derived, and judged by its rules. Each version provides
   * it; v9 builds through `buildFromSubmission`.
   *
   * @param {unknown} blob - raw user input
   * @param {ValidationContext} [context] - `purpose` names which question is
   *   asked (a `ValidationPurpose` value; default REGISTRATION, the strict one),
   *   and an unknown purpose is refused; `height` is the chain height it is
   *   judged at, read by the frozen versions' height-gated rules
   * @returns {FluxAppSpecBase}
   * @throws {ValidationError}
   */
  static fromSubmission(blob, context = {}) {
    return versionProvides('fromSubmission');
  }

  /**
   * This version built from its canonical form, as `toCanonical()` gives it.
   * Each version that has one provides it.
   *
   * @param {unknown} blob - a canonical document
   * @param {ValidationContext} [context] - `purpose` defaults to INSPECTION
   * @returns {FluxAppSpecBase}
   * @throws {ValidationError}
   */
  static fromCanonical(blob, context = {}) {
    return versionProvides('fromCanonical');
  }

  /**
   * The spec with each absent field at its default. Override in version
   * classes to define version-specific defaults; the input is not changed.
   *
   * @param {SpecBlob} blob - a submission its schema accepted
   * @returns {SpecBlob}
   */
  static withDefaults(blob) {
    return blob;
  }

  /**
   * Derive materialized projections from their source-of-truth fields, on the
   * defaulted spec, before construction. Runs on the submission path
   * only (see `fromSubmission`) — never on `fromCanonical`, where the signed
   * projections are verified rather than recomputed. A projection is filled
   * only when absent; an authored value is left untouched so `validateSemantics`
   * can reject an inconsistent one. Override in version classes; default no-op.
   *
   * @param {SpecBlob} blob - the defaulted spec
   * @param {string} [purpose] - the ValidationPurpose the spec is built for
   * @returns {SpecBlob}
   * @throws {ValidationError} when a value the spec must state can be neither read nor derived
   */
  static derive(blob, purpose) {
    return blob;
  }

  // ── Field access ────────────────────────────────────────────────────────

  /**
   * Read a field the version stored. Used internally by getters.
   * @template {keyof F} K
   * @param {K} name
   * @returns {F[K]}
   */
  _field(name) {
    return this.#fields[name];
  }

  /**
   * Returns the full internal fields object (shallow copy).
   * @returns {Readonly<F>}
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
  /** @returns {F['instances']} as the version stores it */
  get instances() { return this._field('instances'); }
  /** @returns {number|undefined} seconds the app is paid for; undefined on a version that pays by blocks */
  get ttl() { return undefined; }
  /** @returns {number|undefined} the term in blocks; undefined on a version without one */
  get expire() { return undefined; }

  /**
   * Has this app reached the end of its paid life?
   *
   * The DEFAULT is the v1-v8 block-based rule; v9 overrides it with the
   * time-based one. It lives on the version class rather than behind a
   * `version >= 9` branch at the call site so that a spec which cannot answer
   * raises instead of falling into the other version's arithmetic.
   *
   * @param {{registeredAt: ?number, height: number}} state - RegisteredSpec state
   * @param {ExpiryClock} clock - chain now
   * @returns {boolean}
   */
  isExpired(state, clock) {
    return isExpiredByHeight({
      height: state.height, expire: this.expire, currentHeight: clock.currentHeight, chain: this.#chain,
    });
  }

  /**
   * Where this app's paid term ends, as a value a store can hold and compare:
   * `{ height }` or `{ time }`, the end `isExpired` measures against.
   *
   * @param {{registeredAt: ?number, height: number}} state
   * @returns {TermExpiry}
   */
  expiresAt(state) {
    return expiryByHeight({ height: state.height, expire: this.expire, chain: this.#chain });
  }

  /**
   * When this app's paid term ends, as a time in seconds. The default is
   * v1-v8's: the term ends at a height, and its time is that height's block
   * time, read from the caller's chain once the height has been mined
   * (`clock.blockTimeAt`) and projected from the tip at the block rate while
   * it has not. v9 overrides it with its time-based term.
   *
   * @param {{registeredAt: ?number, height: number}} state
   * @param {TermEndClock} clock
   * @returns {number|Promise<number>} a promise when the term has ended and
   *   `clock.blockTimeAt` answers with one
   */
  termEndTime(state, clock) {
    return termEndTimeByHeight({ height: state.height, expire: this.expire, chain: this.#chain }, clock);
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
    return subscriptionSeconds({ height: state.height, expire: this.expire, chain: this.#chain });
  }

  /**
   * Seconds of this app's paid term left at a chain position; 0 once it has
   * expired. The default is v1-v8's block-based rule; v9 overrides it.
   *
   * @param {{registeredAt: ?number, height: number}} state
   * @param {ChainClock} clock
   * @returns {number}
   */
  remainingSeconds(state, clock) {
    return remainingSecondsByHeight({
      height: state.height, expire: this.expire, currentHeight: clock.currentHeight, chain: this.#chain,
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
  async upgradeDraft(options = {}) {
    const { upgraded, VersionClass } = await this._upgradeDocument(options);
    return finishDraft(upgraded, VersionClass, this.#chain);
  }

  /**
   * This spec's document upgraded to the next version, with that version's
   * class to judge it: the step `upgradeDraft` judges, used internally. Each
   * version with a successor answers it.
   *
   * @param {UpgradeOptions} options
   * @returns {Promise<Upgrade>}
   * @throws {Error} for the current version
   */
  // eslint-disable-next-line class-methods-use-this, no-unused-vars
  _upgradeDocument(options) {
    return Promise.reject(new Error(`upgradeDraft: a version ${this.version} spec is the current version; there is nothing to upgrade it to`));
  }

  /** @returns {import('../placement/Placement.js').Placement} */
  get placement() { return versionProvides('placement'); }

  /**
   * The spec's components by name.
   * @returns {Readonly<Record<string, AppComponent>>}
   */
  get components() { return versionProvides('components'); }

  /**
   * The referral code the owner names; null on a version without the field.
   * @returns {?string}
   */
  get referral() { return null; }

  /**
   * The owner generation records the spec stands on, by role; null on a
   * version without the field.
   * @returns {?import('../v9Types.js').V9Grants}
   */
  get grants() { return null; }

  /**
   * The features that force this app onto an Arcane node; a version without
   * such features answers none.
   * @returns {ErrorEntryInput[]}
   */
  arcaneRequiredFeatures() { return []; }

  /** @returns {number} */
  get componentCount() {
    return Object.keys(this.components || {}).length;
  }

  /** @returns {string[]} */
  componentNames() {
    return Object.keys(this.components || {});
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
    const ours = Object.keys(this.components || {});
    const theirs = Object.keys(otherSpec.components || {});
    if (ours.length !== theirs.length) return false;
    const theirSet = new Set(theirs);
    return ours.every((name) => theirSet.has(name));
  }

  /** @returns {[string, AppComponent][]} */
  componentEntries() {
    return Object.entries(this.components || {});
  }

  /** @returns {AppComponent|undefined} */
  firstComponent() {
    const vals = Object.values(this.components || {});
    return vals.length > 0 ? vals[0] : undefined;
  }

  /**
   * @param {string} name
   * @returns {AppComponent|undefined}
   */
  getComponent(name) {
    return (this.components || {})[name];
  }

  /**
   * Where the app's telemetry goes, or null when it sends none. v9 declares a
   * sink; no earlier version has one.
   * @returns {?import('../telemetry/TelemetryProvider.js').TelemetryProvider}
   */
  // eslint-disable-next-line class-methods-use-this
  get telemetry() { return null; }

  /**
   * Whether the app's containers join the mesh overlay. v9 states it; no
   * earlier version has a mesh.
   * @returns {boolean}
   */
  // eslint-disable-next-line class-methods-use-this
  joinsMesh() { return false; }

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
    return Object.values(this.components || {}).some(
      (c) => c.hasActiveStandbySyncthing(),
    );
  }

  /**
   * True if any component has syncthing replication enabled (any mode).
   * @returns {boolean}
   */
  hasSyncthing() {
    return Object.values(this.components || {}).some(
      (c) => c.hasSyncthing(),
    );
  }

  /**
   * The host ports the app binds: each component's own, in component order.
   * Every spec answers; a sealed one, which cannot tell, answers null.
   *
   * @returns {number[]|null}
   */
  hostPorts() {
    return Object.values(this.components || {}).flatMap((c) => c.hostPorts());
  }

  /** @returns {string[]} each component's image */
  allImages() {
    return Object.values(this.components || {}).map((c) => c.image);
  }

  // v7 components carry PGP-encrypted secrets and repository credentials that
  // require cross-app conflict checking.
  /** @returns {import('./types.js').ComponentSecrets[]} none: only a v7 spec carries them */
  getComponentSecrets() { return []; }

  /** @returns {import('./types.js').ComponentRepoauth[]} none: only a v7 spec carries them */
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
    return Object.values(this.components || {})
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
   * @returns {import('../types.js').ResourceTotals|null}
   */
  resourceTotals() {
    return sumResourceTotals(this.components || {});
  }

  /**
   * What this app uses of the features v9 prices and gates, in the shape
   * `featureSummary` defines. A v1-v8 spec uses none of them, so it answers the
   * empty summary; v9 counts its own components.
   *
   * @returns {import('../types.js').FeatureSummary|null}
   */
  featureSummary() {
    return emptyFeatureSummary();
  }

  /**
   * The economics this spec is priced under. CHAIN_FLOOR here, the v1-v8
   * answer; v9 declares UNIFIED. See PricingModel.
   *
   * A spec keeps the model it was born into for life, so this is the
   * version's fact to state and nobody else's to derive.
   *
   * @returns {string} a PricingModel value
   */
  static get pricingModel() {
    return PricingModel.CHAIN_FLOOR;
  }

  /** @returns {string} the PricingModel of this spec's version */
  get pricingModel() {
    return this._versionClass().pricingModel;
  }

  /**
   * The channel this version's private specs travel, one of VIEW_MECHANISM:
   * how a private one is sealed and how its owner reads it back. null here: a
   * version with no private form. v8 and v9 declare theirs.
   *
   * @returns {?string}
   */
  static get viewMechanism() {
    return null;
  }

  /**
   * Whether the support addresses may sign updates to an app of this version
   * with this name. v1-v8: only a marketplace deployment, which its name marks.
   *
   * @param {string} name
   * @returns {boolean}
   */
  static supportSignsUpdates(name) {
    return isLegacyMarketplaceName(name);
  }

  /**
   * The sealed class a private spec of this version is stored as. null here:
   * a version with no private form. v8 and v9 declare theirs.
   *
   * @returns {?Pick<typeof import('./SealedSpecBase.js').SealedSpecBase, 'fromSpec'>}
   */
  static get sealedForm() {
    return null;
  }

  /** @returns {boolean} whether the support addresses may sign updates to this app; see appUpdateSigners */
  supportMaySignUpdates() {
    return this._versionClass().supportSignsUpdates(this.name);
  }

  /** @returns {?string} the VIEW_MECHANISM of this spec's version */
  get viewMechanism() {
    return this._versionClass().viewMechanism;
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
  static get pricesFlatPerApp() {
    return false;
  }

  /** @returns {boolean} whether this spec's version is priced as one flat figure */
  get pricesFlatPerApp() {
    return this._versionClass().pricesFlatPerApp;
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
   * already in canonical form (e.g. before signing, after withDefaults,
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
  //                   don't run withDefaults and have no defaultable fields
  //                   at the class level). For v9+ this is the sparse
  //                   projection: fields equal to their default are omitted,
  //                   inverse of withDefaults().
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
   * form. For v9+ this is the sparse projection (inverse of withDefaults);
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
