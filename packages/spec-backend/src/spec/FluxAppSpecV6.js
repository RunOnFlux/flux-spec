import { FluxAppSpecBase, Placement, expireAllowanceEntry, MAX_SUBSCRIPTION_SECONDS, requireChain } from '@runonflux/flux-spec';
import { present } from '@runonflux/flux-spec/internal';
import { AppComponentV6 } from '../component/AppComponentV6.js';
import { buildComposeContext } from '../component/composeContext.js';
import { assertLegacyWireBounds, validateOwnerIdentity, rejectUnknownKeys, assertSemanticValid, assertCapacityValid, assertRestrictionsValid, lengthEntry, countEntry, rangeEntry, patternEntry, reservedNameEntry, DEPRECATED_TIERED_KEYS, TIERED_STILL_SIGNED } from '../validation/documentValidator.js';
import { parseComposeDocument } from '../validation/legacyDocument.js';
import { COMPOSE_TEN_COMPONENTS } from '../legacy/consensusFacts.js';
import { validateComposeResources, validateResourceCapacity, composeComponentPath, composeEntryPath } from '../legacy/resourceValidation.js';
import { validateMountLayout } from '../legacy/mountValidation.js';
import { convertGeolocation } from '../conversion/geolocation.js';
import { cancellationExpire } from '../legacy/cancellation.js';
import { upgradeToV9 } from '../conversion/upgradeToV9.js';
import { LEGACY_MESSAGE } from '../event/AppEventLegacy.js';

/** @import { SpecBlob } from '@runonflux/flux-spec' */
/** @import { ValidationContext } from '@runonflux/flux-spec' */
/** @import { ErrorEntryInput } from '@runonflux/flux-spec' */
/** @import { Chain } from '@runonflux/flux-spec' */
/** @import { LegacyReadContext } from './types.js' */
/** @import { ComposeComponentV4Stored } from '../component/types.js' */
/** @import { SpecDocumentV6 } from './types.js' */
/** @import { FluxAppSpecV6Fields } from './types.js' */

/**
 * v6 app spec. Compose-based.
 *
 * Serialization order:
 *   version, name, description, owner, compose, instances, contacts,
 *   geolocation, expire
 *
 * v6 added: expire
 * @extends {FluxAppSpecBase<Chain, FluxAppSpecV6Fields>}
 */
export class FluxAppSpecV6 extends FluxAppSpecBase {
  /** @override */
  static get specVersion() { return 6; }
  /** @override */
  static get submissionSchema() { return null; }
  /** @override */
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
   * @this {{new (fields: FluxAppSpecV6Fields, compose: ComposeComponentV4Stored[], chain: Chain): T & FluxAppSpecV6} & Omit<typeof FluxAppSpecV6, 'prototype'>}
   * @param {SpecBlob} blob - the document as its owner wrote it
   * @param {ValidationContext} [context] - `chain` is required
   * @returns {T}
   * @throws {ValidationError}
   * @override
   */
  static fromSubmission(blob, context = {}) {
    const chain = requireChain(context.chain, 'FluxAppSpecV6.fromSubmission');
    assertLegacyWireBounds(blob);
    rejectUnknownKeys(blob, this.knownKeys);
    const { knownComponentKeys, deprecatedComponentKeys } = this;
    parseComposeDocument(blob, 6, {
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
      contacts: blob.contacts || [],
      geolocation: blob.geolocation || [],
      expire: blob.expire,
    }, blob.compose, chain);
    assertRestrictionsValid(instance, context.height);
    return assertSemanticValid(instance, context);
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
    parseComposeDocument(doc, 6, { known: this.knownComponentKeys });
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
    }, doc.compose, chain);
    assertRestrictionsValid(instance, doc.height ?? context.height);
    assertCapacityValid(instance);
    return instance;
  }

  /**
   * @param {FluxAppSpecV6Fields} fields - the spec's fields, validated
   * @param {ComposeComponentV4Stored[]} compose - the document's components, in order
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
    return this.#componentOrder.map((name) => present(this.#componentsByName[name], `component ${name}`));
  }

  /**
   * @returns {Readonly<Record<string, AppComponentV6>>} by name
   * @override
   */
  get components() { return this.#componentsByName; }

  /**
   * @returns {6}
   * @override
   */
  get version() { return this._field('version'); }
  /** @returns {string[]} */
  get contacts() { return this._field('contacts'); }
  /** @returns {string[]} */
  get geolocation() { return this._field('geolocation'); }
  /**
   * @returns {number}
   * @override
   */
  get expire() { return this._field('expire'); }

  /**
   * This spec with the shortest term the chain sells, which is how a v6 app is ended early.
   * @returns {FluxAppSpecV6}
   * @override
   */
  cancellation() {
    const { _hash, _height, ...fields } = this._fields();
    const chain = this.chain;
    return new FluxAppSpecV6({ ...fields, expire: cancellationExpire(chain) }, this.toCanonical().compose, chain);
  }

  /** @override */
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

  /**
   * @returns {undefined}
   * @override
   */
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
   * @override
   */
  getComponent(name) { return Object.hasOwn(this.#componentsByName, name) ? this.#componentsByName[name] : undefined; }

  /**
   * @returns {SpecDocumentV6}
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
      contacts: this.contacts,
      geolocation: this.geolocation,
      expire: this.expire,
    };
  }

  /**
   * @returns {SpecDocumentV6}
   * @override
   */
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
    const componentsMax = COMPOSE_TEN_COMPONENTS.isActive(this.chain, height)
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
    push(expireAllowanceEntry(this.expire, { height, maxSeconds: limits.expireMaxSeconds, chain: this.chain }));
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
FluxAppSpecBase.registerVersion(FluxAppSpecV6);
FluxAppSpecBase.registerMessage(FluxAppSpecV6.specVersion, LEGACY_MESSAGE);
