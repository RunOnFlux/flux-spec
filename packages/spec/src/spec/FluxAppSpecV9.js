import { APP_EVENT_TYPE } from '../event/appEventType.js';
import { FluxAppSpecBase } from './FluxAppSpecBase.js';
import { ValidationPurpose, assertKnownPurpose } from '../ValidationPurpose.js';
import {
  isExpiredByTtl, remainingSecondsByTtl, expiryByTtl,
} from '../expiry.js';
import { AppComponentV9 } from '../component/AppComponentV9.js';
import { LoadBalancerProvider } from '../lb/LoadBalancerProvider.js';
import { TelemetryProvider } from '../telemetry/TelemetryProvider.js';
import { OtlpTelemetry } from '../telemetry/OtlpTelemetry.js';
import { Placement } from '../placement/Placement.js';
import { Assignment } from '../placement/Assignment.js';
import { SpecConstraintsV9 } from '../constraints/SpecConstraintsV9.js';
import { deepEqual } from '../compare.js';
import { platformEnvTokenRe, platformEnvNames } from '../platformEnv.js';
import { ValidationError } from '../ValidationError.js';
import { CODES } from '../errorCodes.js';
import { decimalsOf } from '../decimals.js';
import { renderPath } from '../errorPath.js';
import { featureSummary } from '../featureSummary.js';
import { assertWireBounds } from '../inputGuards.js';
import { PricingModel } from '../PricingModel.js';
import { VIEW_MECHANISM } from '../viewMechanism.js';
import { deepFreeze } from '../deepFreeze.js';
import { componentDependencyEdges } from '../dependencyEdges.js';
import { isValidSigningIdentity } from '../signingIdentity.js';
import { isAppIdentity } from '../appIdentity.js';
// Schemas are .js modules (export default) rather than .json so the library
// imports cleanly in both Node (16+) and browser bundlers, with no import
// attributes (which would raise the Node floor) and no createRequire.
import v9SubmissionSchema from '../../schemas/v9/submission.schema.js';
import v9CanonicalSchema from '../../schemas/v9/canonical.schema.js';
import { AppEvent } from '../event/AppEvent.js';
import { TransportCryptoProvider } from '../transport/TransportCryptoProvider.js';
import { AttestedTransportKey } from '../transport/recipient.js';
import { present } from '../present.js';
import { SealedSpecV9 } from './SealedSpecV9.js';
import { given } from '../given.js';
import { requireChain } from '../Chain.js';
import { telemetryWithDefaults, telemetryFrom } from '../telemetry/variants.js';
import { assertSchema, buildFromSubmission, buildFromCanonical } from './buildSpec.js';

/** @import { SpecBlob } from './types.js' */
/** @import { ErrorEntryInput, TermExpiry } from '../types.js' */
/** @import { DependencyEdge } from '../v9Types.js' */
/** @import { GeoEntry } from '../v9Types.js' */
/** @import { DoorContext, ValidationContext } from './types.js' */

/** @import { V9Network } from '../v9Types.js' */

/** @import { V9Contacts } from '../v9Types.js' */

/** @import { V9Marketplace } from '../v9Types.js' */

/** @import { V9Activation } from '../v9Types.js' */

/** @import { V9Content } from '../v9Types.js' */

/** @import { V9Grants } from '../v9Types.js' */

/** @import { V9Document } from '../v9Types.js' */
/** @import { FluxAppSpecV9Fields } from './types.js' */
/** @import { V9Submission } from '../v9Types.js' */
/** @import { ChainClock, ExpiryClock } from '../types.js' */
/** @import { DependencyEdgeWire } from '../v9Types.js' */
/** @import { V9Defaulted, V9Derived } from './types.js' */
/** @import { DatadogTelemetry } from '../telemetry/DatadogTelemetry.js' */

/**
 * A feature a rule is kept for, and the occurrences of it `collect` finds in a
 * spec, each as the validation entry it would produce.
 * @typedef {{field: string, reason?: 'secret'|'mechanism', collect: function(FluxAppSpecV9): ErrorEntryInput[]}} FeatureRule
 */

// The /io.runonflux/tls/ sub-tree is further reserved for platform-injected
// backend-TLS certificates. Unlike the rest of /io.runonflux/, which owners may
// fill with their own atomic content slots, no owner mount — atomic or not —
// may declare into this sub-tree: the platform owns the path and delivers
// cert/key there, and an owner mount would collide with or shadow it. Same
// normalization/segment-boundary safety as above.
//
// EXPORTED because it is one half of a matched pair: the schemas refuse an owner
// mount under this prefix, and the platform delivers the cert TO it (the mount
// spec-backend materializes, the env vars pointing at it, the node writing the
// files). Independently-typed copies could drift apart silently — the platform
// would write where validation no longer protects, re-opening exactly the squat
// this prefix exists to prevent — so every consumer derives from this constant,
// and limitConsistency.test.js pins the schemas' pattern to it.
export const RESERVED_PLATFORM_TLS_PREFIX = '/io.runonflux/tls';
/**
 * Walk every component mount and return the content-delivery occurrences
 * (contentRef / contentSlot), path-addressed. Consumed by both the
 * encryption-forcing rule (locator derivation is bound to the encrypted
 * envelope) and the Arcane-requiring rule (delivery unseals only on Arcane).
 *
 * The mount destination is one path SEGMENT, not text spliced into a dotted
 * string: it is a filesystem path, so it carries the separator itself.
 *
 * @param {FluxAppSpecV9} spec
 * @returns {Array<{path: Array<string|number>, kind: 'contentRef'|'contentSlot'}>}
 */
function collectContentMountOccurrences(spec) {
  /** @type {Array<{path: Array<string|number>, kind: 'contentRef'|'contentSlot'}>} */
  const occurrences = [];
  for (const [key, comp] of Object.entries(spec.components || {})) {
    const ps = comp.persistentStorage;
    if (!ps || !ps.mounts) continue;
    for (const [dest, mount] of ps.mountEntries()) {
      const mountPath = ['components', key, 'persistentStorage', 'mounts', dest];
      if (mount.contentRef != null) {
        occurrences.push({ path: [...mountPath, 'contentRef'], kind: 'contentRef' });
      }
      if (mount.contentSlot != null) {
        occurrences.push({ path: [...mountPath, 'contentSlot'], kind: 'contentSlot' });
      }
    }
  }
  return occurrences;
}

/**
 * Fields/features whose presence requires the spec to be submitted encrypted: a
 * cleartext spec carrying any of them is rejected by validateSemantics under the
 * REGISTRATION purpose unless it is a private spec, validated by its version
 * class's fromPrivateSubmission. Single source
 * of truth — the
 * flux-spec-policy FEATURE_REGISTRY mirrors these names for its forcesEncryption
 * flag, so the validation rule and the pricing/gating model can't drift.
 *
 * Two reasons a field forces encryption:
 *   - 'secret'    : the value must never be public (a credential/key).
 *   - 'mechanism' : the feature only works on the encrypted path, even though
 *                   the field itself (e.g. a content hash) is harmless to expose.
 *
 * Encryption is a confidentiality axis only. "This feature's machinery exists
 * only on Arcane" is the separate placement axis, modeled by
 * ARCANE_REQUIRING_FIELDS below.
 *
 * Each entry's collect(spec) returns the per-occurrence validation errors.
 */
/** @type {ReadonlyArray<FeatureRule>} */
const ENCRYPTION_FORCING_FIELDS = Object.freeze([
  {
    field: 'imageAuth',
    reason: 'secret',
    collect(spec) {
      const errors = [];
      for (const [key, comp] of Object.entries(spec.components || {})) {
        if (comp.imageAuth != null) {
          errors.push({
            path: ['components', key, 'imageAuth'],
            code: CODES.ENCRYPTION_REQUIRED,
            message: 'imageAuth requires an encrypted spec — credentials would otherwise be broadcast in cleartext',
            meta: { feature: 'imageAuth', reason: 'secret' },
          });
        }
      }
      return errors;
    },
  },
  {
    field: 'secretEnvironment',
    reason: 'secret',
    collect(spec) {
      const errors = [];
      for (const [key, comp] of Object.entries(spec.components || {})) {
        const se = comp.secretEnvironment;
        if (se && Object.keys(se).length > 0) {
          errors.push({
            path: ['components', key, 'secretEnvironment'],
            code: CODES.ENCRYPTION_REQUIRED,
            message: 'secretEnvironment requires an encrypted spec — secrets would otherwise be broadcast in cleartext',
            meta: { feature: 'secretEnvironment', reason: 'secret' },
          });
        }
      }
      return errors;
    },
  },
  {
    field: 'telemetry',
    reason: 'secret',
    collect(spec) {
      // Per-variant: a variant carrying a credential (e.g. Datadog's apiKey)
      // must never ride a cleartext broadcast; credential-free variants
      // (e.g. otlp) are legal cleartext. Placement of every variant is
      // separately restricted to Arcane via ARCANE_REQUIRING_FIELDS.
      if (spec.telemetry == null) return [];
      if (!spec.telemetry.carriesCredentials) return [];
      return [{
        path: ['telemetry'],
        code: CODES.ENCRYPTION_REQUIRED,
        message: 'telemetry requires an encrypted spec — credentials would otherwise be broadcast in cleartext',
        meta: { feature: 'telemetry', reason: 'secret', provider: spec.telemetry.provider },
      }];
    },
  },
  {
    field: 'content',
    reason: 'mechanism',
    collect(spec) {
      // contentRef/contentSlot hashes are plaintext (harmless to expose), but
      // content delivery — locator derivation — operates only on the encrypted
      // path, so any content mount forces encryption.
      /** @type {ErrorEntryInput[]} */
      const errors = collectContentMountOccurrences(spec).map(({ path, kind }) => ({
        path,
        code: CODES.ENCRYPTION_REQUIRED,
        message: `${kind} requires an encrypted spec — content delivery operates only on the encrypted path`,
        meta: { feature: 'content', reason: 'mechanism', kind },
      }));
      // The manifest the spec stands on is the feature's app-level part and
      // is sealed with it.
      if (spec.content != null) {
        errors.push({
          path: ['content'],
          code: CODES.ENCRYPTION_REQUIRED,
          message: 'content requires an encrypted spec — the manifest it names is sealed content',
          meta: { feature: 'content', reason: 'mechanism', kind: 'content' },
        });
      }
      return errors;
    },
  },
]);

/**
 * Canonical names of the encryption-forcing fields, in declaration order.
 * Mirrored by the flux-spec-policy FEATURE_REGISTRY's forcesEncryption flag.
 */
export const ENCRYPTION_FORCING_FEATURES = Object.freeze(
  ENCRYPTION_FORCING_FIELDS.map((f) => f.field),
);

/**
 * Features whose use restricts placement to attested ArcaneOS nodes: the
 * machinery that honors them exists only there. FluxOS enforces this at
 * the spawner, the install door, and the reconciliation sweep via
 * RegisteredSpec.requiresArcane(). Encrypted specs require Arcane
 * intrinsically (only Arcane can unseal them), independent of this list.
 *
 * Single source of truth — the flux-spec-policy FEATURE_REGISTRY mirrors
 * these names for its requiresArcane flag, so placement enforcement and the
 * pricing/gating model can't drift.
 *
 * Each entry's collect(spec) returns the per-occurrence [{path, code, message}].
 */
