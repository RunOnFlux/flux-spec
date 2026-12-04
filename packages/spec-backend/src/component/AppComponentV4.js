import { LegacyHttpRoute, AppComponentBase, ComponentPersistentStorage } from '@runonflux/flux-spec';
import { legacyPorts, listedPortPairs } from './legacyPorts.js';
import { LegacyComponentPersistentStorage } from './LegacyComponentPersistentStorage.js';
import { customDomainsFromLegacy } from '../conversion/domains.js';
import {
  lengthEntry, countEntry, pairedCountEntry, rangeEntry, patternEntry, reservedNameEntry, bannedPortEntry, asPort,
} from '../validation/documentValidator.js';
import { hostPortRangeAt, isBannedHostPort } from '../legacy/consensusFacts.js';

/** @import { Port } from '@runonflux/flux-spec' */
/** @import { Chain } from '@runonflux/flux-spec' */
/** @import { ErrorEntryInput } from '@runonflux/flux-spec' */
/** @import { ComposeComponentV4 } from './types.js' */
/** @import { ComposeComponentV4Stored } from './types.js' */
/** @import { ComposeContext } from './types.js' */
/** @import { LegacyPortPair } from './types.js' */
/** @import { AppComponentV4Fields } from './types.js' */

/**
 * v4-v6 compose component. Same field set across all three versions.
 *
 * Serialization order (exact specificationFormatter insertion order):
 *   name, description, repotag, ports, domains, environmentParameters,
 *   commands, containerPorts, containerData, cpu, ram, hdd, tiered,
 *   [cpubasic, cpusuper, cpubamf, rambasic, ramsuper, rambamf,
 *    hddbasic, hddsuper, hddbamf — only if tiered]
 *
 * No repoauth, no secrets. Has tiered with conditional sub-fields.
 *
 * @extends {AppComponentBase<AppComponentV4Fields>}
 */
export class AppComponentV4 extends AppComponentBase {
  /**
   * The bounds the network holds a v4-v6 component to.
   * @type {Readonly<import('./types.js').ComposeComponentLimits>}
   */
  static limits = Object.freeze({
    nameMaxLength: 32,
    namePattern: /^[a-zA-Z0-9]+$/,
    reservedNamePrefixes: Object.freeze(['zel', 'flux']),
    descriptionMaxLength: 256,
    portsMaxCount: 5,
    domainMaxLength: 253,
    repotagMaxLength: 200,
    containerDataMinLength: 2,
    containerDataMaxLength: 200,
    environmentMaxCount: 20,
    environmentEntryMaxLength: 400,
    commandsMaxCount: 20,
    commandEntryMaxLength: 400,
  });

  /**
   * @template {AppComponentV4} T
   * @this {new (fields: AppComponentV4Fields) => T}
   * @param {ComposeComponentV4Stored} blob - Raw compose element from DB
   * @param {ComposeContext} [context]
   * @returns {T}
   */
  static deserialize(blob, context) {
    return new this({
      _name: blob.name,
      _description: blob.description || '',
      _repotag: blob.repotag,
      _ports: blob.ports || [],
      _domains: blob.domains || [],
      _environmentParameters: blob.environmentParameters || [],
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
      _composeContext: context || null,

      name: blob.name,
      description: blob.description || '',
      image: blob.repotag,
      imageAuth: '',
      cpu: blob.cpu,
      memory: blob.ram,
      cmd: blob.commands || [],
      entrypoint: [],
      shutdown: null,
      preStop: null,
      livenessProbe: null,
    });
  }

  // ── Base interface getters (normalized) ─────────────────────────────

