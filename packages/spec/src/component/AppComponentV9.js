import { AppComponentBase } from './AppComponentBase.js';
import { ComponentPersistentStorage } from './ComponentPersistentStorage.js';
import { Port, MeshPort } from './Port.js';
import { ShutdownSettings, PreStopHook, LivenessProbe } from './lifecycle.js';
import { Dependency } from './Dependency.js';
import { ReplicaOverride } from './ReplicaOverride.js';
import { mapOf, canonicalsOf, wiresOf } from './partMaps.js';
import { LoadBalancerProvider } from '../lb/LoadBalancerProvider.js';
import { deepFreeze } from '../deepFreeze.js';
import { deepEqual } from '../compare.js';
import { utf8ByteLength } from '../bytes.js';
import { given } from '../given.js';
import { loadBalancerFrom, loadBalancingWithDefaults } from '../lb/variants.js';

/** @import { LoadBalancingEntryData } from '../v9Types.js' */
/** @import { LoadBalancingEntryWire } from '../v9Types.js' */
/** @import { DependencyCondition } from './types.js' */
/** @import { ReplicaOverrideData } from '../v9Types.js' */
/** @import { LivenessProbeData } from '../v9Types.js' */

/** @import { AppComponentV9Data } from '../v9Types.js' */

/** @import { AppComponentV9Wire } from '../v9Types.js' */

/** @import { AppComponentV9Fields } from './types.js' */

/**
 * v9 app component. Constructed from a plain object (the value in the
 * components map). Immutable after construction.
 *
 * @extends {AppComponentBase<AppComponentV9Fields>}
 */
export class AppComponentV9 extends AppComponentBase {
  /**
   * Default values for component fields. Single source of truth — both
   * `withDefaults` and `serialize` consume this. Deeply frozen, allocated
   * once at module load.
   *
   * Top-level fields are keyed by their own name. Sub-field defaults for
   * structured fields use an `*Inner` key carrying a nested object with
   * the per-field defaults. A part's own defaults are its class's: `Port`,
   * `MeshPort` and `LivenessProbe` each carry `DEFAULTS`.
   * @type {Readonly<Pick<import('../v9Types.js').AppComponentV9Data, 'renamedFrom'|'description'|'imageAuth'|'swapGb'|'rootFsGb'|'ports'|'meshPorts'|'loadBalancing'|'env'|'secretEnvironment'|'replicaOverrides'|'cmd'|'entrypoint'|'init'|'autoUpdate'|'restartPolicy'|'shutdown'|'preStop'|'livenessProbe'|'dependsOn'>>}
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
    restartPolicy: 'always',
    shutdown: null,
    preStop: null,
    livenessProbe: null,
    dependsOn: null,
  });

  /**
   * A component with each absent field at its default, and each of its parts
   * with its own. A component that states no storage is stateless: sizeGb 0,
   * nothing on it.
   *
   * @param {AppComponentV9Wire} wire - one component as submitted
   * @returns {AppComponentV9Data}
   */
  static withDefaults(wire) {
    const d = AppComponentV9.DEFAULTS;
    const loadBalancing = given(wire.loadBalancing, d.loadBalancing);
    const livenessProbe = given(wire.livenessProbe, d.livenessProbe);
    return {
      ...wire,
      renamedFrom: given(wire.renamedFrom, d.renamedFrom),
      description: given(wire.description, d.description),
      imageAuth: given(wire.imageAuth, d.imageAuth),
      swapGb: given(wire.swapGb, d.swapGb),
      rootFsGb: given(wire.rootFsGb, d.rootFsGb),
      persistentStorage: ComponentPersistentStorage.withDefaults(wire.persistentStorage),
      ports: Object.fromEntries(Object.entries(given(wire.ports, { ...d.ports }))
        .map(([name, port]) => [name, Port.withDefaults(port)])),
      meshPorts: Object.fromEntries(Object.entries(given(wire.meshPorts, { ...d.meshPorts }))
        .map(([name, port]) => [name, MeshPort.withDefaults(port)])),
      loadBalancing: loadBalancing === null ? null : Object.fromEntries(Object.entries(loadBalancing)
        .map(([name, entry]) => [name, loadBalancingWithDefaults(entry)])),
      env: given(wire.env, { ...d.env }),
      secretEnvironment: given(wire.secretEnvironment, { ...d.secretEnvironment }),
      replicaOverrides: given(wire.replicaOverrides, { ...d.replicaOverrides }),
      cmd: given(wire.cmd, [...d.cmd]),
      entrypoint: given(wire.entrypoint, [...d.entrypoint]),
      init: given(wire.init, d.init),
      autoUpdate: given(wire.autoUpdate, d.autoUpdate),
      restartPolicy: given(wire.restartPolicy, d.restartPolicy),
      shutdown: given(wire.shutdown, d.shutdown),
      preStop: given(wire.preStop, d.preStop),
      livenessProbe: livenessProbe === null ? null : LivenessProbe.withDefaults(livenessProbe),
      dependsOn: given(wire.dependsOn, d.dependsOn),
    };
  }

