import { AppComponentBase } from './AppComponentBase.js';
import { ComponentPersistentStorage } from './ComponentPersistentStorage.js';
import { Port, MeshPort } from './Port.js';
import { ShutdownSettings, PreStopHook, LivenessProbe } from './lifecycle.js';
import { Dependency } from './Dependency.js';
import { ReplicaOverride } from './ReplicaOverride.js';
import { mapOf, formsOf } from './partMaps.js';
import { LoadBalancerProvider } from '../lb/LoadBalancerProvider.js';
// Side-effect imports: register LB provider variants with the factory
import '../lb/HAProxyHttpLoadBalancer.js';
import '../lb/HAProxyTcpLoadBalancer.js';
import '../lb/PowerDnsLoadBalancer.js';
import { deepFreeze } from '../deepFreeze.js';
import { deepEqual, omit } from '../compare.js';
import { deepMerge } from '../deepMerge.js';
import { utf8ByteLength } from '../bytes.js';

/** @typedef {import('../lb/LoadBalancerProvider.js').LoadBalancingEntryData} LoadBalancingEntryData */
/** @typedef {import('../lb/LoadBalancerProvider.js').LoadBalancingEntryWire} LoadBalancingEntryWire */
/** @typedef {import('./Dependency.js').DependencyCondition} DependencyCondition */
/** @typedef {import('./ReplicaOverride.js').ReplicaOverrideData} ReplicaOverrideData */
/** @typedef {import('./lifecycle.js').LivenessProbeData} LivenessProbeData */

/**
 * A v9 component's canonical form: every field present, null where unset.
 * @typedef {Object} AppComponentV9Data
 * @property {string} name
 * @property {string|null} renamedFrom
 * @property {string|null} description
 * @property {string} image
 * @property {string|null} imageAuth - credentials for a private registry
 * @property {number} cpu - cores
 * @property {number} memory - MB
 * @property {number} swapGb
 * @property {number} rootFsGb
 * @property {import('./ComponentPersistentStorage.js').PersistentStorageData} persistentStorage
 * @property {Record<string, import('./Port.js').PortData>} ports - by name
 * @property {Record<string, import('./Port.js').MeshPortData>} meshPorts - by name
 * @property {Record<string, LoadBalancingEntryData>|null} loadBalancing - by port name
 * @property {Record<string, string>} env
 * @property {Record<string, string>} secretEnvironment
 * @property {Record<string, ReplicaOverrideData>} replicaOverrides - by replica name
 * @property {string[]} cmd
 * @property {string[]} entrypoint
 * @property {boolean} init
 * @property {boolean} autoUpdate
 * @property {'always'|'onFailure'|'never'} restartPolicy
 * @property {import('./lifecycle.js').ShutdownData|null} shutdown
 * @property {import('./lifecycle.js').PreStopHookData|null} preStop
 * @property {LivenessProbeData|null} livenessProbe
 * @property {Record<string, {condition: DependencyCondition}>|null} dependsOn - by sibling name
 */

/**
 * A v9 component's sparse form: name, image, cpu, memory and persistentStorage,
 * and each field off its default.
 * @typedef {Object} AppComponentV9Wire
 * @property {string} name
 * @property {string} image
 * @property {number} cpu
 * @property {number} memory
 * @property {import('./ComponentPersistentStorage.js').PersistentStorageWire} [persistentStorage]
 * @property {string|null} [renamedFrom]
 * @property {string|null} [description]
 * @property {string|null} [imageAuth]
 * @property {number} [swapGb]
 * @property {number} [rootFsGb]
 * @property {Record<string, import('./Port.js').PortWire>} [ports]
 * @property {Record<string, import('./Port.js').MeshPortWire>} [meshPorts]
 * @property {Record<string, LoadBalancingEntryWire>|null} [loadBalancing]
 * @property {Record<string, string>} [env]
 * @property {Record<string, string>} [secretEnvironment]
 * @property {Record<string, ReplicaOverrideData>} [replicaOverrides]
 * @property {string[]} [cmd]
 * @property {string[]} [entrypoint]
 * @property {boolean} [init]
 * @property {boolean} [autoUpdate]
 * @property {'always'|'onFailure'|'never'} [restartPolicy]
 * @property {import('./lifecycle.js').ShutdownData|null} [shutdown]
 * @property {import('./lifecycle.js').PreStopHookData|null} [preStop]
 * @property {({cmd: string[]} & Partial<Record<'interval'|'timeout'|'retries'|'startPeriod', number>>)|null} [livenessProbe]
 * @property {Record<string, {condition: DependencyCondition}>|null} [dependsOn]
 */