  // v4-v6 specs don't declare swap; the FluxOS platform allocates 2GB per
  // container unconditionally. The getter reflects the runtime allocation,
  // not the (absent) spec field — this keeps reservableHostDiskGb() honest
  // for resource accounting.
  /** @override */
  get swapGb() { return 2; }
  /** @override */
  get rootFsGb() { return 10; }
  /** @override */
  get init() { return true; }
  /** @override */
  get autoUpdate() { return true; }
  /**
   * @returns {'always'|'onFailure'|'never'}
   * @override
   */
  get restartPolicy() { return 'always'; }
  /**
   * @returns {null}
   * @override
   */
  get dependsOn() { return null; }
  /**
   * @returns {null}
   * @override
   */
  get shutdown() { return this._field('shutdown'); }
  /**
   * @returns {null}
   * @override
   */
  get preStop() { return this._field('preStop'); }
  /**
   * @returns {null}
   * @override
   */
  get livenessProbe() { return this._field('livenessProbe'); }

  // Keyed by HOST port: a container port can receive many host ports, but a
  // host port binds once, so it is what identifies a binding.
  /**
   * @returns {Readonly<Record<string, Port>>} each host port on both protocols, frozen
   * @override
   */
  get ports() {
    return legacyPorts(this._field('_ports') || [], this._field('_containerPorts') || []);
  }

  /** @returns {LegacyPortPair[]} */
  portPairs() {
    return listedPortPairs(this._field('_ports') || [], this._field('_containerPorts') || [], this._field('_domains') || []);
  }

  /**
   * @returns {Readonly<Record<string, LegacyHttpRoute>>} one route per host port, keyed as `ports`
   * @override
   */
  get loadBalancing() {
    const raw = this._field('_ports') || [];
    const cPorts = this._field('_containerPorts') || [];
    const domains = this._field('_domains') || [];
    /** @type {Record<string, LegacyHttpRoute>} */
    const result = {};
    for (let i = 0; i < raw.length; i++) {
      const hp = Number(raw[i]);
      const domain = domains[i];
      // Every legacy port is routed to its platform FQDN; a non-empty domain adds
      // the owner's custom domain on top. v9 owners opt in per port instead.
      // Keyed to match `ports`, which v9 requires of a loadBalancing entry.
      result[`tcp_${hp}`] = new LegacyHttpRoute({
        provider: 'haproxy',
        mode: 'http',
        customDomains: customDomainsFromLegacy(domain),
        managedCertificates: true,
      });
    }
    return result;
  }

  // Legacy specs have no per-port opt-in: an entry is synthesized for every declared
  // port, so its presence says nothing about whether the owner wanted it published.
  /**
   * @returns {boolean}
   * @override
   */
  routesEveryPort() {
    return true;
  }

  /** @returns {string[]} the environment entries as stated, each `KEY=value` */
  environmentEntries() {
    return this._field('_environmentParameters') || [];
  }

  /**
   * @returns {Readonly<Record<string, string>>}
   * @override
   */
  get env() {
    const raw = this._field('_environmentParameters') || [];
    /** @type {Array<[string, string]>} */
    const entries = [];
    for (const entry of raw) {
      const idx = entry.indexOf('=');
      if (idx > 0) {
        entries.push([entry.substring(0, idx), entry.substring(idx + 1)]);
      }
    }
    return Object.fromEntries(entries);
  }

  /**
   * @returns {ComponentPersistentStorage}
   * @override
   */
  get persistentStorage() {
    const ctx = this._field('_composeContext');
    const containerData = this._field('_containerData') || '';
    const hdd = this._field('_hdd');

    if (ctx) {
      return new LegacyComponentPersistentStorage({
        containerData,
        hdd,
        composeNames: ctx.composeNames,
        index: ctx.composeNames.indexOf(this._field('_name')),
      });
    }

    // No compose context — empty storage view, same interface
    return new ComponentPersistentStorage({
      sizeGb: hdd,
      mounts: {},
      crossComponentMounts: {},
      sync: null,
    });
  }

