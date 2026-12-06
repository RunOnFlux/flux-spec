import {
  CODES, FluxAppSpecBase, Placement, ValidationError, ValidationPurpose, expireAllowanceEntry, isAppIdentity, requireChain, MAX_SUBSCRIPTION_SECONDS,
  VIEW_MECHANISM, submissionContext,
} from '@runonflux/flux-spec';
import { present } from '@runonflux/flux-spec/internal';
import { AppComponentV8 } from '../component/AppComponentV8.js';

// App-name shape (mixed case allowed through v8). Parsed link names failing
// this are dropped from the list rather than failing the app — a description
// is free text and was never validated.
const APP_NAME_REGEX = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?$/;
import { buildComposeContext } from '../component/composeContext.js';
import { assertLegacyWireBounds, validateOwnerIdentity, rejectUnknownKeys, assertSemanticValid, assertCapacityValid, assertRestrictionsValid, lengthEntry, countEntry, rangeEntry, patternEntry, reservedNameEntry, VESTIGIAL_V8_COMPONENT_KEYS } from '../validation/documentValidator.js';
import { parseComposeDocument } from '../validation/legacyDocument.js';
import { COMPOSE_TEN_COMPONENTS, V8_SINGLE_INSTANCE } from '../legacy/consensusFacts.js';
import { validateComposeResources, validateResourceCapacity, composeComponentPath, composeEntryPath } from '../legacy/resourceValidation.js';
import { validateMountLayout } from '../legacy/mountValidation.js';
import { convertGeolocation } from '../conversion/geolocation.js';
import { convertNodes } from '../conversion/nodes.js';
import { cancellationExpire } from '../legacy/cancellation.js';
import { upgradeToV9 } from '../conversion/upgradeToV9.js';
import { V8_MESSAGE } from '../event/AppEventLegacy.js';
import { SealedSpecV8 } from '../domain/SealedSpecV8.js';

/** @import { SpecBlob } from '@runonflux/flux-spec' */
/** @import { ValidationContext } from '@runonflux/flux-spec' */
/** @import { ErrorEntryInput } from '@runonflux/flux-spec' */
/** @import { DependencyEdge } from '@runonflux/flux-spec' */
/** @import { V9Activation } from '@runonflux/flux-spec' */
/** @import { Chain } from '@runonflux/flux-spec' */
/** @import { LegacyReadContext } from './types.js' */
/** @import { ComposeComponentV8Stored } from '../component/types.js' */
/** @import { SpecDocumentV8 } from './types.js' */
/** @import { FluxAppSpecV8Fields } from './types.js' */

/**
 * v8 app spec — cleartext only.
 *
 * v8 has a separate encrypted counterpart, SealedSpecV8, for the
 * enterprise-encrypted wire form. FluxAppSpecV8 never carries an encrypted
 * payload — deserialization dispatches to SealedSpecV8 when the wire doc
 * has a non-empty `enterprise` string. Mirrors v9's
 * (FluxAppSpecV9 ↔ SealedSpecV9) split; encryption state is a property
 * of the type, not of the instance.
 *
 * A cleartext v8 wire document carries `enterprise` as the empty string,
 * inside the signed bytes; FluxAppSpecV8 re-emits whatever the source
 * carried, documents on chain having also written `false`. The inside of
 * a sealed app carries none, the ciphertext being the envelope's, and opens
 * through the read door. The sentinel is not exposed as a public API — consumers that need
 * to know encryption status check `instanceof SealedSpecBase`.
 *
 * Serialization order (exact specificationFormatter insertion order;
 * signatures validate against these bytes):
 *   version, name, description, owner, compose, instances, contacts,
 *   geolocation, expire, nodes, staticip, datacenter (optional),
 *   enterprise (optional — sentinel only for cleartext v8)
 *
 * v8 added: enterprise (encrypted variants live in SealedSpecV8),
 *           datacenter (optional)
 * v8 dropped from components: tiered, secrets
 * @extends {FluxAppSpecBase<FluxAppSpecV8Fields>}
 */
