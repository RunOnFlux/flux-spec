import { SyncMode } from '../SyncMode.js';
import { deepFreeze } from '../deepFreeze.js';
import { utf8ByteLength } from '../bytes.js';
import { imageFitsRootFs } from '../imageFit.js';
import { componentHostDiskGb } from '../resourceTotals.js';
import { DomainObject } from '../DomainObject.js';

/** @import { AppComponentBaseFields } from './types.js' */

/**
 * The names a container answers to on its OWN app network. Free functions, not only
 * class methods: the docker layer derives these from a container's identity LABELS
 * when it reattaches one, and both paths must spell them identically.
 *
 * @param {{component: string, appName: string, replica?: string|null|undefined}} parts
 * @returns {string[]}
 */
export function networkAliasesFor({ component, appName, replica = null }) {
  const short = replica != null ? [component, `${replica}.${component}`] : [component];
  return [...short, ...qualifiedNetworkAliasesFor({ component, appName, replica })];
}

/**
 * The names it answers to on ANOTHER app's network — app-qualified only.
 *
 * @param {{component: string, appName: string, replica?: string|null|undefined}} parts
 * @returns {string[]}
 */
export function qualifiedNetworkAliasesFor({ component, appName, replica = null }) {
  const qualified = `${component}.${appName}`;
  return replica != null ? [qualified, `${replica}.${component}.${appName}`] : [qualified];
}

/**
 * The app's private docker network.
 *
 * Built from the identity for the same reason the container name is: a network is
 * durable state, and a name is a lease — so a network named for one would be
 * inherited by whoever registers the name next. Falls back to the name when there is
 * no identity, which is what an app registered before identities were minted has, and
 * keeps that app's existing network exactly as it is.
 *
 * @param {{identity?: string|null|undefined, appName: string}} parts
 * @returns {string}
 */
export function appNetworkNameFor({ identity = null, appName }) {
  return `fluxDockerNetwork_${identity ?? appName}`;
}

/**
 * What the container calls itself. Undotted — docker reads a dot in a hostname as a
 * domain split.
 *
 * @param {{component: string, replica?: string|null|undefined}} parts
 * @returns {string}
 */
export function containerHostnameFor({ component, replica = null }) {
  return replica != null ? `${replica}_${component}` : component;
}

/**
 * A member every version provides from what it stores; the base has nothing to
 * answer it with.
 *
 * @param {string} member
 * @returns {never}
 */
function versionProvides(member) {
  throw new Error(`Not implemented: ${member} — each component version provides it`);
}

/**
 * Abstract base class for app components.
 *
 * Each version is a sibling — they all implement the same interface but
 * each independently defines its own field mapping. Legacy versions (v4-v8)
 * map old field names (repotag, ram, hdd, etc.) to the base interface.
 *
 * Immutable after construction.
 *
 * @template {AppComponentBaseFields} [F=AppComponentBaseFields] - what the version stores
 */
export class AppComponentBase extends DomainObject {
  /** @type {Readonly<F>} */
  #fields;

  /**
   * @param {F} fields - what the version stores, frozen deeply
   * @throws {Error} when constructed directly: the class is abstract
   */
  constructor(fields) {

    super();
    if (new.target === AppComponentBase) {
      throw new Error('AppComponentBase is abstract — use a version class');
    }
    // Deep, not shallow: a shallow freeze locks the bag but leaves env, ports,
    // cmd and every other nested value writable — and those are exactly what
    // the signed content hash covers.
    this.#fields = deepFreeze({ ...fields });
  }

  /**
   * Read a field the version stored. Its own getters use this; not part of the
   * public interface.
   * @template {keyof F} K
   * @param {K} name
   * @returns {F[K]}
   */
  _field(name) {
    return this.#fields[name];
  }

  // ── Base interface — all versions must expose these ─────────────────────