/** @type {ReadonlyArray<FeatureRule>} */
const ARCANE_REQUIRING_FIELDS = Object.freeze([
  {
    field: 'telemetry',
    collect(spec) {
      // The per-container collector every variant routes through exists only
      // on ArcaneOS nodes.
      if (spec.telemetry == null) return [];
      return [{
        path: ['telemetry'],
        code: CODES.ARCANE_REQUIRED,
        message: 'telemetry requires an ArcaneOS node',
        meta: { feature: 'telemetry' },
      }];
    },
  },
  {
    field: 'content',
    collect(spec) {
      return collectContentMountOccurrences(spec).map(({ path, kind }) => ({
        path,
        code: CODES.ARCANE_REQUIRED,
        message: `${kind} requires an ArcaneOS node`,
        meta: { feature: 'content', kind },
      }));
    },
  },
  {
    field: 'shutdown',
    collect(spec) {
      // Graceful shutdown (drain → preStop → honoured window) is executed only
      // on ArcaneOS nodes; a local stop elsewhere does not honour the contract.
      const occurrences = [];
      for (const [key, comp] of Object.entries(spec.components || {})) {
        if (comp.shutdown != null) {
          occurrences.push({
            path: ['components', key, 'shutdown'],
            code: CODES.ARCANE_REQUIRED,
            message: 'graceful shutdown requires an ArcaneOS node',
            meta: { feature: 'shutdown' },
          });
        }
      }
      return occurrences;
    },
  },
  {
    field: 'preStop',
    collect(spec) {
      // The preStop hook runs as part of the same graceful-stop sequence.
      const occurrences = [];
      for (const [key, comp] of Object.entries(spec.components || {})) {
        if (comp.preStop != null) {
          occurrences.push({
            path: ['components', key, 'preStop'],
            code: CODES.ARCANE_REQUIRED,
            message: 'preStop requires an ArcaneOS node',
            meta: { feature: 'preStop' },
          });
        }
      }
      return occurrences;
    },
  },
  {
    field: 'backendTls',
    collect(spec) {
      // verify:required means the platform issues the cert the app serves, which
      // only an ArcaneOS node can provision; elsewhere the app could never come
      // up. verify:none is exempt: the owner supplies their own cert.
      const occurrences = [];
      for (const [key, comp] of Object.entries(spec.components || {})) {
        for (const [portName, entry] of Object.entries(comp.loadBalancing || {})) {
          if (entry && 'backendTls' in entry && entry.backendTls && entry.backendTls.verify === 'required') {
            occurrences.push({
              path: ['components', key, 'loadBalancing', portName, 'backendTls'],
              code: CODES.ARCANE_REQUIRED,
              message: 'backendTls verify:required needs an ArcaneOS node',
              meta: { feature: 'backendTls', verify: 'required' },
            });
          }
        }
      }
      return occurrences;
    },
  },
  {
    field: 'mesh',
    collect(spec) {
      // every instance needs a mesh host cert signed by the app's own CA, which
      // only an Arcane node can obtain; elsewhere the app could never join its mesh.
      if (spec.network?.mesh !== true) return [];
      return [{
        path: ['network', 'mesh'],
        code: CODES.ARCANE_REQUIRED,
        message: 'mesh requires an ArcaneOS node',
        meta: { feature: 'mesh' },
      }];
    },
  },
]);

/**
 * Canonical names of the Arcane-requiring features, in declaration order.
 * Mirrored by the flux-spec-policy FEATURE_REGISTRY's requiresArcane flag.
 */
export const ARCANE_REQUIRING_FEATURES = Object.freeze(
  ARCANE_REQUIRING_FIELDS.map((f) => f.field),
);


/**
 * A dependency edge with each absent field at its default for its strength:
 * `wants` detaches and need not start after, `boundTo` cascades and starts
 * after, `requires` (the default strength) states its own removal. An edge that
 * does not start after waits for `started`.
 *
 * @param {DependencyEdgeWire} edge
 * @returns {DependencyEdge}
 */
function edgeWithDefaults(edge) {
  const network = given(edge.network, false);
  const strength = edge.strength ?? 'requires';
  const onRemove = edge.strength === 'wants' ? given(edge.onRemove, 'detach')
    : edge.strength === 'boundTo' ? given(edge.onRemove, 'cascade')
    : present(edge.onRemove, "a requires edge's onRemove, which the submission schema requires");
  const after = given(edge.after, strength === 'boundTo');
  if (strength === 'boundTo' || after) {
    const condition = given(edge.condition, 'started');
    if (strength === 'boundTo') return { ...edge, strength, network, after: true, onRemove: 'cascade', condition };
    return strength === 'wants'
      ? { ...edge, strength, network, after: true, onRemove: 'detach', condition }
      : { ...edge, strength, network, after: true, onRemove, condition };
  }
  if (edge.condition === 'healthy') {
    throw new Error('a dependency edge that does not start after waits for started: the submission schema refuses healthy');
  }
  return strength === 'wants'
    ? { ...edge, strength, network, after: false, onRemove: 'detach', condition: 'started' }
    : { ...edge, strength, network, after: false, onRemove, condition: 'started' };
}

/**
 * A dependency edge's sparse form, the inverse of `withDefaults`: a field is
 * omitted where it holds what `withDefaults` restores for the edge's strength.
 * A requires edge's `onRemove` is always written, as it was authored and has
 * no default.
 * @param {DependencyEdge} edge
 * @returns {DependencyEdgeWire}
 */
function sparseEdge(edge) {
  const shared = {
    ...(edge.condition === 'started' ? {} : { condition: edge.condition }),
    ...(edge.network === false ? {} : { network: edge.network }),
  };
  switch (edge.strength) {
    case 'wants':
      return { strength: edge.strength, ...(edge.after === false ? {} : { after: edge.after }), ...shared };
    case 'boundTo':
      return { strength: edge.strength, ...shared };
    default:
      return { ...(edge.after === false ? {} : { after: edge.after }), ...shared, onRemove: edge.onRemove };
  }
}

/**
 * @extends {FluxAppSpecBase<FluxAppSpecV9Fields>}
 */
export class FluxAppSpecV9 extends FluxAppSpecBase {
  /** @override */
  static get specVersion() { return 9; }

  /** @override */
  static get message() { return V9_MESSAGE; }

  /** @override */
  // eslint-disable-next-line class-methods-use-this
  _versionClass() { return FluxAppSpecV9; }
  /** @override */
  static get submissionSchema() { return v9SubmissionSchema; }
  /** @override */
  static get canonicalSchema() { return v9CanonicalSchema; }

  /** @type {Object<string, AppComponentV9>} */
  #components;
  /** @type {Placement} */
  #placement;
  /** @type {Assignment} */
  #assignment;
  /** @type {DatadogTelemetry|OtlpTelemetry|null} */
  #telemetry;

  /**
   * @param {V9Derived} fields - the document, every field present
   * @param {import('../Chain.js').Chain} chain - the network the spec is on
   */
  constructor(fields, chain) {
    // Strip complex fields that V9 promotes into richer wrapper objects.
    // The base #fields bag only needs the scalars that base getters serve
    // (name, owner, ttl, etc.). V9 overrides the getters for components,
    // placement, and telemetry, so storing them in the bag would be dead
    // weight.
    const {
      components: rawComponents,
      placement: rawPlacement,
      assignment: rawAssignment,
      telemetry: rawTelemetry,
      ...scalarFields
    } = fields;
    super(scalarFields, chain);

    // Build AppComponentV9 instances from plain component objects
    /** @type {Object<string, AppComponentV9>} */
    const built = {};
    for (const [key, blob] of Object.entries(rawComponents || {})) {
      built[key] = AppComponentV9.fromBlob(blob);
    }
    this.#components = Object.freeze(built);
    this.#placement = Placement.from(rawPlacement);
    this.#assignment = Assignment.from(rawAssignment);
    this.#telemetry = telemetryFrom(rawTelemetry);
  }

  // ── Construction ─────────────────────────────────────────────────────────

  /**
   * The byte cap the base applies to raw input on both construction paths.
   *
   * A cap can be set only on a version that has accepted no spec: a version
   * already on chain is frozen, because a cap that rejected one historical spec
   * would fork the node applying it off the network.
   *
   * See `SpecConstraintsV9.maxSerializedBytes` for why 2 MB.
   * @override
   */
  static get maxInputBytes() { return SpecConstraintsV9.maxSerializedBytes; }

  /**
   * @param {unknown} blob - raw user input
   * @param {DoorContext} context - `purpose` defaults to REGISTRATION
   * @returns {FluxAppSpecV9}
   * @throws {ValidationError}
   * @override
   */
  static fromSubmission(blob, context) {
    return buildFromSubmission(blob, context, v9Steps(this, requireChain(context?.chain, `${this.name}.fromSubmission`)));
  }

  /**
   * @param {unknown} blob - a canonical document
   * @param {DoorContext} context - `purpose` defaults to INSPECTION
   * @returns {FluxAppSpecV9}
   * @throws {ValidationError}
   * @override
   */
  static fromCanonical(blob, context) {
    return buildFromCanonical(blob, context, v9Steps(this, requireChain(context?.chain, `${this.name}.fromCanonical`)));
  }



  /**
   * Construct from a plain object. Picks v9 spec fields explicitly,
   * ignoring non-spec fields (hash, height, _id, registeredAt) that may
   * be present. Full validation via fromSubmission.
   *
   * This is a read of a document that already exists — off the wire, out of
   * storage, or the cleartext that came out of an envelope — so it validates
   * under INSPECTION rather than borrowing the submission question. A caller
   * that wants a submission verdict calls `fromSubmission` and says so.
   *
   * The bounds apply to the document as received, not to the fields picked out
   * of it. `fromSubmission` bounds what it is handed, and what it is handed here
   * is this method's own output — so a document arriving off the wire is only
   * measured at all because this door measures it first.
   *
   * @param {SpecBlob} doc - Plain object (e.g. from storage or deserialization)
   * @param {DoorContext} context - forwarded to fromSubmission;
   *   `purpose` defaults to INSPECTION and a caller may override it.
   * @returns {FluxAppSpecV9}
   * @throws {ValidationError}
   */
  static deserialize(doc, context) {
    assertWireBounds(doc, this.maxInputBytes, 'spec');

    /** @type {SpecBlob} */
    const specFields = {
      version: doc.version,
      name: doc.name,
      description: doc.description,
      owner: doc.owner,
      components: doc.components,
      instances: doc.instances,
      ttl: doc.ttl,
    };

    if (doc.network !== undefined) specFields.network = doc.network;
    if (doc.placement !== undefined) specFields.placement = doc.placement;
    if (doc.assignment !== undefined) specFields.assignment = doc.assignment;
    if (doc.contacts !== undefined) specFields.contacts = doc.contacts;
    if (doc.marketplace !== undefined) specFields.marketplace = doc.marketplace;
    if (doc.telemetry !== undefined) specFields.telemetry = doc.telemetry;
    if (doc.content !== undefined) specFields.content = doc.content;
    if (doc.grants !== undefined) specFields.grants = doc.grants;
    if (doc.referral !== undefined) specFields.referral = doc.referral;
    if (doc.activation !== undefined) specFields.activation = doc.activation;
    if (doc.dependencies !== undefined) specFields.dependencies = doc.dependencies;

    return this.fromSubmission(specFields, { purpose: ValidationPurpose.INSPECTION, ...context });
  }

  // ── Defaults ────────────────────────────────────────────────────────────

  /**
   * Spec-level default values. Single source of truth — both `withDefaults`
   * and `serialize` consume this. Deeply frozen, allocated once at module
   * load. Component and placement sub-defaults live on their own classes
   * (`AppComponentV9.DEFAULTS`, `Placement.DEFAULTS`,
   * `ComponentPersistentStorage.DEFAULTS`).
   *
   * Flat shape with parent-prefixed sub-field keys (`contactsEmail`,
   * `contactsStorageRef`) matches the pattern used by `AppComponentV9`.
   * @type {Readonly<{networkMode: V9Network['mode'], networkMesh: boolean, marketplace: null, telemetry: null, content: null, grants: null, referral: null, activation: V9Activation, dependencies: null, contactsEmail: null, contactsStorageRef: null}>}
   */
  static DEFAULTS = deepFreeze({
    networkMode: 'isolated',
    networkMesh: false,
    marketplace: null,
    telemetry: null,
    content: null,
    grants: null,
    referral: null,
    activation: { standalone: true, stopWhenUnneeded: false },
    dependencies: null,
    contactsEmail: null,
    contactsStorageRef: null,
  });

