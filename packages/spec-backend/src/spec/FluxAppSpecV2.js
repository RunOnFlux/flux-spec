import { FluxAppSpecBase, Placement, requireChain } from '@runonflux/flux-spec';
import { AppComponentFlatV2 } from '../component/AppComponentFlatV2.js';
import { assertLegacyWireBounds, validateOwnerIdentity, rejectUnknownKeys, rejectDeprecatedKeys, assertSemanticValid, assertCapacityValid, assertRestrictionsValid, lengthEntry, countEntry, pairedCountEntry, rangeEntry, patternEntry, reservedNameEntry, bannedPortEntry, asPort, DEPRECATED_TIERED_KEYS, TIERED_STILL_SIGNED } from '../validation/documentValidator.js';
import { parseFlatDocument } from '../validation/legacyDocument.js';
import { hostPortRangeAt, isBannedHostPort } from '../legacy/consensusFacts.js';
import { validateFlatResources, flatComponentPath } from '../legacy/resourceValidation.js';
import { validateMountLayout } from '../legacy/mountValidation.js';
import { cannotCancel } from '../legacy/cancellation.js';
import { upgradeToV9 } from '../conversion/upgradeToV9.js';
import { LEGACY_MESSAGE } from '../event/AppEventLegacy.js';

/** @import { SpecBlob } from '@runonflux/flux-spec' */
/** @import { ValidationContext } from '@runonflux/flux-spec' */
/** @import { ErrorEntryInput } from '@runonflux/flux-spec' */
/** @import { Chain } from '@runonflux/flux-spec' */
/** @import { LegacyReadContext } from './types.js' */
/** @import { FlatContainerV2Fields } from '../component/types.js' */
/** @import { SpecDocumentV2 } from './types.js' */
/** @import { FluxAppSpecV2Fields } from './types.js' */

/**
 * v2 app spec. Flat single-container, no instances.
 *
 * Serialization order (current — owner before repotag):
 *   version, name, description, owner, repotag, ports, domains,
 *   enviromentParameters, commands, containerPorts, containerData,
 *   cpu, ram, hdd, tiered, [tiered sub-fields]
 *
 * Legacy signature fallback order (repotag before owner):
 *   version, name, description, repotag, owner, ...rest same
 *
 * Note: "enviromentParameters" typo is intentional (v1-v3).
 * Note: ports/containerPorts are STRING arrays in the DB.
 * @extends {FluxAppSpecBase<Chain, FluxAppSpecV2Fields>}
 */
export class FluxAppSpecV2 extends FluxAppSpecBase {

  /**
   * Flat per-app pricing. v2 has no node pinning, no static IP and no
   * instance count, so there is nothing for a scope fee, a static IP fee or an
   * instance multiple to apply to.
   * @override
   */
  // eslint-disable-next-line class-methods-use-this
  get pricesFlatPerApp() {
    return true;
  }
  /** @override */
  static get specVersion() { return 2; }
  /** @override */
  static get submissionSchema() { return null; }
  /** @override */
  static get canonicalSchema() { return null; }

  /** @type {Set<string>} */
  static knownKeys = new Set([
    'version', 'name', 'description', 'owner',
    'repotag', 'ports', 'domains', 'enviromentParameters', 'commands',
    'containerPorts', 'containerData',
    'cpu', 'ram', 'hdd',
    'tiered',
    'cpubasic', 'cpusuper', 'cpubamf',
    'rambasic', 'ramsuper', 'rambamf',
    'hddbasic', 'hddsuper', 'hddbamf',
  ]);

  /** @type {Set<string>} */
  static deprecatedKeys = DEPRECATED_TIERED_KEYS;

