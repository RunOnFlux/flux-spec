import { FluxAppSpecBase, Placement, requireChain } from '@runonflux/flux-spec';
import { AppComponentFlat } from '../component/AppComponentFlat.js';
import { assertLegacyWireBounds, validateCommonFields, validateOwnerIdentity, validateFlatFields, validateInstances, rejectUnknownKeys, rejectDeprecatedKeys, assertSemanticValid, assertCapacityValid, assertRestrictionsValid, lengthEntry, countEntry, pairedCountEntry, rangeEntry, patternEntry, reservedNameEntry, bannedPortEntry, asPort, DEPRECATED_TIERED_KEYS, TIERED_STILL_SIGNED } from '../validation/documentValidator.js';
import { hostPortRangeAt, isBannedHostPort } from '../legacy/consensusFacts.js';
import { validateFlatResources, flatComponentPath } from '../legacy/resourceValidation.js';
import { validateMountLayout } from '../legacy/mountValidation.js';
import { cannotCancel } from '../legacy/cancellation.js';
import { upgradeToV9 } from '../conversion/upgradeToV9.js';
import { LEGACY_MESSAGE } from '../event/AppEventLegacy.js';

/**
 * v3 app spec. Flat single-container + instances.
 *
 * Serialization order (current — owner before repotag):
 *   version, name, description, owner, repotag, ports, domains,
 *   enviromentParameters, commands, containerPorts, containerData,
 *   cpu, ram, hdd, tiered, [tiered sub-fields], instances
 *
 * Legacy signature fallback order (repotag before owner):
 *   version, name, description, repotag, owner, ...rest same
 *
 * Note: "enviromentParameters" typo is intentional (v1-v3).
 * Note: ports/containerPorts are STRING arrays in the DB.
 */
export class FluxAppSpecV3 extends FluxAppSpecBase {

  /**
   * Flat per-app pricing. v3 has no node pinning, no static IP and no
   * instance count, so there is nothing for a scope fee, a static IP fee or an
   * instance multiple to apply to.
   */
  // eslint-disable-next-line class-methods-use-this
  get pricesFlatPerApp() {
    return true;
  }
  static get specVersion() { return 3; }
  static get submissionSchema() { return null; }
  static get canonicalSchema() { return null; }

  static knownKeys = new Set([
    'version', 'name', 'description', 'owner',
    'repotag', 'ports', 'domains', 'enviromentParameters', 'commands',
    'containerPorts', 'containerData',
    'cpu', 'ram', 'hdd',
    'tiered',
    'cpubasic', 'cpusuper', 'cpubamf',
    'rambasic', 'ramsuper', 'rambamf',
    'hddbasic', 'hddsuper', 'hddbamf',
    'instances',
  ]);

  static deprecatedKeys = DEPRECATED_TIERED_KEYS;

  /** The bounds the network holds a v3 spec to. Its container's own are on AppComponentFlat. */
  static limits = Object.freeze({
    nameMaxLength: 32,
    namePattern: /^[a-zA-Z0-9]+$/,
    reservedNamePrefixes: Object.freeze(['zel', 'flux']),
    reservedNames: Object.freeze(['watchtower']),
    descriptionMaxLength: 256,
    portsMaxCount: 5,
    containerPortMin: 1,
    containerPortMax: 65535,
    domainMaxLength: 253,
    instancesMin: 3,
    instancesMax: 100,
  });

  #component;