  /** @returns {string} */
  get name() { return this._field('name'); }
  /** @returns {string|null} */
  get description() { return this._field('description'); }
  /** @returns {string} the image reference */
  get image() { return this._field('image'); }
  /** @returns {string|null} credentials for a private registry; empty or null when none */
  get imageAuth() { return this._field('imageAuth'); }
  /** @returns {number} cores */
  get cpu() { return this._field('cpu'); }
  /** @returns {number} MB */
  get memory() { return this._field('memory'); }
  /** @returns {string[]} frozen */
  get cmd() { return this._field('cmd'); }
  /** @returns {string[]} frozen */
  get entrypoint() { return this._field('entrypoint'); }
  /** @returns {number} */
  get swapGb() { return versionProvides('swapGb'); }
  /** @returns {number} */
  get rootFsGb() { return versionProvides('rootFsGb'); }
  // Legacy (v1-v8) treats rootFsGb as a flat writable-layer floor — the image is
  // not counted against it, so the writable cap is not image-subtracted. v9
  // (AppComponentV9) overrides this: rootFsGb budgets image + writable.
  /** @returns {boolean} */
  get rootFsIncludesImage() { return false; }
  /** @returns {import('./ComponentPersistentStorage.js').ComponentPersistentStorage} */
  get persistentStorage() { return versionProvides('persistentStorage'); }
  /** @returns {Readonly<Record<string, import('./Port.js').Port>>} frozen */
  get ports() { return versionProvides('ports'); }
  /**
   * The ports whose keys are names the owner wrote, as `ports` keyed by them.
   * A platform variable is derived from a port only through a name the owner
   * can look up; a class whose keys are labels it made up answers none.
   * @returns {Readonly<Record<string, import('./Port.js').Port>>}
   */
  get namedPorts() { return {}; }

  /**
   * The predecessor component this one continues; null on a version without renames.
   * @returns {string|null}
   */
  get renamedFrom() { return null; }
  // v9-only: mesh-advertised internal named ports. Legacy (v1-v8) components
  // never carry the field, so this reads undefined there.
  /** @returns {Readonly<Record<string, import('./Port.js').MeshPort>>|undefined} */
  get meshPorts() { return undefined; }
  /**
   * The load-balancing entries by port key: v9 load balancers on v9, legacy routes on
   * a legacy component.
   * @returns {Readonly<Record<string, import('../lb/LoadBalancerProvider.js').LoadBalancerProvider>>|null} null when none
   */
  get loadBalancing() { return versionProvides('loadBalancing'); }
  /** @returns {Readonly<Record<string, string>>} */
  get env() { return versionProvides('env'); }
  /** @returns {Readonly<Record<string, string>>|undefined} undefined on a version without the field */
  get secretEnvironment() { return undefined; }
  /** @returns {boolean} */
  get init() { return versionProvides('init'); }
  /** @returns {boolean} */
  get autoUpdate() { return versionProvides('autoUpdate'); }
  /** @returns {'always'|'onFailure'|'never'} */
  get restartPolicy() { return versionProvides('restartPolicy'); }
  /** @returns {import('./lifecycle.js').ShutdownSettings|null} */
  get shutdown() { return versionProvides('shutdown'); }
  /** @returns {import('./lifecycle.js').PreStopHook|null} */
  get preStop() { return versionProvides('preStop'); }
  /** @returns {import('./lifecycle.js').LivenessProbe|null} */
  get livenessProbe() { return versionProvides('livenessProbe'); }
  /** @returns {Readonly<Record<string, import('./Dependency.js').Dependency>>|null} by sibling name; null when none */
  get dependsOn() { return versionProvides('dependsOn'); }

  /**
   * The component view a given replica deploys — a component, so the whole
   * interface is there and not only the data fields. Per-replica overrides are
   * a v9 concept (AppComponentV9 overrides this with the deep-merge, and
   * returns a component from either branch); on every other version a
   * component is its own effective view for any replica, so the base returns
   * the component unchanged. Total on the interface — no caller needs to know
   * which version it holds, nor whether the replica it asked about happens to
   * carry an override.
   *
   * @param {string|null} [replicaName]
   * @returns {AppComponentBase} the effective component view
   */
  effectiveForReplica(replicaName) {
    return this;
  }

  /**
   * Container identifier for this component within the named app:
   * `compName_appName`, matching legacy FluxOS naming for compose (v4+)
   * components — even when the component shares the app's name. Flat
   * (v1-v3) components override: there the component IS the app and the
   * identifier is the bare app name.
   *
   * A named replica ALWAYS qualifies the identifier (`compName_appName_replica`),
   * alone on its node or not: qualify-on-co-location-only would change the
   * existing replica's identity the moment a sibling lands on its node — a
   * recreate of an innocent running replica on every scale-up. Loose instances
   * never qualify. Replica names cannot contain `_` (schema), so the appended
   * segment is unambiguous.
   *
   * @param {string} appName
   * @param {string|null} [replica] - bound replica name (pinned placement)
   * @param {string|null} [identity] - the app-identity segment to build from,
   *   when the caller holds one. The name is a lease and can pass to another
   *   owner; an identity belongs to one registration for its whole life. Absent,
   *   the name is used, which is correct for every caller that has no identity
   *   to state.
   * @param {string|null} [key] - the component's key (componentKeysFor), which
   *   names the component's container, data and folder for its life whatever it
   *   is called. Absent, the name is used, which is a component's key until it
   *   first takes one.
   * @returns {string}
   */
  containerIdentifier(appName, replica = null, identity = null, key = null) {
    const segment = identity ?? appName;
    const component = key ?? this.name;
    return replica != null ? `${component}_${segment}_${replica}` : `${component}_${segment}`;
  }

