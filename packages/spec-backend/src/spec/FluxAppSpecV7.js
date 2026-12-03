import { FluxAppSpecBase, Placement, expireAllowanceEntry, MAX_SUBSCRIPTION_SECONDS, requireChain } from '@runonflux/flux-spec';
import { AppComponentV7 } from '../component/AppComponentV7.js';
import { buildComposeContext } from '../component/composeContext.js';
import { assertLegacyWireBounds, validateCommonFields, validateOwnerIdentity, validateCompose, validateInstances, validateContactsGeo, validateExpire, validateNodesStaticip, rejectUnknownKeys, rejectUnknownComponentKeys, rejectDeprecatedComponentKeys, assertSemanticValid, assertCapacityValid, assertRestrictionsValid, lengthEntry, countEntry, rangeEntry, patternEntry, reservedNameEntry, DEPRECATED_TIERED_KEYS, TIERED_STILL_SIGNED } from '../validation/documentValidator.js';
import { COMPOSE_TEN_COMPONENTS } from '../legacy/consensusFacts.js';
import { validateComposeResources, validateResourceCapacity, composeComponentPath, composeEntryPath } from '../legacy/resourceValidation.js';
import { validateMountLayout } from '../legacy/mountValidation.js';
import { convertGeolocation } from '../conversion/geolocation.js';
import { convertNodes } from '../conversion/nodes.js';
import { cancellationExpire } from '../legacy/cancellation.js';
import { upgradeToV9 } from '../conversion/upgradeToV9.js';
import { LEGACY_MESSAGE } from '../event/AppEventLegacy.js';

/** @typedef {import('@runonflux/flux-spec').SpecBlob} SpecBlob */
/** @typedef {import('@runonflux/flux-spec').ValidationContext} ValidationContext */
/** @typedef {import('@runonflux/flux-spec').ErrorEntryInput} ErrorEntryInput */
/** @typedef {import('@runonflux/flux-spec').Chain} Chain */
/** @typedef {import('./types.js').LegacyReadContext} LegacyReadContext */
/** @typedef {import('./types.js').SpecDocumentV7} SpecDocumentV7 */
/** @typedef {import('@runonflux/flux-spec').ComponentSecrets} ComponentSecrets */
/** @typedef {import('@runonflux/flux-spec').ComponentRepoauth} ComponentRepoauth */

/**
 * v7 app spec. Compose-based.
 *
 * Serialization order (exact specificationFormatter insertion order):
 *   version, name, description, owner, compose, instances, contacts,
 *   geolocation, expire, nodes, staticip
 *
 * v7 added: nodes, staticip
 * v7 components have: tiered, repoauth, secrets
 */
export class FluxAppSpecV7 extends FluxAppSpecBase {
  static get specVersion() { return 7; }
  static get submissionSchema() { return null; }
  static get canonicalSchema() { return null; }

  /** @type {Set<string>} */
  static knownKeys = new Set([
    'version', 'name', 'description', 'owner', 'compose', 'instances',
    'contacts', 'geolocation', 'expire', 'nodes', 'staticip',
  ]);

  /** @type {Set<string>} */
  static knownComponentKeys = new Set([
    'name', 'description', 'repotag', 'ports', 'domains', 'environmentParameters',
    'commands', 'containerPorts', 'containerData', 'cpu', 'ram', 'hdd',
    'repoauth', 'secrets',
    'tiered',
    'cpubasic', 'cpusuper', 'cpubamf',
    'rambasic', 'ramsuper', 'rambamf',
    'hddbasic', 'hddsuper', 'hddbamf',
  ]);

  /** @type {Set<string>} */
  static deprecatedComponentKeys = DEPRECATED_TIERED_KEYS;