  /**
   * A v9 spec with each absent field at its default, and each of its parts with
   * its own. `instances` and `placement.mode` are not defaulted: `derive`
   * projects them from the assignment, or leaves an authored value to be judged.
   *
   * @param {V9Submission} wire - a submission the submission schema accepted
   * @returns {V9Defaulted}
   * @override
   */
  static withDefaults(wire) {
    const d = FluxAppSpecV9.DEFAULTS;
    const { network, activation } = wire;
    const marketplace = given(wire.marketplace, d.marketplace);
    const dependencies = given(wire.dependencies, d.dependencies);
    return {
      ...wire,
      placement: Placement.withDefaults(wire.placement),
      assignment: wire.assignment === null || wire.assignment === undefined ? null : Assignment.withDefaults(wire.assignment),
      network: { ...network, mode: given(network?.mode, d.networkMode), mesh: given(network?.mesh, d.networkMesh) },
      contacts: {
        ...wire.contacts,
        email: given(wire.contacts.email, d.contactsEmail),
        storageRef: given(wire.contacts.storageRef, d.contactsStorageRef),
      },
      // configId is a toggle (null = non-tiered), carried like every nullable canonical field.
      marketplace: marketplace === null ? null : { ...marketplace, configId: given(marketplace.configId, null) },
      referral: given(wire.referral, d.referral),
      activation: {
        ...activation,
        standalone: given(activation?.standalone, d.activation.standalone),
        stopWhenUnneeded: given(activation?.stopWhenUnneeded, d.activation.stopWhenUnneeded),
      },
      dependencies: dependencies === null ? null : Object.fromEntries(Object.entries(dependencies)
        .map(([app, edge]) => [app, edgeWithDefaults(edge)])),
      telemetry: telemetryWithDefaults(wire.telemetry),
      content: given(wire.content, d.content),
      grants: given(wire.grants, d.grants),
      components: Object.fromEntries(Object.entries(wire.components)
        .map(([name, component]) => [name, AppComponentV9.withDefaults(component)])),
    };
  }

  /**
   * The projections of the placement/assignment split, on the defaulted spec
   * (submission path only — see buildFromSubmission; fromCanonical
   * verifies these instead).
   *
   * The sealed `assignment` (name→node map) is the single source of truth for
   * a pinned app; the cleartext `placement` identity set, `placement.mode`, and
   * the spec-level `instances` are projections of it. Each is filled only when
   * the author left it absent — an authored value is kept so validateSemantics
   * can reject it if it disagrees with the assignment. An app that is not
   * pinned states `instances`, except in a session, which runs one copy.
   *
   * @param {V9Defaulted} doc
   * @param {string} [purpose] - the ValidationPurpose the spec is built for; REGISTRATION when absent
   * @returns {V9Derived}
   * @throws {ValidationError} MISSING_FIELD when an app that is not pinned leaves out
   *   `instances` outside a session
   * @override
   */
  static derive(doc, purpose) {
    const assignment = Assignment.from(doc.assignment);
    const { placement } = doc;
    if (assignment.hasAssignments()) {
      // Pinned: the identity set (sorted), instances, and mode all project from
      // the assignment. targetOperators cannot pin, so it stays empty.
      const idSet = assignment.identitySet();
      return {
        ...doc,
        instances: given(doc.instances, assignment.instanceCount()),
        placement: {
          ...placement,
          targetIps: placement.targetIps.length === 0 ? [...idSet.targetIps] : placement.targetIps,
          targetOutpoints: placement.targetOutpoints.length === 0 ? [...idSet.targetOutpoints] : placement.targetOutpoints,
          mode: given(placement.mode, 'pinned'),
        },
      };
    }
    // No assignment: candidate if any identity is targeted, else none.
    const targeted = placement.targetIps.length > 0
      || placement.targetOutpoints.length > 0
      || placement.targetOperators.length > 0;
    return {
      ...doc,
      instances: unpinnedInstances(doc.instances, purpose),
      placement: { ...placement, mode: given(placement.mode, targeted ? 'candidate' : 'none') },
    };
  }

  // ── Getters ─────────────────────────────────────────────────────────────

