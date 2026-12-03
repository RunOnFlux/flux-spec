import path from 'path';
import { sumResourceTotals, componentDependencyEdges, appNetworkNameFor } from '@runonflux/flux-spec';
import { DeploymentComponent } from './DeploymentComponent.js';
import { CONTAINER_TLS_DIR, hostTlsDir, requiresBackendTls } from './platformTls.js';

/** @typedef {import('./types.js').DeployableSpec} DeployableSpec */
/** @typedef {import('./types.js').DeploymentOptions} DeploymentOptions */
/** @typedef {import('./types.js').DeploymentSpecFields} DeploymentSpecFields */
/** @typedef {import('./types.js').DeploymentComponentFields} DeploymentComponentFields */
/** @typedef {import('./types.js').DeploymentMount} DeploymentMount */
/** @typedef {import('./types.js').DeploymentLbEntry} DeploymentLbEntry */
/** @typedef {import('./types.js').DeploymentRoute} DeploymentRoute */
/** @typedef {import('./types.js').HostPortBinding} HostPortBinding */
/** @typedef {import('./types.js').MountPerms} MountPerms */
/** @typedef {import('./types.js').ResolvedLbEntry} ResolvedLbEntry */
/** @typedef {import('./types.js').RecordedNames} RecordedNames */
/** @typedef {import('@runonflux/flux-spec').AppComponent} AppComponent */
/** @typedef {import('@runonflux/flux-spec').ComponentPersistentStorage} ComponentPersistentStorage */
/** @typedef {import('@runonflux/flux-spec').DependencyEdge} DependencyEdge */

/**
 * One component's fields, normalized from the spec before its mounts, ports
 * and load balancing are resolved.
 * @typedef {Omit<DeploymentComponentFields, 'name'|'appName'|'dir'|'storage'|'mounts'|'contentBlobs'|'contentSlots'
 *   |'injectedSyncExcludes'|'injectedContentFiles'|'portBindings'|'hostPortBindings'|'hostPorts'|'loadBalancing'|'sync'>
 *   & {persistentStorage: ?ComponentPersistentStorage, loadBalancing: Record<string, DeploymentLbEntry>}} NormalizedComponent
 */

/**
 * DeploymentSpec — Docker-relevant projection from a CanonicalSpec.
 *
 * Resolves abstract mount source names into concrete host filesystem paths.
 * Merges port→loadBalancing. Computes startup ordering from the dependency graph.
 * Always decrypted, read-only, never persisted.
 */
export class DeploymentSpec {
  /** @type {string} */
  #appName;
  /** @type {string} */
  #identity;
  /** @type {Readonly<Record<string, DeploymentComponent>>} */
  #components;
  /** @type {readonly string[]} */
  #startupOrder;
  /** @type {?Readonly<import('@runonflux/flux-spec').TelemetryEntry>} */
  #telemetry;
  /** @type {readonly string[]} */
  #linkedApps;

  /** @type {ReadonlyArray<Readonly<[string, Readonly<DependencyEdge>]>>} */
  #appDependencies;
  /** @type {boolean} */
  #meshEnabled;
  /** @type {?string} */
  #replica;