  /**
   * The bounds the network holds a v7 spec to. A component's own are on AppComponentV7.
   * @type {Readonly<{nameMaxLength: number, namePattern: RegExp, reservedNamePrefixes: readonly string[],
   *   reservedNames: readonly string[], descriptionMaxLength: number,
   *   componentsMaxUntilTenComponentsHeight: number, componentsMax: number, instancesMin: number, instancesMax: number,
   *   contactsMax: number, contactMaxLength: number, geolocationMax: number, geolocationEntryMaxLength: number, expireMaxSeconds: number,
   *   nodesMax: number, nodeMaxLength: number}>}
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
    contactsMax: 5,
    contactMaxLength: 75,
    geolocationMax: 10,
    geolocationEntryMaxLength: 50,
    expireMaxSeconds: MAX_SUBSCRIPTION_SECONDS,
    nodesMax: 120,
    nodeMaxLength: 70,
  });

  /** @type {Readonly<Record<string, AppComponentV7>>} */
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
    const chain = requireChain(context.chain, 'FluxAppSpecV7.fromSubmission');
    assertLegacyWireBounds(blob);
    rejectUnknownKeys(blob, /** @type {typeof FluxAppSpecV7} */ (/** @type {unknown} */ (this)).knownKeys);
    validateCommonFields(blob, 7);
    validateOwnerIdentity(blob.owner);
    validateCompose(blob.compose);
    rejectUnknownComponentKeys(blob.compose, /** @type {typeof FluxAppSpecV7} */ (/** @type {unknown} */ (this)).knownComponentKeys);
    rejectDeprecatedComponentKeys(blob.compose, /** @type {typeof FluxAppSpecV7} */ (/** @type {unknown} */ (this)).deprecatedComponentKeys, TIERED_STILL_SIGNED);
    validateInstances(blob.instances);
    validateContactsGeo(blob);
    validateExpire(blob.expire);
    validateNodesStaticip(blob);
    const instance = new FluxAppSpecV7({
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
    }, /** @type {SpecBlob[]} */ (blob.compose), chain);
    assertRestrictionsValid(instance, context.height);
    assertSemanticValid(instance, context);
    return /** @type {T} */ (/** @type {FluxAppSpecBase} */ (instance));
  }

  /**
   * Construct from a stored or gossiped document, judged at its own height.
   * @param {SpecBlob} doc
   * @param {LegacyReadContext} [context] - `chain` is required
   * @returns {FluxAppSpecV7}
   * @throws {ValidationError}
   */
  static deserialize(doc, context = {}) {
    const chain = requireChain(context.chain, 'FluxAppSpecV7.deserialize');
    assertLegacyWireBounds(doc);
    validateCommonFields(doc, 7);
    validateCompose(doc.compose);
    rejectUnknownComponentKeys(doc.compose, /** @type {typeof FluxAppSpecV7} */ (/** @type {unknown} */ (this)).knownComponentKeys);
    validateInstances(doc.instances);
    validateContactsGeo(doc);
    validateExpire(doc.expire);
    validateNodesStaticip(doc);
    const compose = /** @type {SpecBlob[]} */ (doc.compose);
    const instance = new FluxAppSpecV7({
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
    const components = compose.map((blob) => AppComponentV7.deserialize(blob, context));
    this.#componentsByName = Object.freeze(Object.fromEntries(components.map((comp) => [comp.name, comp])));
    this.#componentOrder = components.map((comp) => comp.name);
  }

  /** @returns {AppComponentV7[]} the components in `compose` order */
  #inOrder() {
    return this.#componentOrder.map((name) => /** @type {AppComponentV7} */ (this.#componentsByName[name]));
  }

  // ── Getters ─────────────────────────────────────────────────────────

  /** @returns {Readonly<Record<string, AppComponentV7>>} by name */
  get components() { return this.#componentsByName; }
  /** @returns {string[]} */
  get contacts() { return this._field('contacts'); }
  /** @returns {string[]} */
  get geolocation() { return this._field('geolocation'); }
  /** @returns {number} */
  get expire() { return this._field('expire'); }

  /**
   * This spec with the shortest term the chain sells, which is how a v7 app is ended early.
   * @returns {FluxAppSpecV7}
   */
  cancellation() {
    const { _hash, _height, ...fields } = this._fields();
    const chain = /** @type {Chain} */ (this.chain);
    return new FluxAppSpecV7({ ...fields, expire: cancellationExpire(chain) }, this.toCanonical().compose, chain);
  }

  /** @returns {string[]} */
  get nodes() { return this._field('nodes'); }
  get placement() {
    const { geoAllow, geoDeny } = convertGeolocation(this.geolocation);
    // The mixed-identity legacy nodes array splits into the v9 typed targeting
    // arrays at this conversion boundary.
    return new Placement({
      staticIp: this.staticip,
      dataCenter: false,
      geoAllow,
      geoDeny,
      ...convertNodes(this.nodes),
    });
  }

  /** @returns {boolean} */
  get staticip() { return this._field('staticip'); }
  /** @returns {undefined} */
  get ttl() { return undefined; }
  /** @returns {undefined} */
  get enterprise() { return undefined; }
  /** @returns {undefined} */
  get network() { return undefined; }
  /** @returns {undefined} */
  get marketplace() { return undefined; }

  /**
   * @param {string} name
   * @returns {AppComponentV7|undefined}
   */
  getComponent(name) { return Object.hasOwn(this.#componentsByName, name) ? this.#componentsByName[name] : undefined; }

  /** @returns {ComponentSecrets[]} */
  getComponentSecrets() {
    /** @type {ComponentSecrets[]} */
    const results = [];
    for (const [name, comp] of Object.entries(this.#componentsByName)) {
      /** @type {string|undefined} */
      const secrets = comp._field('_secrets');
      if (secrets) {
        results.push({ componentName: name, secrets });
      }
    }
    return results;
  }

  /** @returns {ComponentRepoauth[]} */
  getComponentRepoauth() {
    /** @type {ComponentRepoauth[]} */
    const results = [];
    for (const [name, comp] of Object.entries(this.#componentsByName)) {
      /** @type {string|undefined} */
      const repoauth = comp._field('_repoauth');
      if (repoauth) {
        results.push({ componentName: name, repoauth });
      }
    }
    return results;
  }

  // ── Serialization ───────────────────────────────────────────────────

  /** @returns {SpecDocumentV7} */
  serialize() {
    return {
      version: /** @type {7} */ (this.version),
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
  }

  /** @returns {SpecDocumentV7} */
  toCanonical() {
    return this.serialize();
  }

  /**
   * Returns all possible serializations of this spec — one per component
   * field ordering variant. Used by signature verification to try each
   * ordering without needing to know the specifics.
   * @returns {SpecDocumentV7[]}
   */
  allSerializations() {
    // Off the class, not through a component: the orderings are a constant of
    // AppComponentV7, so the answer holds for a spec with no components, and a
    // verifier always answers.
    const { componentFieldOrderings } = AppComponentV7;
    return componentFieldOrderings.map((tailFields) => ({
      version: /** @type {7} */ (this.version),
      name: this.name,
      description: this.description,
      owner: this.owner,
      compose: this.#inOrder().map(
        (comp) => comp.toOrdered(tailFields),
      ),
      instances: this.instances,
      contacts: this.contacts,
      geolocation: this.geolocation,
      expire: this.expire,
      nodes: this.nodes,
      staticip: this.staticip,
    }));
  }

  /**
   * Every restriction the network holds a v7 spec to, at `height`: the name
   * and description, the component count in force, the instance count, the
   * contacts and geolocation, the expire against the allowance at that height,
   * the selected nodes, and each component's own bounds under its place in
   * `compose`, told whether nodes are selected: its secrets and registry
   * credential are encrypted to them.
   *
   * @param {number} height - a finite chain height
   * @returns {ErrorEntryInput[]}
   */
  validateRestrictions(height) {
    const { limits } = FluxAppSpecV7;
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
    push(countEntry(['contacts'], this.contacts, { max: limits.contactsMax }));
    this.contacts.forEach((contact, i) => push(lengthEntry(['contacts', i], contact, {
      max: limits.contactMaxLength, echo: false,
    })));
    push(countEntry(['geolocation'], this.geolocation, { max: limits.geolocationMax }));
    this.geolocation.forEach((entry, i) => push(lengthEntry(['geolocation', i], entry, {
      max: limits.geolocationEntryMaxLength,
    })));
    push(expireAllowanceEntry(this.expire, { height, maxSeconds: limits.expireMaxSeconds, chain: /** @type {Chain} */ (this.chain) }));
    push(countEntry(['nodes'], this.nodes, { max: limits.nodesMax }));
    this.nodes.forEach((node, i) => push(lengthEntry(['nodes', i], node, { max: limits.nodeMaxLength })));
    const nodesSelected = this.nodes.length > 0;
    this.#inOrder().forEach((comp, index) => {
      for (const entry of comp.validateRestrictions(height, { nodesSelected, chain: /** @type {Chain} */ (this.chain) })) {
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
FluxAppSpecBase.registerVersion(/** @type {typeof FluxAppSpecBase} */ (/** @type {unknown} */ (FluxAppSpecV7)));
FluxAppSpecBase.registerUpgrade(FluxAppSpecV7.specVersion, upgradeToV9);
FluxAppSpecBase.registerMessage(FluxAppSpecV7.specVersion, LEGACY_MESSAGE);