  /** @type {ComponentPersistentStorage} */
  #persistentStorage;
  /** @type {Readonly<Record<string, import('../lb/types.js').V9LoadBalancer>>|null} */
  #loadBalancing;
  /** @type {Readonly<Record<string, Port>>} */
  #ports;
  /** @type {Readonly<Record<string, MeshPort>>} */
  #meshPorts;
  /** @type {ShutdownSettings | null} */
  #shutdown;
  /** @type {PreStopHook | null} */
  #preStop;
  /** @type {LivenessProbe | null} */
  #livenessProbe;
  /** @type {Readonly<Record<string, Dependency>> | null} */
  #dependsOn;
  /** @type {Readonly<Record<string, ReplicaOverride>>} */
  #replicaOverrides;

  /**
   * The component a v9 spec holds, from its canonical form: every field
   * present, its load balancers built from their entries.
   *
   * @param {AppComponentV9Data} blob - the component's canonical form
   * @returns {AppComponentV9}
   */
  static fromBlob(blob) {
    // Convert loadBalancing entries to provider instances
    /** @type {Record<string, import('../lb/types.js').V9LoadBalancer>|null} */
    let lbEntries = null;
    if (blob.loadBalancing !== null && blob.loadBalancing !== undefined) {
      lbEntries = {};
      for (const [portName, entry] of Object.entries(blob.loadBalancing)) {
        lbEntries[portName] = loadBalancerFrom(entry);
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
   * @param {Readonly<Record<string, import('../lb/types.js').V9LoadBalancer>>|null} [lbEntries] - the
   *   loadBalancing entries as v9 load balancers, by port name; `fields.loadBalancing` is not read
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
   * @override
   */
  get renamedFrom() { return this._field('renamedFrom'); }

  /**
   * @returns {number}
   * @override
   */
  get swapGb() { return this._field('swapGb'); }

  /**
   * @returns {number}
   * @override
   */
  get rootFsGb() { return this._field('rootFsGb'); }

  /**
   * @returns {Readonly<Record<string, string>>}
   * @override
   */
  get env() { return this._field('env'); }

  /**
   * @returns {boolean}
   * @override
   */
  get init() { return this._field('init'); }

  /**
   * @returns {boolean}
   * @override
   */
  get autoUpdate() { return this._field('autoUpdate'); }

  /**
   * @returns {'always'|'onFailure'|'never'}
   * @override
   */
  get restartPolicy() { return this._field('restartPolicy'); }

  /**
   * @returns {Readonly<Record<string, string>>}
   * @override
   */
  get secretEnvironment() { return this._field('secretEnvironment'); }

  /**
   * @returns {Readonly<Record<string, Dependency>>|null} by sibling name, frozen; null when it depends on none
   * @override
   */
  get dependsOn() { return this.#dependsOn; }

  /**
   * @returns {ShutdownSettings|null}
   * @override
   */
  get shutdown() { return this.#shutdown; }

  /**
   * @returns {PreStopHook|null}
   * @override
   */
  get preStop() { return this.#preStop; }

  /**
   * @returns {LivenessProbe|null}
   * @override
   */
  get livenessProbe() { return this.#livenessProbe; }

  /**
   * @returns {Readonly<Record<string, Port>>} by name, frozen
   * @override
   */
  get ports() { return this.#ports; }

  /**
   * @returns {Readonly<Record<string, MeshPort>>} by name, frozen
   * @override
   */
  get meshPorts() { return this.#meshPorts; }

  /**
   * Returns a ComponentPersistentStorage instance (not a plain object).
   * @returns {ComponentPersistentStorage}
   * @override
   */
  get persistentStorage() {
    return this.#persistentStorage;
  }

  /**
   * Returns loadBalancing as { [portName]: V9LoadBalancer } or null.
   * @returns {Readonly<Record<string, import('../lb/types.js').V9LoadBalancer>>|null}
   * @override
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
   * The effective component view for a replica: the canonical form with the
   * replica's override entry applied. A port entry keeps containerPort/protocol
   * and takes the override's hostPort; env merges per variable, replica wins;
   * the merged view carries no replicaOverrides — it IS the resolved view. A
   * loose instance (replicaName null/undefined) or a replica with no override
   * entry is the component itself.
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
   * @throws {TypeError} when the override names a port the component does not declare
   * @override
   */
  effectiveForReplica(replicaName) {
    if (replicaName == null) return this;
    // An effective view carries no overrides of its own, so asking one for a
    // replica returns itself: resolving twice gives the same answer as once.
    const override = this.replicaOverrides[replicaName];
    if (override === undefined) return this;
    const canonical = this.toCanonical();
    /** @type {AppComponentV9Data['ports']} */
    const ports = { ...canonical.ports };
    for (const [portName, { hostPort }] of Object.entries(override.ports ?? {})) {
      const port = Object.hasOwn(ports, portName) ? ports[portName] : undefined;
      if (port === undefined) {
        throw new TypeError(`AppComponentV9: replica "${replicaName}" overrides port "${portName}", which the component does not declare`);
      }
      ports[portName] = { ...port, hostPort };
    }
    return new AppComponentV9({
      ...canonical, ports, env: { ...canonical.env, ...override.env }, replicaOverrides: {},
    }, this.loadBalancing);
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
   * @override
   */
  get rootFsIncludesImage() { return true; }
  /**
   * Every v9 port is keyed by the name the owner wrote.
   * @returns {Readonly<Record<string, Port>>}
   * @override
   */
  get namedPorts() { return this.ports; }

  /**
   * The same component: the same canonical form, which each part builds from
   * its own fields, compared as data.
   *
   * @param {AppComponentV9} other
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
      ports: canonicalsOf(this.ports),
      meshPorts: canonicalsOf(this.meshPorts),
      loadBalancing: lb,
      env: this.env,
      secretEnvironment: this.secretEnvironment,
      replicaOverrides: canonicalsOf(this.replicaOverrides),
      cmd: this.cmd,
      entrypoint: this.entrypoint,
      init: this.init,
      autoUpdate: this.autoUpdate,
      restartPolicy: this.restartPolicy,
      shutdown: this.shutdown === null ? null : this.shutdown.toCanonical(),
      preStop: this.preStop === null ? null : this.preStop.toCanonical(),
      livenessProbe: this.livenessProbe === null ? null : this.livenessProbe.toCanonical(),
      dependsOn: this.dependsOn === null ? null : canonicalsOf(this.dependsOn),
    };
  }

  /**
   * Returns the sparse plain object — fields equal to their default are
   * omitted. Inverse of `withDefaults`. Used for wire/storage representation.
   *
   * Always emits: name, image, cpu, memory, persistentStorage (required,
   * no defaults). Sub-objects delegate to their own `serialize()`:
   * persistentStorage, LB providers.
   *
   * @returns {AppComponentV9Wire}
   */
  serialize() {
    const d = AppComponentV9.DEFAULTS;
    /** @type {AppComponentV9Wire} */
    const out = {
      name: this.name,
      image: this.image,
      cpu: this.cpu,
      memory: this.memory,
      persistentStorage: this.#persistentStorage.serialize(),
    };

    if (this.renamedFrom !== d.renamedFrom) out.renamedFrom = this.renamedFrom;
    if (!deepEqual(this.description, d.description)) out.description = this.description;
    if (!deepEqual(this.imageAuth, d.imageAuth)) out.imageAuth = this.imageAuth;
    if (!deepEqual(this.swapGb, d.swapGb)) out.swapGb = this.swapGb;
    if (!deepEqual(this.rootFsGb, d.rootFsGb)) out.rootFsGb = this.rootFsGb;

    // ports and meshPorts: omitted when empty, each entry in its own sparse form.
    if (Object.keys(this.ports).length > 0) out.ports = wiresOf(this.ports);
    if (Object.keys(this.meshPorts).length > 0) out.meshPorts = wiresOf(this.meshPorts);

    // loadBalancing: omit if equal to default (null). When present, delegate
    // each entry to its provider's own sparse serialize().
    if (this.#loadBalancing !== null) {
      /** @type {Record<string, LoadBalancingEntryWire>} */
      const lb = {};
      for (const [portName, provider] of Object.entries(this.#loadBalancing)) {
        lb[portName] = provider.serialize();
      }
      out.loadBalancing = lb;
    }

    if (!deepEqual(this.env, d.env)) out.env = this.env;
    const { secretEnvironment } = this;
    if (secretEnvironment !== undefined && !deepEqual(secretEnvironment, d.secretEnvironment)) out.secretEnvironment = secretEnvironment;
    if (Object.keys(this.replicaOverrides).length > 0) out.replicaOverrides = wiresOf(this.replicaOverrides);
    if (!deepEqual(this.cmd, d.cmd)) out.cmd = this.cmd;
    if (!deepEqual(this.entrypoint, d.entrypoint)) out.entrypoint = this.entrypoint;

    if (!deepEqual(this.init, d.init)) out.init = this.init;
    if (!deepEqual(this.autoUpdate, d.autoUpdate)) out.autoUpdate = this.autoUpdate;
    if (!deepEqual(this.restartPolicy, d.restartPolicy)) out.restartPolicy = this.restartPolicy;
    if (this.shutdown !== null) out.shutdown = this.shutdown.serialize();
    if (this.preStop !== null) out.preStop = this.preStop.serialize();
    if (this.livenessProbe !== null) out.livenessProbe = this.livenessProbe.serialize();

    if (this.dependsOn !== null) out.dependsOn = wiresOf(this.dependsOn);

    return out;
  }
}
