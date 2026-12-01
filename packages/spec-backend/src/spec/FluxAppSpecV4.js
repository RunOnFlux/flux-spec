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

  static knownKeys = new Set([
    'version', 'name', 'description', 'owner', 'compose', 'instances',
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

  /** The bounds the network holds a v4 spec to. A component's own are on AppComponentV4. */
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

  #componentsByName;
  #componentOrder;

  static fromSubmission(blob, context = {}) {
    const chain = requireChain(context.chain, 'FluxAppSpecV4.fromSubmission');
    assertLegacyWireBounds(blob);
    rejectUnknownKeys(blob, this.knownKeys);
    validateCommonFields(blob, 4);
    validateOwnerIdentity(blob.owner);
    validateCompose(blob.compose);
    rejectUnknownComponentKeys(blob.compose, this.knownComponentKeys);
    rejectDeprecatedComponentKeys(blob.compose, this.deprecatedComponentKeys, TIERED_STILL_SIGNED);
    validateInstances(blob.instances);
    const instance = new FluxAppSpecV4({
      version: blob.version,
      name: blob.name,
      description: blob.description || '',
      owner: blob.owner,
      instances: blob.instances,
    }, blob.compose, chain);
    assertRestrictionsValid(instance, context.height);
    assertSemanticValid(instance, context);
    return instance;
  }

  static deserialize(doc, context = {}) {
    const chain = requireChain(context.chain, 'FluxAppSpecV4.deserialize');
    assertLegacyWireBounds(doc);
    validateCommonFields(doc, 4);
    validateCompose(doc.compose);
    rejectUnknownComponentKeys(doc.compose, this.knownComponentKeys);
    validateInstances(doc.instances);
    const compose = doc.compose;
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

  constructor(fields, compose, chain) {
    super(fields, chain);
    const context = buildComposeContext(compose);
    const byName = {};
    const order = [];
    for (const blob of compose) {
      const comp = AppComponentV4.deserialize(blob, context);
      byName[comp.name] = comp;
      order.push(comp.name);
    }
    this.#componentsByName = Object.freeze(byName);
    this.#componentOrder = order;
  }

  get components() { return this.#componentsByName; }

  get ttl() { return undefined; }
  get expire() { return undefined; }

  /**
   * A v4 spec has no term to shorten, so it cannot express a cancellation.
   * @returns {never}
   */
  cancellation() { throw cannotCancel(this); }

  get contacts() { return []; }
  get placement() { return Placement.none(); }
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
    };
  }

  toCanonical() { return this.serialize(); }

  /**
   * Every restriction the network holds a v4 spec to, at `height`: the name
   * and description, the component count in force, the instance count, and
   * each component's own bounds under its place in `compose`.
   *
   * @param {number} height - a finite chain height
   * @returns {Array<object>} error entries
   */
  validateRestrictions(height) {
    const { limits } = FluxAppSpecV4;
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

FluxAppSpecBase.registerVersion(FluxAppSpecV4);
FluxAppSpecBase.registerUpgrade(FluxAppSpecV4.specVersion, upgradeToV9);
FluxAppSpecBase.registerMessage(FluxAppSpecV4.specVersion, LEGACY_MESSAGE);
