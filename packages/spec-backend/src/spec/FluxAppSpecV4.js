import { FluxAppSpecBase, Placement, requireChain } from '@runonflux/flux-spec';
import { present } from '@runonflux/flux-spec/internal';
import { AppComponentV4 } from '../component/AppComponentV4.js';
import { buildComposeContext } from '../component/composeContext.js';
import { assertLegacyWireBounds, validateOwnerIdentity, rejectUnknownKeys, assertSemanticValid, assertCapacityValid, assertRestrictionsValid, lengthEntry, countEntry, rangeEntry, patternEntry, reservedNameEntry, DEPRECATED_TIERED_KEYS, TIERED_STILL_SIGNED } from '../validation/documentValidator.js';
import { parseComposeDocument } from '../validation/legacyDocument.js';
import { COMPOSE_TEN_COMPONENTS } from '../legacy/consensusFacts.js';
import { validateComposeResources, validateResourceCapacity, composeComponentPath, composeEntryPath } from '../legacy/resourceValidation.js';
import { validateMountLayout } from '../legacy/mountValidation.js';
import { cannotCancel } from '../legacy/cancellation.js';
import { upgradeToV9 } from '../conversion/upgradeToV9.js';
import { LEGACY_MESSAGE } from '../event/AppEventLegacy.js';

/** @import { SpecBlob } from '@runonflux/flux-spec' */
/** @import { ValidationContext } from '@runonflux/flux-spec' */
/** @import { ErrorEntryInput } from '@runonflux/flux-spec' */
/** @import { Chain } from '@runonflux/flux-spec' */
/** @import { LegacyReadContext } from './types.js' */
/** @import { ComposeComponentV4Stored } from '../component/types.js' */
/** @import { SpecDocumentV4 } from './types.js' */
/** @import { FluxAppSpecV4Fields } from './types.js' */

/**
 * v4 app spec. First compose-based version.
 *
 * Serialization order:
 *   version, name, description, owner, compose, instances
 *
 * v4 added: compose (structural shift from flat to multi-component)
 * v4 does NOT have: contacts, geolocation, expire, nodes, staticip
 * @extends {FluxAppSpecBase<Chain, FluxAppSpecV4Fields>}
 */
export class FluxAppSpecV4 extends FluxAppSpecBase {
  /** @override */
  static get specVersion() { return 4; }
  /** @override */
  static get submissionSchema() { return null; }
  /** @override */
  static get canonicalSchema() { return null; }

  /** @type {Set<string>} */
  static knownKeys = new Set([
    'version', 'name', 'description', 'owner', 'compose', 'instances',
  ]);

  /** @type {Set<string>} */
  static knownComponentKeys = new Set([
    'name', 'description', 'repotag', 'ports', 'domains', 'environmentParameters',
    'commands', 'containerPorts', 'containerData', 'cpu', 'ram', 'hdd',
    'tiered',
    'cpubasic', 'cpusuper', 'cpubamf',
    'rambasic', 'ramsuper', 'rambamf',
    'hddbasic', 'hddsuper', 'hddbamf',
  ]);

  /** @type {Set<string>} */
  static deprecatedComponentKeys = DEPRECATED_TIERED_KEYS;

  /**
   * The bounds the network holds a v4 spec to. A component's own are on AppComponentV4.
   * @type {Readonly<{nameMaxLength: number, namePattern: RegExp, reservedNamePrefixes: readonly string[],
   *   reservedNames: readonly string[], descriptionMaxLength: number,
   *   componentsMaxUntilTenComponentsHeight: number, componentsMax: number, instancesMin: number, instancesMax: number}>}
   */
  static limits = Object.freeze({
    nameMaxLength: 32,
    namePattern: /^[a-zA-Z0-9]+$/,
    reservedNamePrefixes: Object.freeze(['zel', 'flux']),
    reservedNames: Object.freeze(['watchtower']),
    descriptionMaxLength: 256,
    componentsMaxUntilTenComponentsHeight: 5,
    componentsMax: 10,
    instancesMin: 3,
    instancesMax: 100,
  });

  /** @type {Readonly<Record<string, AppComponentV4>>} */
  #componentsByName;
  /** @type {string[]} the components' names in `compose` order */
  #componentOrder;

  /**
   * @template {FluxAppSpecBase} T
   * @this {{new (fields: FluxAppSpecV4Fields, compose: ComposeComponentV4Stored[], chain: Chain): T & FluxAppSpecV4} & Omit<typeof FluxAppSpecV4, 'prototype'>}
   * @param {SpecBlob} blob - the document as its owner wrote it
   * @param {ValidationContext} [context] - `chain` is required
   * @returns {T}
   * @throws {ValidationError}
   * @override
   */
  static fromSubmission(blob, context = {}) {
    const chain = requireChain(context.chain, 'FluxAppSpecV4.fromSubmission');
    assertLegacyWireBounds(blob);
    rejectUnknownKeys(blob, this.knownKeys);
    const { knownComponentKeys, deprecatedComponentKeys } = this;
    parseComposeDocument(blob, 4, {
      known: knownComponentKeys,
      deprecated: deprecatedComponentKeys,
      stillSigned: TIERED_STILL_SIGNED,
    });
    validateOwnerIdentity(blob.owner);
    const instance = new this({
      version: blob.version,
      name: blob.name,
      description: blob.description || '',
      owner: blob.owner,
      instances: blob.instances,
    }, blob.compose, chain);
    assertRestrictionsValid(instance, context.height);
    return assertSemanticValid(instance, context);
  }

