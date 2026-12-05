import { FluxAppSpecBase, Placement, requireChain } from '@runonflux/flux-spec';
import { AppComponentFlatV1 } from '../component/AppComponentFlatV1.js';
import { assertLegacyWireBounds, validateOwnerIdentity, rejectUnknownKeys, rejectDeprecatedKeys, assertSemanticValid, assertCapacityValid, assertRestrictionsValid, lengthEntry, rangeEntry, patternEntry, reservedNameEntry, bannedPortEntry, asPort, DEPRECATED_TIERED_KEYS, TIERED_STILL_SIGNED } from '../validation/documentValidator.js';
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
/** @import { FlatContainerV1Fields } from '../component/types.js' */
/** @import { SpecDocumentV1 } from './types.js' */
/** @import { FluxAppSpecV1Fields } from './types.js' */

/**
 * v1 app spec. Flat single-container, singular port/containerPort.
 *
 * Serialization order (current — owner before repotag):
 *   version, name, description, owner, repotag, port,
 *   enviromentParameters, commands, containerPort, containerData,
 *   cpu, ram, hdd, tiered, [tiered sub-fields]
 *
 * Legacy signature fallback order (repotag before owner):
 *   version, name, description, repotag, owner, ...rest same
 *
 * Note: "enviromentParameters" typo is intentional (v1-v3).
 * Note: v1 has singular `port` and `containerPort` (integers, not arrays).
 * @extends {FluxAppSpecBase<Chain, FluxAppSpecV1Fields>}
 */
export class FluxAppSpecV1 extends FluxAppSpecBase {

  /**
   * Flat per-app pricing. v1 has no node pinning, no static IP and no
   * instance count, so there is nothing for a scope fee, a static IP fee or an
   * instance multiple to apply to.
   * @override
   */
  // eslint-disable-next-line class-methods-use-this
  get pricesFlatPerApp() {
    return true;
  }
  /** @override */
  static get specVersion() { return 1; }
  /** @override */
  static get submissionSchema() { return null; }
  /** @override */
  static get canonicalSchema() { return null; }

  /** @type {Set<string>} */
  static knownKeys = new Set([
    'version', 'name', 'description', 'owner',
    'repotag', 'port', 'enviromentParameters', 'commands', 'containerPort', 'containerData',
    'cpu', 'ram', 'hdd',
    'tiered',
    'cpubasic', 'cpusuper', 'cpubamf',
    'rambasic', 'ramsuper', 'rambamf',
    'hddbasic', 'hddsuper', 'hddbamf',
  ]);

  /** @type {Set<string>} */
  static deprecatedKeys = DEPRECATED_TIERED_KEYS;

  /**
   * The bounds the network holds a v1 spec to. Its container's own are on AppComponentFlat.
   * @type {Readonly<{nameMaxLength: number, namePattern: RegExp, reservedNamePrefixes: readonly string[],
   *   reservedNames: readonly string[], descriptionMaxLength: number, containerPortMin: number, containerPortMax: number}>}
   */
  static limits = Object.freeze({
    nameMaxLength: 32,
    namePattern: /^[a-zA-Z0-9]+$/,
    reservedNamePrefixes: Object.freeze(['zel', 'flux']),
    reservedNames: Object.freeze(['watchtower']),
    descriptionMaxLength: 256,
    containerPortMin: 1,
    containerPortMax: 65535,
  });

  /** @type {AppComponentFlatV1} */
  #component;

