import { LegacyHttpRoute, AppComponentBase, ComponentPersistentStorage, CODES } from '@runonflux/flux-spec';
import { legacyPorts } from './legacyPorts.js';
import { LegacyComponentPersistentStorage } from './LegacyComponentPersistentStorage.js';
import { customDomainsFromLegacy } from '../conversion/domains.js';
import {
  lengthEntry, countEntry, pairedCountEntry, rangeEntry, patternEntry, reservedNameEntry, bannedPortEntry, asPort,
} from '../validation/documentValidator.js';
import { hostPortRangeAt, isBannedHostPort } from '../legacy/consensusFacts.js';

/** @typedef {import('@runonflux/flux-spec').Port} Port */

/**
 * v7 compose component.
 *
 * Serialization order (exact specificationFormatter insertion order):
 *   name, description, repotag, ports, domains, environmentParameters,
 *   commands, containerPorts, containerData, cpu, ram, hdd, tiered,
 *   [cpubasic, cpusuper, cpubamf, rambasic, ramsuper, rambamf,
 *    hddbasic, hddsuper, hddbamf — only if tiered],
 *   repoauth, secrets
 *
 * v7 added: repoauth, secrets
 * v7 has: tiered (with conditional sub-fields)
 *
 * Signature quirk: before timestamp 1750273721000, the order was
 * secrets then repoauth. After, it's repoauth then secrets.
 * Both orderings need to be tried during verification.
 */
export class AppComponentV7 extends AppComponentBase {
  /** The bounds the network holds a v7 component to. */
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
    secretsMaxLength: 15000,
    repoauthMaxLength: 15000,
  });

  /**
   * @param {Object} blob - Raw compose element from DB
   * @param {{ composeNames: string[] }} [context]
   */
  static deserialize(blob, context) {
    return new AppComponentV7({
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
      _repoauth: blob.repoauth || '',
      _secrets: blob.secrets || '',
      _composeContext: context || null,

      name: blob.name,
      description: blob.description || '',
      image: blob.repotag,
      imageAuth: blob.repoauth || '',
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

  // v7 specs don't declare swap; the FluxOS platform allocates 2GB per
  // container unconditionally. The getter reflects the runtime allocation,
  // not the (absent) spec field — this keeps reservableHostDiskGb() honest
  // for resource accounting.
  get swapGb() { return 2; }
  get rootFsGb() { return 10; }
  get init() { return true; }
  get autoUpdate() { return true; }
  get restartPolicy() { return 'always'; }
  get dependsOn() { return null; }

  // Keyed by HOST port: a container port can receive many host ports, but a
  // host port binds once, so it is what identifies a binding.
  /** @returns {Object<string, Port>} each host port on both protocols, frozen */
  get ports() {
    return legacyPorts(this._field('_ports') || [], this._field('_containerPorts') || []);
  }

  get loadBalancing() {
    const raw = this._field('_ports') || [];
    const cPorts = this._field('_containerPorts') || [];
    const domains = this._field('_domains') || [];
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
  routesEveryPort() {
    return true;
  }

  get env() {
    const raw = this._field('_environmentParameters') || [];
    const result = {};
    for (const entry of raw) {
      const idx = entry.indexOf('=');
      if (idx > 0) {
        result[entry.substring(0, idx)] = entry.substring(idx + 1);
      }
    }
    return result;
  }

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
   * Every restriction the network holds a v7 component to, at `height`.
   * Paths are relative to the component; the owning spec prefixes them with
   * the component's place in `compose`. The host port range is the one in
   * force at `height`; container ports are bounded by `validateCompose`
   * before this runs.
   *
   * The secrets and the registry credential are encrypted to the app's
   * selected nodes, which only the spec knows: with none selected the
   * component may carry neither, with some it is bounded on each.
   *
   * @param {number} height - a finite chain height
   * @param {{nodesSelected: boolean, chain: import('@runonflux/flux-spec').Chain}} facts - what the owning spec knows, and the chain the height is on
   * @returns {Array<object>} error entries
   */
  validateRestrictions(height, { nodesSelected = false, chain } = {}) {
    const { limits } = this.constructor;
    const errors = [];
    const push = (entry) => { if (entry) errors.push(entry); };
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

    for (const field of ['secrets', 'repoauth']) {
      const value = this._field(`_${field}`) || '';
      if (nodesSelected) {
        push(lengthEntry([field], value, { max: limits[`${field}MaxLength`], echo: false }));
      } else if (value.length > 0) {
        push({
          path: [field],
          code: CODES.UNSUPPORTED_COMBINATION,
          message: `Invalid ${field}: only an app that selects nodes may carry ${field}`,
          meta: { requires: 'nodes' },
        });
      }
    }
    return errors;
  }

  // ── Serialization ─────────────────────────────────────────────────

  /** Tail fields that differ between orderings. */
  static componentFieldOrderings = [
    ['repoauth', 'secrets'],   // current formatter order
    ['secrets', 'repoauth'],   // pre-1750273721000 order
  ];

  /**
   * Serialize to plain object using the given tail field order.
   * @param {string[]} tailFields - ordering of repoauth/secrets
   * @returns {Object}
   */
  toOrdered(tailFields) {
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

    for (const field of tailFields) {
      obj[field] = this._field(`_${field}`);
    }

    return obj;
  }

  toCanonical() {
    return this.toOrdered(AppComponentV7.componentFieldOrderings[0]);
  }
}
