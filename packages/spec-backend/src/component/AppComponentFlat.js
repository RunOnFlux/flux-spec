import { AppComponentBase } from '@runonflux/flux-spec';
import { LegacyComponentPersistentStorage } from './LegacyComponentPersistentStorage.js';
import { lengthEntry, countEntry } from '../validation/documentValidator.js';

/** @import { ErrorEntryInput } from '@runonflux/flux-spec' */
/** @import { ComponentPersistentStorage } from '@runonflux/flux-spec' */
/** @import { AppComponentFlatFields } from './types.js' */
/** @import { FlatContainerFields } from './types.js' */

/**
 * The container of a v1-v3 flat spec: what the three versions share.
 *
 * v1-v3 are single-container — there is no compose array. The flat spec
 * fields (repotag, cpu, ram, hdd, ports, etc.) ARE the component. This
 * class wraps them so the base interface `spec.components` always returns
 * an object keyed by name. The ports are each version's own:
 * AppComponentFlatV1 holds v1's one pair, AppComponentFlatV2 v2's and v3's lists.
 *
 * The component name is the spec name (the only component).
 *
 * @template {AppComponentFlatFields} [F=AppComponentFlatFields] - what the version stores
 * @extends {AppComponentBase<F>}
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
   * The fields every flat container stores, read from its document.
   * @param {string} name - The app/component name
   * @param {FlatContainerFields} fields - The flat spec's fields
   * @returns {AppComponentFlatFields}
   */
  static flatFields(name, fields) {
    return {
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
    };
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
    return this._field('_enviromentParameters');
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