  /**
   * @template {FluxAppSpecBase} T
   * @this {{new (fields: FluxAppSpecV1Fields, doc: FlatContainerV1Fields & {name: string}, chain: Chain): T & FluxAppSpecV1} & Omit<typeof FluxAppSpecV1, 'prototype'>}
   * @param {SpecBlob} blob - the document as its owner wrote it
   * @param {ValidationContext} [context] - `chain` is required
   * @returns {T}
   * @throws {ValidationError}
   * @override
   */
  static fromSubmission(blob, context = {}) {
    const chain = requireChain(context.chain, 'FluxAppSpecV1.fromSubmission');
    assertLegacyWireBounds(blob);
    rejectUnknownKeys(blob, this.knownKeys);
    rejectDeprecatedKeys(blob, this.deprecatedKeys, TIERED_STILL_SIGNED);
    parseFlatDocument(blob, 1);
    validateOwnerIdentity(blob.owner);
    const instance = new this({
      version: blob.version,
      name: blob.name,
      description: blob.description || '',
      owner: blob.owner,
      _repotag: blob.repotag,
      _port: blob.port,
      _enviromentParameters: blob.enviromentParameters || [],
      _commands: blob.commands || [],
      _containerPort: blob.containerPort,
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
   * @returns {FluxAppSpecV1}
   * @throws {ValidationError}
   */
  static deserialize(doc, context = {}) {
    const chain = requireChain(context.chain, 'FluxAppSpecV1.deserialize');
    assertLegacyWireBounds(doc);
    parseFlatDocument(doc, 1);
    const instance = new FluxAppSpecV1({
      version: doc.version,
      name: doc.name,
      description: doc.description || '',
      owner: doc.owner,
      _repotag: doc.repotag,
      _port: doc.port,
      _enviromentParameters: doc.enviromentParameters || [],
      _commands: doc.commands || [],
      _containerPort: doc.containerPort,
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
      instances: 3, // v1 has no instances field — default 3
      _hash: doc.hash,
      _height: doc.height,
    }, doc, chain);
    assertRestrictionsValid(instance, doc.height ?? context.height);
    assertCapacityValid(instance);
    return instance;
  }

  /**
   * @param {FluxAppSpecV1Fields} fields - the spec's fields, validated
   * @param {FlatContainerV1Fields & {name: string}} doc - the document its container is read from
   * @param {Chain} chain - the chain the spec was checked against
   */
  constructor(fields, doc, chain) {
    super(fields, chain);
    this.#component = AppComponentFlatV1.fromFlatSpec(doc.name, doc);
  }

  /**
   * @returns {Record<string, AppComponentFlatV1>} the one container, under the spec's name
   * @override
   */
  get components() { return { [this.name]: this.#component }; }

  /**
   * @returns {1}
   * @override
   */
  get version() { return this._field('version'); }
  /**
   * @param {string} name
   * @returns {AppComponentFlatV1|undefined}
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
   * A v1 spec has no term to shorten, so it cannot express a cancellation.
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
   * @returns {SpecDocumentV1}
   * @override
   */
  serialize() {
    /** @type {SpecDocumentV1} */
    const doc = {
      version: this.version,
      name: this.name,
      description: this.description,
      owner: this.owner,
      repotag: this._field('_repotag'),
      port: this._field('_port'),
      enviromentParameters: this._field('_enviromentParameters'),
      commands: this._field('_commands'),
      containerPort: this._field('_containerPort'),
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
   * @returns {SpecDocumentV1}
   * @override
   */
  toCanonical() { return this.serialize(); }

  /**
   * All possible serializations — current (owner before repotag) and
   * legacy (repotag before owner). Used by signature verification.
   * @returns {SpecDocumentV1[]}
   */
  allSerializations() {
    return [
      this.serialize(),
      this.#buildWithRepotagBeforeOwner(),
    ];
  }

  /** @returns {SpecDocumentV1} */
  #buildWithRepotagBeforeOwner() {
    /** @type {SpecDocumentV1} */
    const doc = {
      version: this.version,
      name: this.name,
      description: this.description,
      repotag: this._field('_repotag'),
      owner: this.owner,
      port: this._field('_port'),
      enviromentParameters: this._field('_enviromentParameters'),
      commands: this._field('_commands'),
      containerPort: this._field('_containerPort'),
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
   * Every restriction the network holds a v1 spec to, at `height`: the name
   * and description, the single host port against the range in force and the
   * platform's reserved ports, the container port, and the container's own
   * bounds.
   *
   * @param {number} height - a finite chain height
   * @returns {ErrorEntryInput[]}
   */
  validateRestrictions(height) {
    const { limits } = FluxAppSpecV1;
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
    const range = hostPortRangeAt(this.chain, height);
    const port = asPort(this._field('_port'));
    push(rangeEntry(['port'], port, { ...range, meta: { height } })
      || bannedPortEntry(['port'], port, isBannedHostPort));
    push(rangeEntry(['containerPort'], asPort(this._field('_containerPort')), {
      min: limits.containerPortMin, max: limits.containerPortMax,
    }));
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
FluxAppSpecBase.registerVersion(FluxAppSpecV1);
FluxAppSpecBase.registerMessage(FluxAppSpecV1.specVersion, LEGACY_MESSAGE);