export class FluxAppSpecV8 extends FluxAppSpecBase {
  /** @override */
  static get specVersion() { return 8; }

  /** @override */
  static get message() { return V8_MESSAGE; }

  /** @override */
  // eslint-disable-next-line class-methods-use-this
  _versionClass() { return FluxAppSpecV8; }
  /** @override */
  static get submissionSchema() { return null; }
  /** @override */
  static get canonicalSchema() { return null; } // Legacy — no JSON Schema validation

  /** @type {Set<string>} */
  static knownKeys = new Set([
    'version', 'name', 'description', 'owner', 'compose', 'instances',
    'contacts', 'geolocation', 'expire', 'nodes', 'staticip', 'datacenter',
    // `enterprise` is the empty string on a cleartext v8 doc (`false` on
    // some already on chain) and is preserved for signature byte-fidelity.
    // Non-empty-string enterprise dispatches to SealedSpecV8 at
    // ingestion; see rejectEncryptedBlob().
    'enterprise',
  ]);

  /** @type {Set<string>} */
  static knownComponentKeys = new Set([
    'name', 'description', 'repotag', 'ports', 'domains', 'environmentParameters',
    'commands', 'containerPorts', 'containerData', 'cpu', 'ram', 'hdd', 'repoauth',
    // WORKAROUND: tolerate vestigial fields that real v8 enterprise apps carry
    // inside their encrypted compose (frontend-template leakage). Rejected on new
    // submissions via deprecatedComponentKeys; dropped by AppComponentV8.deserialize.
    ...VESTIGIAL_V8_COMPONENT_KEYS,
  ]);

  /**
   * Tolerated on deserialize/decrypt (above), rejected on new submissions.
   * @type {Set<string>}
   */
  static deprecatedComponentKeys = VESTIGIAL_V8_COMPONENT_KEYS;

  /**
   * The bounds the network holds a v8 spec to. A component's own are on AppComponentV8.
   * @type {Readonly<{nameMaxLength: number, namePattern: RegExp, reservedNamePrefixes: readonly string[],
   *   reservedNames: readonly string[], descriptionMaxLength: number,
   *   componentsMaxUntilTenComponentsHeight: number, componentsMax: number,
   *   instancesMinUntilSingleInstanceHeight: number, instancesMin: number, instancesMax: number,
   *   contactsMax: number, contactMaxLength: number, geolocationMax: number, geolocationEntryMaxLength: number,
   *   expireMaxSeconds: number, nodesMax: number, nodeMaxLength: number}>}
   */
  static limits = Object.freeze({
    nameMaxLength: 63,
    namePattern: APP_NAME_REGEX,
    reservedNamePrefixes: Object.freeze(['zel', 'flux']),
    reservedNames: Object.freeze(['watchtower']),
    descriptionMaxLength: 256,
    componentsMaxUntilTenComponentsHeight: 5,
    componentsMax: 10,
    instancesMinUntilSingleInstanceHeight: 3,
    instancesMin: 1,
    // consensus: v8-instance-ceiling
    instancesMax: 100,
    contactsMax: 5,
    contactMaxLength: 75,
    geolocationMax: 10,
    geolocationEntryMaxLength: 50,
    expireMaxSeconds: MAX_SUBSCRIPTION_SECONDS,
    nodesMax: 120,
    nodeMaxLength: 70,
  });

  /** @type {Readonly<Record<string, AppComponentV8>>} */
  #componentsByName;
  /** @type {string[]} original compose array order for serialization */
  #componentOrder;