  static fromSubmission(blob, context = {}) {
    const chain = requireChain(context.chain, 'FluxAppSpecV3.fromSubmission');
    assertLegacyWireBounds(blob);
    rejectUnknownKeys(blob, this.knownKeys);
    rejectDeprecatedKeys(blob, this.deprecatedKeys, TIERED_STILL_SIGNED);
    validateCommonFields(blob, 3);
    validateOwnerIdentity(blob.owner);
    validateFlatFields(blob);
    validateInstances(blob.instances);
    const instance = new FluxAppSpecV3({
      version: blob.version,
      name: blob.name,
      description: blob.description || '',
      owner: blob.owner,
      _repotag: blob.repotag,
      _ports: blob.ports || [],
      _domains: blob.domains || [],
      _enviromentParameters: blob.enviromentParameters || [],
      _commands: blob.commands || [],
      _containerPorts: blob.containerPorts || [],
      _containerData: blob.containerData || '',
      _cpu: blob.cpu,
      _ram: blob.ram,
      _hdd: blob.hdd,
      _tiered: blob.tiered || false,
      _cpubasic: blob.cpubasic,
      _cpusuper: blob.cpusuper,
      _cpubamf: blob.cpubamf,
      _rambasic: blob.rambasic,
      _ramsuper: blob.ramsuper,
      _rambamf: blob.rambamf,
      _hddbasic: blob.hddbasic,
      _hddsuper: blob.hddsuper,
      _hddbamf: blob.hddbamf,
      instances: blob.instances,
    }, blob, chain);
    assertRestrictionsValid(instance, context.height);
    assertSemanticValid(instance, context);
    return instance;
  }

  static deserialize(doc, context = {}) {
    const chain = requireChain(context.chain, 'FluxAppSpecV3.deserialize');
    assertLegacyWireBounds(doc);
    validateCommonFields(doc, 3);
    validateFlatFields(doc);
    validateInstances(doc.instances);
    const instance = new FluxAppSpecV3({
      version: doc.version,
      name: doc.name,
      description: doc.description || '',
      owner: doc.owner,
      _repotag: doc.repotag,
      _ports: doc.ports || [],
      _domains: doc.domains || [],
      _enviromentParameters: doc.enviromentParameters || [],
      _commands: doc.commands || [],
      _containerPorts: doc.containerPorts || [],
      _containerData: doc.containerData || '',
      _cpu: doc.cpu,
      _ram: doc.ram,
      _hdd: doc.hdd,
      _tiered: doc.tiered || false,
      _cpubasic: doc.cpubasic,
      _cpusuper: doc.cpusuper,
      _cpubamf: doc.cpubamf,
      _rambasic: doc.rambasic,
      _ramsuper: doc.ramsuper,
      _rambamf: doc.rambamf,
      _hddbasic: doc.hddbasic,
      _hddsuper: doc.hddsuper,
      _hddbamf: doc.hddbamf,
      instances: doc.instances,
      _hash: doc.hash,
      _height: doc.height,
    }, doc, chain);
    assertRestrictionsValid(instance, doc.height ?? context.height);
    assertCapacityValid(instance);
    return instance;
  }

  constructor(fields, doc, chain) {
    super(fields, chain);
    this.#component = AppComponentFlat.fromFlatSpec(fields.name, 3, doc);
  }

