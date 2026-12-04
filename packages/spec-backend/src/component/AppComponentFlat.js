import { LegacyHttpRoute, AppComponentBase } from '@runonflux/flux-spec';
import { legacyPorts } from './legacyPorts.js';
import { LegacyComponentPersistentStorage } from './LegacyComponentPersistentStorage.js';
import { customDomainsFromLegacy } from '../conversion/domains.js';
import { CODES } from '@runonflux/flux-spec';
import { lengthEntry, countEntry, asPort } from '../validation/documentValidator.js';

/** @import { Port } from '@runonflux/flux-spec' */
/** @import { ErrorEntryInput } from '@runonflux/flux-spec' */
/** @import { ComponentPersistentStorage } from '@runonflux/flux-spec' */
/** @import { AppComponentFlatFields } from './types.js' */

/**
 * Synthetic component wrapper for v1-v3 flat specs.
 *
 * v1-v3 are single-container — there is no compose array. The flat spec
 * fields (repotag, cpu, ram, hdd, ports, etc.) ARE the component. This
 * class wraps them so the base interface `spec.components` always returns
 * an object keyed by name.
 *
 * The component name is the spec name (the only component).
 *
 * @extends {AppComponentBase<AppComponentFlatFields>}
 */
export class AppComponentFlat extends AppComponentBase {
  /**
   * The bounds the network holds a v1-v3 container to. The ports and domains
   * are the spec's own fields, shaped differently in each of the three
   * versions, so their bounds are on the spec classes.
   * @type {Readonly<import('./types.js').FlatContainerLimits>}
   */
  static limits = Object.freeze({
    repotagMaxLength: 200,
    containerDataMinLength: 2,
    containerDataMaxLength: 200,
    environmentMaxCount: 20,
    environmentEntryMaxLength: 400,
    commandsMaxCount: 20,
    commandEntryMaxLength: 400,
  });

  /**
   * @param {string} name - The app/component name
   * @param {1|2|3} version - Spec version
   * @param {import('./types.js').FlatContainerFields} fields - The raw flat spec fields
   * @returns {AppComponentFlat}
   */
  static fromFlatSpec(name, version, fields) {
    return new AppComponentFlat({
      _version: version,
      _name: name,
      _description: fields.description || '',
      _repotag: fields.repotag,
      _enviromentParameters: fields.enviromentParameters || [],
      _commands: fields.commands || [],
      _containerData: fields.containerData || '',
      _cpu: fields.cpu,
      _ram: fields.ram,
      _hdd: fields.hdd,
      _tiered: fields.tiered || false,
      _cpubasic: fields.cpubasic,
      _cpusuper: fields.cpusuper,
      _cpubamf: fields.cpubamf,
      _rambasic: fields.rambasic,
      _ramsuper: fields.ramsuper,
      _rambamf: fields.rambamf,
      _hddbasic: fields.hddbasic,
      _hddsuper: fields.hddsuper,
      _hddbamf: fields.hddbamf,

      // v1 has singular port/containerPort (integers)
      // v2-v3 have ports/containerPorts arrays (strings in DB!)
      _port: fields.port,
      _containerPort: fields.containerPort,
      _ports: fields.ports,
      _containerPorts: fields.containerPorts,
      _domains: fields.domains,

      // Base interface
      name,
      description: fields.description || '',
      image: fields.repotag,
      imageAuth: '',
      cpu: fields.cpu,
      memory: fields.ram,
      cmd: fields.commands || [],
      entrypoint: [],
      shutdown: null,
      preStop: null,
      livenessProbe: null,
    });
  }

  // ── Base interface getters (normalized) ─────────────────────────────

  // A flat component IS the app — legacy v1-v3 containers and data dirs
  // are named by the bare app name, never `name_appName`. A stated identity
  // replaces that name outright rather than qualifying it: there is no
  // component segment here to qualify, and the point of an identity is that
  // the name is not what the container is addressed by. A key has no segment
  // to name either: a flat component's key is the app's name.
  /**
   * @param {string} appName
   * @param {string|null} [replica]
   * @param {string|null} [identity]
   * @param {string|null} [key]
   * @returns {string}
   * @override
   */
  // eslint-disable-next-line no-unused-vars
  containerIdentifier(appName, replica = null, identity = null, key = null) {
    return identity ?? this.name;
  }