  /**
   * @template {FluxAppSpecBase} T
   * @this {{new (fields: FluxAppSpecV8Fields, compose: ComposeComponentV8Stored[], chain: Chain): T & FluxAppSpecV8} & Omit<typeof FluxAppSpecV8, 'prototype'>}
   * @param {SpecBlob} blob - the document as its owner wrote it
   * @param {ValidationContext} [context] - `chain` is required
   * @returns {T}
   * @throws {ValidationError}
   * @override
   */
  static fromSubmission(blob, context = {}) {
    const chain = requireChain(context.chain, 'FluxAppSpecV8.fromSubmission');
    assertLegacyWireBounds(blob);
    rejectEncryptedBlob(blob);
    rejectUnknownKeys(blob, this.knownKeys);
    const { knownComponentKeys, deprecatedComponentKeys } = this;
    parseComposeDocument(blob, 8, {
      known: knownComponentKeys,
      deprecated: deprecatedComponentKeys,
    });
    validateOwnerIdentity(blob.owner);
    const judged = submissionContext(context, 'FluxAppSpecV8.fromSubmission');
    /** @type {FluxAppSpecV8Fields} */
    const fields = {
      version: blob.version,
      name: blob.name,
      description: blob.description || '',
      owner: blob.owner,
      instances: blob.instances,
      contacts: blob.contacts || [],
      geolocation: blob.geolocation || [],
      expire: blob.expire,
      nodes: blob.nodes || [],
      staticip: blob.staticip || false,
    };
    if ('datacenter' in blob) fields.datacenter = blob.datacenter;
    // The empty `enterprise` marks a public document. A private spec's
    // `enterprise` is its sealed blob, which holds compose and contacts only, so
    // its readable form carries no marker, as the same spec decrypted carries none.
    if ('enterprise' in blob && !judged.encrypted) fields._enterpriseSentinel = blob.enterprise;
    const instance = new this(fields, blob.compose, chain);
    assertRestrictionsValid(instance, context.height);
    return assertSemanticValid(instance, judged);
  }

  /**
   * Construct from a MongoDB document (zelappsinformation shape).
   * Cleartext-only; rejects docs carrying an enterprise blob. Callers must
   * dispatch (wire form with `enterprise` string → SealedSpecV8.deserialize,
   * else → this).
   *
   * @param {SpecBlob} doc - Raw MongoDB document
   * @param {LegacyReadContext} [context] - `chain` is required
   * @returns {FluxAppSpecV8}
   * @throws {ValidationError}
   */
  static deserialize(doc, context = {}) {
    const chain = requireChain(context.chain, 'FluxAppSpecV8.deserialize');
    assertLegacyWireBounds(doc);
    rejectEncryptedBlob(doc);
    parseComposeDocument(doc, 8, { known: this.knownComponentKeys });
    /** @type {FluxAppSpecV8Fields} */
    const fields = {
      version: doc.version,
      name: doc.name,
      description: doc.description || '',
      owner: doc.owner,
      instances: doc.instances,
      contacts: doc.contacts || [],
      geolocation: doc.geolocation || [],
      expire: doc.expire,
      nodes: doc.nodes || [],
      staticip: doc.staticip || false,
      _hash: doc.hash,
      _height: doc.height,
    };

    if ('datacenter' in doc) {
      fields.datacenter = doc.datacenter;
    }
    if ('enterprise' in doc) {
      fields._enterpriseSentinel = doc.enterprise;
    }

    const instance = new FluxAppSpecV8(fields, doc.compose, chain);
    assertRestrictionsValid(instance, doc.height ?? context.height);
    assertCapacityValid(instance);
    return instance;
  }

  /**
   * @param {FluxAppSpecV8Fields} fields - the spec's fields, validated
   * @param {ComposeComponentV8Stored[]} compose - the document's components, in order
   * @param {Chain} chain - the chain the spec was checked against
   */
  constructor(fields, compose, chain) {
    super(fields, chain);

    // Build component instances and preserve original array order
    const context = buildComposeContext(compose);
    const components = compose.map((blob) => AppComponentV8.deserialize(blob, context));
    this.#componentsByName = Object.freeze(Object.fromEntries(components.map((comp) => [comp.name, comp])));
    this.#componentOrder = components.map((comp) => comp.name);
  }