  /**
   * The bounds the network holds a v2 spec to. Its container's own are on AppComponentFlat.
   * @type {Readonly<{nameMaxLength: number, namePattern: RegExp, reservedNamePrefixes: readonly string[],
   *   reservedNames: readonly string[], descriptionMaxLength: number, portsMaxCount: number,
   *   containerPortMin: number, containerPortMax: number, domainMaxLength: number}>}
   */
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
  });

  /** @type {AppComponentFlatV2} */
  #component;

  /**
   * @template {FluxAppSpecBase} T
   * @this {{new (fields: FluxAppSpecV2Fields, doc: FlatContainerV2Fields & {name: string}, chain: Chain): T & FluxAppSpecV2} & Omit<typeof FluxAppSpecV2, 'prototype'>}
   * @param {SpecBlob} blob - the document as its owner wrote it
   * @param {ValidationContext} [context] - `chain` is required
   * @returns {T}
   * @throws {ValidationError}
   * @override
   */
  static fromSubmission(blob, context = {}) {
    const chain = requireChain(context.chain, 'FluxAppSpecV2.fromSubmission');
    assertLegacyWireBounds(blob);
    rejectUnknownKeys(blob, this.knownKeys);
    rejectDeprecatedKeys(blob, this.deprecatedKeys, TIERED_STILL_SIGNED);
    parseFlatDocument(blob, 2);
    validateOwnerIdentity(blob.owner);
    const instance = new this({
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
      instances: 3,
    }, blob, chain);
    assertRestrictionsValid(instance, context.height);
    return assertSemanticValid(instance, context);
  }

  /**
   * Construct from a stored or gossiped document, judged at its own height.
   * @param {SpecBlob} doc
   * @param {LegacyReadContext} [context] - `chain` is required
   * @returns {FluxAppSpecV2}
   * @throws {ValidationError}
   */
  static deserialize(doc, context = {}) {
    const chain = requireChain(context.chain, 'FluxAppSpecV2.deserialize');
    assertLegacyWireBounds(doc);
    parseFlatDocument(doc, 2);
    const instance = new FluxAppSpecV2({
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
      instances: 3, // v2 has no instances field — default 3
      _hash: doc.hash,
      _height: doc.height,
    }, doc, chain);
    assertRestrictionsValid(instance, doc.height ?? context.height);
    assertCapacityValid(instance);
    return instance;
  }

  /**
   * @param {FluxAppSpecV2Fields} fields - the spec's fields, validated
   * @param {FlatContainerV2Fields & {name: string}} doc - the document its container is read from
   * @param {Chain} chain - the chain the spec was checked against
   */
  constructor(fields, doc, chain) {
    super(fields, chain);
    this.#component = AppComponentFlatV2.fromFlatSpec(doc.name, doc);
  }

  /**
   * @returns {Record<string, AppComponentFlatV2>} the one container, under the spec's name
   * @override
   */
  get components() { return { [this.name]: this.#component }; }

  /**
   * @returns {2}
   * @override
   */
  get version() { return this._field('version'); }
  /**
   * @param {string} name
   * @returns {AppComponentFlatV2|undefined}
   * @override
   */
  getComponent(name) { return name === this.name ? this.#component : undefined; }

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
   * A v2 spec has no term to shorten, so it cannot express a cancellation.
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
   * @returns {SpecDocumentV2}
   * @override
   */
  serialize() {
    /** @type {SpecDocumentV2} */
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

    return doc;
  }

  /**
   * @returns {SpecDocumentV2}
   * @override
   */
  toCanonical() { return this.serialize(); }

  /** @returns {SpecDocumentV2[]} */
  allSerializations() {
    return [
      this.serialize(),
      this.#buildWithRepotagBeforeOwner(),
    ];
  }

  /** @returns {SpecDocumentV2} */
  #buildWithRepotagBeforeOwner() {
    /** @type {SpecDocumentV2} */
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

    return doc;
  }

  /**
   * Every restriction the network holds a v2 spec to, at `height`: the name
   * and description, each host port against the range in force and the
   * platform's reserved ports, the container ports, one container port and
   * one domain per host port, and the container's own bounds.
   *
   * @param {number} height - a finite chain height
   * @returns {ErrorEntryInput[]}
   */
  validateRestrictions(height) {
    const { limits } = FluxAppSpecV2;
    /** @type {ErrorEntryInput[]} */
    const errors = [];
    /** @param {?ErrorEntryInput} entry */
    const push = (entry) => { if (entry) errors.push(entry); };
    /**
     * @param {unknown} value
     * @returns {unknown[]}
     */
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
    errors.push(...this.#component.validateRestrictions());
    return errors;
  }

  /**
   * A flat document's fields are held to their bounds on every message, as the network holds them, not only their totals.
   * @returns {ErrorEntryInput[]}
   */
  validateCapacity() {
    return validateFlatResources(this.components);
  }

  /**
   * @returns {ErrorEntryInput[]}
   * @override
   */
  validateSemantics() {
    return [
      ...validateFlatResources(this.components),
      ...validateMountLayout(this.components, flatComponentPath),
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
FluxAppSpecBase.registerVersion(FluxAppSpecV2);
FluxAppSpecBase.registerMessage(FluxAppSpecV2.specVersion, LEGACY_MESSAGE);