  // v1-v3 specs don't declare swap; the FluxOS platform allocates 2GB per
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
    if (this._field('_version') === 1) {
      const port = this._field('_port');
      const containerPort = this._field('_containerPort');
      return legacyPorts([port], [containerPort]);
    }
    return legacyPorts(this._field('_ports') || [], this._field('_containerPorts') || []);
  }

  /**
   * @returns {Readonly<Record<string, LegacyHttpRoute>>} one route per host port, keyed as `ports`
   * @override
   */
  get loadBalancing() {
    const version = this._field('_version');
    if (version === 1) return {}; // v1 has no domains
    const rawPorts = this._field('_ports') || [];
    const rawCPorts = this._field('_containerPorts') || [];
    const domains = this._field('_domains') || [];
    /** @type {Record<string, LegacyHttpRoute>} */
    const result = {};
    for (let i = 0; i < rawPorts.length; i++) {
      const hp = Number(rawPorts[i]);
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

  /**
   * @returns {Readonly<Record<string, string>>}
   * @override
   */
  get env() {
    const raw = this._field('_enviromentParameters') || [];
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
   * Every restriction the network holds a v1-v3 container to. Paths are the
   * document's own: a flat spec's container fields sit at its root.
   *
   * @returns {ErrorEntryInput[]} error entries
   */
  validateRestrictions() {
    const { limits } = AppComponentFlat;
    /** @type {ErrorEntryInput[]} */
    const errors = [];
    /** @param {ErrorEntryInput|null} entry */
    const push = (entry) => { if (entry) errors.push(entry); };
    /**
     * @param {unknown} value
     * @returns {unknown[]}
     */
    const list = (value) => (Array.isArray(value) ? value : []);
    const env = list(this._field('_enviromentParameters'));
    const commands = list(this._field('_commands'));

    push(lengthEntry(['repotag'], this._field('_repotag'), { max: limits.repotagMaxLength }));
    push(lengthEntry(['containerData'], this._field('_containerData'), {
      min: limits.containerDataMinLength, max: limits.containerDataMaxLength,
    }));
    push(countEntry(['enviromentParameters'], env, { max: limits.environmentMaxCount }));
    env.forEach((entry, i) => push(lengthEntry(['enviromentParameters', i], entry, {
      max: limits.environmentEntryMaxLength, echo: false,
    })));
    push(countEntry(['commands'], commands, { max: limits.commandsMaxCount }));
    commands.forEach((entry, i) => push(lengthEntry(['commands', i], entry, {
      max: limits.commandEntryMaxLength, echo: false,
    })));

    // One host port, one binding: `ports` is keyed by host port, so a repeat
    // would resolve to one entry and silently drop the other binding, and the
    // network refuses it at every version past v1, whose single `port` cannot
    // repeat.
    const seenHostPorts = new Set();
    for (const port of list(this._field('_ports'))) {
      const key = String(asPort(port));
      // consensus: flat-host-port-unique
      if (seenHostPorts.has(key)) {
        errors.push({
          path: ['ports'],
          code: CODES.DUPLICATE_VALUE,
          message: `Duplicate hostPort ${port}`,
          meta: { hostPort: asPort(port) },
          value: port,
        });
        break;
      }
      seenHostPorts.add(key);
    }
    return errors;
  }

  /**
   * @returns {ComponentPersistentStorage}
   * @override
   */
  get persistentStorage() {
    const name = this._field('_name');
    const containerData = this._field('_containerData') || '';
    const hdd = this._field('_hdd');

    // Flat specs are single-component — compose context is just this component
    return new LegacyComponentPersistentStorage({
      containerData, hdd, composeNames: [name], index: 0,
    });
  }
}