  /** @returns {AppComponentV8[]} the components in `compose` order */
  #inOrder() {
    return this.#componentOrder.map((name) => present(this.#componentsByName[name], `component ${name}`));
  }

  // ── Getters ──────���───────────────���──────────────────────────────────

  /**
   * @returns {Readonly<Record<string, AppComponentV8>>} by name
   * @override
   */
  get components() { return this.#componentsByName; }

  /**
   * @returns {8}
   * @override
   */
  get version() { return this._field('version'); }
  /** @returns {string[]} */
  get contacts() { return this._field('contacts'); }
  /** @returns {string[]} */
  get geolocation() { return this._field('geolocation'); }

  /**
   * A private v8 spec is sealed by its owner under the app's enterprise key
   * and read back over the same channel. See VIEW_MECHANISM.
   * @returns {string}
   * @override
   */
  static get viewMechanism() { return VIEW_MECHANISM.RSA_WRAP; }

  /**
   * A private v8 spec is stored as a SealedSpecV8.
   * @returns {typeof SealedSpecV8}
   * @override
   */
  static get sealedForm() { return SealedSpecV8; }
  /**
   * @returns {number}
   * @override
   */
  get expire() { return this._field('expire'); }

  /**
   * This spec with the shortest term the chain sells, which is how a v8 app is ended early.
   * @returns {FluxAppSpecV8}
   * @override
   */
  cancellation() {
    const { _hash, _height, ...fields } = this._fields();
    const chain = this.chain;
    return new FluxAppSpecV8({ ...fields, expire: cancellationExpire(chain) }, this.toCanonical().compose, chain);
  }

  /** @returns {string[]} */
  get nodes() { return this._field('nodes'); }
  /** @returns {boolean} */
  get staticip() { return this._field('staticip'); }
  /** @returns {boolean} */
  get datacenter() { return this._field('datacenter') ?? false; }
  /** @override */
  get placement() {
    const { geoAllow, geoDeny } = convertGeolocation(this.geolocation);
    // The mixed-identity v8 nodes array splits into the v9 typed targeting
    // arrays at this conversion boundary.
    return new Placement({
      staticIp: this.staticip,
      dataCenter: this.datacenter,
      geoAllow,
      geoDeny,
      ...convertNodes(this.nodes),
    });
  }

  /**
   * @returns {undefined}
   * @override
   */
  get ttl() { return undefined; }
  /** @returns {undefined} */
  get network() { return undefined; }
  /** @returns {undefined} */
  get marketplace() { return undefined; }

  /**
   * Dependency-driven activation. v8 has no spec field — a collector app
   * opts out of standalone life via a `dependencyOnly:true` description
   * token, which maps onto the v9 reapable-follower quadrant: the app has
   * no independent run decision and is removed once no same-owner app
   * links to it. null = standalone, as on v9. Transition shim — carries
   * live v8 apps until they are re-registered as v9; retires with v8
   * registrations.
   * @returns {V9Activation|null}
   */
  get activation() {
    return parseDependencyOnly(this.description)
      ? { standalone: false, stopWhenUnneeded: true }
      : null;
  }

  /**
   * @param {string} name
   * @returns {AppComponentV8|undefined}
   * @override
   */
  getComponent(name) { return Object.hasOwn(this.#componentsByName, name) ? this.#componentsByName[name] : undefined; }

  /**
   * The normalized dependency edges. v8 has no spec field for linking — an
   * owner links apps by embedding a node-local token in the free-text
   * description: `networkWith:[appA,appB]` (brackets required, quotes
   * optional, key matched case-insensitively, names comma separated).
   * Nothing validates a description, so the parse owns the invariants the
   * v9 schema enforces on `dependencies`: syntactic name validity,
   * case-insensitive de-duplication, no self-reference. Each name
   * normalizes to the network-only edge the v9 fold defined for it —
   * `{ strength: requires, after: false, condition: started, network: true,
   * onRemove: detach }` — so a consumer reading edges never learns the
   * spelling. Transition shim — carries live v8 apps until they are
   * re-registered as v9; retires with v8 registrations.
   * @returns {Array<[string, DependencyEdge]>}
   * @override
   */
  dependencyEntries() {
    const selfName = String(this.name).toLowerCase();
    return parseNetworkWith(this.description)
      .filter((linked) => linked.toLowerCase() !== selfName)
      .map((linked) => [linked, {
        strength: 'requires',
        after: false,
        condition: 'started',
        network: true,
        onRemove: 'detach',
      }]);
  }

  /**
   * @param {string} appName
   * @returns {DependencyEdge|undefined}
   * @override
   */
  getDependency(appName) {
    const entry = this.dependencyEntries()
      .find(([name]) => name.toLowerCase() === String(appName).toLowerCase());
    return entry ? entry[1] : undefined;
  }

  /**
   * @returns {string[]}
   * @override
   */
  dependencyNames() {
    return this.dependencyEntries().map(([name]) => name);
  }

  // ── Serialization (exact specificationFormatter field order) ─────────

  /**
   * Returns a plain object in the exact insertion order that
   * specificationFormatter uses for v8 specs. This determines
   * JSON.stringify output and therefore signature validity.
   * @returns {SpecDocumentV8}
   * @override
   */
  toCanonical() {
    /** @type {SpecDocumentV8} */
    const doc = {
      version: this.version,
      name: this.name,
      description: this.description,
      owner: this.owner,
      compose: this.#inOrder().map(
        (comp) => comp.toCanonical(),
      ),
      instances: this.instances,
      contacts: this.contacts,
      geolocation: this.geolocation,
      expire: this.expire,
      nodes: this.nodes,
      staticip: this.staticip,
    };

    const dc = this._field('datacenter');
    if (dc !== undefined) {
      doc.datacenter = dc;
    }

    // Preserve the cleartext-v8 enterprise sentinel (boolean `false`, empty
    // string, etc.) if the source had one — signatures validate over these
    // bytes. Non-empty-string enterprise would have dispatched to
    // SealedSpecV8 at ingestion, so this only ever emits sentinel values.
    const entSentinel = this._field('_enterpriseSentinel');
    if (entSentinel !== undefined) {
      doc.enterprise = entSentinel;
    }

    return doc;
  }

  /**
   * The wire/storage form. Identical bytes to `toCanonical()` — v8 has no
   * sparse/canonical distinction — but a separate method on purpose.
   *
   * A decrypted v8 spec has to allow one (hashing, in memory) while refusing
   * the other (bytes for the wire): OpenedSpec blocks this method, and
   * `toCanonical()` holds the implementation.
   *
   * @returns {SpecDocumentV8}
   * @override
   */
  serialize() {
    return this.toCanonical();
  }

  /**
   * Every restriction the network holds a v8 spec to, at `height`: the name
   * and description, the component count in force, the instance count against
   * the floor in force, the contacts and geolocation, the expire against the
   * allowance at that height, the selected nodes, and each component's own
   * bounds under its place in `compose`.
   *
   * @param {number} height - a finite chain height
   * @returns {ErrorEntryInput[]}
   */
  validateRestrictions(height) {
    const { limits } = FluxAppSpecV8;
    /** @type {ErrorEntryInput[]} */
    const errors = [];
    /** @param {?ErrorEntryInput} entry */
    const push = (entry) => { if (entry) errors.push(entry); };
    push(lengthEntry(['name'], this.name, { max: limits.nameMaxLength }));
    push(patternEntry(['name'], this.name, limits.namePattern, 'letters, digits and internal hyphens'));
    push(reservedNameEntry(['name'], this.name, {
      prefixes: limits.reservedNamePrefixes, names: limits.reservedNames,
    }));
    push(lengthEntry(['description'], this.description, { max: limits.descriptionMaxLength, echo: false }));
    const componentsMax = COMPOSE_TEN_COMPONENTS.isActive(this.chain, height)
      ? limits.componentsMax : limits.componentsMaxUntilTenComponentsHeight;
    push(countEntry(['compose'], this.#componentOrder, { max: componentsMax, meta: { height } }));
    const instancesMin = V8_SINGLE_INSTANCE.isActive(this.chain, height)
      ? limits.instancesMin : limits.instancesMinUntilSingleInstanceHeight;
    push(rangeEntry(['instances'], this.instances, { min: instancesMin, max: limits.instancesMax, meta: { height } }));
    push(countEntry(['contacts'], this.contacts, { max: limits.contactsMax }));
    this.contacts.forEach((contact, i) => push(lengthEntry(['contacts', i], contact, {
      max: limits.contactMaxLength, echo: false,
    })));
    push(countEntry(['geolocation'], this.geolocation, { max: limits.geolocationMax }));
    this.geolocation.forEach((entry, i) => push(lengthEntry(['geolocation', i], entry, {
      max: limits.geolocationEntryMaxLength,
    })));
    push(expireAllowanceEntry(this.expire, { height, maxSeconds: limits.expireMaxSeconds, chain: this.chain }));
    push(countEntry(['nodes'], this.nodes, { max: limits.nodesMax }));
    this.nodes.forEach((node, i) => push(lengthEntry(['nodes', i], node, { max: limits.nodeMaxLength })));
    this.#inOrder().forEach((comp, index) => {
      for (const entry of comp.validateRestrictions(height, { chain: this.chain })) {
        errors.push({ ...entry, path: composeEntryPath(comp.name, index, entry.path) });
      }
    });
    return errors;
  }

  /** @returns {ErrorEntryInput[]} */
  validateCapacity() {
    return validateResourceCapacity(this.components);
  }

  /**
   * The context is the submission's, as `FluxAppSpecBase.fromSubmission`
   * documents it. Three rules are about publishing and run only on a
   * registration the caller has not said it will seal. Reading a document
   * never asks, so the inside of a sealed app, which carries its selected
   * nodes and no sentinel, opens through the read door untouched.
   *
   * - `enterprise` must be stated and is a string: the empty string here,
   *   since a non-empty one is a sealed envelope and never reaches this
   *   class. Every node refuses a v8 spec without the field.
   * - No nodes may be selected: on v8, selecting nodes is a sealed app's
   *   feature, and every node refuses a cleartext spec that does.
   * - A registry credential is refused: the same rule v9 holds `imageAuth`
   *   to, under the same purpose and the same flag. A decrypted app's
   *   credential is judged only by the length bound on its component.
   *
   * @param {ValidationContext} [context]
   * @returns {ErrorEntryInput[]}
   * @override
   */
  validateSemantics(context = {}) {
    /** @type {ErrorEntryInput[]} */
    const errors = [
      ...validateComposeResources(this.components, composeComponentPath),
      ...validateMountLayout(this.components, composeComponentPath),
    ];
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
    const purpose = context.purpose ?? ValidationPurpose.REGISTRATION;
    if (purpose === ValidationPurpose.REGISTRATION && context.encrypted !== true) {
      const sentinel = this._field('_enterpriseSentinel');
      // consensus: v8-sentinel
      if (sentinel === undefined || sentinel === null) {
        errors.push({
          path: ['enterprise'],
          code: CODES.MISSING_FIELD,
          message: 'Missing enterprise: the empty string on a v8 spec broadcast in cleartext',
          meta: { expected: 'string' },
        });
      // consensus: v8-sentinel-type
      } else if (typeof sentinel !== 'string') {
        errors.push({
          path: ['enterprise'],
          code: CODES.WRONG_TYPE,
          message: 'Invalid enterprise: expected string, the empty string on a v8 spec broadcast in cleartext',
          meta: { expected: 'string' },
          value: sentinel,
        });
      }
      // consensus: v8-cleartext-node-selection
      if (this.nodes.length > 0) {
        errors.push({
          path: ['nodes'],
          code: CODES.ENCRYPTION_REQUIRED,
          message: 'nodes require an encrypted spec: a v8 spec broadcast in cleartext cannot select nodes',
          meta: { nodes: this.nodes.length },
        });
      }
      this.#inOrder().forEach((comp) => {
        if (comp.imageAuth) {
          errors.push({
            path: ['compose', comp.name, 'repoauth'],
            code: CODES.ENCRYPTION_REQUIRED,
            message: 'repoauth requires an encrypted spec: credentials would otherwise be broadcast in cleartext',
            meta: { component: comp.name },
          });
        }
      });
    }
    return errors;
  }

  /**
   * @override
   * @param {import('@runonflux/flux-spec').UpgradeOptions} options
   * @returns {Promise<import('@runonflux/flux-spec').Upgrade>}
   */
  _upgradeDocument(options) {
    return upgradeToV9(this, options);
  }
}