  /**
   * Build a DeploymentSpec from any READABLE spec view — a cleartext
   * FluxAppSpec instance or an OpenedSpec (projected through its
   * read-through delegates; the inner spec is never extracted). A sealed
   * (still-encrypted) spec refuses with an actionable error.
   *
   * @param {DeployableSpec} spec - The spec instance
   * @param {string} appsFolder - Host apps folder (e.g. /dat/var/lib/fluxos/flux-apps)
   * @param {DeploymentOptions} opts
   * @returns {DeploymentSpec}
   */
  static fromSpec(spec, appsFolder, opts) {
    if (!opts || !('replica' in opts)) {
      throw new Error('DeploymentSpec.fromSpec requires an explicit replica (null for the declared view)');
    }
    const {
      replica, identity, registrationVersion, names, componentKeys,
    } = opts;
    if (registrationVersion !== undefined && !(Number.isInteger(registrationVersion) && registrationVersion >= 1)) {
      throw new Error('DeploymentSpec.fromSpec: registrationVersion must be a version number');
    }
    if (names !== undefined) assertRecordedNames(names);
    // `sealed` is the readability question ("are your contents still
    // ciphertext?"), answered by the object itself — NOT `isEncrypted`, which
    // is the app-identity fact and stays true on the (readable) decrypted view.
    if (spec && spec.sealed) {
      throw new Error(`DeploymentSpec.fromSpec requires a decrypted spec (got ${spec?.constructor?.name}); call resolveSpec()/decrypt() first`);
    }
    const specComponents = spec && spec.components;
    // A readable spec always exposes components (v1-v3 synthesize a single
    // entry). Missing components here means a malformed/unsupported input.
    if (specComponents == null) {
      throw new Error(`DeploymentSpec.fromSpec: spec has no components (version ${spec && spec.version})`);
    }
    const appName = spec.name;
    const componentNames = Object.keys(specComponents);
    if (componentKeys !== undefined) assertComponentKeys(componentKeys, componentNames);

    // Build normalized component data from class getters.
    // loadBalancing entries may be class instances (v9 LoadBalancerProvider)
    // or plain objects (legacy) — normalize via toCanonical() when available.
    /** @type {Record<string, NormalizedComponent>} */
    const normalized = {};
    for (const [compName, comp] of Object.entries(specComponents)) {
      const rawLb = comp.loadBalancing || {};
      /** @type {Record<string, DeploymentLbEntry>} */
      const lb = {};
      for (const [portName, lbEntry] of Object.entries(rawLb)) {
        lb[portName] = typeof lbEntry.toCanonical === 'function'
          ? lbEntry.toCanonical()
          : /** @type {DeploymentLbEntry} */ ({ .../** @type {object} */ (lbEntry) });
      }

      // A replica deploys the component's EFFECTIVE view — the component with
      // its per-replica override applied (a component without overrides is its
      // own effective view). The override allowlist admits only
      // ports.*.hostPort and env.*, so those are the only fields read from it;
      // everything else projects from the component as declared. A field added
      // to the allowlist must be added here.
      const effective = comp.effectiveForReplica(replica);

      // The names recorded for a component the node has started on are its
      // names; the registration names a component it has not.
      const componentKey = componentKeys?.get(compName) ?? compName;
      const recorded = names && Object.hasOwn(names, componentKey) ? names[componentKey] ?? null : null;
      /** @type {?string|undefined} */
      let syncFolderId;
      if (recorded) syncFolderId = recorded.syncFolderId;
      else if (registrationVersion !== undefined) syncFolderId = syncFolderIdFor(comp, appName, replica, identity ?? null, registrationVersion, componentKey);
      else if (names !== undefined) syncFolderId = null;
      // A container of an app registered before v9 was addressed by its 8.x name,
      // on its own network and on every network it is linked to, and keeps that
      // name as an alias for the app's life: a sibling or a linked app configured
      // with it goes on resolving it. The 8.x name is the folder id, fixed by the
      // same registration, so a recorded component keeps it where its recorded
      // aliases hold the folder id.
      /** @type {string[]} */
      let keptAliases = [];
      if (recorded) keptAliases = recorded.syncFolderId !== null && recorded.aliases.includes(recorded.syncFolderId) ? [recorded.syncFolderId] : [];
      else if (registrationVersion !== undefined && registrationVersion < 9) keptAliases = [/** @type {string} */ (syncFolderId)];

      normalized[compName] = {
        // A bound replica qualifies the identifier (compName_identity_replica) -
        // named replicas carry qualified identity always, loose instances never.
        // identity is passed through rather than substituted for appName so each
        // component class keeps its own rule for what an absent one falls back to.
        identifier: comp.containerIdentifier(appName, replica, identity ?? null, componentKey),
        componentKey,
        ...(syncFolderId === undefined ? {} : { syncFolderId }),
        // Addressing, resolved here so no consumer re-derives it: what this container
        // answers to on its own app network, what it answers to on someone else's, and
        // what it calls itself. Built from the app NAME, deliberately — a DNS alias is
        // re-set at every attach and stored nowhere, so it is the one place a lease is
        // safe.
        networkAliases: recorded ? [...recorded.aliases] : [...comp.networkAliases(appName, replica), ...keptAliases],
        networkName: appNetworkNameFor({ identity: identity ?? null, appName }),
        identity: identity ?? null,
        qualifiedNetworkAliases: [...comp.qualifiedNetworkAliases(appName, replica), ...keptAliases],
        hostname: comp.containerHostname(replica),
        replica,
        image: comp.image,
        imageAuth: comp.imageAuth || '',
        cpu: comp.cpu,
        memory: comp.memory,
        swapGb: comp.swapGb,
        rootFsGb: comp.rootFsGb,
        rootFsIncludesImage: comp.rootFsIncludesImage,
        persistentStorage: comp.persistentStorage,
        ports: effective.ports || {},
        namedPorts: effective.namedPorts,
        meshPorts: comp.meshPorts || {},
        loadBalancing: lb,
        routesEveryPort: comp.routesEveryPort(),
        env: effective.env || {},
        secretEnvironment: comp.secretEnvironment || {},
        cmd: comp.cmd || [],
        entrypoint: comp.entrypoint || [],
        init: comp.init !== undefined ? comp.init : true,
        autoUpdate: comp.autoUpdate !== undefined ? comp.autoUpdate : true,
        restartPolicy: comp.restartPolicy !== undefined ? comp.restartPolicy : 'always',
        shutdown: comp.shutdown || null,
        preStop: comp.preStop || null,
        livenessProbe: comp.livenessProbe || null,
        dependsOn: comp.dependsOn || null,
      };
    }

    // Build dependency graph for startup ordering
    const graph = componentDependencyEdges(normalized);
    const startupOrder = topologicalSort(graph, componentNames);

    // Resolve each component. The identifier map lets cross-component
    // mounts resolve their source dir through the sibling's identifier
    // instead of re-deriving the naming rule.
    const identifiers = new Map(Object.entries(normalized).map(([compName, comp]) => [compName, comp.identifier]));
    /** @type {Record<string, DeploymentComponent>} */
    const components = {};
    for (const [compName, comp] of Object.entries(normalized)) {
      components[compName] = resolveComponent(compName, comp, appName, appsFolder, identifiers);
    }

    // Telemetry is a spec-level concern (one sink per app, not per
    // container), so it lives at the top of the deployment view rather
    // than inside each component. Flattened to a plain object so FluxOS
    // can route it without reaching back into the spec class hierarchy.
    const telemetry = spec.telemetry === null || spec.telemetry === undefined
      ? null
      : (typeof spec.telemetry.toCanonical === 'function'
        ? spec.telemetry.toCanonical()
        : /** @type {import('@runonflux/flux-spec').TelemetryEntry} */ ({ .../** @type {object} */ (spec.telemetry) }));

    // The apps this app shares a docker network with — its network-bearing
    // dependencies edges, an app-level concern like telemetry: each maps to a
    // docker network the app's containers must be attached to, so it rides
    // the resolved view for runtime consumers (network-membership
    // convergence, the install-time attach).
    const linkedApps = spec.linkedAppNames();

    // Whether the app joins the mesh overlay (network.mesh) — an app-level
    // runtime concern like linkedApps: it decides container-creation inputs
    // (resolver chain, presented address) and gates the mesh converge, so it
    // rides the resolved view rather than being re-derived by consumers.
    const meshEnabled = spec.network?.mesh === true;

    // The full app-level dependency edges, for runtime consumers that need
    // more than the network projection: the reconciler's cross-app start
    // gates (after/condition) and boundTo coupling read strength and ordering
    // off the resolved view, the same reason linkedApps rides it.
    const appDependencies = typeof spec.dependencyEntries === 'function'
      ? spec.dependencyEntries() : [];

    return new DeploymentSpec({
      appName, components, startupOrder, telemetry, linkedApps, appDependencies, meshEnabled, replica, identity,
    });
  }