  get components() { return { [this.name]: this.#component }; }
  getComponent(name) { return name === this.name ? this.#component : undefined; }

  get ttl() { return undefined; }
  get expire() { return undefined; }

  /**
   * A v3 spec has no term to shorten, so it cannot express a cancellation.
   * @returns {never}
   */
  cancellation() { throw cannotCancel(this); }

  get contacts() { return []; }
  get placement() { return Placement.none(); }
  get nodes() { return undefined; }
  get enterprise() { return undefined; }
  get network() { return undefined; }
  get marketplace() { return undefined; }

  // ── Serialization ───────────────────────────────────────────────────

  serialize() {
    const doc = {
      version: this.version,
      name: this.name,
      description: this.description,
      owner: this.owner,
      repotag: this._field('_repotag'),
      ports: this._field('_ports'),
      domains: this._field('_domains'),
      enviromentParameters: this._field('_enviromentParameters'),
      commands: this._field('_commands'),
      containerPorts: this._field('_containerPorts'),
      containerData: this._field('_containerData'),
      cpu: this._field('_cpu'),
      ram: this._field('_ram'),
      hdd: this._field('_hdd'),
      tiered: this._field('_tiered'),
    };

    if (this._field('_tiered')) {
      doc.cpubasic = this._field('_cpubasic');
      doc.cpusuper = this._field('_cpusuper');
      doc.cpubamf = this._field('_cpubamf');
      doc.rambasic = this._field('_rambasic');
      doc.ramsuper = this._field('_ramsuper');
      doc.rambamf = this._field('_rambamf');
      doc.hddbasic = this._field('_hddbasic');
      doc.hddsuper = this._field('_hddsuper');
      doc.hddbamf = this._field('_hddbamf');
    }

    doc.instances = this.instances;
    return doc;
  }

  toCanonical() { return this.serialize(); }

  allSerializations() {
    return [
      this.serialize(),
      this.#buildWithRepotagBeforeOwner(),
    ];
  }

  #buildWithRepotagBeforeOwner() {
    const doc = {
      version: this.version,
      name: this.name,
      description: this.description,
      repotag: this._field('_repotag'),
      owner: this.owner,
      ports: this._field('_ports'),
      domains: this._field('_domains'),
      enviromentParameters: this._field('_enviromentParameters'),
      commands: this._field('_commands'),
      containerPorts: this._field('_containerPorts'),
      containerData: this._field('_containerData'),
      cpu: this._field('_cpu'),
      ram: this._field('_ram'),
      hdd: this._field('_hdd'),
      tiered: this._field('_tiered'),
    };

    if (this._field('_tiered')) {
      doc.cpubasic = this._field('_cpubasic');
      doc.cpusuper = this._field('_cpusuper');
      doc.cpubamf = this._field('_cpubamf');
      doc.rambasic = this._field('_rambasic');
      doc.ramsuper = this._field('_ramsuper');
      doc.rambamf = this._field('_rambamf');
      doc.hddbasic = this._field('_hddbasic');
      doc.hddsuper = this._field('_hddsuper');
      doc.hddbamf = this._field('_hddbamf');
    }

    doc.instances = this.instances;
    return doc;
  }

  /**
   * Every restriction the network holds a v3 spec to, at `height`: the name
   * and description, each host port against the range in force and the
   * platform's reserved ports, the container ports, one container port and
   * one domain per host port, the instance count, and the container's own
   * bounds.
   *
   * @param {number} height - a finite chain height
   * @returns {Array<object>} error entries
   */
  validateRestrictions(height) {
    const { limits } = FluxAppSpecV3;
    const errors = [];
    const push = (entry) => { if (entry) errors.push(entry); };
    const list = (value) => (Array.isArray(value) ? value : []);
    push(lengthEntry(['name'], this.name, { max: limits.nameMaxLength }));
    push(patternEntry(['name'], this.name, limits.namePattern, 'letters and digits'));
    push(reservedNameEntry(['name'], this.name, {
      prefixes: limits.reservedNamePrefixes, names: limits.reservedNames,
    }));
    push(lengthEntry(['description'], this.description, { max: limits.descriptionMaxLength, echo: false }));
    const range = hostPortRangeAt(this.chain, height);
    const ports = list(this._field('_ports'));
    const containerPorts = list(this._field('_containerPorts'));
    const domains = list(this._field('_domains'));
    ports.forEach((raw, i) => {
      const port = asPort(raw);
      push(rangeEntry(['ports', i], port, { ...range, meta: { height } })
        || bannedPortEntry(['ports', i], port, isBannedHostPort));
    });
    containerPorts.forEach((raw, i) => push(rangeEntry(['containerPorts', i], asPort(raw), {
      min: limits.containerPortMin, max: limits.containerPortMax,
    })));
    push(countEntry(['ports'], ports, { max: limits.portsMaxCount }));
    push(pairedCountEntry(['containerPorts'], containerPorts, ['ports'], ports));
    push(pairedCountEntry(['domains'], domains, ['ports'], ports));
    domains.forEach((domain, i) => push(lengthEntry(['domains', i], domain, { max: limits.domainMaxLength })));
    push(rangeEntry(['instances'], this.instances, { min: limits.instancesMin, max: limits.instancesMax }));
    errors.push(...this.#component.validateRestrictions());
    return errors;
  }

  /** A flat document's fields are held to their bounds on every message, as the network holds them, not only their totals. */
  validateCapacity() {
    return validateFlatResources(this.components);
  }

  validateSemantics() {
    return [
      ...validateFlatResources(this.components),
      ...validateMountLayout(this.components, flatComponentPath),
    ];
  }
}

FluxAppSpecBase.registerVersion(FluxAppSpecV3);
FluxAppSpecBase.registerUpgrade(FluxAppSpecV3.specVersion, upgradeToV9);
FluxAppSpecBase.registerMessage(FluxAppSpecV3.specVersion, LEGACY_MESSAGE);
