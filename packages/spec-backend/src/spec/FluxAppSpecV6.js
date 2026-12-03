import { FluxAppSpecBase, Placement, expireAllowanceEntry, MAX_SUBSCRIPTION_SECONDS, requireChain } from '@runonflux/flux-spec';
import { AppComponentV6 } from '../component/AppComponentV6.js';
import { buildComposeContext } from '../component/composeContext.js';
import { assertLegacyWireBounds, validateCommonFields, validateOwnerIdentity, validateCompose, validateInstances, validateContactsGeo, validateExpire, rejectUnknownKeys, rejectUnknownComponentKeys, rejectDeprecatedComponentKeys, assertSemanticValid, assertCapacityValid, assertRestrictionsValid, lengthEntry, countEntry, rangeEntry, patternEntry, reservedNameEntry, DEPRECATED_TIERED_KEYS, TIERED_STILL_SIGNED } from '../validation/documentValidator.js';
import { COMPOSE_TEN_COMPONENTS } from '../legacy/consensusFacts.js';
import { validateComposeResources, validateResourceCapacity, composeComponentPath, composeEntryPath } from '../legacy/resourceValidation.js';
import { validateMountLayout } from '../legacy/mountValidation.js';
import { convertGeolocation } from '../conversion/geolocation.js';
import { cancellationExpire } from '../legacy/cancellation.js';
import { upgradeToV9 } from '../conversion/upgradeToV9.js';
import { LEGACY_MESSAGE } from '../event/AppEventLegacy.js';

/** @typedef {import('@runonflux/flux-spec').SpecBlob} SpecBlob */
/** @typedef {import('@runonflux/flux-spec').ValidationContext} ValidationContext */
/** @typedef {import('@runonflux/flux-spec').ErrorEntryInput} ErrorEntryInput */
/** @typedef {import('@runonflux/flux-spec').Chain} Chain */
/** @typedef {import('./types.js').LegacyReadContext} LegacyReadContext */
/** @typedef {import('./types.js').SpecDocumentV6} SpecDocumentV6 */

/**
 * v6 app spec. Compose-based.
 *
 * Serialization order:
 *   version, name, description, owner, compose, instances, contacts,
 *   geolocation, expire
 *
 * v6 added: expire
 */
export class FluxAppSpecV6 extends FluxAppSpecBase {
  static get specVersion() { return 6; }
  static get submissionSchema() { return null; }
  static get canonicalSchema() { return null; }

  /** @type {Set<string>} */
  static knownKeys = new Set([
    'version', 'name', 'description', 'owner', 'compose', 'instances',
    'contacts', 'geolocation', 'expire',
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
   * The bounds the network holds a v6 spec to. A component's own are on AppComponentV6.
   * @type {Readonly<{nameMaxLength: number, namePattern: RegExp, reservedNamePrefixes: readonly string[],
   *   reservedNames: readonly string[], descriptionMaxLength: number,
   *   componentsMaxUntilTenComponentsHeight: number, componentsMax: number, instancesMin: number, instancesMax: number,
   *   contactsMax: number, contactMaxLength: number, geolocationMax: number, geolocationEntryMaxLength: number, expireMaxSeconds: number}>}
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
  });

