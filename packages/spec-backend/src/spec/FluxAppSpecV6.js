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

  static knownKeys = new Set([
    'version', 'name', 'description', 'owner', 'compose', 'instances',
    'contacts', 'geolocation', 'expire',
  ]);

  static knownComponentKeys = new Set([
    'name', 'description', 'repotag', 'ports', 'domains', 'environmentParameters',
    'commands', 'containerPorts', 'containerData', 'cpu', 'ram', 'hdd',
    'tiered',
    'cpubasic', 'cpusuper', 'cpubamf',
    'rambasic', 'ramsuper', 'rambamf',
    'hddbasic', 'hddsuper', 'hddbamf',
  ]);

  static deprecatedComponentKeys = DEPRECATED_TIERED_KEYS;

  /** The bounds the network holds a v6 spec to. A component's own are on AppComponentV6. */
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

  #componentsByName;
  #componentOrder;

  static fromSubmission(blob, context = {}) {
    const chain = requireChain(context.chain, 'FluxAppSpecV6.fromSubmission');
    assertLegacyWireBounds(blob);
    rejectUnknownKeys(blob, this.knownKeys);
    validateCommonFields(blob, 6);
    validateOwnerIdentity(blob.owner);
    validateCompose(blob.compose);
    rejectUnknownComponentKeys(blob.compose, this.knownComponentKeys);
    rejectDeprecatedComponentKeys(blob.compose, this.deprecatedComponentKeys, TIERED_STILL_SIGNED);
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
    }, blob.compose, chain);
    assertRestrictionsValid(instance, context.height);
    assertSemanticValid(instance, context);
    return instance;
  }

  static deserialize(doc, context = {}) {
    const chain = requireChain(context.chain, 'FluxAppSpecV6.deserialize');
    assertLegacyWireBounds(doc);
    validateCommonFields(doc, 6);
    validateCompose(doc.compose);
    rejectUnknownComponentKeys(doc.compose, this.knownComponentKeys);
    validateInstances(doc.instances);
    validateContactsGeo(doc);
    validateExpire(doc.expire);
    const compose = doc.compose;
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

  constructor(fields, compose, chain) {
    super(fields, chain);
    const context = buildComposeContext(compose);
    const byName = {};
    const order = [];
    for (const blob of compose) {
      const comp = AppComponentV6.deserialize(blob, context);
      byName[comp.name] = comp;
      order.push(comp.name);
    }
    this.#componentsByName = Object.freeze(byName);
    this.#componentOrder = order;
  }

  get components() { return this.#componentsByName; }
  get contacts() { return this._field('contacts'); }
  get geolocation() { return this._field('geolocation'); }
  get expire() { return this._field('expire'); }

  /** This spec with the shortest term the chain sells, which is how a v6 app is ended early. */
  cancellation() {
    const { _hash, _height, ...fields } = this._fields();
    return new FluxAppSpecV6({ ...fields, expire: cancellationExpire(this.chain) }, this.toCanonical().compose, this.chain);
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

  get ttl() { return undefined; }
  get nodes() { return undefined; }
  get enterprise() { return undefined; }
  get network() { return undefined; }
  get marketplace() { return undefined; }

  getComponent(name) { return this.#componentsByName[name]; }

  serialize() {
    return {
      version: this.version,
      name: this.name,
      description: this.description,
      owner: this.owner,
      compose: this.#componentOrder.map(
        (name) => this.#componentsByName[name].toCanonical(),
      ),
      instances: this.instances,
      contacts: this.contacts,
      geolocation: this.geolocation,
      expire: this.expire,
    };
  }

  toCanonical() { return this.serialize(); }

  /**
   * Every restriction the network holds a v6 spec to, at `height`: the name
   * and description, the component count in force, the instance count, the
   * contacts and geolocation, the expire against the allowance at that height,
   * and each component's own bounds under its place in `compose`.
   *
   * @param {number} height - a finite chain height
   * @returns {Array<object>} error entries
   */
  validateRestrictions(height) {
    const { limits } = FluxAppSpecV6;
    const errors = [];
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
    this.#componentOrder.forEach((name, index) => {
      for (const entry of this.#componentsByName[name].validateRestrictions(height, { chain: this.chain })) {
        errors.push({ ...entry, path: composeEntryPath(name, index, entry.path) });
      }
    });
    return errors;
  }

  validateCapacity() {
    return validateResourceCapacity(this.components);
  }

  validateSemantics() {
    return [
      ...validateComposeResources(this.components, composeComponentPath),
      ...validateMountLayout(this.components, composeComponentPath),
    ];
  }
}

FluxAppSpecBase.registerVersion(FluxAppSpecV6);
FluxAppSpecBase.registerUpgrade(FluxAppSpecV6.specVersion, upgradeToV9);
FluxAppSpecBase.registerMessage(FluxAppSpecV6.specVersion, LEGACY_MESSAGE);