/**
 * v9 app component. Constructed from a plain object (the value in the
 * components map). Immutable after construction.
 */
export class AppComponentV9 extends AppComponentBase {
  /**
   * Default values for component fields. Single source of truth — both
   * `fillDefaults` and `serialize` consume this. Deeply frozen, allocated
   * once at module load.
   *
   * Top-level fields are keyed by their own name. Sub-field defaults for
   * structured fields use an `*Inner` key carrying a nested object with
   * the per-field defaults. A part's own defaults are its class's: `Port`,
   * `MeshPort` and `LivenessProbe` each carry `DEFAULTS`.
   */
  static DEFAULTS = deepFreeze({
    renamedFrom: null,
    description: null,
    imageAuth: null,
    swapGb: 0,
    // Container root filesystem budget in GB (image layers + writable layer).
    // A submission may omit it; canonical always carries it.
    rootFsGb: 5,
    ports: {},
    meshPorts: {},
    loadBalancing: null,
    env: {},
    secretEnvironment: {},
    replicaOverrides: {},
    cmd: [],
    entrypoint: [],
    init: true,
    autoUpdate: true,
    restartPolicy: /** @type {'always'|'onFailure'|'never'} */ ('always'),
    shutdown: null,
    preStop: null,
    livenessProbe: null,
    dependsOn: null,
  });

  /**
   * Fill missing component fields with defaults. Mutates `blob` in place,
   * returns it. Mutable defaults (objects, arrays) are cloned so the blob
   * gets its own mutable copy — never a reference into frozen DEFAULTS.
   *
   * Delegates persistentStorage sub-defaults to
   * `ComponentPersistentStorage.fillDefaults`. Delegates loadBalancing
   * entry-level defaults to `LoadBalancerProvider.fillDefaults`.
   *
   * @param {AppComponentV9Wire} blob - A component plain object.
   * @returns {AppComponentV9Data} `blob`, filled
   */
  static fillDefaults(blob) {
    const d = AppComponentV9.DEFAULTS;
    if (blob.renamedFrom === undefined) blob.renamedFrom = d.renamedFrom;
    if (blob.description === undefined) blob.description = d.description;
    if (blob.imageAuth === undefined) blob.imageAuth = d.imageAuth;
    if (blob.swapGb === undefined) blob.swapGb = d.swapGb;
    if (blob.rootFsGb === undefined) blob.rootFsGb = d.rootFsGb;

    // A component may omit persistentStorage entirely — that is how a stateless
    // component is declared, and it materializes to sizeGb 0 with no mounts.
    // Canonical still carries the whole sub-object (every field always present).
    if (blob.persistentStorage === undefined) blob.persistentStorage = {};
    ComponentPersistentStorage.fillDefaults(blob.persistentStorage);

    if (blob.ports === undefined) blob.ports = { ...d.ports };
    for (const port of Object.values(blob.ports)) Port.fillDefaults(port);

    if (blob.meshPorts === undefined) blob.meshPorts = { ...d.meshPorts };
    for (const port of Object.values(blob.meshPorts)) MeshPort.fillDefaults(port);

    if (blob.loadBalancing === undefined) {
      blob.loadBalancing = d.loadBalancing;
    } else if (blob.loadBalancing !== null) {
      for (const [portName, entry] of Object.entries(blob.loadBalancing)) {
        blob.loadBalancing[portName] = /** @type {LoadBalancingEntryWire} */ (LoadBalancerProvider.fillDefaults(entry));
      }
    }

    if (blob.env === undefined) blob.env = { ...d.env };
    if (blob.secretEnvironment === undefined) blob.secretEnvironment = { ...d.secretEnvironment };
    if (blob.replicaOverrides === undefined) blob.replicaOverrides = { ...d.replicaOverrides };
    if (blob.cmd === undefined) blob.cmd = [...d.cmd];
    if (blob.entrypoint === undefined) blob.entrypoint = [...d.entrypoint];

    if (blob.init === undefined) blob.init = d.init;
    if (blob.autoUpdate === undefined) blob.autoUpdate = d.autoUpdate;
    if (blob.restartPolicy === undefined) blob.restartPolicy = d.restartPolicy;
    if (blob.shutdown === undefined) blob.shutdown = d.shutdown;
    if (blob.preStop === undefined) blob.preStop = d.preStop;
    if (blob.livenessProbe === undefined) {
      blob.livenessProbe = d.livenessProbe;
    } else if (blob.livenessProbe !== null) {
      LivenessProbe.fillDefaults(blob.livenessProbe);
    }
    if (blob.dependsOn === undefined) blob.dependsOn = d.dependsOn;

    return /** @type {AppComponentV9Data} */ (blob);
  }