  /** @type {Readonly<Record<string, AppComponentV6>>} */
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
    const chain = requireChain(context.chain, 'FluxAppSpecV6.fromSubmission');
    assertLegacyWireBounds(blob);
    rejectUnknownKeys(blob, /** @type {typeof FluxAppSpecV6} */ (/** @type {unknown} */ (this)).knownKeys);
    validateCommonFields(blob, 6);
    validateOwnerIdentity(blob.owner);
    validateCompose(blob.compose);
    rejectUnknownComponentKeys(blob.compose, /** @type {typeof FluxAppSpecV6} */ (/** @type {unknown} */ (this)).knownComponentKeys);
    rejectDeprecatedComponentKeys(blob.compose, /** @type {typeof FluxAppSpecV6} */ (/** @type {unknown} */ (this)).deprecatedComponentKeys, TIERED_STILL_SIGNED);
    validateInstances(blob.instances);
    validateContactsGeo(blob);
    validateExpire(blob.expire);
    const instance = new FluxAppSpecV6({
      version: blob.version,
      name: blob.name,
      description: blob.description || '',
      owner: blob.owner,
      instances: blob.instances,
      contacts: blob.contacts || [],
      geolocation: blob.geolocation || [],
      expire: blob.expire,
    }, /** @type {SpecBlob[]} */ (blob.compose), chain);
    assertRestrictionsValid(instance, context.height);
    assertSemanticValid(instance, context);
    return /** @type {T} */ (/** @type {FluxAppSpecBase} */ (instance));
  }

  /**
   * Construct from a stored or gossiped document, judged at its own height.
   * @param {SpecBlob} doc
   * @param {LegacyReadContext} [context] - `chain` is required
   * @returns {FluxAppSpecV6}
   * @throws {ValidationError}
   */
  static deserialize(doc, context = {}) {
    const chain = requireChain(context.chain, 'FluxAppSpecV6.deserialize');
    assertLegacyWireBounds(doc);
    validateCommonFields(doc, 6);
    validateCompose(doc.compose);
    rejectUnknownComponentKeys(doc.compose, /** @type {typeof FluxAppSpecV6} */ (/** @type {unknown} */ (this)).knownComponentKeys);
    validateInstances(doc.instances);
    validateContactsGeo(doc);
    validateExpire(doc.expire);
    const compose = /** @type {SpecBlob[]} */ (doc.compose);
    const instance = new FluxAppSpecV6({
      version: doc.version,
      name: doc.name,
      description: doc.description || '',
      owner: doc.owner,
      instances: doc.instances,
      contacts: doc.contacts || [],
      geolocation: doc.geolocation || [],
      expire: doc.expire,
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
    const components = compose.map((blob) => AppComponentV6.deserialize(blob, context));
    this.#componentsByName = Object.freeze(Object.fromEntries(components.map((comp) => [comp.name, comp])));
    this.#componentOrder = components.map((comp) => comp.name);
  }

  /** @returns {AppComponentV6[]} the components in `compose` order */
  #inOrder() {
    return this.#componentOrder.map((name) => /** @type {AppComponentV6} */ (this.#componentsByName[name]));
  }

  /** @returns {Readonly<Record<string, AppComponentV6>>} by name */
  get components() { return this.#componentsByName; }
  /** @returns {string[]} */
  get contacts() { return this._field('contacts'); }
  /** @returns {string[]} */
  get geolocation() { return this._field('geolocation'); }
  /** @returns {number} */
  get expire() { return this._field('expire'); }

  /**
   * This spec with the shortest term the chain sells, which is how a v6 app is ended early.
   * @returns {FluxAppSpecV6}
   */
  cancellation() {
    const { _hash, _height, ...fields } = this._fields();
    const chain = /** @type {Chain} */ (this.chain);
    return new FluxAppSpecV6({ ...fields, expire: cancellationExpire(chain) }, this.toCanonical().compose, chain);
  }

  get placement() {
    const { geoAllow, geoDeny } = convertGeolocation(this.geolocation);
    return new Placement({
      staticIp: false,
      dataCenter: false,
      geoAllow,
      geoDeny,
      // Arrays, and empty ones: v5/v6 have no `nodes` field, so there is
      // nothing to target.
      targetIps: [],
      targetOutpoints: [],
      targetOperators: [],
      mode: 'none',
    });
  }

  /** @returns {undefined} */
  get ttl() { return undefined; }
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
   * @returns {AppComponentV6|undefined}
   */
  getComponent(name) { return Object.hasOwn(this.#componentsByName, name) ? this.#componentsByName[name] : undefined; }

  /** @returns {SpecDocumentV6} */
  serialize() {
    return {
      version: /** @type {6} */ (this.version),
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
    };
  }

  /** @returns {SpecDocumentV6} */
  toCanonical() { return this.serialize(); }

  /**
   * Every restriction the network holds a v6 spec to, at `height`: the name
   * and description, the component count in force, the instance count, the
   * contacts and geolocation, the expire against the allowance at that height,
   * and each component's own bounds under its place in `compose`.
   *
   * @param {number} height - a finite chain height
   * @returns {ErrorEntryInput[]}
   */
  validateRestrictions(height) {
    const { limits } = FluxAppSpecV6;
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
FluxAppSpecBase.registerVersion(/** @type {typeof FluxAppSpecBase} */ (/** @type {unknown} */ (FluxAppSpecV6)));
FluxAppSpecBase.registerUpgrade(FluxAppSpecV6.specVersion, upgradeToV9);
FluxAppSpecBase.registerMessage(FluxAppSpecV6.specVersion, LEGACY_MESSAGE);