  /**
   * @returns {Object<string, AppComponentV9>}
   * @override
   */
  get components() { return this.#components; }

  /**
   * @returns {9}
   * @override
   */
  get version() { return this._field('version'); }

  /** @returns {number} seconds the app is paid for */
  get ttl() { return this._field('ttl'); }

  /**
   * @returns {boolean}
   * @override
   */
  get isCancellation() { return this.ttl === 0; }
  /**
   * @returns {Placement}
   * @override
   */
  get placement() { return this.#placement; }
  /** @returns {Assignment} */
  get assignment() { return this.#assignment; }
  /** @returns {V9Network} */
  get network() { return this._field('network'); }
  /** @returns {V9Contacts} */
  get contacts() { return this._field('contacts'); }
  /** @returns {?V9Marketplace} */
  get marketplace() { return this._field('marketplace'); }
  /**
   * @returns {?string} the referral code
   * @override
   */
  get referral() { return this._field('referral'); }
  /** @returns {V9Activation} */
  get activation() { return this._field('activation'); }
  /** @returns {?Object<string, DependencyEdge>} by target app name */
  get dependencies() { return this._field('dependencies'); }
  /**
   * @returns {TelemetryProvider|null}
   * @override
   */
  get telemetry() { return this.#telemetry; }

  /**
   * @returns {boolean} the spec's `network.mesh`
   * @override
   */
  joinsMesh() { return this.network.mesh; }
  /**
   * The content manifest the spec stands on: null, or `{ manifest }`.
   * @returns {?V9Content}
   */
  get content() { return this._field('content'); }
  /**
   * The owner generation records the spec stands on: null, or the roles set.
   * @returns {?V9Grants}
   * @override
   */
  get grants() { return this._field('grants'); }

  /**
   * One error for each content mount and for the manifest this spec shows in
   * the clear. Content works only on the encrypted path, so a cleartext v9
   * document carrying it is invalid wherever it is read, not only at
   * submission.
   *
   * @returns {ErrorEntryInput[]}
   * @override
   */
  clearContentErrors() {
    return ENCRYPTION_FORCING_FIELDS
      .filter((f) => f.reason === 'mechanism')
      .flatMap((f) => f.collect(this));
  }

  /**
   * @param {string} name
   * @returns {AppComponentV9|undefined}
   * @override
   */
  getComponent(name) {
    return this.#components[name];
  }

  /**
   * Occurrences of Arcane-requiring features in this spec, path-addressed.
   * Empty for a spec using none. Placement enforcement belongs to FluxOS
   * (spawner / install door / reconciliation sweep), reached through
   * RegisteredSpec.requiresArcane().
   *
   * Entries are the same shape as a validation entry — `path` segments plus
   * `code: ARCANE_REQUIRED` — because an occurrence and the rejection it
   * would produce are the same statement, addressed the same way. They are
   * not normalised (nothing is thrown), so there is no `field`: render one
   * with `renderPath(entry.path)` if a consumer wants the dotted form.
   *
   * @returns {ErrorEntryInput[]}
   * @override
   */
  arcaneRequiredFeatures() {
    /** @type {ErrorEntryInput[]} */
    const occurrences = [];
    for (const req of ARCANE_REQUIRING_FIELDS) {
      occurrences.push(...req.collect(this));
    }
    return occurrences;
  }

  /**
   * v9 raised the on-chain price to equal the display price, so a v9 app has a
   * single figure: what its owner is quoted is what consensus demands.
   * @returns {string} a PricingModel value
   * @override
   */
  static get pricingModel() {
    return PricingModel.UNIFIED;
  }

  /**
   * A private v9 spec is sealed to the network's transport key and read back
   * through an HPKE view. See VIEW_MECHANISM.
   * @returns {string}
   * @override
   */
  static get viewMechanism() {
    return VIEW_MECHANISM.HPKE_VIEW;
  }

  /**
   * A private v9 spec is stored as a SealedSpecV9.
   * @returns {typeof SealedSpecV9}
   * @override
   */
  static get sealedForm() {
    return SealedSpecV9;
  }

  /**
   * The support addresses may sign updates to any v9 app.
   * @returns {boolean}
   * @override
   */
  static supportSignsUpdates() {
    return true;
  }

  // ── App-level dependencies — collection accessors ───────────────────────
  // Same family as the component's dependsOn accessors: keyed access, names,
  // entries, predicate. No raw map exposure.

  /**
   * The edge to one target app, or undefined when none is declared.
   * @param {string} appName
   * @returns {DependencyEdge|undefined}
   * @override
   */
  getDependency(appName) {
    const deps = this.dependencies;
    return deps ? deps[appName] : undefined;
  }

  /**
   * @returns {string[]} target app names, empty when none
   * @override
   */
  dependencyNames() {
    return this.dependencies ? Object.keys(this.dependencies) : [];
  }

  /**
   * @returns {Array<[string, DependencyEdge]>} [appName, edge] pairs
   * @override
   */
  dependencyEntries() {
    return this.dependencies ? Object.entries(this.dependencies) : [];
  }

  // ── Serialization ───────────────────────────────────────────────────────
  //
  // Two emission formats, same structured state:
  //
  //   toCanonical() — every field present. Feeds signing and contentHash,
  //                   which impose the canonical byte order themselves.
  //
  //   serialize()   — fields equal to their default are omitted.
  //                   Inverse of withDefaults. Used for wire/storage.
  //
  // Both walk the same in-memory state (`#fields`, `#components`, `#placement`).

  /**
   * Returns the canonical plain object — every field present. Key order is
   * not significant; `signingPayload()` imposes the canonical order when it
   * serializes.
   * @returns {V9Document}
   * @override
   */
  toCanonical() {
    return {
      version: this.version,
      name: this.name,
      description: this.description,
      owner: this.owner,
      instances: this.instances,
      ttl: this.ttl,
      network: this.network,
      placement: this.#placement.toCanonical(),
      // assignment is a toggle: null when the app declares no named replicas
      // (candidate/none), the name→node map when pinned. It rides the signed
      // contentHash and, for an encrypted app, is sealed into the payload.
      assignment: this.#assignment.isDefault() ? null : this.#assignment.toCanonical(),
      components: Object.fromEntries(
        Object.entries(this.#components).map(([k, c]) => [k, c.toCanonical()]),
      ),
      contacts: this.contacts,
      marketplace: this.marketplace,
      telemetry: this.#telemetry === null ? null : this.#telemetry.toCanonical(),
      content: this.content,
      grants: this.grants,
      referral: this.referral,
      activation: this.activation,
      dependencies: this.dependencies,
    };
  }

  /**
   * v9 expiry is time-based: seconds from the confirming block's time, not blocks.
   * `ttl === 0` is a cancellation.
   *
   * @param {{registeredAt: ?number, height: number}} state
   * @param {ExpiryClock} clock
   * @returns {boolean}
   * @override
   */
  isExpired(state, clock) {
    return isExpiredByTtl({
      registeredAt: state.registeredAt, ttl: this.ttl, tipBlockTime: clock.tipBlockTime,
    });
  }

  /**
   * Where this app's paid term ends, as a value a store can hold and compare:
   * `{ height }` or `{ time }`, the end `isExpired` measures against.
   *
   * @param {{registeredAt: ?number, height: number}} state
   * @returns {TermExpiry}
   * @override
   */
  expiresAt(state) {
    return expiryByTtl({ registeredAt: state.registeredAt, ttl: this.ttl });
  }

  /**
   * v9's term is `ttl` seconds.
   *
   * @param {{height: number}} state
   * @returns {number}
   * @override
   */
  termSeconds(state) {
    return this.ttl;
  }

  /**
   * v9's remaining term is measured from `registeredAt` against the block time.
   *
   * @param {{registeredAt: ?number, height: number}} state
   * @param {ChainClock} clock
   * @returns {number}
   * @override
   */
  remainingSeconds(state, clock) {
    return remainingSecondsByTtl({
      registeredAt: state.registeredAt, ttl: this.ttl, tipBlockTime: clock.tipBlockTime,
    });
  }

  /**
   * This spec with `ttl: 0`, v9's explicit cancellation.
   *
   * @returns {FluxAppSpecV9}
   * @override
   */
  cancellation() {
    return new FluxAppSpecV9({ ...structuredClone(this.toCanonical()), ttl: 0 }, this.chain);
  }

  /**
   * What this app uses beyond its resources, in the shape a sealed container
   * carries in the clear — so a caller asks a readable spec and a sealed one
   * the same question.
   *
   * @returns {import('../types.js').FeatureSummary}
   * @override
   */
  featureSummary() {
    return featureSummary(this);
  }

  /**
   * Returns the sparse plain object — fields equal to their default are
   * omitted. Inverse of `withDefaults`. Used for wire/storage representation.
   *
   * Always emits: version, name, description, owner, instances, ttl,
   * components, contacts (all required, no defaults).
   *
   * placement, marketplace are omitted when at their defaults.
   * Component-level sparse projection happens in AppComponentV9.serialize().
   *
   * @returns {V9Submission}
   * @override
   */
  serialize() {
    const d = FluxAppSpecV9.DEFAULTS;
    const network = {
      ...(deepEqual(this.network.mode, d.networkMode) ? {} : { mode: this.network.mode }),
      ...(deepEqual(this.network.mesh, d.networkMesh) ? {} : { mesh: this.network.mesh }),
    };
    return {
      version: this.version,
      name: this.name,
      description: this.description,
      owner: this.owner,
      instances: this.instances,
      ttl: this.ttl,
      components: Object.fromEntries(
        Object.entries(this.#components).map(([k, c]) => [k, c.serialize()]),
      ),
      ...(this.#placement.isDefault() ? {} : { placement: this.#placement.serialize() }),
      // When pinned the assignment carries the name→node map: sealed into the
      // encrypted payload for an encrypted app, plaintext otherwise.
      ...(this.#assignment.isDefault() ? {} : { assignment: this.#assignment.serialize() }),
      ...(Object.keys(network).length === 0 ? {} : { network }),
      contacts: {
        ...(deepEqual(this.contacts.email, d.contactsEmail) ? {} : { email: this.contacts.email }),
        ...(deepEqual(this.contacts.storageRef, d.contactsStorageRef) ? {} : { storageRef: this.contacts.storageRef }),
      },
      ...(deepEqual(this.marketplace, d.marketplace) ? {} : { marketplace: this.marketplace }),
      ...(this.#telemetry === null ? {} : { telemetry: this.#telemetry.serialize() }),
      ...(deepEqual(this.content, d.content) ? {} : { content: this.content }),
      ...(deepEqual(this.grants, d.grants) ? {} : { grants: this.grants }),
      ...(deepEqual(this.referral, d.referral) ? {} : { referral: this.referral }),
      ...(deepEqual(this.activation, d.activation) ? {} : { activation: this.activation }),
      ...(this.dependencies === null ? {} : {
        dependencies: Object.fromEntries(
          Object.entries(this.dependencies).map(([appName, edge]) => [appName, sparseEdge(edge)]),
        ),
      }),
    };
  }

  // ── Marketplace verification ─────────────────────────────────────────────

  /**
   * Compare this deployed spec against a marketplace template spec. The
   * locations the template lists in `userConfigurable` are skipped, and so
   * is everything under them; every other field must be equal.
   *
   * An entry is dotted text naming a location in the canonical document:
   *
   *   "instances"                       — a top-level field
   *   "placement.geoAllow"              — a field under one
   *   "components.*.env.UACOMMENT"      — the same field in every component
   *   "components.web.env.UACOMMENT"    — the field in one component
   *
   * A segment may itself contain dots when it names a key the template or
   * the deployed spec carries, a mount destination being the case: the text
   * is read against both documents, and at each level the longest key either
   * carries is the segment, so `…mounts./etc/app` names `/etc/app` and not
   * its sibling `/etc/app.d`. Where neither carries a key, the text splits at
   * the next dot, which lets a template open a field it does not itself state.
   *
   * `unresolved` lists the entries that can name nothing: one whose first
   * segment is not a top-level key of the canonical schema, or that names a
   * component the template does not have. Such an entry is a template defect
   * and the spec does not match. `mismatches` renders each location as
   * `renderPath` does.
   *
   * @param {FluxAppSpecV9} templateSpec - The template's canonical spec.
   * @param {string[]} userConfigurable - The locations the user may change.
   * @returns {import('./types.js').TemplateVerdict}
   */
  matchesTemplate(templateSpec, userConfigurable = []) {
    const deployed = this.toCanonical();
    const template = templateSpec.toCanonical();
    /** @type {string[]} */
    const mismatches = [];

    const templateNames = Object.keys(template.components || {}).sort();
    const deployedNames = Object.keys(deployed.components || {}).sort();
    const { locations, unresolved } = resolveConfigurable(userConfigurable, template, deployed, templateNames);

    for (const key of new Set([...Object.keys(template), ...Object.keys(deployed)])) {
      if (TEMPLATE_KEYS_NOT_COMPARED.has(key)) continue;
      compareValue(Reflect.get(template, key), Reflect.get(deployed, key), [key], locations, mismatches);
    }

    // A component can be neither added nor removed.
    if (!deepEqual(templateNames, deployedNames)) {
      mismatches.push('components');
      return { matches: false, mismatches, unresolved };
    }
    for (const name of templateNames) {
      compareValue(template.components[name], deployed.components[name], ['components', name], locations, mismatches);
    }

    return { matches: mismatches.length === 0 && unresolved.length === 0, mismatches, unresolved };
  }

  // ── Semantic validation ────────────────────────────────────────────────
  // Rules beyond what JSON Schema expresses: a value against another value in
  // the same document (port↔loadBalancing key matching, dependsOn cycles,
  // hostPort uniqueness, a map key against the field it keys), a value against
  // the world (an owner address that has to decode, ArcaneOS availability), and
  // the few rules whose input is DERIVED and so does not exist yet when the
  // submission schema runs. A rule that compares a value to a constant belongs
  // in the schemas, where every implementation validating our published
  // contract enforces it.

  /**
   * @param {ValidationContext} [context]
   * @returns {ErrorEntryInput[]}
   * @override
   */
  validateSemantics(context = {}) {
    assertKnownPurpose(context.purpose);
    const purpose = context.purpose ?? ValidationPurpose.REGISTRATION;
    /** @type {ErrorEntryInput[]} */
    const errors = [];
    /** @type {Object<string, AppComponentV9>} */
    const components = this.components || {};

    // Owner: an identity a signature can be verified against. Both schemas
    // already carry the shape; only decoding the base58check settles whether
    // the checksum holds, which is why this is a semantic rule rather than a
    // pattern. An address one character off its own is as unsignable as a
    // username — and an update sets `owner` without ever using it as a key,
    // so nothing downstream notices before the app is unmanageable by anyone,
    // its own owner included.
    if (!isValidSigningIdentity(this.owner)) {
      errors.push({
        path: ['owner'],
        code: CODES.UNSIGNABLE_IDENTITY,
        message: 'Owner must be a Flux ID or an Ethereum address',
        value: this.owner,
      });
    }

    // A name in an identity's form would read as one wherever a name and an
    // identity meet, so the form is reserved for identities.
    if (isAppIdentity(this.name)) {
      errors.push({
        path: ['name'],
        code: CODES.RESERVED_NAME,
        message: 'name has the form of an app identity, which is reserved',
        value: this.name,
      });
    }

    // network.mesh instance cap, for the value the schemas cannot see.
    //
    // The cap is a schema rule and both schemas carry it. The submission schema
    // reads it before `derive` runs, so it sees an AUTHORED `instances` and
    // nothing else — a pinned app omits the field and has its count computed
    // from the assignment. That computed value is still the author's mistake, so
    // it is refused here rather than left to the canonical schema, which reports
    // a user error as a bug in this library.
    const network = this.network;
    if (network && network.mesh === true) {
      if (this.instances > SpecConstraintsV9.maxMeshInstances) {
        errors.push({
          path: ['instances'],
          code: CODES.MESH_INSTANCE_CAP_EXCEEDED,
          message: `instances (${this.instances}) exceeds mesh cap (${SpecConstraintsV9.maxMeshInstances}) — max ${SpecConstraintsV9.maxMeshInstances} when network.mesh is true`,
          meta: { instances: this.instances, cap: SpecConstraintsV9.maxMeshInstances },
          value: this.instances,
        });
      }
    }

    // dependencies app-to-app edges. The schema enforces key format, edge
    // shape, count, and the strength×onRemove/after pairings; here live the
    // value-against-value rule — a key against this document's own name —
    // and the count backstop for an instance built without the schema
    // (limitConsistency pins the constant to the schemas' maxProperties, so
    // the two cannot drift). Same-owner, co-location, the target's
    // livenessProbe (for condition: healthy), and cycles are inherently
    // stateful and are enforced by the FluxOS relationship resolver, not the
    // stateless spec.
    const dependencyCount = this.dependencyNames().length;
    if (dependencyCount > SpecConstraintsV9.maxDependencies) {
      errors.push({
        path: ['dependencies'],
        code: CODES.DEPENDENCIES_CAP_EXCEEDED,
        message: `dependencies (${dependencyCount}) exceeds max ${SpecConstraintsV9.maxDependencies} apps`,
        meta: { count: dependencyCount, max: SpecConstraintsV9.maxDependencies },
        value: dependencyCount,
      });
    }
    const lowerName = (this.name || '').toLowerCase();
    for (const target of this.dependencyNames()) {
      if (target.toLowerCase() === lowerName) {
        errors.push({
          // The offending edge is one key in the map, so the path names it —
          // 'dependencies' alone would leave a consumer guessing which.
          path: ['dependencies', target],
          code: CODES.SELF_REFERENCE,
          message: 'dependencies cannot reference the app itself',
          meta: { app: this.name },
          value: target,
        });
      }
    }

    // Geo entries: the schema enforces the ISO 3166-2 shape of a region; the
    // prefix relationship — a region code belongs to its own country — is
    // semantic and lives here.
    for (const [geoField, geoList] of /** @satisfies {Array<[string, ?ReadonlyArray<GeoEntry>]>} */ ([
      ['geoAllow', this.placement.geoAllow],
      ['geoDeny', this.placement.geoDeny],
    ])) {
      // Indexed: the list can hold many entries and only one of them is wrong,
      // so the path has to say which.
      for (const [index, entry] of (geoList ?? []).entries()) {
        if (entry.region && !entry.region.startsWith(`${entry.country}-`)) {
          errors.push({
            path: ['placement', geoField, index, 'region'],
            code: CODES.INVALID_VALUE,
            message: `Region ${entry.region} does not belong to country ${entry.country}`,
            meta: { region: entry.region, country: entry.country },
            value: entry.region,
          });
        }
      }
    }

    // ── Replica placement ──────────────────────────────────────────────────
    // Placement carries the cleartext identity set + a derived `mode`; the
    // sealed Assignment carries the name→node map. `mode`, the identity set,
    // and `instances` are projections of the assignment — this enforces they
    // agree. The consistency invariant rejects an authored value that disagrees
    // with the assignment on the submission path, and catches drift or tamper
    // of a signed projection on the canonical/decrypt path.
    const placement = this.placement;
    const assignment = this.assignment;
    const placementMode = placement.mode();

    const expectedMode = assignment.hasAssignments()
      ? 'pinned'
      : (placement.hasTargets() ? 'candidate' : 'none');
    if (placementMode !== expectedMode) {
      errors.push({
        path: ['placement', 'mode'],
        code: CODES.PLACEMENT_MODE_MISMATCH,
        message: `placement.mode "${placementMode}" does not match the assignment (expected "${expectedMode}")`,
        meta: { mode: placementMode, expected: expectedMode },
        value: placementMode,
      });
    }

    if (assignment.hasAssignments()) {
      // Pinned. The cleartext identity set must equal the assignment's keys,
      // and targetOperators must be empty (an operator key names arbitrarily
      // many nodes, so it cannot pin). The identity arrays are sorted, so a
      // well-formed spec matches exactly.
      const idSet = assignment.identitySet();
      if (!deepEqual(placement.targetIps, idSet.targetIps)) {
        errors.push({
          path: ['placement', 'targetIps'],
          code: CODES.PLACEMENT_IDENTITY_MISMATCH,
          message: 'placement.targetIps must equal the sorted assignment.targetIps keys — omit it to derive it',
          meta: { expected: idSet.targetIps },
          value: placement.targetIps,
        });
      }
      if (!deepEqual(placement.targetOutpoints, idSet.targetOutpoints)) {
        errors.push({
          path: ['placement', 'targetOutpoints'],
          code: CODES.PLACEMENT_IDENTITY_MISMATCH,
          message: 'placement.targetOutpoints must equal the sorted assignment.targetOutpoints keys — omit it to derive it',
          meta: { expected: idSet.targetOutpoints },
          value: placement.targetOutpoints,
        });
      }
      // Replica names are instance identity: globally unique across the assignment.
      const seenReplicaNames = new Map();
      for (const { target: tField, nodeKey, names } of assignment.namedEntries()) {
        for (const replicaName of names) {
          const at = ['assignment', tField, nodeKey];
          if (seenReplicaNames.has(replicaName)) {
            const firstAt = seenReplicaNames.get(replicaName);
            errors.push({
              path: at,
              code: CODES.DUPLICATE_VALUE,
              message: `duplicate replica name "${replicaName}" (also declared on ${renderPath(firstAt)})`,
              meta: { replicaName, firstDeclaredAt: firstAt },
              value: replicaName,
            });
          } else {
            seenReplicaNames.set(replicaName, at);
          }
        }
      }

      // instances is derived from the replica count and must agree. The total
      // also honors the schema's instances cap — checked here so it surfaces as
      // a ValidationError, not a canonical invariant failure.
      const replicaTotal = assignment.replicaCount();
      if (replicaTotal > SpecConstraintsV9.maxInstances) {
        errors.push({
          path: ['assignment'],
          code: CODES.REPLICA_COUNT_EXCEEDED,
          message: `${replicaTotal} named replicas exceed the maximum of ${SpecConstraintsV9.maxInstances} instances`,
          meta: { replicas: replicaTotal, max: SpecConstraintsV9.maxInstances },
          value: replicaTotal,
        });
      }
      if (this.instances !== replicaTotal) {
        errors.push({
          path: ['instances'],
          code: CODES.INSTANCES_REPLICA_MISMATCH,
          message: `instances (${this.instances}) must equal the total declared replica count (${replicaTotal}) — omit instances to derive it`,
          meta: { instances: this.instances, replicas: replicaTotal },
          value: this.instances,
        });
      }

      // Overrides ↔ assignment/component coherence. The override SHAPE (only
      // ports.<name>.hostPort and env.<key>) is schema-enforced; these rules
      // bind the content to declared names and real ports.
      const declaredReplicaNames = new Set(assignment.replicaNames());
      // A replica whose override names a port its component lacks has no
      // effective view: the error is reported here and the view is not built.
      const unresolved = new Set();
      for (const [key, comp] of Object.entries(components)) {
        for (const [replicaName, override] of Object.entries(comp.replicaOverrides || {})) {
          if (!declaredReplicaNames.has(replicaName)) {
            errors.push({
              path: ['components', key, 'replicaOverrides', replicaName],
              code: CODES.UNKNOWN_REFERENCE,
              message: `"${replicaName}" is not a declared replica name — declare it on an assignment entry`,
              meta: { replicaName },
              value: replicaName,
            });
          }
          for (const [portName, portOverride] of Object.entries(override.ports || {})) {
            if (!comp.ports || !comp.ports[portName]) {
              unresolved.add(`${key}\0${replicaName}`);
              errors.push({
                path: ['components', key, 'replicaOverrides', replicaName, 'ports', portName],
                code: CODES.UNKNOWN_REFERENCE,
                message: `port "${portName}" does not exist in components.${key}.ports`,
                meta: { portName, component: key },
              });
            }
          }
        }
      }

      // A named replica is an instance of its own: its volume, and the folder that
      // would sync it, carry its name, so no other replica holds a copy.
      for (const [key, comp] of Object.entries(components)) {
        if (comp.persistentStorage && comp.persistentStorage.sync) {
          errors.push({
            path: ['components', key, 'persistentStorage', 'sync'],
            code: CODES.UNSUPPORTED_COMBINATION,
            message: 'sync is not supported with named replicas — each replica has a volume of its own, which no other replica holds a copy of. Remove sync, or place the app by placement targets instead of an assignment',
            meta: { replicas: replicaTotal },
          });
        }
      }

      // Per-node effective checks: every assignment entry resolves each of its
      // replicas' effective components. Host ports must be pairwise distinct on
      // the shared node (the app-wide rule below covers component DEFAULTS; this
      // covers overrides and co-location). The env cap applies to each replica's
      // effective env.
      for (const { target: tField, nodeKey, names } of assignment.namedEntries()) {
        const nodePortUsers = new Map();
        for (const replicaName of names) {
          for (const [key, comp] of Object.entries(components)) {
            if (unresolved.has(`${key}\0${replicaName}`)) continue;
            const effective = comp.effectiveForReplica(replicaName);
            for (const [portName, portEntry] of Object.entries(effective.ports || {})) {
              const portKey = `${portEntry.hostPort}/${portEntry.protocol || 'tcp'}`;
              const user = `${replicaName}/${key}.${portName}`;
              if (nodePortUsers.has(portKey)) {
                errors.push({
                  // Addressed at the override that has to change, not at the
                  // assignment entry: the node is where the collision SHOWS,
                  // but a distinct hostPort for this replica's port is the
                  // fix. It also keeps this DUPLICATE_VALUE off the path the
                  // replica-name uniqueness rule above already claims.
                  path: ['components', key, 'replicaOverrides', replicaName, 'ports', portName, 'hostPort'],
                  code: CODES.DUPLICATE_VALUE,
                  message: `effective hostPort collision on this node: ${portKey} is used by ${nodePortUsers.get(portKey)} and ${user} — co-located replicas need distinct hostPort overrides`,
                  meta: {
                    portKey,
                    nodeKey,
                    nodePath: ['assignment', tField, nodeKey],
                    heldBy: nodePortUsers.get(portKey),
                    claimedBy: user,
                  },
                  value: portEntry.hostPort,
                });
              } else {
                nodePortUsers.set(portKey, user);
              }
            }
            const effectiveEnvSize = comp.effectiveEnvSizeBytes(replicaName);
            if (effectiveEnvSize > SpecConstraintsV9.maxEnvSizeBytes) {
              errors.push({
                path: ['components', key, 'replicaOverrides', replicaName, 'env'],
                code: CODES.OUT_OF_RANGE,
                message: `Effective environment variables too large for replica "${replicaName}" (${effectiveEnvSize} bytes). Maximum ${SpecConstraintsV9.maxEnvSizeBytes} bytes`,
                meta: {
                  replicaName,
                  bytes: effectiveEnvSize,
                  maxBytes: SpecConstraintsV9.maxEnvSizeBytes,
                },
              });
            }
          }
        }
      }
    } else {
      // Candidate / none: with no named replicas, any replicaOverrides are orphaned.
      for (const [key, comp] of Object.entries(components)) {
        for (const replicaName of Object.keys(comp.replicaOverrides || {})) {
          errors.push({
            path: ['components', key, 'replicaOverrides', replicaName],
            code: CODES.UNKNOWN_REFERENCE,
            message: `"${replicaName}" is not a declared replica name — declare it on an assignment entry`,
            meta: { replicaName },
            value: replicaName,
          });
        }
      }
    }

    const allHostPorts = [];
    const allDomains = [];

    for (const [key, comp] of Object.entries(components)) {
      // Component name must match its object key
      if (comp.name !== key) {
        errors.push({
          path: ['components', key, 'name'],
          code: CODES.KEY_VALUE_MISMATCH,
          message: `Must match component key "${key}"`,
          meta: { key },
          value: comp.name,
        });
      }

      // loadBalancing keys must match port keys
      if (comp.loadBalancing) {
        for (const lbKey of Object.keys(comp.loadBalancing)) {
          if (!comp.ports || !comp.ports[lbKey]) {
            errors.push({
              path: ['components', key, 'loadBalancing', lbKey],
              code: CODES.UNKNOWN_REFERENCE,
              message: `Load balancing key "${lbKey}" does not match any port`,
              meta: { portName: lbKey },
            });
          }
        }
      }

      // Port validation: count limit and cross-component uniqueness
      const portEntries = Object.entries(comp.ports);
      if (portEntries.length > SpecConstraintsV9.maxPortsPerComponent) {
        errors.push({
          path: ['components', key, 'ports'],
          code: CODES.OUT_OF_RANGE,
          message: `Too many ports (${portEntries.length}). Maximum ${SpecConstraintsV9.maxPortsPerComponent} per component`,
          meta: { count: portEntries.length, max: SpecConstraintsV9.maxPortsPerComponent },
        });
      }
      for (const [portName, portEntry] of portEntries) {
        const protocol = portEntry.protocol || 'tcp';
        const portKey = `${portEntry.hostPort}/${protocol}`;
        allHostPorts.push({ portKey, component: key, portName });
      }

      // meshPorts: advertised only inside the app's overlay, so they exist
      // only when the app has one. No hostPort to check — the overlay
      // firewall is port-any between members, nothing binds on the host.
      const meshPortNames = Object.keys(comp.meshPorts || {});
      if (meshPortNames.length > SpecConstraintsV9.maxMeshPortsPerComponent) {
        errors.push({
          path: ['components', key, 'meshPorts'],
          code: CODES.OUT_OF_RANGE,
          message: `Too many meshPorts (${meshPortNames.length}). Maximum ${SpecConstraintsV9.maxMeshPortsPerComponent} per component`,
          meta: {
            count: meshPortNames.length,
            max: SpecConstraintsV9.maxMeshPortsPerComponent,
          },
        });
      }
      // One name, one port: a name in both ports and meshPorts could carry
      // two different containerPorts, and every consumer keyed by name (SRV
      // labels, FLUX_PORT_* env, error messages) would be ambiguous.
      for (const meshPortName of meshPortNames) {
        if (comp.ports && Object.prototype.hasOwnProperty.call(comp.ports, meshPortName)) {
          errors.push({
            path: ['components', key, 'meshPorts', meshPortName],
            code: CODES.MESH_PORT_NAME_COLLISION,
            message: `"${meshPortName}" is declared in both ports and meshPorts — port names are one namespace per component; rename one`,
            meta: { portName: meshPortName },
            value: meshPortName,
          });
        }
      }

      const envSize = comp.envSizeBytes();
      if (envSize > SpecConstraintsV9.maxEnvSizeBytes) {
        errors.push({
          path: ['components', key, 'env'],
          code: CODES.OUT_OF_RANGE,
          message: `Environment variables too large (${envSize} bytes). Maximum ${SpecConstraintsV9.maxEnvSizeBytes} bytes`,
          meta: { bytes: envSize, maxBytes: SpecConstraintsV9.maxEnvSizeBytes },
        });
      }

      const secretEnvSize = comp.secretEnvSizeBytes();
      if (secretEnvSize > SpecConstraintsV9.maxSecretEnvSizeBytes) {
        errors.push({
          path: ['components', key, 'secretEnvironment'],
          code: CODES.OUT_OF_RANGE,
          message: `Secret environment variables too large (${secretEnvSize} bytes). Maximum ${SpecConstraintsV9.maxSecretEnvSizeBytes} bytes`,
          meta: { bytes: secretEnvSize, maxBytes: SpecConstraintsV9.maxSecretEnvSizeBytes },
        });
      }

      // A key in both env and secretEnvironment is ambiguous at the toDockerEnv
      // merge, so reject rather than silently letting one win.
      //
      // `hasOwnProperty`, not `in`: `in` walks the prototype chain, so it
      // answers true for a secret named `toString` or `constructor` against an
      // env that contains nothing at all. An implementation in another
      // language does an ordinary map lookup and answers false, and the two
      // then disagree on whether a gossiped spec is valid.
      const secretKeys = comp.secretEnvironment ? Object.keys(comp.secretEnvironment) : [];
      if (secretKeys.length > 0 && comp.env) {
        const collisions = secretKeys.filter(
          (k) => Object.prototype.hasOwnProperty.call(comp.env, k),
        );
        if (collisions.length > 0) {
          errors.push({
            path: ['components', key, 'secretEnvironment'],
            code: CODES.DUPLICATE_VALUE,
            message: `Keys present in both env and secretEnvironment: ${collisions.join(', ')}`,
            meta: { keys: collisions },
          });
        }
      }

      // ${FLUX_*} templating: an env value may reference a platform variable,
      // substituted at container create. A reference that cannot resolve for
      // this component would stay verbatim in the container, so it rejects at
      // submission with the reference named. Checked across env,
      // secretEnvironment, and every replica override's env (all three land in
      // the container environment).
      const resolvableNames = platformEnvNames(comp, { namedReplica: placementMode === 'pinned' });
      // Each surface is a path prefix in SEGMENTS: an env key can hold any
      // character a JSON key can, so appending it to a dotted string would
      // fuse it with the surface it sits in.
      /** @type {Array<[string[], Readonly<Record<string, string>>|undefined]>} */
      const envSurfaces = [
        [['components', key, 'env'], comp.env],
        [['components', key, 'secretEnvironment'], comp.secretEnvironment],
        ...Object.entries(comp.replicaOverrides || {}).map(
          ([replicaName, override]) => /** @satisfies {[string[], Readonly<Record<string, string>>|undefined]} */ ([
            ['components', key, 'replicaOverrides', replicaName, 'env'],
            override.env,
          ]),
        ),
      ];
      for (const [envPath, envMap] of envSurfaces) {
        for (const [envKey, envValue] of Object.entries(envMap || {})) {
          for (const match of String(envValue).matchAll(platformEnvTokenRe())) {
            if (!resolvableNames.has(present(match[1], "a platform env token's name"))) {
              errors.push({
                path: [...envPath, envKey],
                code: CODES.UNKNOWN_REFERENCE,
                message: `${match[0]} does not resolve for this component — platform variables are FLUX_APP_NAME, FLUX_NODE_HOST_IP, FLUX_REPLICA (pinned placement only), and FLUX_PORT_<a declared port name>`,
                meta: { token: match[0], name: match[1], resolvable: [...resolvableNames] },
                value: match[0],
              });
            }
          }
        }
      }

      const cmdSize = comp.cmdSizeBytes();
      if (cmdSize > SpecConstraintsV9.maxCmdSizeBytes) {
        errors.push({
          path: ['components', key, 'cmd'],
          code: CODES.OUT_OF_RANGE,
          message: `Command too large (${cmdSize} bytes). Maximum ${SpecConstraintsV9.maxCmdSizeBytes} bytes`,
          meta: { bytes: cmdSize, maxBytes: SpecConstraintsV9.maxCmdSizeBytes },
        });
      }

      const epSize = comp.entrypointSizeBytes();
      if (epSize > SpecConstraintsV9.maxEntrypointSizeBytes) {
        errors.push({
          path: ['components', key, 'entrypoint'],
          code: CODES.OUT_OF_RANGE,
          message: `Entrypoint too large (${epSize} bytes). Maximum ${SpecConstraintsV9.maxEntrypointSizeBytes} bytes`,
          meta: { bytes: epSize, maxBytes: SpecConstraintsV9.maxEntrypointSizeBytes },
        });
      }

      const psSize = comp.preStopCmdSizeBytes();
      if (psSize > SpecConstraintsV9.maxCmdSizeBytes) {
        errors.push({
          path: ['components', key, 'preStop', 'cmd'],
          code: CODES.OUT_OF_RANGE,
          message: `PreStop command too large (${psSize} bytes). Maximum ${SpecConstraintsV9.maxCmdSizeBytes} bytes`,
          meta: { bytes: psSize, maxBytes: SpecConstraintsV9.maxCmdSizeBytes },
        });
      }

      const probeSize = comp.livenessProbeCmdSizeBytes();
      if (probeSize > SpecConstraintsV9.maxCmdSizeBytes) {
        errors.push({
          path: ['components', key, 'livenessProbe', 'cmd'],
          code: CODES.OUT_OF_RANGE,
          message: `Liveness probe command too large (${probeSize} bytes). Maximum ${SpecConstraintsV9.maxCmdSizeBytes} bytes`,
          meta: { bytes: probeSize, maxBytes: SpecConstraintsV9.maxCmdSizeBytes },
        });
      }

      // Collect routed domains and validate LB duration fields
      if (comp.loadBalancing) {
        for (const [portName, lbEntry] of Object.entries(comp.loadBalancing)) {
          // Indexed against `customDomains`, which is what getRoutedDomains
          // reads (there is no `config` level on an LB entry — the entry IS
          // the config).
          for (const [index, domain] of lbEntry.getRoutedDomains().entries()) {
            if (domain) {
              allDomains.push({ domain, component: key, portName, index });
            }
          }

          // Validate duration strings against SpecConstraintsV9 ranges
          const lbCanonical = lbEntry.toCanonical();
          const basePath = ['components', key, 'loadBalancing', portName];
          const durationFields = extractDurationFields(lbCanonical);
          for (const { path, range, value } of durationFields) {
            const result = SpecConstraintsV9.validateDuration(range, value);
            if (!result.valid) {
              errors.push({
                path: [...basePath, ...path],
                code: CODES.OUT_OF_RANGE,
                message: `Duration "${value}" (${result.seconds}s) is outside allowed range [${result.min}s, ${result.max}s]`,
                meta: {
                  seconds: result.seconds, min: result.min, max: result.max,
                },
                value,
              });
            }
          }

          // haproxy rejects the entire configuration file for a status range that runs
          // downwards, and that file carries every app on a director.
          const healthCheck = 'healthCheck' in lbCanonical ? lbCanonical.healthCheck : undefined;
          const expectedStatus = healthCheck && 'expectedStatus' in healthCheck ? healthCheck.expectedStatus : undefined;
          if (expectedStatus !== undefined && expectedStatus !== null) {
            const range = SpecConstraintsV9.validateStatusRange(expectedStatus);
            if (!range.valid) {
              errors.push({
                path: [...basePath, 'healthCheck', 'expectedStatus'],
                code: CODES.INVALID_VALUE,
                message: `Status range "${expectedStatus}" runs downwards (${range.from} > ${range.to})`,
                meta: { from: range.from, to: range.to },
                value: expectedStatus,
              });
            }
          }

          // PowerDNS variant. A component replicating its volume active-standby
          // only ever has one instance running — the platform stops the
          // container everywhere else, which is what keeps a single writer on
          // the volume. Publishing every placed address for such a component
          // would therefore hand clients the addresses of nodes where the
          // container is deliberately stopped.
          //
          // Rejected rather than silently narrowed to one answer: an owner who
          // asked to be spread across instances should be told the deployment
          // cannot do that, not have the request quietly rewritten. The check
          // is per-component, so a mixed app is judged component by component
          // and an active-active sibling stays free to use roundRobin.
          if (lbCanonical.provider === 'powerdns'
              && lbCanonical.strategy === 'roundRobin'
              && comp.hasActiveStandbySyncthing()) {
            errors.push({
              path: [...basePath, 'strategy'],
              code: CODES.UNSUPPORTED_COMBINATION,
              message: `strategy "roundRobin" cannot be used on a component whose persistentStorage.sync.mode is "activeStandby" — only one instance of it ever runs, so the other addresses would point at stopped containers`,
              meta: { strategy: lbCanonical.strategy, syncMode: 'activeStandby' },
              value: lbCanonical.strategy,
            });
          }
        }
      }

      // dependsOn must reference existing components (not self)
      if (comp.dependsOn) {
        for (const [depName, dependency] of Object.entries(comp.dependsOn)) {
          const target = components[depName];
          if (depName === key) {
            errors.push({
              path: ['components', key, 'dependsOn', depName],
              code: CODES.SELF_REFERENCE,
              message: 'Component cannot depend on itself',
              meta: { component: key },
            });
          } else if (!target) {
            errors.push({
              path: ['components', key, 'dependsOn', depName],
              code: CODES.UNKNOWN_REFERENCE,
              message: `Component "${depName}" does not exist`,
              meta: { component: depName },
            });
          } else {
            if (dependency.condition === 'healthy' && !target.livenessProbe) {
              errors.push({
                path: ['components', key, 'dependsOn', depName],
                code: CODES.UNSUPPORTED_COMBINATION,
                message: `Condition "healthy" requires component "${depName}" to have a livenessProbe defined`,
                meta: { condition: 'healthy', component: depName },
              });
            }
            // An active-standby target is deliberately allowed. It runs only on the elected
            // node, so a dependent of it starts only there too — which is co-location, not a
            // deadlock: a component that needs the active database is placed with the active
            // database and nowhere else. That also makes same-node addressing correct, since
            // the two always share a node.
            // "completed" waits for the target to exit cleanly (run-once init/migration). A
            // target whose restartPolicy is "always" is auto-restarted on every exit and never
            // reaches a terminal completed state, so the dependent would wait forever. Reject it.
            // ("never" and "onFailure" targets do terminate, so they stay allowed.)
            if (dependency.condition === 'completed' && target.restartPolicy === 'always') {
              errors.push({
                path: ['components', key, 'dependsOn', depName],
                code: CODES.UNSUPPORTED_COMBINATION,
                message: `Condition "completed" requires component "${depName}" to have restartPolicy "never" or "onFailure" (an "always" target never completes)`,
                meta: { condition: 'completed', component: depName, restartPolicy: 'always' },
              });
            }
          }
        }
      }

      // Persistent storage mount validation
      if (comp.persistentStorage && comp.persistentStorage.mounts) {
        const seenSources = new Set();

        for (const [dest, mount] of comp.persistentStorage.mountEntries()) {
          // The destination is one segment. It contains slashes, which is
          // precisely why it must not be spliced into a dotted string.
          const mountPath = ['components', key, 'persistentStorage', 'mounts', dest];

          // Duplicate source names
          if (seenSources.has(mount.source)) {
            errors.push({
              path: [...mountPath, 'source'],
              code: CODES.DUPLICATE_VALUE,
              message: `Duplicate mount source "${mount.source}"`,
              meta: { source: mount.source },
              value: mount.source,
            });
          }
          seenSources.add(mount.source);

          // Key must match destination field
          if (mount.destination !== dest) {
            errors.push({
              path: [...mountPath, 'destination'],
              code: CODES.KEY_VALUE_MISMATCH,
              message: `Mount destination "${mount.destination}" does not match map key "${dest}"`,
              meta: { key: dest },
              value: mount.destination,
            });
          }
        }
      }

      // crossComponentMounts must reference existing components and mounts
      if (comp.persistentStorage && comp.persistentStorage.crossComponentMounts) {
        for (const [dest, xMount] of comp.persistentStorage.crossMountEntries()) {
          const xMountPath = ['components', key, 'persistentStorage', 'crossComponentMounts', dest];

          // Key must match destination field
          if (xMount.destination !== dest) {
            errors.push({
              path: [...xMountPath, 'destination'],
              code: CODES.KEY_VALUE_MISMATCH,
              message: `Cross-mount destination "${xMount.destination}" does not match map key "${dest}"`,
              meta: { key: dest },
              value: xMount.destination,
            });
          }

          const sourceComponent = components[xMount.sourceComponent];
          if (!sourceComponent) {
            errors.push({
              path: [...xMountPath, 'sourceComponent'],
              code: CODES.UNKNOWN_REFERENCE,
              message: `Component "${xMount.sourceComponent}" does not exist`,
              meta: { component: xMount.sourceComponent },
              value: xMount.sourceComponent,
            });
          } else if (xMount.sourceComponent === key) {
            errors.push({
              path: [...xMountPath, 'sourceComponent'],
              code: CODES.SELF_REFERENCE,
              message: 'Cannot mount from own component',
              meta: { component: key },
              value: xMount.sourceComponent,
            });
          } else {
            // Verify the source mount name exists in the target component
            const targetPS = sourceComponent.persistentStorage;
            if (!targetPS || !targetPS.getMountBySource(xMount.source)) {
              errors.push({
                path: [...xMountPath, 'source'],
                code: CODES.UNKNOWN_REFERENCE,
                message: `Mount source "${xMount.source}" does not exist in component "${xMount.sourceComponent}"`,
                meta: { source: xMount.source, component: xMount.sourceComponent },
                value: xMount.source,
              });
            // The node replaces an atomic slot's file whole, and a bind of the one file
            // goes on showing the file it was made with.
            // consensus: atomic-slot-not-shared
            } else if (Object.values(targetPS.mounts).some((mount) => mount.source === xMount.source && mount.atomic)) {
              errors.push({
                path: [...xMountPath, 'source'],
                code: CODES.UNSUPPORTED_COMBINATION,
                message: `Mount source "${xMount.source}" of component "${xMount.sourceComponent}" is an atomic content slot, which cannot be shared — this component would never see it updated`,
                meta: { source: xMount.source, component: xMount.sourceComponent },
                value: xMount.source,
              });
            }
          }
        }
      }

      // Mount destination nesting check — no destination may be a parent or
      // child of another. Covers both regular mounts and crossComponentMounts.
      if (comp.persistentStorage) {
        const allDests = [
          ...comp.persistentStorage.mountDestinations(),
          ...comp.persistentStorage.crossMountDestinations(),
        ];
        for (const [i, a] of allDests.entries()) {
          for (const b of allDests.slice(i + 1)) {
            if (a === b) continue; // duplicate check handles exact matches
            const aSlash = a === '/' ? a : a + '/';
            const bSlash = b === '/' ? b : b + '/';
            if (b.startsWith(aSlash) || a.startsWith(bSlash)) {
              errors.push({
                path: ['components', key, 'persistentStorage'],
                code: CODES.UNSUPPORTED_COMBINATION,
                message: `Nested mount destinations: "${a}" and "${b}" overlap`,
                meta: { destinations: [a, b] },
              });
            }
          }
        }
      }
    }

    // hostPort uniqueness across components
    const seenPorts = new Map();
    for (const { portKey, component, portName } of allHostPorts) {
      if (seenPorts.has(portKey)) {
        const existing = seenPorts.get(portKey);
        errors.push({
          path: ['components', component, 'ports', portName, 'hostPort'],
          code: CODES.DUPLICATE_VALUE,
          message: `Duplicate hostPort ${portKey} (also in ${existing.component}.${existing.portName})`,
          meta: {
            portKey,
            heldBy: ['components', existing.component, 'ports', existing.portName],
          },
        });
      } else {
        seenPorts.set(portKey, { component, portName });
      }
    }

    // Domain uniqueness across components
    const seenDomains = new Map();
    for (const { domain, component, portName, index } of allDomains) {
      const lower = domain.toLowerCase();
      if (seenDomains.has(lower)) {
        const existing = seenDomains.get(lower);
        errors.push({
          // No `config` segment: getRoutedDomains reads `customDomains`
          // straight off the LB entry.
          path: ['components', component, 'loadBalancing', portName, 'customDomains', index],
          code: CODES.DUPLICATE_VALUE,
          message: `Duplicate domain "${domain}" (also in ${existing.component}.${existing.portName})`,
          meta: {
            domain,
            heldBy: ['components', existing.component, 'loadBalancing', existing.portName, 'customDomains', existing.index],
          },
          value: domain,
        });
      } else {
        seenDomains.set(lower, { component, portName, index });
      }
    }

    // dependsOn cycle detection
    errors.push(...this._detectDependencyCycles(components));

    // Every exclude line is one syncthing will read as written; the schema
    // holds all but the range grammar, and the full verdict is held here.
    for (const [name, comp] of Object.entries(components)) {
      const exclude = comp.persistentStorage?.sync?.exclude ?? [];
      for (const [index, line] of exclude.entries()) {
        // consensus: exclude-verdict-every-line
        const verdict = SpecConstraintsV9.validateStignorePattern(line);
        if (!verdict.valid) {
          errors.push({
            path: ['components', name, 'persistentStorage', 'sync', 'exclude', index],
            code: CODES.INVALID_VALUE,
            message: verdict.error,
            meta: { reason: verdict.error },
            value: line,
          });
        }
      }
    }

    // Per-app resource cap check — sum across all components must fit
    // within the largest tier's available resources (NodeTierV9 derived).
    // The JSON schema enforces per-component caps (cpu <= 14, memory <= 57000);
    // this enforces the SUM across components in an app.
    const limits = SpecConstraintsV9.resourceLimits;
    // A component's cpu is stated to at most three decimals, a rule the
    // schema's number keywords cannot hold exactly, and summed in whole
    // millicores: a value within that precision crosses to the whole number
    // its decimal names, so the sum fills the budget to the last millicore
    // without drifting over it.
    const cpuMaxDecimals = SpecConstraintsV9.cpuMaxDecimals;
    let totalCpuMillicores = 0;
    let totalMemoryMb = 0;
    let totalDiskGb = 0;
    for (const [name, comp] of Object.entries(components)) {
      // consensus: v9-cpu-precision
      if (decimalsOf(comp.cpu) > cpuMaxDecimals) {
        errors.push({
          path: ['components', name, 'cpu'],
          code: CODES.OUT_OF_RANGE,
          message: `cpu ${comp.cpu} states more than ${cpuMaxDecimals} decimals`,
          meta: { decimals: cpuMaxDecimals },
          value: comp.cpu,
        });
      }
      // consensus: v9-cpu-total-millicores
      totalCpuMillicores += Math.round(comp.cpu * 1000);
      totalMemoryMb += comp.memory;
      totalDiskGb += comp.reservableHostDiskGb();
    }
    if (totalCpuMillicores > limits.cpu * 1000) {
      const totalCpu = totalCpuMillicores / 1000;
      errors.push({
        path: ['components'],
        code: CODES.RESOURCE_TOTAL_EXCEEDED,
        message: `Total CPU ${totalCpu} exceeds maximum ${limits.cpu} cores across all components`,
        meta: { resource: 'cpu', total: totalCpu, max: limits.cpu },
      });
    }
    if (totalMemoryMb > limits.memoryMb) {
      errors.push({
        path: ['components'],
        code: CODES.RESOURCE_TOTAL_EXCEEDED,
        message: `Total memory ${totalMemoryMb}MB exceeds maximum ${limits.memoryMb}MB across all components`,
        meta: { resource: 'memoryMb', total: totalMemoryMb, max: limits.memoryMb },
      });
    }
    if (totalDiskGb > limits.diskGb) {
      errors.push({
        path: ['components'],
        code: CODES.RESOURCE_TOTAL_EXCEEDED,
        message: `Total disk ${totalDiskGb}GB exceeds maximum ${limits.diskGb}GB across all components (sum of persistentStorage.sizeGb + rootFsGb + swap.sizeGb)`,
        meta: { resource: 'diskGb', total: totalDiskGb, max: limits.diskGb },
      });
    }

    // Per-app graceful-shutdown budget check.
    //
    // The JSON schema bounds drain/preStop/gracefulTimeout per field, but
    // the SUM across components can still exceed the node-wide shutdown
    // window (shutdownBudgetAppWideS, 21600s = 6 hours). Components shut
    // down sequentially in reverse-topological order, so the wall-clock
    // budget is the sum of per-component (drain + preStop + graceful)
    // across every component in the app. The node bounds the shutdown window
    // at runtime, independently of this check.
    const usableBudgetS = SpecConstraintsV9.shutdownBudgetAppWideS;
    let totalShutdownS = 0;
    for (const comp of Object.values(components)) {
      totalShutdownS += SpecConstraintsV9.componentShutdownBudget(comp);
    }
    if (totalShutdownS > usableBudgetS) {
      errors.push({
        path: ['components'],
        code: CODES.RESOURCE_TOTAL_EXCEEDED,
        message: `Total graceful-shutdown budget ${totalShutdownS}s exceeds the node shutdown window (max ${usableBudgetS}s). Reduce drain.timeout, preStop.timeout, or shutdown.gracefulTimeout on one or more components, or split into multiple apps.`,
        meta: { resource: 'shutdownSeconds', total: totalShutdownS, max: usableBudgetS },
      });
    }

    // Per-app replicaOverrides budget.
    //
    // Every other limit in v9 applies once per component. This one multiplies:
    // a replica override is bounded per replica and there may be 100 of them
    // per component across 10 components, so the per-field limits admit far
    // more spec than maxSerializedBytes accepts. Without this the aggregate
    // byte cap is what a user collides with, and it names no field — see
    // SpecConstraintsV9.replicaOverrideBudgetAppWideBytes.
    //
    // Checked against the same measure maxSerializedBytes uses, so passing
    // this cannot mean failing that on the same bytes.
    const overrideBudgetBytes = SpecConstraintsV9.replicaOverrideBudgetAppWideBytes;
    let totalOverrideBytes = 0;
    for (const comp of Object.values(components)) {
      totalOverrideBytes += SpecConstraintsV9.componentReplicaOverrideBytes(comp);
    }
    if (totalOverrideBytes > overrideBudgetBytes) {
      errors.push({
        path: ['components'],
        code: CODES.RESOURCE_TOTAL_EXCEEDED,
        message: `Total replicaOverrides size ${totalOverrideBytes} bytes exceeds the app-wide budget (max ${overrideBudgetBytes} bytes). An override is a sparse delta over its component, so carry only the keys that differ per replica, or override fewer replicas.`,
        meta: {
          resource: 'replicaOverrideBytes',
          total: totalOverrideBytes,
          max: overrideBudgetBytes,
        },
      });
    }

    // Slot names are app-global (the manifest keys slots by name across the
    // whole app), so they must be unique across components.
    const seenSlotNames = new Map();
    for (const [key, comp] of Object.entries(components)) {
      const ps = comp.persistentStorage;
      if (!ps || !ps.mounts) continue;
      for (const [dest, mount] of ps.mountEntries()) {
        if (mount.contentSlot == null) continue;
        if (seenSlotNames.has(mount.contentSlot)) {
          errors.push({
            path: ['components', key, 'persistentStorage', 'mounts', dest, 'contentSlot'],
            code: CODES.DUPLICATE_VALUE,
            message: `duplicate contentSlot name "${mount.contentSlot}" (also declared in component "${seenSlotNames.get(mount.contentSlot)}")`,
            meta: { slot: mount.contentSlot, heldBy: seenSlotNames.get(mount.contentSlot) },
            value: mount.contentSlot,
          });
        } else {
          seenSlotNames.set(mount.contentSlot, key);
        }
      }
    }

    // A cross-mounted (shared) source is read/written by more than one component,
    // whose containers may run as different (and unknown) uids, so the spec must NOT
    // pin its uid/gid/mode — a per-uid lock would silently deny a consumer running as
    // a different uid. Shared sources stay world-accessible instead. A source is
    // "shared" if any component cross-mounts it.
    const sharedSources = new Set(); // `${sourceComponent}\u0000${source}`
    for (const comp of Object.values(components)) {
      const ps = comp.persistentStorage;
      if (!ps) continue;
      for (const xm of Object.values(ps.crossComponentMounts || {})) {
        sharedSources.add(`${xm.sourceComponent}\u0000${xm.source}`);
      }
    }
    if (sharedSources.size > 0) {
      for (const [key, comp] of Object.entries(components)) {
        const ps = comp.persistentStorage;
        if (!ps || !ps.mounts) continue;
        for (const [dest, mount] of ps.mountEntries()) {
          if (!sharedSources.has(`${key}\u0000${mount.source}`)) continue;
          if (mount.uid != null || mount.gid != null || mount.mode != null) {
            errors.push({
              path: ['components', key, 'persistentStorage', 'mounts', dest],
              code: CODES.UNSUPPORTED_COMBINATION,
              message: 'uid/gid/mode are not allowed on a cross-mounted (shared) source — a per-uid lock would deny the other component(s) sharing it',
              meta: { source: mount.source },
            });
          }
        }
      }
    }

    // Telemetry feature gating is handled on-chain via policy groups.

    // telemetry (otlp): collector references must resolve statelessly where
    // they can. hasOwnProperty rather than truthy-lookup: schema component
    // names ("constructor", "toString", …) can shadow prototype keys.
    const telemetry = this.telemetry;
    if (telemetry instanceof OtlpTelemetry) {
      if (telemetry.app !== undefined) {
        // Inter-app collector: the hosting app must be the target of a
        // network-bearing dependencies edge — the shared docker network is
        // what makes the collector reachable, and the resolver then
        // guarantees same-owner + co-location at install time. `component`
        // refers to the TARGET app's component — not statelessly checkable;
        // FluxOS resolves it at runtime.
        const appLower = String(telemetry.app).toLowerCase();
        if (!this.linkedAppNames().some((t) => t.toLowerCase() === appLower)) {
          errors.push({
            path: ['telemetry', 'app'],
            code: CODES.UNKNOWN_REFERENCE,
            message: `telemetry.app "${telemetry.app}" is not a network: true dependency — a collector app must be reachable over a shared docker network`,
            meta: { app: telemetry.app },
            value: telemetry.app,
          });
        }
      } else if (!Object.prototype.hasOwnProperty.call(components, telemetry.component)) {
        // Same-app collector: the component must be declared here, because
        // the collector connects to its container on the app's network.
        errors.push({
          path: ['telemetry', 'component'],
          code: CODES.UNKNOWN_REFERENCE,
          message: `telemetry.component "${telemetry.component}" does not match any declared component`,
          meta: { component: telemetry.component },
          value: telemetry.component,
        });
      }
      // The send set always selects among THIS spec's components. Indexed:
      // the send set is a list, and only one of its entries is unknown.
      for (const [index, name] of (telemetry.components || []).entries()) {
        if (!Object.prototype.hasOwnProperty.call(components, name)) {
          errors.push({
            path: ['telemetry', 'components', index],
            code: CODES.UNKNOWN_REFERENCE,
            message: `telemetry.components entry "${name}" does not match any declared component`,
            meta: { component: name },
            value: name,
          });
        }
      }
    }

    // Encryption-forcing fields on a spec about to be broadcast in the clear →
    // reject. The set is single-sourced in ENCRYPTION_FORCING_FIELDS (module
    // scope) so this rule and the flux-spec-policy FEATURE_REGISTRY's
    // forcesEncryption flag can't drift.
    //
    // REGISTRATION only, because that is the only question where the contents
    // are about to be published and the only caller that holds the answer.
    // A SESSION runs on one node and is never broadcast; an INSPECTION reads a
    // document that already exists, and refusing to parse it would not unpublish
    // it. Neither has an encryption decision to state, so neither is asked for one.
    //
    // Within REGISTRATION, a spec is cleartext unless fromPrivateSubmission
    // is validating it as a private one. The spec class cannot know its own
    // encryption status, so the private rules belong to the one door whose
    // result has no wire form: a spec holding a registry password can exist
    // only where it cannot be published in the clear.
    // content: the manifest a spec stands on covers the slots the spec
    // declares, so a spec declaring none has no manifest to name.
    if (this.content !== null && !collectContentMountOccurrences(this).some((o) => o.kind === 'contentSlot')) {
      errors.push({
        path: ['content'],
        code: CODES.UNKNOWN_REFERENCE,
        message: 'content names a manifest, but no component declares a content slot',
        meta: { feature: 'content' },
      });
    }

    if (purpose === ValidationPurpose.REGISTRATION && context.encrypted !== true) {
      for (const forcing of ENCRYPTION_FORCING_FIELDS) {
        errors.push(...forcing.collect(this));
      }
    }

    return errors;
  }

  /**
   * Detect cycles in the combined dependsOn + crossComponentMounts graph
   * using DFS. Both edge types create startup/mount ordering dependencies
   * that would deadlock if circular.
   * @param {Object<string, AppComponentV9>} components
   * @returns {ErrorEntryInput[]}
   */
  _detectDependencyCycles(components) {
    // Shared with the deployment projection that orders components, so the
    // check rejecting an unorderable spec and the code ordering an accepted
    // one cannot disagree about what an edge is.
    const edges = componentDependencyEdges(components);

    /** @type {ErrorEntryInput[]} */
    const errors = [];
    const visited = new Set();
    const inStack = new Set();

    /**
     * @param {string} name
     * @param {string[]} path - the names walked to reach it
     */
    const dfs = (name, path) => {
      if (inStack.has(name)) {
        const cycle = [...path.slice(path.indexOf(name)), name];
        errors.push({
          path: ['components', name],
          code: CODES.DEPENDENCY_CYCLE,
          message: `Circular dependency: ${cycle.join(' \u2192 ')}`,
          meta: { cycle },
        });
        return;
      }
      if (visited.has(name)) return;

      visited.add(name);
      inStack.add(name);

      for (const dep of edges.get(name) || []) {
        dfs(dep, [...path, name]);
      }

      inStack.delete(name);
    };

    for (const name of Object.keys(components)) {
      dfs(name, []);
    }

    return errors;
  }
}

/**
 * A v9 message's fields: a registration always buys its term; an update buys
 * one only when its `extend` says so.
 * @param {import('./types.js').MessageFields} fields
 */
const v9EventFields = (fields) => ({
  type: fields.type,
  spec: fields.spec,
  timestamp: fields.timestamp,
  extend: fields.type === APP_EVENT_TYPE.REGISTER ? true : fields.extend,
});

/** @type {import('./types.js').MessageBuilder} */
const V9_MESSAGE = {
  build: (fields) => AppEvent.of(v9EventFields(fields)),
  seal: (fields, seal) => {
    const { provider } = seal;
    const recipient = 'recipient' in seal ? seal.recipient : null;
    if (!(provider instanceof TransportCryptoProvider)) {
      throw new TypeError('a v9 private spec is sealed for transport by a TransportCryptoProvider');
    }
    if (!(recipient instanceof AttestedTransportKey)) {
      throw new TypeError('a v9 private spec is sealed for transport to an AttestedTransportKey');
    }
    return AppEvent.of(v9EventFields(fields)).sealedTo(provider, recipient);
  },
};

// ── matchesTemplate helpers ─────────────────────────────────────────────

/**
 * The top-level keys a deployment always differs from its template in, and
 * the one compared component by component after the component sets are.
 */
const TEMPLATE_KEYS_NOT_COMPARED = new Set(['version', 'name', 'ttl', 'marketplace', 'owner', 'components']);

/** The top-level keys a `userConfigurable` entry may start with. */
const TEMPLATE_TOP_LEVEL_KEYS = new Set(Object.keys(v9CanonicalSchema.properties));

const EVERY_COMPONENT = 'components.*.';

/**
 * @param {unknown} value
 * @returns {value is Object<string, unknown>}
 */
const isPlainObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Every `userConfigurable` entry as the segments it names, and the entries
 * that can name nothing. A wildcard entry names its location in every
 * component of the template.
 *
 * @param {string[]} entries
 * @param {SpecBlob} template - canonical
 * @param {SpecBlob} deployed - canonical
 * @param {string[]} componentNames - the template's
 * @returns {{ locations: Array<string[]>, unresolved: string[] }}
 */
function resolveConfigurable(entries, template, deployed, componentNames) {
  /** @type {Array<string[]>} */
  const locations = [];
  /** @type {string[]} */
  const unresolved = [];
  for (const entry of entries) {
    const texts = entry.startsWith(EVERY_COMPONENT)
      ? componentNames.map((name) => `components.${name}.${entry.slice(EVERY_COMPONENT.length)}`)
      : [entry];
    const segmentsList = texts.map((text) => segmentsOf(text, [template, deployed]));
    if (segmentsList.some((segments) => namesNothing(segments, componentNames))) {
      unresolved.push(entry);
    } else {
      locations.push(...segmentsList);
    }
  }
  return { locations, unresolved };
}

/**
 * An entry that starts outside the document's vocabulary, or in a component the template lacks.
 *
 * @param {string[]} segments
 * @param {string[]} componentNames - the template's
 * @returns {boolean}
 */
function namesNothing(segments, componentNames) {
  const [top, component] = segments;
  if (top === undefined || !TEMPLATE_TOP_LEVEL_KEYS.has(top)) return true;
  return top === 'components' && component !== undefined && !componentNames.includes(component);
}

/**
 * The segments a dotted text names, read against the documents it addresses:
 * at each level the longest key either carries is the segment, dots and all;
 * where neither carries one, the text splits at the next dot.
 *
 * @param {string} text
 * @param {unknown[]} documents
 * @returns {string[]}
 */
function segmentsOf(text, documents) {
  /** @type {string[]} */
  const segments = [];
  let nodes = documents;
  let remaining = text;
  while (remaining !== '') {
    // consensus: template-entry-documents
    const key = longestKeyOf(nodes, remaining) ?? firstSegment(remaining);
    segments.push(key);
    remaining = remaining.slice(key.length + 1);
    nodes = nodes.map((node) => (isPlainObject(node) ? node[key] : undefined));
  }
  return segments;
}

/**
 * A dotted path's first segment: the whole path when it has no dot.
 *
 * @param {string} path
 * @returns {string}
 */
function firstSegment(path) {
  const [first = ''] = path.split('.', 1);
  return first;
}

/**
 * The longest own key of any node that the text starts with as a whole segment, or null.
 *
 * @param {unknown[]} nodes
 * @param {string} text
 * @returns {?string}
 */
function longestKeyOf(nodes, text) {
  /** @type {?string} */
  let longest = null;
  for (const node of nodes) {
    if (!isPlainObject(node)) continue;
    for (const key of Object.keys(node)) {
      const whole = text === key || text.startsWith(`${key}.`);
      if (whole && (longest === null || key.length > longest.length)) longest = key;
    }
  }
  return longest;
}

/**
 * Whether one of the configurable locations is the path or an ancestor of it.
 *
 * @param {string[]} path
 * @param {Array<string[]>} locations
 * @returns {boolean}
 */
function covered(path, locations) {
  // consensus: configurable-location-segments
  return locations.some((loc) => loc.length <= path.length && loc.every((segment, i) => segment === path[i]));
}

/**
 * Compare a template value with the deployed one at a location, recording
 * each differing leaf, and skipping any location a configurable one covers.
 *
 * @param {unknown} template - the template's value there, any JSON value
 * @param {unknown} deployed - the deployed value there, any JSON value
 * @param {string[]} path
 * @param {Array<string[]>} locations
 * @param {string[]} mismatches
 */
function compareValue(template, deployed, path, locations, mismatches) {
  if (covered(path, locations)) return;

  if (!isPlainObject(template) || !isPlainObject(deployed)) {
    if (!deepEqual(template, deployed)) mismatches.push(renderPath(path));
    return;
  }

  for (const key of new Set([...Object.keys(template), ...Object.keys(deployed)])) {
    compareValue(template[key], deployed[key], [...path, key], locations, mismatches);
  }
}

/**
 * Every duration-bearing field of a load balancer entry, as (group, key).
 * The same table names the two things a caller needs and keeps them from
 * drifting: the path SEGMENTS the error is addressed by, and the
 * `SpecConstraintsV9.durationRanges` key the bound is looked up under (which
 * is a dotted lookup key, not a path).
 */
const LB_DURATION_FIELDS = Object.freeze(/** @satisfies {Array<[string, string]>} */ ([
  ['healthCheck', 'interval'],
  ['healthCheck', 'timeout'],
  ['timeouts', 'connect'],
  ['timeouts', 'server'],
  ['timeouts', 'httpRequest'],
  ['timeouts', 'tunnel'],
  ['stickySessions', 'maxIdle'],
  ['stickySessions', 'maxLife'],
  ['stickySessions', 'expire'],
]));

/**
 * Extract duration fields from a load balancer canonical object.
 *
 * `path` is segments — the caller prefixes it with the entry's own path and
 * has a whole address with no string splicing anywhere in it. `range` is the
 * `SpecConstraintsV9.durationRanges` key.
 *
 * @param {Object<string, *>} lb - Load balancer canonical object, any JSON object.
 * @returns {Array<{path: string[], range: string, value: string}>}
 */
function extractDurationFields(lb) {
  /** @type {Array<{path: string[], range: string, value: string}>} */
  const fields = [];

  for (const [group, key] of LB_DURATION_FIELDS) {
    const container = lb[group];
    if (!container || typeof container !== 'object') continue;
    if (!container[key]) continue;
    fields.push({ path: [group, key], range: `${group}.${key}`, value: container[key] });
  }

  return fields;
}

/**
 * @param {unknown} blob
 * @param {number} [knownBytes]
 * @returns {asserts blob is V9Submission}
 */
function assertV9Submission(blob, knownBytes) { assertSchema(blob, v9SubmissionSchema, knownBytes); }

/**
 * @param {unknown} blob
 * @returns {asserts blob is V9Document}
 */
function assertV9Document(blob) { assertSchema(blob, v9CanonicalSchema); }

/**
 * The instance count of an app that is not pinned: as authored, or one for a
 * session, which runs one copy on one node.
 *
 * @param {number|undefined} authored
 * @param {string|undefined} purpose - the ValidationPurpose the spec is built for
 * @returns {number}
 * @throws {ValidationError} MISSING_FIELD when it is absent outside a session
 */
function unpinnedInstances(authored, purpose) {
  if (authored !== undefined) return authored;
  if (purpose === ValidationPurpose.SESSION) return 1;
  throw new ValidationError([{
    path: ['instances'],
    code: CODES.MISSING_FIELD,
    message: 'instances is required when placement declares no named replicas',
  }]);
}

/**
 * The steps a v9 spec is built through, constructing the class its door was called on.
 *
 * @param {typeof FluxAppSpecV9} Spec
 * @param {import('../Chain.js').Chain} chain - the network the spec is on
 * @returns {import('./buildSpec.js').SpecSteps<V9Submission, V9Defaulted, V9Derived, FluxAppSpecV9>}
 */
function v9Steps(Spec, chain) {
  return {
    name: Spec.name,
    maxInputBytes: SpecConstraintsV9.maxSerializedBytes,
    canonicalSchema: v9CanonicalSchema,
    assertSubmission: assertV9Submission,
    assertCanonical: assertV9Document,
    withDefaults: (wire) => Spec.withDefaults(wire),
    derive: (doc, purpose) => Spec.derive(doc, purpose),
    construct: (doc) => new Spec(doc, chain),
  };
}
