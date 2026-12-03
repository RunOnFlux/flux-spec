import { FluxAppSpecBase, Placement, requireChain } from '@runonflux/flux-spec';
import { AppComponentV4 } from '../component/AppComponentV4.js';
import { buildComposeContext } from '../component/composeContext.js';
import { assertLegacyWireBounds, validateCommonFields, validateOwnerIdentity, validateCompose, validateInstances, rejectUnknownKeys, rejectUnknownComponentKeys, rejectDeprecatedComponentKeys, assertSemanticValid, assertCapacityValid, assertRestrictionsValid, lengthEntry, countEntry, rangeEntry, patternEntry, reservedNameEntry, DEPRECATED_TIERED_KEYS, TIERED_STILL_SIGNED } from '../validation/documentValidator.js';
import { COMPOSE_TEN_COMPONENTS } from '../legacy/consensusFacts.js';
import { validateComposeResources, validateResourceCapacity, composeComponentPath, composeEntryPath } from '../legacy/resourceValidation.js';
import { validateMountLayout } from '../legacy/mountValidation.js';
import { cannotCancel } from '../legacy/cancellation.js';
import { upgradeToV9 } from '../conversion/upgradeToV9.js';
import { LEGACY_MESSAGE } from '../event/AppEventLegacy.js';

/** @typedef {import('@runonflux/flux-spec').SpecBlob} SpecBlob */
/** @typedef {import('@runonflux/flux-spec').ValidationContext} ValidationContext */
/** @typedef {import('@runonflux/flux-spec').ErrorEntryInput} ErrorEntryInput */
/** @typedef {import('@runonflux/flux-spec').Chain} Chain */
/** @typedef {import('./types.js').LegacyReadContext} LegacyReadContext */
/** @typedef {import('./types.js').SpecDocumentV4} SpecDocumentV4 */

/**
 * v4 app spec. First compose-based version.
 *
 * Serialization order:
 *   version, name, description, owner, compose, instances
 *
 * v4 added: compose (structural shift from flat to multi-component)
 * v4 does NOT have: contacts, geolocation, expire, nodes, staticip
 */
export class FluxAppSpecV4 extends FluxAppSpecBase {
  static get specVersion() { return 4; }
  static get submissionSchema() { return null; }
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
   * @this {{new (fields: SpecBlob, ...rest: never[]): T} & Omit<typeof FluxAppSpecBase, 'prototype'>}
   * @param {SpecBlob} blob - the document as its owner wrote it
   * @param {ValidationContext} [context] - `chain` is required
   * @returns {T}
   * @throws {ValidationError}
   */
  static fromSubmission(blob, context = {}) {
    const chain = requireChain(context.chain, 'FluxAppSpecV4.fromSubmission');
    assertLegacyWireBounds(blob);
    rejectUnknownKeys(blob, /** @type {typeof FluxAppSpecV4} */ (/** @type {unknown} */ (this)).knownKeys);
    validateCommonFields(blob, 4);
    validateOwnerIdentity(blob.owner);
    validateCompose(blob.compose);
    rejectUnknownComponentKeys(blob.compose, /** @type {typeof FluxAppSpecV4} */ (/** @type {unknown} */ (this)).knownComponentKeys);
    rejectDeprecatedComponentKeys(blob.compose, /** @type {typeof FluxAppSpecV4} */ (/** @type {unknown} */ (this)).deprecatedComponentKeys, TIERED_STILL_SIGNED);
    validateInstances(blob.instances);
    const instance = new FluxAppSpecV4({
      version: blob.version,
      name: blob.name,
      description: blob.description || '',
      owner: blob.owner,
      instances: blob.instances,
    }, /** @type {SpecBlob[]} */ (blob.compose), chain);
    assertRestrictionsValid(instance, context.height);
    assertSemanticValid(instance, context);
    return /** @type {T} */ (/** @type {FluxAppSpecBase} */ (instance));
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
    validateCommonFields(doc, 4);
    validateCompose(doc.compose);
    rejectUnknownComponentKeys(doc.compose, /** @type {typeof FluxAppSpecV4} */ (/** @type {unknown} */ (this)).knownComponentKeys);
    validateInstances(doc.instances);
    const compose = /** @type {SpecBlob[]} */ (doc.compose);
    const instance = new FluxAppSpecV4({
      version: doc.version,
      name: doc.name,
      description: doc.description || '',
      owner: doc.owner,
      instances: doc.instances,
      _hash: doc.hash,
      _height: doc.height,
    }, compose, chain);
    assertRestrictionsValid(instance, doc.height ?? context.height);
    assertCapacityValid(instance);
    return instance;
  }

  /**
   * @param {SpecBlob} fields - the spec's fields, validated
   * @param {SpecBlob[]} compose - the document's components, in order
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
    return this.#componentOrder.map((name) => /** @type {AppComponentV4} */ (this.#componentsByName[name]));
  }

  /** @returns {Readonly<Record<string, AppComponentV4>>} by name */
  get components() { return this.#componentsByName; }

  /** @returns {undefined} */
  get ttl() { return undefined; }
  /** @returns {undefined} */
  get expire() { return undefined; }

  /**
   * A v4 spec has no term to shorten, so it cannot express a cancellation.
   * @returns {never}
   */
  cancellation() { throw cannotCancel(this); }

  /** @returns {string[]} */
  get contacts() { return []; }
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
   */
  getComponent(name) { return Object.hasOwn(this.#componentsByName, name) ? this.#componentsByName[name] : undefined; }

  /** @returns {SpecDocumentV4} */
  serialize() {
    return {
      version: /** @type {4} */ (this.version),
      name: this.name,
      description: this.description,
      owner: this.owner,
      compose: this.#inOrder().map(
        (comp) => comp.toCanonical(),
      ),
      instances: this.instances,
    };
  }

  /** @returns {SpecDocumentV4} */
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
    const componentsMax = COMPOSE_TEN_COMPONENTS.isActive(/** @type {Chain} */ (this.chain), height)
      ? limits.componentsMax : limits.componentsMaxUntilTenComponentsHeight;
    push(countEntry(['compose'], this.#componentOrder, { max: componentsMax, meta: { height } }));
    push(rangeEntry(['instances'], this.instances, { min: limits.instancesMin, max: limits.instancesMax }));
    this.#inOrder().forEach((comp, index) => {
      for (const entry of comp.validateRestrictions(height, { chain: /** @type {Chain} */ (this.chain) })) {
        errors.push({ ...entry, path: composeEntryPath(comp.name, index, entry.path) });
      }
    });
    return errors;
  }

  /** @returns {ErrorEntryInput[]} */
  validateCapacity() {
    return validateResourceCapacity(this.components);
  }

  /** @returns {ErrorEntryInput[]} */
  validateSemantics() {
    return [
      ...validateComposeResources(this.components, composeComponentPath),
      ...validateMountLayout(this.components, composeComponentPath),
    ];
  }
}

// A legacy version is built through its own doors, never by the registry, so the
// registry is not handed its constructor.
FluxAppSpecBase.registerVersion(/** @type {typeof FluxAppSpecBase} */ (/** @type {unknown} */ (FluxAppSpecV4)));
FluxAppSpecBase.registerUpgrade(FluxAppSpecV4.specVersion, upgradeToV9);
FluxAppSpecBase.registerMessage(FluxAppSpecV4.specVersion, LEGACY_MESSAGE);
