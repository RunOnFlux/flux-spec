import { deepFreeze } from '@runonflux/flux-spec';
import path from 'path';
import {
  SyncMode, deepEqual, omit, mapsEqual, imageFitsRootFs, componentHostDiskGb, brandClass,
} from '@runonflux/flux-spec';
import { partsEqual } from '@runonflux/flux-spec/internal';
import {
  CONTAINER_CERT_PATH, CONTAINER_KEY_PATH, CONTAINER_TLS_DIR,
  TLS_CERT_FILE, TLS_KEY_FILE, requiresBackendTls,
} from './platformTls.js';

/** The fields that hold one part, or null: each compared by its own `equals`. */
const PARTS = Object.freeze(/** @type {const} */ (['sync', 'shutdown', 'preStop', 'livenessProbe']));

/** The fields that hold a map of parts by name, or null for none: compared part by part. */
const PART_MAPS = Object.freeze(/** @type {const} */ (['ports', 'namedPorts', 'meshPorts', 'dependsOn']));

/** @import { DeploymentComponentFields } from './types.js' */
/** @import { ContentBlobMount } from './types.js' */
/** @import { ContentSlotMount } from './types.js' */

/**
 * DeploymentComponent — resolved, per-component projection for container creation.
 *
 * Holds resolved host paths, merged port bindings, and pre-materialized
 * Docker-ready views. Immutable after construction.
 *
 * The `toDocker*` methods produce shapes that map directly to the Docker
 * Engine API. FluxOS layers its own operational concerns (naming, secrets,
 * syslog, burst labels, test overrides) on top.
 */
export class DeploymentComponent {
  /** @type {Readonly<DeploymentComponentFields>} */
  #fields;

  /**
   * @param {DeploymentComponentFields} fields
   */
  constructor(fields) {
    // Every field deep-frozen, not just the instance, so no getter hands out a
    // writable array or mount. Over every field rather than a list, so a field
    // added later is covered.
    this.#fields = deepFreeze(fields);
    Object.freeze(this);
  }