  #persistentStorage;
  #loadBalancing;
  #ports;
  #meshPorts;
  #shutdown;
  #preStop;
  #livenessProbe;
  #dependsOn;
  #replicaOverrides;

  /**
   * Construct from a plain object (the component value from the spec).
   *
   * @param {AppComponentV9Data} blob - The component plain object (must include `name`).
   * @returns {AppComponentV9}
   */
  static fromBlob(blob) {
    // Convert loadBalancing entries to provider instances
    /** @type {Record<string, LoadBalancerProvider>|null} */
    let lbEntries = null;
    if (blob.loadBalancing !== null && blob.loadBalancing !== undefined) {
      lbEntries = {};
      for (const [portName, entry] of Object.entries(blob.loadBalancing)) {
        lbEntries[portName] = LoadBalancerProvider.from(entry);
      }
    }

    return new AppComponentV9({
      name: blob.name,
      renamedFrom: blob.renamedFrom,
      description: blob.description,
      image: blob.image,
      imageAuth: blob.imageAuth,
      cpu: blob.cpu,
      memory: blob.memory,
      swapGb: blob.swapGb,
      rootFsGb: blob.rootFsGb,
      persistentStorage: blob.persistentStorage,
      ports: blob.ports,
      meshPorts: blob.meshPorts,
      loadBalancing: blob.loadBalancing,
      env: blob.env,
      secretEnvironment: blob.secretEnvironment,
      replicaOverrides: blob.replicaOverrides,
      cmd: blob.cmd,
      entrypoint: blob.entrypoint,
      init: blob.init,
      autoUpdate: blob.autoUpdate,
      restartPolicy: blob.restartPolicy,
      shutdown: blob.shutdown,
      preStop: blob.preStop,
      livenessProbe: blob.livenessProbe,
      dependsOn: blob.dependsOn,
    }, lbEntries);
  }

  /**
   * @param {AppComponentV9Data} fields - the canonical form
   * @param {Readonly<Record<string, LoadBalancerProvider>>|null} [lbEntries] - the
   *   loadBalancing entries as providers, by port name; `fields.loadBalancing` is not read
   */
  constructor(fields, lbEntries = null) {
    // Strip complex fields that V9 promotes into wrapper objects.
    // The base #fields bag only needs the scalars that base getters serve.
    // V9 overrides the getters for persistentStorage and loadBalancing.
    const {
      persistentStorage: rawPS, loadBalancing: _rawLB, ports, meshPorts, shutdown, preStop, livenessProbe, dependsOn,
      replicaOverrides, ...scalarFields
    } = fields;
    super(scalarFields);
    this.#persistentStorage = new ComponentPersistentStorage(rawPS);
    this.#loadBalancing = Object.freeze(lbEntries);
    this.#ports = mapOf(ports, Port);
    this.#meshPorts = mapOf(meshPorts, MeshPort);
    this.#shutdown = shutdown == null ? null : ShutdownSettings.from(shutdown);
    this.#preStop = preStop == null ? null : PreStopHook.from(preStop);
    this.#livenessProbe = livenessProbe == null ? null : LivenessProbe.from(livenessProbe);
    this.#dependsOn = dependsOn == null ? null : mapOf(dependsOn, Dependency);
    this.#replicaOverrides = mapOf(replicaOverrides, ReplicaOverride);
  }

  /**
   * In an update, the name this component had in the version it updates; null
   * when it continues the component of its own name, or is new.
   * @returns {string|null}
   */
  get renamedFrom() { return this._field('renamedFrom'); }