  /**
   * @param {DeploymentSpecFields} fields
   */
  constructor({
    appName, components, startupOrder, telemetry = null, linkedApps = [], appDependencies = [],
    meshEnabled = false, replica = null, identity = null,
  }) {
    this.#appName = appName;
    this.#identity = identity ?? appName;
    this.#components = Object.freeze(components);
    this.#startupOrder = Object.freeze([...startupOrder]);
    this.#telemetry = telemetry === null ? null : Object.freeze({ ...telemetry });
    this.#linkedApps = Object.freeze([...linkedApps]);
    this.#appDependencies = Object.freeze(appDependencies.map(
      ([target, edge]) => /** @type {Readonly<[string, Readonly<DependencyEdge>]>} */ (Object.freeze([target, Object.freeze({ ...edge })])),
    ));
    this.#meshEnabled = meshEnabled === true;
    this.#replica = replica;
    Object.freeze(this);
  }

  get appName() { return this.#appName; }

  /**
   * The app-identity segment this view's container identifiers were built from.
   *
   * Resolved, never null: an app that stated no identity had its identifiers
   * built from its name, so that is what this reports. It is the value that
   * distinguishes two apps which happen to share a NAME — one expiring and its
   * re-registration — where the name itself cannot.
   * @returns {string}
   */
  get identity() { return this.#identity; }

  /**
   * The app's private docker network. Named from the identity, so it cannot be
   * inherited by whoever registers the name next; falls back to the name for an app
   * that has no identity, leaving its existing network untouched.
   * @returns {string}
   */
  get networkName() { return appNetworkNameFor({ identity: this.#identity, appName: this.#appName }); }
  get components() { return this.#components; }

  /**
   * The named replica this deployment view was resolved for, or null for a
   * loose instance. Also carried per component (DeploymentComponent.replica).
   * @returns {string|null}
   */
  get replica() { return this.#replica; }

  /** Component names in startup order (dependencies first) */
  get startupOrder() { return this.#startupOrder; }

  /**
   * Telemetry sink configuration (plain object, discriminated by
   * `provider`) or null. FluxOS routes it per app.
   * @returns {?Readonly<import('@runonflux/flux-spec').TelemetryEntry>}
   */
  get telemetry() { return this.#telemetry; }

  /**
   * Names of the apps this app shares a docker network with — its
   * network-bearing dependencies edges (normalized: deduped, self-reference
   * excluded). Each maps to a docker network `fluxDockerNetwork_<name>` the
   * app's containers should be attached to.
   * @returns {readonly string[]}
   */
  get linkedApps() { return this.#linkedApps; }

  /**
   * The app-level dependency edges, as normalized [targetName, edge] pairs
   * (empty for spec versions without them). linkedApps is this list's
   * network-bearing projection; consumers needing strength, ordering, or
   * onRemove read the edges here.
   * @returns {ReadonlyArray<Readonly<[string, Readonly<DependencyEdge>]>>}
   */
  get appDependencies() { return this.#appDependencies; }

  /**
   * Whether this app joins the mesh overlay (network.mesh). False for every
   * spec version without the field.
   * @returns {boolean}
   */
  get meshEnabled() { return this.#meshEnabled; }

  /**
   * @param {string} name
   * @returns {DeploymentComponent|undefined}
   */
  getComponent(name) { return Object.hasOwn(this.#components, name) ? this.#components[name] : undefined; }

  /**
   * The component whose container identifier matches, or undefined — the exact
   * inverse of containerIdentifier, for callers holding an identifier rather than
   * a component name. Pure lookup, no string parsing.
   * @param {string} identifier
   * @returns {DeploymentComponent|undefined}
   */
  componentForIdentifier(identifier) {
    return Object.values(this.#components).find((c) => c.identifier === identifier);
  }

  /**
   * The identity segment of a container identifier: `[1]` of
   * `component_identity[_replica]`, or the whole of a flat (v1-v3) identifier,
   * which is the identity itself. Every segment forbids `_`, so the split is
   * exact. It is what an app's containers are NAMED from and what its network
   * is named from; it is the app's name only where no identity was minted, and
   * turning it into an app means asking a store.
   *
   * @param {string} identifier
   * @returns {string}
   */
  static identityFromIdentifier(identifier) {
    const parts = identifier.split('_');
    return parts.length <= 1 ? identifier : /** @type {string} */ (parts[1]);
  }

  /**
   * The identity segment, under the name its callers still use. See identityFromIdentifier.
   * @param {string} identifier
   * @returns {string}
   */
  static appNameFromIdentifier(identifier) {
    return DeploymentSpec.identityFromIdentifier(identifier);
  }

  /**
   * The replica name encoded in a container identifier, or null for an
   * unqualified (loose or legacy) identifier. The string-rule inverse of
   * containerIdentifier's qualified form; same segment guarantees as
   * appNameFromIdentifier.
   * @param {string} identifier
   * @returns {string|null}
   */
  static replicaFromIdentifier(identifier) {
    const parts = identifier.split('_');
    return parts.length >= 3 ? /** @type {string} */ (parts[2]) : null;
  }

  /** @returns {number} */
  componentCount() { return Object.keys(this.#components).length; }

  /**
   * @param {{ reverse?: boolean }} [opts]
   * @returns {[string, DeploymentComponent][]}
   */
  componentEntries({ reverse = false } = {}) {
    const order = reverse ? [...this.#startupOrder].reverse() : this.#startupOrder;
    return order.map((name) => [name, /** @type {DeploymentComponent} */ (this.#components[name])]);
  }

  /**
   * Reverse dependency lookup: names of components whose dependsOn includes `name`.
   * The reconciler uses this to re-enqueue dependents when a dependency's state changes.
   * @param {string} name
   * @returns {string[]}
   */
  dependentsOf(name) {
    /** @type {string[]} */
    const dependents = [];
    for (const [compName, comp] of Object.entries(this.#components)) {
      if (comp.dependencyEntries().some(([depName]) => depName === name)) {
        dependents.push(compName);
      }
    }
    return dependents;
  }

  /**
   * How big this app is, in the one shape every spec type answers in — the
   * readable vantage of the question `SealedSpecV9.resourceTotals()` answers
   * from its cleartext summary. Both carry the raw declared totals and the full
   * host footprint (`hostDiskGb`), because callers want each and a caller that
   * derives the second from the first tends to forget a term.
   *
   * @returns {import('@runonflux/flux-spec').ResourceTotals}
   */
  resourceTotals() {
    return sumResourceTotals(this.#components);
  }

  /**
   * Total host disk to reserve for the whole app: storage + rootFsGb + swapGb
   * summed across components, where rootFsGb is the container root filesystem
   * budget (image + writable layer). This is the full footprint the node must
   * hold, distinct from resourceTotals().storageGb (the raw declared persistent
   * sizes). Parity with FluxAppSpecBase.reservableHostDiskGb().
   *
   * @returns {number} GB
   */
  reservableHostDiskGb() {
    return this.resourceTotals().hostDiskGb;
  }

  /** @returns {string[]} every component's image */
  allImages() {
    return Object.values(this.#components).map((c) => c.image);
  }

  /**
   * Unique set of host port numbers across all components — used for
   * port-collision detection and "is this port in use" queries. Legacy
   * v1-v8 specs synthesize tcp+udp entries for each port; this dedupes
   * them to the underlying port numbers.
   *
   * @returns {number[]} Host port numbers, unique, sorted ascending.
   */
  allHostPorts() {
    /** @type {Set<number>} */
    const seen = new Set();
    for (const c of Object.values(this.#components)) {
      for (const b of c.hostPortBindings) seen.add(b.hostPort);
    }
    return [...seen].sort((a, b) => a - b);
  }

  /**
   * Whether any component must finish syncing its data before it first starts.
   *
   * The declaration is per component and the question is per app — a router
   * deciding when to send traffic wants one answer for the whole thing. It is
   * asked here rather than folded at the call site because a consumer that
   * derives a spec fact for itself is a second reading of the spec: version
   * differences, and which sync modes count, are this library's to know.
   *
   * @returns {boolean}
   */
  requiresSyncBeforeStart() {
    return Object.values(this.#components).some((c) => c.requiresSyncBeforeStart());
  }

  /**
   * Whether any component runs the active-standby sync mode, which is what
   * decides whether the app is routed one-instance-at-a-time.
   *
   * @returns {boolean}
   */
  hasActiveStandbySyncthing() {
    return Object.values(this.#components).some((c) => c.hasActiveStandbySyncthing());
  }


  /**
   * Every (hostPort, protocol) pair across all components — used for
   * UPnP announcement and UFW rule generation. Legacy v1-v8 specs
   * yield both tcp and udp entries per declared port (preserving
   * historical platform behavior); v9 yields what the user declared.
   *
   * @param {{protocol?: 'tcp'|'udp'}} [opts]
   * @returns {HostPortBinding[]}
   */
  allHostPortBindings({ protocol } = {}) {
    /** @type {HostPortBinding[]} */
    const out = [];
    for (const c of Object.values(this.#components)) {
      for (const b of c.hostPortBindings) {
        if (!protocol || b.protocol === protocol) out.push(b);
      }
    }
    return out;
  }

  /**
   * The app's load-balancer routes for ONE provider, flattened across components —
   * one entry per (component, port) loadBalancing entry, the unit a load balancer
   * renders. Each route is tagged with its componentName + portKey and carries the
   * merged loadBalancing fields (provider, mode, customDomains, managedCertificates,
   * hostPort, and any v9 tunables), so a consumer iterates routes directly instead of
   * walking components → loadBalancing by hand. customDomains carries the field as
   * declared — null when the route has no custom domain, otherwise a non-empty array
   * of individual domains, the same two shapes on every version. A caller that wants
   * something to iterate unconditionally reads getRoutedDomains(), which folds null
   * to an empty array.
   *
   * The provider is REQUIRED, and that is the point. Different providers are served by
   * different services — haproxy routes belong to the load balancer, powerdns routes to
   * the DNS manager — and an entry names which one its owner asked for. A caller that
   * took the whole list would render routes another service owns: an app that asked to
   * be reached by DNS instead of through a proxy would get both, and nothing would
   * report it. Naming the provider makes that a decision rather than an omission.
   *
   * @param {string} provider the provider whose routes the caller serves, e.g. 'haproxy'
   * @returns {DeploymentRoute[]}
   */
  routes(provider) {
    if (!provider) {
      throw new TypeError(
        'DeploymentSpec.routes(provider) requires the provider whose routes you serve '
        + "(e.g. 'haproxy'). Rendering every provider's routes serves an app twice.",
      );
    }
    /** @type {DeploymentRoute[]} */
    const out = [];
    for (const [componentName, component] of Object.entries(this.#components)) {
      const lb = component.loadBalancing || {};
      // `inferred` distinguishes a route the owner opted into from one synthesized
      // because the spec version routes every port. A consumer dropping ports that were
      // never meant to be published must only ever drop inferred ones.
      const inferred = component.routesEveryPort === true;
      for (const [portKey, entry] of Object.entries(lb)) {
        if (entry.provider !== provider) continue;
        out.push({
          componentName, portKey, inferred, ...entry,
        });
      }
    }
    return out;
  }
}

// ── Component resolution ─────────────────────────────────────────────

// Effective ownership/permissions for a bind-mount source, resolved here (one
// place, consensus-safe) so FluxOS just applies them rather than re-deriving role
// defaults. null = the data-mount role default (world-writable). An object pins
// owner + mode:
//   - explicit per-mount uid/gid/mode wins (defaults fill any omitted part);
//   - otherwise injected content (contentRef/contentSlot) is root-owned 0644,
//     so it isn't left world-writable like a data mount. Mode bits are ownership
//     hygiene only — a root container writes through any mode via
//     CAP_DAC_OVERRIDE; the read-only guarantee is the mount's `readOnly` flag
//     (MS_RDONLY on the bind), which even root cannot bypass.
// Shared (cross-mounted) sources can't take a pinned uid (flux-spec rejects it) —
// they stay world-accessible (the data-mount default) so any consuming component
// reaches them regardless of the uid its image runs as.
/**
 * @param {Pick<import('@runonflux/flux-spec').MountData, 'uid'|'gid'|'mode'|'contentRef'|'contentSlot'>} mount
 * @returns {?MountPerms}
 */
function resolveMountPerms(mount) {
  if (mount.uid != null || mount.gid != null || mount.mode != null) {
    return { uid: mount.uid ?? 0, gid: mount.gid ?? 0, mode: mount.mode ?? '0644' };
  }
  if (mount.contentRef != null || mount.contentSlot != null) {
    return { uid: 0, gid: 0, mode: '0644' };
  }
  return null;
}

// Host dirs are the identifier with the platform's `flux` namespace prefix —
// the same rule legacy FluxOS applies (appsFolder + getAppIdentifier(id)),
// so dirs match existing on-disk layout for every spec version.
/**
 * The recorded names are a record per component: a folder id or null, and
 * the aliases as names.
 * @param {unknown} names
 * @returns {asserts names is RecordedNames}
 */
function assertRecordedNames(names) {
  if (names === null || typeof names !== 'object' || Array.isArray(names)) {
    throw new Error('DeploymentSpec.fromSpec: names is a record per component');
  }
  for (const [component, value] of Object.entries(names)) {
    const recorded = /** @type {?{syncFolderId?: unknown, aliases?: unknown}} */ (value);
    const folderIdOk = recorded && typeof recorded === 'object'
      && (recorded.syncFolderId === null || (typeof recorded.syncFolderId === 'string' && recorded.syncFolderId !== ''));
    const aliasesOk = folderIdOk && Array.isArray(recorded.aliases)
      && recorded.aliases.every((/** @type {unknown} */ alias) => typeof alias === 'string' && alias !== '');
    if (!aliasesOk) {
      throw new Error(`DeploymentSpec.fromSpec: names.${component} is { syncFolderId: string | null, aliases: string[] }`);
    }
  }
}

/**
 * @param {unknown} componentKeys
 * @param {string[]} componentNames
 * @returns {asserts componentKeys is Map<string, string>}
 */
function assertComponentKeys(componentKeys, componentNames) {
  if (!(componentKeys instanceof Map)) {
    throw new Error('DeploymentSpec.fromSpec: componentKeys is a Map of component name to key');
  }
  for (const name of componentNames) {
    const key = componentKeys.get(name);
    if (typeof key !== 'string' || key === '') throw new Error(`DeploymentSpec.fromSpec: componentKeys has no key for component ${name}`);
  }
  for (const name of componentKeys.keys()) {
    if (!componentNames.includes(name)) throw new Error(`DeploymentSpec.fromSpec: componentKeys names ${name}, which the spec does not declare`);
  }
}

/**
 * A component's syncthing folder id, fixed by the app's registration: the 8.x
 * container name for an app registered before v9, the container identifier
 * for a v9 registration. Both are built from the component's key.
 * @param {AppComponent} comp
 * @param {string} appName
 * @param {?string} replica
 * @param {?string} identity
 * @param {number} registrationVersion
 * @param {string} key
 * @returns {string}
 */
function syncFolderIdFor(comp, appName, replica, identity, registrationVersion, key) {
  // consensus: v9-syncthing-folder-from-key
  if (registrationVersion >= 9) return comp.containerIdentifier(appName, replica, identity, key);
  return `flux${comp.containerIdentifier(appName, replica, null, key)}`;
}

/**
 * @param {string} compName
 * @param {NormalizedComponent} comp
 * @param {string} appName
 * @param {string} appsFolder
 * @param {Map<string, string>} identifiers - each component's container identifier, by name
 * @returns {DeploymentComponent}
 */
function resolveComponent(compName, comp, appName, appsFolder, identifiers) {
  const compDir = path.join(appsFolder, comp.identifier);
  const ps = /** @type {Partial<ComponentPersistentStorage>} */ (comp.persistentStorage || {});

  // Resolve mounts. Atomic content slots are special: a single-file bind pins the
  // inode, so the only atomic+visible update (an in-dir rename) would never reach
  // the container. They instead mount the destination's PARENT directory; the
  // slot's file lives inside it and is atomic-renamed in place. Validation
  // guarantees atomic destinations sit under the reserved /io.runonflux/
  // namespace, so the managed dir shadows nothing.
  const rawMounts = ps.mountEntries ? ps.mountEntries() : [];
  /** @param {{contentSlot: ?string, atomic: boolean}} m */
  const isAtomicSlot = (m) => m.contentSlot != null && m.atomic === true;

  /** @type {DeploymentMount[]} */
  const mounts = rawMounts
    .filter(([, mount]) => !isAtomicSlot(mount))
    .map(([, mount]) => ({
      Type: 'bind',
      Source: path.join(compDir, mount.source),
      Target: mount.destination,
      ReadOnly: mount.readOnly === true,
      BindOptions: { Propagation: 'rprivate' },
      sourceType: mount.type || 'directory',
      perms: resolveMountPerms(mount),
    }));

  // One managed-dir bind per distinct atomic-slot parent — siblings collapse onto
  // it (Docker can't bind the same target twice). Root-owned 0555: traversable +
  // read-only; the content files inside are written by content delivery. The
  // host dir mirrors the in-container destination path under compDir. The shared
  // bind is read-only only when EVERY sibling slot on it is readOnly — one
  // writable sibling forces the whole dir writable, so a readOnly sibling's
  // enforcement is only as strong as its neighbors (they share the bind).
  /** @type {Map<string, DeploymentMount>} */
  const atomicSlotParents = new Map();
  for (const [, mount] of rawMounts) {
    if (!isAtomicSlot(mount)) continue;
    const target = path.dirname(mount.destination);
    const source = path.join(compDir, target);
    const existing = atomicSlotParents.get(source);
    if (existing) {
      existing.ReadOnly = existing.ReadOnly && mount.readOnly === true;
      continue;
    }
    atomicSlotParents.set(source, {
      Type: 'bind',
      Source: source,
      Target: target,
      ReadOnly: mount.readOnly === true,
      BindOptions: { Propagation: 'rprivate' },
      sourceType: 'directory',
      perms: { uid: 0, gid: 0, mode: '0555' },
    });
  }
  mounts.push(...atomicSlotParents.values());

  // Backend TLS: a verify:required component gets a platform-owned bind for the
  // reserved /io.runonflux/tls/ dir. The node writes cert.pem/key.pem into the
  // Source before the container starts (backendTlsService); the app reads them,
  // read-only, via FLUX_TLS_CERT_PATH/KEY_PATH. Same root-owned 0555 directory
  // shape as the atomic-slot parents (root writes through the mode via
  // CAP_DAC_OVERRIDE; the files inside are 0644). flux-spec forbids any owner
  // mount under this prefix, so nothing collides.
  if (requiresBackendTls(comp.loadBalancing)) {
    mounts.push({
      Type: 'bind',
      Source: hostTlsDir(compDir),
      Target: CONTAINER_TLS_DIR,
      ReadOnly: true,
      BindOptions: { Propagation: 'rprivate' },
      sourceType: 'directory',
      perms: { uid: 0, gid: 0, mode: '0555' },
    });
  }

  // Resolve cross-component mounts
  /** @type {DeploymentMount[]} */
  const crossMounts = ps.crossMountEntries
    ? ps.crossMountEntries().map(([, xMount]) => {
      const sourceDir = path.join(appsFolder, /** @type {string} */ (identifiers.get(xMount.sourceComponent)));
      return {
        Type: 'bind',
        Source: path.join(sourceDir, xMount.source),
        Target: xMount.destination,
        ReadOnly: false,
        BindOptions: { Propagation: 'rprivate' },
        sourceType: /** @type {{type?: string}} */ (xMount).type || 'directory',
      };
    })
    : [];

  // Merge loadBalancing with hostPort from ports. Collapse empty → null so
  // FluxOS never has to distinguish "{}"" from "no LB entries".
  /** @type {?Record<string, ResolvedLbEntry>} */
  let loadBalancing = null;
  if (comp.loadBalancing) {
    /** @type {Record<string, ResolvedLbEntry>} */
    const merged = {};
    for (const [portName, lbEntry] of Object.entries(comp.loadBalancing)) {
      const portEntry = comp.ports && comp.ports[portName];
      merged[portName] = {
        ...lbEntry,
        hostPort: portEntry ? portEntry.hostPort : undefined,
      };
    }
    if (Object.keys(merged).length > 0) loadBalancing = merged;
  }

  // Per-component host dir: only set when the component has persistent
  // state (mounts, cross-component mounts, or active syncthing replication).
  // Stateless components get null so FluxOS skips mkdir entirely.
  const hasState = (ps.hasMounts && ps.hasMounts())
    || (ps.hasCrossMounts && ps.hasCrossMounts())
    || (ps.sync != null);
  const dir = hasState ? compDir : null;

  // Port views derived from the component's port map. Pre-materialize
  // them so FluxOS consumers (docker, ufw, upnp) never iterate the raw
  // `ports` object — each caller picks the shape it wants and the
  // legacy v1-v8 tcp+udp duplication is handled in one place.
  const portEntries = Object.values(comp.ports || {});
  const portBindings = portEntries.map((p) => ({
    hostPort: p.hostPort,
    containerPort: p.containerPort,
    protocol: p.protocol || 'tcp',
  }));
  const hostPortBindings = portBindings.map(
    (p) => ({ hostPort: p.hostPort, protocol: p.protocol }),
  );
  const hostPorts = [...new Set(portBindings.map((p) => p.hostPort))]
    .sort((a, b) => a - b);

  // Pre-materialize the content-blob view: the resolved host source path and the
  // signed plaintext hash for each contentRef mount. Built here (like the port
  // views above) so FluxOS never iterates raw mounts hunting for contentRef.
  const contentBlobs = ps.getMountsWithContentRef
    ? ps.getMountsWithContentRef().map((m) => ({
      source: path.join(compDir, m.source),
      hash: /** @type {{hash: string}} */ (m.contentRef).hash,
    }))
    : [];

  // Pre-materialize the content-slot view: resolved host source path plus the
  // delivery (atomic) and reaction (onUpdate) axes per contentSlot mount. No
  // hash — a slot's hash is mutable, supplied by the owner-signed manifest at
  // apply time rather than the signed spec (the blob/slot asymmetry).
  const contentSlots = ps.getMountsWithContentSlot
    ? ps.getMountsWithContentSlot().map((m) => ({
      slot: /** @type {string} */ (m.contentSlot),
      // Atomic slots write into the managed parent-dir mount, so the host path
      // mirrors the in-container destination (compDir + destination). Non-atomic
      // slots are the single-file bind at the declared source.
      source: m.atomic === true
        ? path.join(compDir, m.destination)
        : path.join(compDir, m.source),
      atomic: m.atomic,
      onUpdate: m.onUpdate,
      // Resolved ownership/mode for the injected file (declared per-mount uid/gid/mode,
      // else root-owned 0644) — so content delivery applies the same perms the volume
      // layer would, instead of a blanket chmod that drops a declared mode.
      perms: /** @type {MountPerms} */ (resolveMountPerms(m)),
    }))
    : [];

  // Injected-content footprint, materialized beside the mount transformation so the
  // two can't drift. Two purpose-built views (absolute, under compDir):
  //  - syncExcludes: what FluxOS carves out of syncthing (.stignore). The managed
  //    parent dir for an atomic slot (covers all its files + the swap temp), the
  //    file itself for a blob or non-atomic slot. Content delivery — not syncthing
  //    — is authoritative for these on every node.
  //  - contentFiles: every injected file content delivery actually writes (incl. an
  //    atomic slot's file inside its managed dir). FluxOS diffs these old-vs-new on
  //    an update to delete orphaned content a kept volume would otherwise keep
  //    serving — file-level so dropping one of several siblings in a shared managed
  //    dir is still cleaned.
  const injectedSyncExcludes = [
    ...contentBlobs.map((b) => b.source),
    ...contentSlots.filter((s) => s.atomic !== true).map((s) => s.source),
    ...[...atomicSlotParents.values()].map((m) => m.Source),
  ];
  const injectedContentFiles = [
    ...contentBlobs.map((b) => b.source),
    ...contentSlots.map((s) => s.source),
  ];

  return new DeploymentComponent({
    name: compName,
    appName,
    identifier: comp.identifier,
    componentKey: comp.componentKey,
    // absent, not undefined, when the view was built without a registration
    // version: the component's fields are canonicalised to compare two views
    ...(comp.syncFolderId === undefined ? {} : { syncFolderId: comp.syncFolderId }),
    replica: comp.replica ?? null,
    // Addressing, carried through to the built component: what it answers to on its own
    // app network, what it answers to on someone else's, what it calls itself, and the
    // network it belongs to. Resolved once in the normalized view above.
    networkAliases: comp.networkAliases,
    qualifiedNetworkAliases: comp.qualifiedNetworkAliases,
    hostname: comp.hostname,
    networkName: comp.networkName,
    dir,
    image: comp.image,
    imageAuth: comp.imageAuth,
    cpu: comp.cpu,
    memory: comp.memory,
    storage: ps.sizeGb || 0,
    swapGb: comp.swapGb,
    rootFsGb: comp.rootFsGb,
    rootFsIncludesImage: comp.rootFsIncludesImage,
    mounts: [...mounts, ...crossMounts],
    contentBlobs,
    contentSlots,
    injectedSyncExcludes,
    injectedContentFiles,
    ports: comp.ports,
    namedPorts: comp.namedPorts,
    identity: comp.identity,
    meshPorts: comp.meshPorts,
    portBindings,
    hostPortBindings,
    hostPorts,
    loadBalancing,
    routesEveryPort: comp.routesEveryPort,
    env: comp.env,
    secretEnvironment: comp.secretEnvironment,
    cmd: comp.cmd,
    entrypoint: comp.entrypoint,
    init: comp.init,
    autoUpdate: comp.autoUpdate,
    restartPolicy: comp.restartPolicy,
    shutdown: comp.shutdown,
    preStop: comp.preStop,
    livenessProbe: comp.livenessProbe,
    dependsOn: comp.dependsOn,
    sync: ps.sync || null,
  });
}

// ── Dependency graph ─────────────────────────────────────────────────

/**
 * Order components so each starts after everything it depends on.
 *
 * Every component reaches the returned order. A graph that cannot be fully
 * ordered has a cycle, which `FluxAppSpecV9.validateSemantics` rejects before a
 * spec is accepted — so reaching that here means a spec bypassed validation.
 * That throws rather than returning the components it managed to order: a
 * deployment that quietly starts a subset of an app is worse than one that
 * refuses, and `componentEntries()` iterates this order, so a component missing
 * from it never starts at all.
 *
 * @param {Map<string, Set<string>>} graph - name → the names it must start after
 * @param {string[]} allNames
 * @returns {string[]}
 * @throws {Error} if the graph cannot be fully ordered.
 */
function topologicalSort(graph, allNames) {
  // In-degree is how many dependencies a node is still waiting on; it enters
  // the queue when that reaches zero.
  /** @type {Map<string, number>} */
  const inDegree = new Map();
  for (const name of allNames) {
    inDegree.set(name, 0);
  }
  for (const [node, deps] of graph) {
    inDegree.set(node, deps.size);
  }

  const queue = [...inDegree.keys()].filter((k) => inDegree.get(k) === 0);
  /** @type {string[]} */
  const order = [];

  while (queue.length > 0) {
    const current = /** @type {string} */ (queue.shift());
    order.push(current);

    for (const [node, deps] of graph) {
      if (deps.has(current)) {
        const newDegree = /** @type {number} */ (inDegree.get(node)) - 1;
        inDegree.set(node, newDegree);
        if (newDegree === 0) queue.push(node);
      }
    }
  }

  if (order.length !== allNames.length) {
    const unordered = allNames.filter((n) => !order.includes(n));
    throw new Error(
      `DeploymentSpec: components cannot be ordered — circular dependency among ${unordered.join(', ')}`,
    );
  }

  return order;
}