  get name() { return this.#fields.name; }
  get appName() { return this.#fields.appName; }
  get dir() { return this.#fields.dir; }

  /**
   * Container identifier, set at build time from the component class's
   * containerIdentifier(): `key_identity[_replica]` for compose (v4+)
   * components, the key being the component's name until it first takes one
   * and the identity the app's name where none is stated; the bare identity
   * for flat (v1-v3) specs.
   */
  get identifier() { return this.#fields.identifier; }

  /**
   * The component's key: what its container, data and folder are named by for
   * its whole life, whatever it is called. Its name when the view was built
   * without keys.
   */
  get componentKey() { return this.#fields.componentKey; }

  /**
   * The syncthing folder id this component's data is shared under: the one
   * recorded for a component the node has started on, null for one that
   * shares none; by the app's registration for a component it has not (see
   * DeploymentSpec.fromSpec's names and registrationVersion), the 8.x container
   * name for an app registered before v9, the identifier for a v9 one. Reading
   * it on a view built with neither throws, because a folder id built from
   * anything else joins the wrong folder.
   */
  get syncFolderId() {
    if (this.#fields.syncFolderId === undefined) {
      throw new Error(`DeploymentComponent ${this.#fields.identifier}: no syncthing folder id, the view was built without the app's registration version or its recorded names`);
    }
    return this.#fields.syncFolderId;
  }
  /** The app's identity, what its network is named from; null where none was minted. */
  get identity() { return this.#fields.identity; }

  /**
   * The names this container answers to on its OWN app network: the bare component
   * name (and `<replica>.<component>` when replicated), plus the app-qualified forms.
   */
  get networkAliases() { return this.#fields.networkAliases; }

  /**
   * The names it answers to on ANOTHER app's network — app-qualified only, so an
   * attached stranger cannot shadow the host app's bare component names.
   */
  get qualifiedNetworkAliases() { return this.#fields.qualifiedNetworkAliases; }

  /** The container's own name for itself: `<replica>_<component>`, or `<component>`. */
  get hostname() { return this.#fields.hostname; }

  /** The app's private docker network — named from the identity, not the lease. */
  get networkName() { return this.#fields.networkName; }

  /**
   * The named replica this component view was resolved for (its ports/env are
   * the replica's effective values), or null for a loose instance.
   */
  get replica() { return this.#fields.replica; }
  get image() { return this.#fields.image; }
  get imageAuth() { return this.#fields.imageAuth; }
  get cpu() { return this.#fields.cpu; }
  get memory() { return this.#fields.memory; }
  get storage() { return this.#fields.storage; }
  get swapGb() { return this.#fields.swapGb; }
  get rootFsGb() { return this.#fields.rootFsGb; }
  get rootFsIncludesImage() { return this.#fields.rootFsIncludesImage; }
  get mounts() { return this.#fields.mounts; }
  get ports() { return this.#fields.ports; }
  /** The ports the owner named, as `ports` keyed by those names; none on a legacy component. */
  get namedPorts() { return this.#fields.namedPorts; }

  /**
   * Mesh-advertised internal named ports — `{ [name]: { containerPort, protocol } }`,
   * empty for non-mesh apps and legacy (v1-v8) specs. No hostPort and no docker
   * port binding: members reach them over the overlay, and the name is the mesh
   * DNS SRV service label. FluxOS writes this map into the mesh DNS snapshot.
   */
  get meshPorts() { return this.#fields.meshPorts || {}; }
  get portBindings() { return this.#fields.portBindings; }
  get hostPortBindings() { return this.#fields.hostPortBindings; }
  get hostPorts() { return this.#fields.hostPorts; }
  get loadBalancing() { return this.#fields.loadBalancing; }
  get routesEveryPort() { return this.#fields.routesEveryPort; }
  get env() { return this.#fields.env; }
  get cmd() { return this.#fields.cmd; }
  get entrypoint() { return this.#fields.entrypoint; }
  get init() { return this.#fields.init; }
  get autoUpdate() { return this.#fields.autoUpdate; }
  get restartPolicy() { return this.#fields.restartPolicy; }
  get shutdown() { return this.#fields.shutdown; }
  get preStop() { return this.#fields.preStop; }
  get livenessProbe() { return this.#fields.livenessProbe; }
  get sync() { return this.#fields.sync; }

  /**
   * This component's share of the platform environment — the variables
   * derivable from the spec alone: the app name, the replica (pinned placement
   * only), and the effective hostPort of each port the owner named. Node-scoped facts
   * (FLUX_NODE_HOST_IP) are the runtime's to add at container create; the
   * combined map is both appended to the container env and used to resolve
   * ${FLUX_*} references in user env values (see flux-spec's platformEnv).
   * @returns {Object<string, string>}
   */
  platformEnv() {
    /** @type {Record<string, string> & {FLUX_REPLICA?: string, FLUX_TLS_CERT_PATH?: string, FLUX_TLS_KEY_PATH?: string}} */
    const env = { FLUX_APP_NAME: this.appName };
    if (this.replica != null) env.FLUX_REPLICA = this.replica;
    for (const [portName, port] of Object.entries(this.namedPorts || {})) {
      env[`FLUX_PORT_${portName}`] = String(port.hostPort);
    }
    // Backend TLS: when any port requires platform-verified TLS, the node delivers
    // a managed cert as files under the reserved /io.runonflux/tls/ (the mount is
    // materialized in DeploymentSpec.resolveComponent). Point the app at them; the
    // paths are stable and spec-derivable, so this also doubles as a "managed TLS
    // is on" signal for images that conditionally serve HTTPS.
    if (this.requiresBackendTls()) {
      env.FLUX_TLS_CERT_PATH = CONTAINER_CERT_PATH;
      env.FLUX_TLS_KEY_PATH = CONTAINER_KEY_PATH;
    }
    return env;
  }

  /**
   * True when any loadBalancing port requires platform-verified backend TLS
   * (backendTls.verify === 'required'). verify:none uses the owner's own cert, so
   * no platform cert is provisioned. Drives the cert mount, env, and provisioning.
   * @returns {boolean}
   */
  requiresBackendTls() {
    return requiresBackendTls(this.loadBalancing);
  }

  /**
   * Longest drain timeout across this component's load-balanced ports, in
   * seconds (0 when none declare one). Per-port drains run concurrently, so
   * this is the drain STAGE's length in the shutdown budget.
   * @returns {number}
   */
  maxDrainTimeoutSeconds() {
    let max = 0;
    for (const entry of Object.values(this.loadBalancing || {})) {
      const drain = entry && 'drain' in entry ? entry.drain : undefined;
      const timeout = drain ? drain.timeout : undefined;
      if (typeof timeout === 'number' && timeout > max) max = timeout;
    }
    return max;
  }

  /**
   * Whether this component declares any graceful-shutdown feature (shutdown,
   * preStop, or a load-balanced port drain). The contract is declared per
   * component and the node's shutdown service carries it out for every teardown
   * of a declaring component, whatever flow initiates it.
   * A component declaring nothing takes the plain docker stop — which IS its
   * contract.
   * @returns {boolean}
   */
  requiresDaemonShutdown() {
    if (this.shutdown || this.preStop) return true;
    return this.maxDrainTimeoutSeconds() > 0;
  }

  /**
   * This component's graceful-shutdown budget in seconds: drain, then preStop,
   * then the stop signal's honored window — SEQUENTIAL stages (unlike
   * Kubernetes, where preStop nests inside the grace period). A component with
   * no shutdown config budgets docker's own ~10s stop window.
   * @returns {number}
   */
  shutdownBudgetSeconds() {
    const preStop = this.preStop ? this.preStop.timeout : 0;
    const graceful = this.shutdown ? this.shutdown.gracefulTimeout : 10;
    return this.maxDrainTimeoutSeconds() + preStop + graceful;
  }

  /**
   * Where the node writes this component's managed backend-TLS cert, as absolute
   * HOST paths — the Source of the materialized platform TLS mount, plus the two
   * files inside it. Returns null when the component takes no managed cert.
   *
   * The runtime asks for these rather than rebuilding them: the host dir, the
   * mount, and the in-container env vars all derive from one reserved prefix, so
   * a caller that joined its own path could drift from the mount it is supposed
   * to be writing into.
   *
   * @returns {{ dir: string, certPath: string, keyPath: string }|null}
   */
  backendTlsPaths() {
    const mount = (this.mounts || []).find((m) => m.Target === CONTAINER_TLS_DIR);
    if (!mount) return null;
    return {
      dir: mount.Source,
      certPath: path.join(mount.Source, TLS_CERT_FILE),
      keyPath: path.join(mount.Source, TLS_KEY_FILE),
    };
  }

  /** @returns {boolean} */
  hasSyncthing() { return !!this.#fields.sync; }

  /** @returns {boolean} */
  hasActiveStandbySyncthing() {
    return this.#fields.sync?.mode === SyncMode.ACTIVE_STANDBY;
  }

  /** @returns {boolean} True if this component's data must finish syncing before its first start. */
  requiresSyncBeforeStart() {
    return this.#fields.sync?.mode === SyncMode.SYNC_FIRST;
  }

  /** @returns {boolean} True if this component declares any dependsOn relationships. */
  hasDependencies() {
    return !!this.#fields.dependsOn && Object.keys(this.#fields.dependsOn).length > 0;
  }

  /**
   * Forward dependency edges as [depName, condition] pairs, where condition is
   * 'started' or 'healthy'. Empty when the component has no dependsOn.
   * @returns {Array<[string, import('@runonflux/flux-spec').DependencyCondition]>}
   */
  dependencyEntries() {
    const deps = this.#fields.dependsOn;
    if (!deps) return [];
    return Object.entries(deps).map(([name, value]) => [name, value.condition]);
  }

  /**
   * Content-blob mounts needing an install-time fetch: each entry is the resolved
   * host source path and the signed plaintext hash. Empty when the component
   * declares no contentRef mounts. Pre-materialized at build time so consumers
   * fetch what they need without iterating raw mounts.
   * @returns {readonly ContentBlobMount[]}
   */
  contentBlobMounts() {
    return this.#fields.contentBlobs || [];
  }

  /** @returns {boolean} True if this component declares any content-blob mounts. */
  hasContentBlobs() {
    return (this.#fields.contentBlobs || []).length > 0;
  }

  /**
   * Content-slot mounts: each entry is the resolved host source path, the slot
   * name (the manifest key carrying the mutable hash), the delivery/reaction axes,
   * and the resolved perms (declared uid/gid/mode, else root-owned 0644) the
   * injected file is given. No hash — that arrives with the owner-signed manifest at
   * apply time, not the spec. Empty when the component declares no contentSlot mounts.
   * @returns {readonly ContentSlotMount[]}
   */
  contentSlotMounts() {
    return this.#fields.contentSlots || [];
  }

  /** @returns {boolean} True if this component declares any content-slot mounts. */
  hasContentSlots() {
    return (this.#fields.contentSlots || []).length > 0;
  }

  /**
   * Absolute host paths to carve out of syncthing: the managed parent dir for an
   * atomic slot (covers all its files), the file itself for a blob or non-atomic
   * slot. Content delivery — not syncthing — is authoritative for these on every
   * node, so FluxOS relativizes them into the component's reserved, non-overridable
   * .stignore excludes. Empty when the component injects no content.
   * @returns {readonly string[]}
   */
  injectedSyncExcludes() {
    return this.#fields.injectedSyncExcludes || [];
  }

  /**
   * Absolute paths of every injected content file content delivery writes — blob,
   * non-atomic slot, and the atomic slot's file inside its managed dir. FluxOS
   * diffs these old-vs-new across an update to delete orphaned content a kept
   * volume would otherwise keep serving (file-level, so dropping one sibling in a
   * shared managed dir is still cleaned). Empty when the component injects none.
   * @returns {readonly string[]}
   */
  injectedContentFiles() {
    return this.#fields.injectedContentFiles || [];
  }

  /**
   * Total host disk to reserve for this component: storage (persistentStorage.sizeGb)
   * + rootFsGb (container root filesystem budget = image + writable layer) + swapGb.
   * The same one definition AppComponentBase.reservableHostDiskGb() delegates to,
   * so the deployment view and the spec view cannot drift apart.
   * @returns {number}
   */
  reservableHostDiskGb() {
    return componentHostDiskGb(this);
  }

  /**
   * The container's own disk in GB: its root filesystem budget (image layers +
   * writable layer) plus swap, EXCLUDING the persistent volume. Distinct from
   * reservableHostDiskGb, which is what the node commits for the component as a
   * whole — this is the quantity a writable-layer enforcement sweep compares
   * against docker's SizeRootFs, where the volume's contents do not appear.
   * @returns {number}
   */
  containerDiskGb() {
    return this.rootFsGb + this.swapGb;
  }

  /**
   * Whether this component keeps nothing across a restart — `sizeGb: 0`, so no
   * persistent volume is allocated, formatted, mounted, verified or torn down
   * for it, and its Docker mounts array is empty by construction. The image and
   * writable layer are unaffected: those are rootFsGb, billed either way. One
   * name for the concept so every lifecycle stage asks the same question
   * instead of re-deriving `storage === 0`.
   * @returns {boolean}
   */
  get isStateless() { return this.storage === 0; }

  /**
   * Writable-layer (docker StorageOpt) cap in GB for this component given the
   * measured on-disk image size in bytes. v9 budgets rootFsGb as image + writable,
   * so the cap subtracts the image; legacy treats rootFsGb as a flat writable floor
   * and ignores the image. Decimal GB (1e9) to match imageFitsRootFs / docker .Size.
   * Clamped to >= 0 (ingestion/install reject an image larger than rootFsGb).
   * @param {number} imageBytes - measured on-disk image size in bytes
   * @returns {number}
   */
  writableLayerCapGb(imageBytes = 0) {
    if (!this.rootFsIncludesImage) return this.rootFsGb;
    const cap = this.rootFsGb - imageBytes / 1e9;
    return cap > 0 ? cap : 0;
  }

  /**
   * Whether a pulled image of `imageBytes` on-disk fits this component's rootFs
   * budget — the authoritative install-time companion to writableLayerCapGb.
   * Legacy excludes the image from the flat rootFsGb floor (always fits); v9
   * requires image <= rootFsGb. The version difference is the rootFsIncludesImage
   * trait alone — callers stay version-blind. Mirrors AppComponentBase.imageFitsRootFs
   * (ingestion). The two-arg call is the imageFit primitive, not this method.
   * @param {number} imageBytes - measured on-disk image size in bytes
   * @returns {boolean}
   */
  imageFitsRootFs(imageBytes = 0) {
    if (!this.rootFsIncludesImage) return true;
    return imageFitsRootFs(this.rootFsGb, imageBytes);
  }

  // ── Docker projections ────────────────────────────────────────────────

  /**
   * Docker Env array: `["KEY=val", ...]`
   * @returns {string[]}
   */
  toDockerEnv() {
    // env + secretEnvironment merge into one Docker env list. Validation rejects
    // a key present in both, so a plain spread can't silently clobber.
    const merged = { ...(this.#fields.env || {}), ...(this.#fields.secretEnvironment || {}) };
    return Object.entries(merged).map(([k, v]) => `${k}=${v}`);
  }

  /**
   * Docker PortBindings object:
   * `{ "80/tcp": [{ "HostPort": "31000" }], ... }`
   * @returns {Record<string, Array<{HostPort: string}>>}
   */
  toDockerPortBindings() {
    /** @type {Record<string, Array<{HostPort: string}>>} */
    const bindings = {};
    for (const pb of this.#fields.portBindings) {
      const key = `${pb.containerPort}/${pb.protocol}`;
      // A list, because docker binds a container port to as many host ports as
      // are asked for. Overwriting here would publish one of them and leave the
      // rest unbound on a node that had already reserved them.
      (bindings[key] ||= []).push({ HostPort: String(pb.hostPort) });
    }
    return bindings;
  }

  /**
   * Docker ExposedPorts object:
   * `{ "80/tcp": {}, "31000/tcp": {}, ... }`
   *
   * Includes both container ports and host ports for each binding,
   * matching the legacy FluxOS behavior.
   * @returns {Record<string, Record<string, never>>}
   */
  toDockerExposedPorts() {
    /** @type {Record<string, Record<string, never>>} */
    const exposed = {};
    for (const pb of this.#fields.portBindings) {
      exposed[`${pb.containerPort}/${pb.protocol}`] = {};
      exposed[`${pb.hostPort}/${pb.protocol}`] = {};
    }
    return exposed;
  }

  /**
   * CPU allocation in Docker nanoCPU units.
   * @returns {number}
   */
  toDockerNanoCpus() {
    return Math.round(this.#fields.cpu * 1e9);
  }

  /**
   * Memory limit in bytes for Docker `Memory` field.
   * @returns {number}
   */
  toDockerMemoryBytes() {
    return Math.round(this.#fields.memory * 1024 * 1024);
  }

  /**
   * Combined memory + swap limit in bytes for Docker `MemorySwap` field.
   * Docker's MemorySwap is the total (memory + swap), not just the swap portion.
   * @returns {number}
   */
  toDockerMemorySwapBytes() {
    const memBytes = this.#fields.memory * 1024 * 1024;
    const swapBytes = (this.#fields.swapGb || 0) * 1024 * 1024 * 1024;
    return Math.round(memBytes + swapBytes);
  }

  /**
   * The same component, part by part: the sync settings, shutdown, pre-stop
   * hook, liveness probe, each port and each dependency by their own
   * `equals`, every other field as data. A legacy component's sync settings read its layout, so
   * comparing two whose layout cannot be read throws.
   *
   * @param {DeploymentComponent} other
   * @returns {boolean}
   */
  equals(other) {
    if (!(other instanceof DeploymentComponent)) return false;
    const mine = this.#fields;
    const theirs = other.#fields;
    if (!partsEqual(mine.sync ?? null, theirs.sync ?? null)
      || !partsEqual(mine.shutdown ?? null, theirs.shutdown ?? null)
      || !partsEqual(mine.preStop ?? null, theirs.preStop ?? null)
      || !partsEqual(mine.livenessProbe ?? null, theirs.livenessProbe ?? null)) return false;
    if (!mapsEqual(mine.ports ?? {}, theirs.ports ?? {})
      || !mapsEqual(mine.namedPorts ?? {}, theirs.namedPorts ?? {})
      || !mapsEqual(mine.meshPorts ?? {}, theirs.meshPorts ?? {})
      || !mapsEqual(mine.dependsOn ?? {}, theirs.dependsOn ?? {})) return false;
    const data = [...PARTS, ...PART_MAPS];
    return deepEqual(omit(this.#fields, data), omit(other.#fields, data));
  }
}

brandClass(DeploymentComponent, 'DeploymentComponent');