  /**
   * Construct from a stored or gossiped document, judged at its own height.
   * @param {SpecBlob} doc
   * @param {LegacyReadContext} [context] - `chain` is required
   * @returns {FluxAppSpecV4}
   * @throws {ValidationError}
   */
  static deserialize(doc, context = {}) {
    const chain = requireChain(context.chain, 'FluxAppSpecV4.deserialize');
    assertLegacyWireBounds(doc);
    parseComposeDocument(doc, 4, { known: this.knownComponentKeys });
    const instance = new FluxAppSpecV4({
      version: doc.version,
      name: doc.name,
      description: doc.description || '',
      owner: doc.owner,
      instances: doc.instances,
      _hash: doc.hash,
      _height: doc.height,
    }, doc.compose, chain);
    assertRestrictionsValid(instance, doc.height ?? context.height);
    assertCapacityValid(instance);
    return instance;
  }

  /**
   * @param {FluxAppSpecV4Fields} fields - the spec's fields, validated
   * @param {ComposeComponentV4Stored[]} compose - the document's components, in order
   * @param {Chain} chain - the chain the spec was checked against
   */
  constructor(fields, compose, chain) {
    super(fields, chain);
    const context = buildComposeContext(compose);
    const components = compose.map((blob) => AppComponentV4.deserialize(blob, context));
    this.#componentsByName = Object.freeze(Object.fromEntries(components.map((comp) => [comp.name, comp])));
    this.#componentOrder = components.map((comp) => comp.name);
  }

  /** @returns {AppComponentV4[]} the components in `compose` order */
  #inOrder() {
    return this.#componentOrder.map((name) => present(this.#componentsByName[name], `component ${name}`));
  }

  /**
   * @returns {Readonly<Record<string, AppComponentV4>>} by name
   * @override
   */
  get components() { return this.#componentsByName; }

  /**
   * @returns {4}
   * @override
   */
  get version() { return this._field('version'); }

  /**
   * @returns {undefined}
   * @override
   */
  get ttl() { return undefined; }
  /**
   * @returns {undefined}
   * @override
   */
  get expire() { return undefined; }

  /**
   * A v4 spec has no term to shorten, so it cannot express a cancellation.
   * @returns {never}
   * @override
   */
  cancellation() { throw cannotCancel(this); }

  /** @returns {string[]} */
  get contacts() { return []; }
  /** @override */
  get placement() { return Placement.none(); }
  /** @returns {undefined} */
  get nodes() { return undefined; }
  /** @returns {undefined} */
  get enterprise() { return undefined; }
  /** @returns {undefined} */
  get network() { return undefined; }
  /** @returns {undefined} */
  get marketplace() { return undefined; }

  /**
   * @param {string} name
   * @returns {AppComponentV4|undefined}
   * @override
   */
  getComponent(name) { return Object.hasOwn(this.#componentsByName, name) ? this.#componentsByName[name] : undefined; }

  /**
   * @returns {SpecDocumentV4}
   * @override
   */
  serialize() {
    return {
      version: this.version,
      name: this.name,
      description: this.description,
      owner: this.owner,
      compose: this.#inOrder().map(
        (comp) => comp.toCanonical(),
      ),
      instances: this.instances,
    };
  }

  /**
   * @returns {SpecDocumentV4}
   * @override
   */
  toCanonical() { return this.serialize(); }

  /**
   * Every restriction the network holds a v4 spec to, at `height`: the name
   * and description, the component count in force, the instance count, and
   * each component's own bounds under its place in `compose`.
   *
   * @param {number} height - a finite chain height
   * @returns {ErrorEntryInput[]}
   */
  validateRestrictions(height) {
    const { limits } = FluxAppSpecV4;
    /** @type {ErrorEntryInput[]} */
    const errors = [];
    /** @param {?ErrorEntryInput} entry */
    const push = (entry) => { if (entry) errors.push(entry); };
    push(lengthEntry(['name'], this.name, { max: limits.nameMaxLength }));
    push(patternEntry(['name'], this.name, limits.namePattern, 'letters and digits'));
    push(reservedNameEntry(['name'], this.name, {
      prefixes: limits.reservedNamePrefixes, names: limits.reservedNames,
    }));
    push(lengthEntry(['description'], this.description, { max: limits.descriptionMaxLength, echo: false }));
    const componentsMax = COMPOSE_TEN_COMPONENTS.isActive(this.chain, height)
      ? limits.componentsMax : limits.componentsMaxUntilTenComponentsHeight;
    push(countEntry(['compose'], this.#componentOrder, { max: componentsMax, meta: { height } }));
    push(rangeEntry(['instances'], this.instances, { min: limits.instancesMin, max: limits.instancesMax }));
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
   * @returns {ErrorEntryInput[]}
   * @override
   */
  validateSemantics() {
    return [
      ...validateComposeResources(this.components, composeComponentPath),
      ...validateMountLayout(this.components, composeComponentPath),
    ];
  }

  /**
   * @override
   * @param {import('@runonflux/flux-spec').UpgradeOptions} options
   * @returns {Promise<import('@runonflux/flux-spec').UpgradeResult>}
   */
  _upgradeDocument(options) {
    return upgradeToV9(this, options);
  }
}

// A legacy version is built through its own doors, never by the registry, so the
// registry is not handed its constructor.
FluxAppSpecBase.registerVersion(FluxAppSpecV4);
FluxAppSpecBase.registerMessage(FluxAppSpecV4.specVersion, LEGACY_MESSAGE);