  // ── Network naming ─────────────────────────────────────────────────────
  // A container's docker NAME is built from the app's minted identity, which does not
  // exist when a spec is written and changes on re-registration — so it can never be
  // the address one app writes for another. These names can: every part is a field the
  // author chose. Dots, not underscores, so each part is its own DNS label and the
  // schema's per-field caps are the only limit that applies.

  /**
   * What this container answers to on ITS OWN app network.
   *
   * @param {string} appName
   * @param {string|null} [replica] - bound replica name (pinned placement)
   * @returns {string[]} the short forms, then the app-qualified ones
   */
  networkAliases(appName, replica = null) {
    return networkAliasesFor({ component: this.name, appName, replica });
  }

  /**
   * What this container answers to on ANOTHER app's network.
   *
   * App-qualified only: a container attached to a network it does not own must not
   * answer to the bare component name there, or two apps that both have a `web` make
   * each other's short name ambiguous the moment they are linked.
   *
   * @param {string} appName
   * @param {string|null} [replica] - bound replica name (pinned placement)
   * @returns {string[]}
   */
  qualifiedNetworkAliases(appName, replica = null) {
    return qualifiedNetworkAliasesFor({ component: this.name, appName, replica });
  }

  /**
   * The container's own name for itself. Undotted: docker reads a dot in a hostname as
   * a domain split, so `s1.web` would leave the container seeing itself as `s1` in
   * domain `web`. Docker registers the hostname as an alias too, so it resolves as
   * well, at no cost.
   *
   * @param {string|null} [replica] - bound replica name (pinned placement)
   * @returns {string}
   */
  containerHostname(replica = null) {
    return containerHostnameFor({ component: this.name, replica });
  }

  // ── Port helpers ───────────────────────────────────────────────────────

  /**
   * @param {string} name - the port's key
   * @returns {import('./Port.js').Port|undefined}
   */
  getPort(name) { return (this.ports || {})[name]; }

  /** @returns {string[]} */
  portNames() { return Object.keys(this.ports || {}); }

  /** @returns {[string, import('./Port.js').Port][]} */
  portEntries() { return Object.entries(this.ports || {}); }

  /** @returns {number} */
  portCount() { return Object.keys(this.ports || {}).length; }

  /**
   * Unique host port numbers for this component, sorted ascending.
   * @returns {number[]}
   */
  hostPorts() {
    const seen = new Set();
    for (const p of Object.values(this.ports || {})) {
      seen.add(p.hostPort);
    }
    return [...seen].sort((a, b) => a - b);
  }

  /**
   * Unique container port numbers for this component, sorted ascending.
   * @returns {number[]}
   */
  containerPorts() {
    const seen = new Set();
    for (const p of Object.values(this.ports || {})) {
      seen.add(p.containerPort);
    }
    return [...seen].sort((a, b) => a - b);
  }

  // ── Load-balancing helpers ─────────────────────────────────────────────

  /**
   * Whether a load-balancing entry carries the owner's intent to publish that port.
   *
   * An owner opts in per port, so every entry here is a deliberate choice. Legacy
   * components cannot express the distinction and synthesize an entry for every declared
   * port, so they override this to true and their entries mean nothing more than "a port
   * exists". A consumer that drops ports an owner never meant to publish must leave
   * alone any component this returns false for — those were asked for.
   *
   * @returns {boolean} True if entries are synthesized per port rather than chosen.
   */
  routesEveryPort() {
    return false;
  }

  // ── Syncthing helpers ──────────────────────────────────────────────────

  /** @returns {boolean} True if this component has syncthing enabled (any mode). */
  hasSyncthing() {
    return !!this.persistentStorage?.sync;
  }