  /**
   * Every restriction the network holds a v4-v6 component to, at `height`.
   * Paths are relative to the component; the owning spec prefixes them with
   * the component's place in `compose`. The host port range is the one in
   * force at `height`; container ports are bounded by `validateCompose`
   * before this runs.
   *
   * @param {number} height - a finite chain height
   * @param {{chain?: Chain|null}} [facts] - the chain the height is on, which the
   *   port range is read from and without which it is refused
   * @returns {ErrorEntryInput[]} error entries
   */
  validateRestrictions(height, { chain } = {}) {
    const { limits } = /** @type {typeof AppComponentV4} */ (this.constructor);
    /** @type {ErrorEntryInput[]} */
    const errors = [];
    /** @param {ErrorEntryInput|null} entry */
    const push = (entry) => { if (entry) errors.push(entry); };
    /**
     * @param {unknown} value
     * @returns {unknown[]}
     */
    const list = (value) => (Array.isArray(value) ? value : []);
    const name = this._field('_name');
    const ports = list(this._field('_ports'));
    const containerPorts = list(this._field('_containerPorts'));
    const domains = list(this._field('_domains'));
    const env = list(this._field('_environmentParameters'));
    const commands = list(this._field('_commands'));

    push(lengthEntry(['name'], name, { max: limits.nameMaxLength }));
    push(patternEntry(['name'], name, limits.namePattern, 'letters and digits'));
    push(reservedNameEntry(['name'], name, { prefixes: limits.reservedNamePrefixes }));
    push(lengthEntry(['description'], this._field('_description'), {
      max: limits.descriptionMaxLength, echo: false,
    }));

    const range = hostPortRangeAt(chain, height);
    ports.forEach((raw, i) => {
      const port = asPort(raw);
      push(rangeEntry(['ports', i], port, { ...range, meta: { height } })
        || bannedPortEntry(['ports', i], port, isBannedHostPort));
    });
    push(countEntry(['ports'], ports, { max: limits.portsMaxCount }));
    push(pairedCountEntry(['containerPorts'], containerPorts, ['ports'], ports));
    push(pairedCountEntry(['domains'], domains, ['ports'], ports));
    domains.forEach((domain, i) => push(lengthEntry(['domains', i], domain, { max: limits.domainMaxLength })));

    push(lengthEntry(['repotag'], this._field('_repotag'), { max: limits.repotagMaxLength }));
    push(lengthEntry(['containerData'], this._field('_containerData'), {
      min: limits.containerDataMinLength, max: limits.containerDataMaxLength,
    }));
    push(countEntry(['environmentParameters'], env, { max: limits.environmentMaxCount }));
    env.forEach((entry, i) => push(lengthEntry(['environmentParameters', i], entry, {
      max: limits.environmentEntryMaxLength, echo: false,
    })));
    push(countEntry(['commands'], commands, { max: limits.commandsMaxCount }));
    commands.forEach((entry, i) => push(lengthEntry(['commands', i], entry, {
      max: limits.commandEntryMaxLength, echo: false,
    })));
    return errors;
  }

  // ── Serialization ───────────────────────────────────────────────────

  /** @returns {ComposeComponentV4} the stored form, in the formatter's field order */
  toCanonical() {
    /** @type {ComposeComponentV4} */
    const obj = {
      name: this._field('_name'),
      description: this._field('_description'),
      repotag: this._field('_repotag'),
      ports: this._field('_ports'),
      domains: this._field('_domains'),
      environmentParameters: this._field('_environmentParameters'),
      commands: this._field('_commands'),
      containerPorts: this._field('_containerPorts'),
      containerData: this._field('_containerData'),
      cpu: this._field('_cpu'),
      ram: this._field('_ram'),
      hdd: this._field('_hdd'),
      tiered: this._field('_tiered'),
    };

    if (this._field('_tiered')) {
      obj.cpubasic = this._field('_cpubasic');
      obj.cpusuper = this._field('_cpusuper');
      obj.cpubamf = this._field('_cpubamf');
      obj.rambasic = this._field('_rambasic');
      obj.ramsuper = this._field('_ramsuper');
      obj.rambamf = this._field('_rambamf');
      obj.hddbasic = this._field('_hddbasic');
      obj.hddsuper = this._field('_hddsuper');
      obj.hddbamf = this._field('_hddbamf');
    }

    return obj;
  }
}