  /** @returns {Readonly<Record<string, Dependency>>|null} by sibling name, frozen; null when it depends on none */
  get dependsOn() { return this.#dependsOn; }

  /** @returns {ShutdownSettings|null} */
  get shutdown() { return this.#shutdown; }

  /** @returns {PreStopHook|null} */
  get preStop() { return this.#preStop; }

  /** @returns {LivenessProbe|null} */
  get livenessProbe() { return this.#livenessProbe; }

  /** @returns {Readonly<Record<string, Port>>} by name, frozen */
  get ports() { return this.#ports; }

  /** @returns {Readonly<Record<string, MeshPort>>} by name, frozen */
  get meshPorts() { return this.#meshPorts; }

  /**
   * Returns a ComponentPersistentStorage instance (not a plain object).
   * @returns {ComponentPersistentStorage}
   */
  get persistentStorage() {
    return this.#persistentStorage;
  }

  /**
   * Returns loadBalancing as { [portName]: LoadBalancerProvider } or null.
   * @returns {Readonly<Record<string, LoadBalancerProvider>>|null}
   */
  get loadBalancing() {
    return this.#loadBalancing;
  }

  // ── LoadBalancing helpers ───────────────────────────────────────────────

  /**
   * @param {string} portName
   * @returns {LoadBalancerProvider|undefined}
   */
  getLoadBalancer(portName) { return this.#loadBalancing ? this.#loadBalancing[portName] : undefined; }

  /** @returns {[string, LoadBalancerProvider][]} */
  loadBalancingEntries() { return this.#loadBalancing ? Object.entries(this.#loadBalancing) : []; }

  /** @returns {boolean} */
  hasLoadBalancing() { return this.#loadBalancing !== null && this.#loadBalancing !== undefined; }

  // ── Replica overrides ───────────────────────────────────────────────────

  /**
   * The overrides by replica name, frozen; empty on an effective view, which
   * is already resolved.
   * @returns {Readonly<Record<string, ReplicaOverride>>}
   */
  get replicaOverrides() { return this.#replicaOverrides; }

  /**
   * The effective component view for a replica: the canonical form deep-merged
   * with the replica's override entry. Maps merge per key (a port entry keeps
   * containerPort/protocol and takes the override's hostPort; env merges per
   * variable, replica wins); the merged view carries no replicaOverrides — it
   * IS the resolved view. A loose instance (replicaName null/undefined) or a
   * replica with no override entry is the component itself.
   *
   * Always an AppComponentV9, so the full component interface is available for
   * any replica — `hostPorts()`, `hasSyncthing()`, a real
   * ComponentPersistentStorage — and not just the data fields. Returning a
   * bare merged object for the customised replicas and a component for the
   * rest would make the interface total on the common path and missing on the
   * rare one, which is the harder way round to notice.
   *
   * `loadBalancing` is passed through explicitly because it rides the second
   * constructor argument rather than the fields bag; taking it from the merged
   * canonical form would put plain objects where LoadBalancerProvider
   * instances belong and lose `getLoadBalancer()`.
   *
   * The merge is constructed, not re-validated: an override is schema-limited
   * to ports.*.hostPort and env.*, and validateSemantics checks the override's
   * hostPort and the merged env size, so a valid component merged with a valid
   * override is a valid component.
   *
   * @param {string|null} [replicaName]
   * @returns {AppComponentV9} the effective component view
   */
  effectiveForReplica(replicaName) {
    if (replicaName == null) return this;
    // An effective view carries no overrides of its own, so asking one for a
    // replica returns itself: resolving twice gives the same answer as once.
    const override = this.replicaOverrides[replicaName];
    if (override === undefined) return this;
    const merged = deepMerge(omit(this.toCanonical(), ['replicaOverrides']), override.toCanonical());
    return new AppComponentV9(/** @type {AppComponentV9Data} */ (merged), this.loadBalancing);
  }

  /**
   * Byte size of a replica's EFFECTIVE env (component env merged with the
   * replica's override), measured exactly like envSizeBytes so the env cap
   * applies uniformly to every replica's resolved view.
   *
   * @param {string|null} [replicaName]
   * @returns {number}
   */
  effectiveEnvSizeBytes(replicaName) {
    const env = this.effectiveForReplica(replicaName).env || {};
    let size = 0;
    for (const [k, v] of Object.entries(env)) {
      size += utf8ByteLength(k) + utf8ByteLength(String(v));
    }
    return size;
  }

  /**
   * v9 rootFsGb budgets the whole container root filesystem (image + writable),
   * so the writable-layer cap subtracts the measured image size.
   * @returns {boolean}
   */
  get rootFsIncludesImage() { return true; }
  /**
   * Every v9 port is keyed by the name the owner wrote.
   * @returns {Readonly<Record<string, Port>>}
   */
  get namedPorts() { return this.ports; }

  /**
   * The same component: the same canonical form, which each part builds from
   * its own fields, compared as data.
   *
   * @param {unknown} other
   * @returns {boolean}
   */
  equals(other) {
    if (!(other instanceof AppComponentV9)) return false;
    return deepEqual(this.toCanonical(), other.toCanonical());
  }

  /**
   * Returns the canonical plain object — every field present.
   * Used for signing and contentHash computation.
   * @returns {AppComponentV9Data}
   */
  toCanonical() {
    // Serialize provider instances back to plain objects
    /** @type {Record<string, LoadBalancingEntryData>|null} */
    let lb = null;
    if (this.#loadBalancing) {
      lb = {};
      for (const [portName, provider] of Object.entries(this.#loadBalancing)) {
        lb[portName] = provider.toCanonical();
      }
    }

    return {
      name: this.name,
      // consensus: v9-renamed-from-canonical
      renamedFrom: this.renamedFrom,
      description: this.description,
      image: this.image,
      imageAuth: this.imageAuth,
      cpu: this.cpu,
      memory: this.memory,
      swapGb: this.swapGb,
      rootFsGb: this.rootFsGb,
      persistentStorage: this.#persistentStorage.toCanonical(),
      ports: formsOf(this.ports, 'toCanonical'),
      meshPorts: formsOf(this.meshPorts, 'toCanonical'),
      loadBalancing: lb,
      env: this.env,
      secretEnvironment: /** @type {Record<string, string>} */ (this.secretEnvironment),
      replicaOverrides: formsOf(this.replicaOverrides, 'toCanonical'),
      cmd: this.cmd,
      entrypoint: this.entrypoint,
      init: this.init,
      autoUpdate: this.autoUpdate,
      restartPolicy: this.restartPolicy,
      shutdown: this.shutdown === null ? null : this.shutdown.toCanonical(),
      preStop: this.preStop === null ? null : this.preStop.toCanonical(),
      livenessProbe: this.livenessProbe === null ? null : this.livenessProbe.toCanonical(),
      dependsOn: this.dependsOn === null ? null : formsOf(this.dependsOn, 'toCanonical'),
    };
  }

  /**
   * Returns the sparse plain object — fields equal to their default are
   * omitted. Inverse of `fillDefaults`. Used for wire/storage representation.
   *
   * Always emits: name, image, cpu, memory, persistentStorage (required,
   * no defaults). Sub-objects delegate to their own `serialize()`:
   * persistentStorage, LB providers.
   *
   * @returns {AppComponentV9Wire}
   */
  serialize() {
    const d = AppComponentV9.DEFAULTS;
    const out = /** @type {AppComponentV9Wire} */ ({
      name: this.name,
      image: this.image,
      cpu: this.cpu,
      memory: this.memory,
      persistentStorage: this.#persistentStorage.serialize(),
    });

    if (this.renamedFrom !== d.renamedFrom) out.renamedFrom = this.renamedFrom;
    if (!deepEqual(this.description, d.description)) out.description = this.description;
    if (!deepEqual(this.imageAuth, d.imageAuth)) out.imageAuth = this.imageAuth;
    if (!deepEqual(this.swapGb, d.swapGb)) out.swapGb = this.swapGb;
    if (!deepEqual(this.rootFsGb, d.rootFsGb)) out.rootFsGb = this.rootFsGb;

    // ports and meshPorts: omitted when empty, each entry in its own sparse form.
    if (Object.keys(this.ports).length > 0) out.ports = formsOf(this.ports, 'serialize');
    if (Object.keys(this.meshPorts).length > 0) out.meshPorts = formsOf(this.meshPorts, 'serialize');

    // loadBalancing: omit if equal to default (null). When present, delegate
    // each entry to its provider's own sparse serialize().
    if (this.#loadBalancing !== null) {
      const lb = /** @type {Record<string, LoadBalancingEntryWire>} */ ({});
      for (const [portName, provider] of Object.entries(this.#loadBalancing)) {
        lb[portName] = provider.serialize();
      }
      out.loadBalancing = lb;
    }

    if (!deepEqual(this.env, d.env)) out.env = this.env;
    if (!deepEqual(this.secretEnvironment, d.secretEnvironment)) out.secretEnvironment = this.secretEnvironment;
    if (Object.keys(this.replicaOverrides).length > 0) out.replicaOverrides = formsOf(this.replicaOverrides, 'serialize');
    if (!deepEqual(this.cmd, d.cmd)) out.cmd = this.cmd;
    if (!deepEqual(this.entrypoint, d.entrypoint)) out.entrypoint = this.entrypoint;

    if (!deepEqual(this.init, d.init)) out.init = this.init;
    if (!deepEqual(this.autoUpdate, d.autoUpdate)) out.autoUpdate = this.autoUpdate;
    if (!deepEqual(this.restartPolicy, d.restartPolicy)) out.restartPolicy = this.restartPolicy;
    if (this.shutdown !== null) out.shutdown = this.shutdown.serialize();
    if (this.preStop !== null) out.preStop = this.preStop.serialize();
    if (this.livenessProbe !== null) out.livenessProbe = this.livenessProbe.serialize();

    if (this.dependsOn !== null) out.dependsOn = formsOf(this.dependsOn, 'serialize');

    return out;
  }
}