/**
 * Parses the `networkWith:[...]` token out of a v8 app description. Returns
 * the unique, syntactically valid linked app names in declaration order with
 * first-seen casing preserved — legacy docker network names
 * (`fluxDockerNetwork_<app>`) carry the linked app's registered casing, so
 * the token's casing is significant. A missing or malformed token yields [].
 *
 * @param {string} description - app description text
 * @returns {string[]}
 */
function parseNetworkWith(description) {
  if (typeof description !== 'string' || !description) {
    return [];
  }
  const match = description.match(/\bnetworkWith\s*[:=]\s*\[([^\]]*)\]/i);
  if (!match) {
    return [];
  }
  const names = [];
  const seen = new Set();
  // The pattern's one group always takes part in a match.
  for (const raw of present(match[1], 'the names a networkWith list holds').split(',')) {
    const name = raw.trim().replace(/^["']+|["']+$/g, '').trim();
    const key = name.toLowerCase();
    if (name && APP_NAME_REGEX.test(name) && !seen.has(key)) {
      seen.add(key);
      names.push(name);
    }
  }
  return names;
}

/**
 * Whether a v8 app description carries the `dependencyOnly:true` token. The
 * literal `:true`/`=true` is required so the marker cannot be tripped by the
 * word appearing in prose.
 *
 * @param {string} description - app description text
 * @returns {boolean}
 */
function parseDependencyOnly(description) {
  if (typeof description !== 'string' || !description) {
    return false;
  }
  return /\bdependencyOnly\s*[:=]\s*true\b/i.test(description);
}

/**
 * Reject wire/submission input carrying an actual encrypted payload. The
 * enterprise field can legitimately appear on cleartext v8 docs as a
 * sentinel (boolean `false`, empty string, or other falsy values —
 * preserved for byte-fidelity in serialize()); only a non-empty string
 * indicates a real ciphertext and belongs in SealedSpecV8. This check
 * is a defense so a misrouted doc fails loud.
 *
 * @param {SpecBlob} input
 * @throws {ValidationError}
 */
function rejectEncryptedBlob(input) {
  if (input && typeof input.enterprise === 'string' && input.enterprise !== '') {
    throw new ValidationError([{
      path: ['enterprise'],
      code: CODES.ENCRYPTED_PAYLOAD_MISROUTED,
      message: 'encrypted v8 wire form belongs in SealedSpecV8; route via SealedSpecV8.deserialize or .fromSubmission',
      // A type tag, deliberately, not the offending input: the input here IS
      // the ciphertext, and an error that gets logged must not carry it.
      value: 'string',
    }]);
  }
}