  /** @returns {boolean} True if this component uses activeStandby syncthing. */
  hasActiveStandbySyncthing() {
    return this.persistentStorage?.sync?.mode === SyncMode.ACTIVE_STANDBY;
  }

  /** @returns {boolean} True if this component's data must finish syncing before its first start. */
  requiresSyncBeforeStart() {
    return this.persistentStorage?.sync?.mode === SyncMode.SYNC_FIRST;
  }

  // ── Env helpers ───────────────────────────────────────────────────────

  /**
   * @param {string} name
   * @returns {string|undefined}
   */
  getEnv(name) { return (this.env || {})[name]; }

  /** @returns {string[]} */
  envNames() { return Object.keys(this.env || {}); }

  /** @returns {[string, string][]} */
  envEntries() { return Object.entries(this.env || {}); }

  /** @returns {number} */
  envCount() { return Object.keys(this.env || {}).length; }

  // ── DependsOn helpers ─────────────────────────────────────────────────

  /**
   * @param {string} name - the sibling's name
   * @returns {import('./Dependency.js').Dependency|undefined}
   */
  getDependency(name) { return this.dependsOn ? this.dependsOn[name] : undefined; }

  /** @returns {string[]} */
  dependencyNames() { return this.dependsOn ? Object.keys(this.dependsOn) : []; }

  /** @returns {[string, import('./Dependency.js').Dependency][]} */
  dependencyEntries() { return this.dependsOn ? Object.entries(this.dependsOn) : []; }

  // ── Resource helpers ──────────────────────────────────────────────────

  // ── Size helpers ──────────────────────────────────────────────────────

  /**
   * @param {Readonly<Record<string, unknown>>|null|undefined} map
   * @returns {number}
   */
  static #mapByteSize(map) {
    if (!map) return 0;
    let size = 0;
    for (const [k, v] of Object.entries(map)) {
      size += utf8ByteLength(k) + utf8ByteLength(String(v));
    }
    return size;
  }

  /** @returns {number} */
  envSizeBytes() { return AppComponentBase.#mapByteSize(this.env); }

  /** @returns {number} */
  secretEnvSizeBytes() { return AppComponentBase.#mapByteSize(this.secretEnvironment); }

  /** @returns {number} */
  cmdSizeBytes() { return AppComponentBase.#arrayByteSize(this.cmd); }

  /** @returns {number} */
  entrypointSizeBytes() { return AppComponentBase.#arrayByteSize(this.entrypoint); }

  /** @returns {number} */
  preStopCmdSizeBytes() {
    const ps = this.preStop;
    return ps && ps.cmd ? AppComponentBase.#arrayByteSize(ps.cmd) : 0;
  }

  /** @returns {number} */
  livenessProbeCmdSizeBytes() {
    const probe = this.livenessProbe;
    return probe && probe.cmd ? AppComponentBase.#arrayByteSize(probe.cmd) : 0;
  }

  /**
   * @param {readonly string[]|null|undefined} arr
   * @returns {number}
   */
  static #arrayByteSize(arr) {
    if (!arr || arr.length === 0) return 0;
    let size = 0;
    for (const s of arr) size += utf8ByteLength(s);
    return size;
  }

  // ── Resource helpers ──────────────────────────────────────────────────

  /**
   * Total host disk allocation: persistentStorage.sizeGb + rootFsGb + swapGb.
   * rootFsGb is the container root filesystem budget (image + writable layer).
   * Delegates to the one definition of the formula, which reads each of the
   * three permissively — see componentHostDiskGb.
   * @returns {number}
   */
  reservableHostDiskGb() {
    return componentHostDiskGb(this);
  }

  /**
   * Whether a pulled image of `imageBytes` on-disk fits this component's rootFs
   * budget. Legacy treats rootFsGb as a flat writable floor that excludes the
   * image, so the image is unconstrained here (its size is bounded separately by
   * the image-size limit) — always fits. v9 budgets rootFsGb as image + writable,
   * so the image must not exceed it. The version difference is the
   * `rootFsIncludesImage` trait alone — callers stay version-blind. The two-arg
   * call is the imageFit primitive, not this method.
   * @param {number} imageBytes - measured on-disk image size in bytes
   * @returns {boolean}
   */
  imageFitsRootFs(imageBytes = 0) {
    if (!this.rootFsIncludesImage) return true;
    return imageFitsRootFs(this.rootFsGb, imageBytes);
  }
}
