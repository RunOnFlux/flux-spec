import { SpecConstraintsV9 } from './constraints/SpecConstraintsV9.js';
import { CODES } from './errorCodes.js';

/** @typedef {import('./spec/FluxAppSpecV9.js').FluxAppSpecV9} FluxAppSpecV9 */

/**
 * A load balancer of any provider, with the fields only an HTTP balancer has.
 * @typedef {import('./lb/LoadBalancerProvider.js').LoadBalancerProvider
 *   & Partial<Pick<import('./lb/HAProxyHttpLoadBalancer.js').HAProxyHttpLoadBalancer, 'managedCertificates'|'backendTls'>>} LoadBalancerEntry
 */

/**
 * What a v9 app uses beyond its resources, in the one shape every reader of it
 * shares.
 *
 * A node prices an app, gates its features and grades its updates from this
 * and the resource summary. Holding a readable spec it computes the summary
 * from the components; holding a sealed one it reads the copy the container
 * carries in the clear. Both answers come from this function, so what a sealed
 * container declares and what the pricer would count from the cleartext are
 * the same computation.
 *
 * Only what the cleartext half of a sealed container does not already say is
 * here. Instances, placement (static IP, datacenter, geo restriction, named
 * replicas) and encryption itself are read from the container directly.
 *
 * A null answer means "I cannot tell from here" — a sealed v8 spec, whose
 * format carries no summary — and is not an answer of nothing used.
 *
 * @typedef {object} FeatureSummary
 * @property {number} stdPortCount      - standard-tier host ports bound, across instances
 * @property {number} premPortCount     - premium-tier host ports bound, across instances
 * @property {number} customDomainCount - custom domain names across every load balancer
 * @property {number} managedCertCount  - load balancers with managed certificates
 * @property {string[]} flags           - the FEATURE_FLAGS the app uses, sorted, each once
 */

/**
 * A component as port counting reads it: a constructed component, or any
 * component-shaped object.
 * @typedef {object} PortedComponent
 * @property {?Record<string, ?{hostPort?: unknown}>} [ports] - the declared ports, by name
 * @property {(replicaName: string) => PortedComponent} [effectiveForReplica] - a constructed
 *   component's view for one named replica
 */

/**
 * The counted fields, each a non-negative integer.
 * @type {ReadonlyArray<Exclude<keyof FeatureSummary, 'flags'>>}
 */
export const FEATURE_COUNT_KEYS = Object.freeze([
  'stdPortCount', 'premPortCount', 'customDomainCount', 'managedCertCount',
]);

/** The features charged by presence, in the order a summary lists them. */
export const FEATURE_FLAGS = Object.freeze([
  'backendTls',
  'contentBlobs',
  'contentSlots',
  'dependencies',
  'dnsLb',
  'gracefulShutdown',
  'httpLb',
  'mesh',
  'networkSharing',
  'preStop',
  'stickySessions',
  'sync',
  'tcpLb',
  'telemetry',
]);

/** Every key a summary carries. */
export const FEATURE_SUMMARY_KEYS = Object.freeze([...FEATURE_COUNT_KEYS, 'flags']);

/**
 * The summary of an app that uses nothing this summary counts.
 * @returns {FeatureSummary} a new object on each call
 */
export function emptyFeatureSummary() {
  return {
    stdPortCount: 0, premPortCount: 0, customDomainCount: 0, managedCertCount: 0, flags: [],
  };
}

/**
 * The replica names a spec declares, read off its assignment. A spec that does
 * not name its replicas has none, and so does a sealed one: its assignment is
 * sealed, and so are the components that would bind the ports.
 * @param {?{assignment?: ?{replicaNames?: () => string[]}} | undefined} spec - a spec of any version, readable or sealed
 * @returns {string[]}
 */
export function replicaNamesOf(spec) {
  const assignment = spec && spec.assignment;
  return assignment && typeof assignment.replicaNames === 'function' ? assignment.replicaNames() : [];
}

/**
 * @param {?PortedComponent | undefined} comp
 * @returns {number[]} the hostPort of each declared port that has one
 */
function declaredHostPorts(comp) {
  const ports = comp && comp.ports && typeof comp.ports === 'object' ? comp.ports : {};
  /** @type {number[]} */
  const bound = [];
  for (const portEntry of Object.values(ports)) {
    if (portEntry && typeof portEntry.hostPort === 'number') bound.push(portEntry.hostPort);
  }
  return bound;
}

/**
 * The hostPorts a component binds, one entry per binding. A named replica
 * binds the ports of its own effective view, where an override may have moved
 * a port; that view is the one its container is built from. With no named
 * replicas every instance binds the declared ports, which are returned once
 * for the caller to scale by instance count.
 * @param {?PortedComponent | undefined} comp - a constructed AppComponentV9 when replicaNames is
 *   non-empty; any component-shaped object otherwise
 * @param {string[]} replicaNames - the spec's named replicas, or []
 * @returns {number[]}
 */
export function boundHostPorts(comp, replicaNames) {
  if (replicaNames.length === 0) return declaredHostPorts(comp);
  if (!comp || typeof comp.effectiveForReplica !== 'function') {
    throw new TypeError(
      'boundHostPorts: a spec that names its replicas must be constructed; a plain component has no per-replica view',
    );
  }
  return replicaNames.flatMap((name) => declaredHostPorts(/** @type {Required<PortedComponent>} */ (comp).effectiveForReplica(name)));
}

/** @type {(value: unknown) => value is Record<string, unknown>} */
const isObject = (value) => value != null && typeof value === 'object';

/**
 * Compute the feature summary of a readable v9 spec.
 *
 * Port counts are the host ports actually bound: each named replica's own
 * ports when the spec names its replicas, otherwise the declared ports times
 * instances. Every other count and flag is per app.
 *
 * A constructed spec only: a named replica's ports are its effective view,
 * which only a constructed component can resolve. A canonical object is
 * constructed with `FluxAppSpecV9.fromCanonical` first.
 *
 * @param {FluxAppSpecV9} spec
 * @returns {FeatureSummary}
 * @throws {TypeError} when the spec is not a constructed spec
 */
export function featureSummary(spec) {
  if (spec == null || typeof spec.featureSummary !== 'function') {
    throw new TypeError('featureSummary: spec must be a constructed v9 spec; construct a canonical object with FluxAppSpecV9.fromCanonical');
  }
  const instances = typeof spec.instances === 'number' ? spec.instances : 1;
  const replicaNames = replicaNamesOf(spec);
  const used = new Set();
  let stdPorts = 0;
  let premPorts = 0;
  let customDomainCount = 0;
  let managedCertCount = 0;

  const components = isObject(spec.components) ? spec.components : {};
  for (const comp of Object.values(components)) {
    if (!isObject(comp)) continue;

    for (const hostPort of boundHostPorts(comp, replicaNames)) {
      if (SpecConstraintsV9.isPremiumPort(hostPort)) premPorts += 1;
      else stdPorts += 1;
    }

    if (isObject(comp.loadBalancing)) {
      for (const entry of Object.values(/** @type {Record<string, LoadBalancerEntry>} */ (comp.loadBalancing))) {
        if (!isObject(entry)) continue;
        if (entry.provider === 'powerdns') {
          // PowerDNS entries carry no HAProxy fields.
          used.add('dnsLb');
          continue;
        }
        if (entry.mode === 'http') used.add('httpLb');
        if (entry.mode === 'tcp') used.add('tcpLb');
        if (Array.isArray(entry.customDomains)) customDomainCount += entry.customDomains.length;
        if (entry.managedCertificates === true) managedCertCount += 1;
        if (entry.backendTls != null) used.add('backendTls');
        if (entry.stickySessions != null) used.add('stickySessions');
      }
    }

    if (comp.shutdown != null) used.add('gracefulShutdown');
    if (comp.preStop != null) used.add('preStop');

    const storage = isObject(comp.persistentStorage) ? comp.persistentStorage : null;
    if (storage && storage.sync != null) used.add('sync');
    const mounts = storage && isObject(storage.mounts) ? storage.mounts : {};
    for (const mount of Object.values(mounts)) {
      if (!mount) continue;
      if (mount.contentRef != null) used.add('contentBlobs');
      if (mount.contentSlot != null) used.add('contentSlots');
    }
  }

  if (spec.telemetry != null) used.add('telemetry');
  if (isObject(spec.network) && spec.network.mesh === true) used.add('mesh');
  // Network sharing is a dial on a dependencies edge, not a network sub-field.
  const dependencies = isObject(spec.dependencies) ? spec.dependencies : null;
  if (dependencies && Object.keys(dependencies).length > 0) used.add('dependencies');
  if (dependencies && Object.values(dependencies).some((edge) => edge && edge.network === true)) {
    used.add('networkSharing');
  }

  const portInstances = replicaNames.length > 0 ? 1 : instances;
  return {
    stdPortCount: stdPorts * portInstances,
    premPortCount: premPorts * portInstances,
    customDomainCount,
    managedCertCount,
    flags: FEATURE_FLAGS.filter((flag) => used.has(flag)),
  };
}

/**
 * Whether a value is a well-formed stored summary: exactly FEATURE_SUMMARY_KEYS,
 * each count a non-negative integer, and `flags` the FEATURE_FLAGS in use in
 * FEATURE_FLAGS order, each once — so one app has exactly one encoding.
 *
 * @param {unknown} summary - any value
 * @returns {string|null} what is wrong with it, or null when it is well formed
 */
export function featureSummaryShapeError(summary) {
  if (!isObject(summary) || Array.isArray(summary)) return 'must be an object';
  const unknown = Object.keys(summary).filter((key) => !FEATURE_SUMMARY_KEYS.includes(key));
  if (unknown.length > 0) return `has unexpected fields: ${unknown.join(', ')}`;
  for (const key of FEATURE_COUNT_KEYS) {
    if (!Number.isSafeInteger(summary[key]) || /** @type {number} */ (summary[key]) < 0) {
      return `${key} must be a non-negative integer, got ${JSON.stringify(summary[key])}`;
    }
  }
  const { flags } = summary;
  if (!Array.isArray(flags)) return 'flags must be an array';
  const unknownFlags = flags.filter((flag) => !FEATURE_FLAGS.includes(flag));
  if (unknownFlags.length > 0) return `flags names unknown features: ${unknownFlags.map(String).join(', ')}`;
  const canonical = FEATURE_FLAGS.filter((flag) => flags.includes(flag));
  if (canonical.length !== flags.length || canonical.some((flag, i) => flag !== flags[i])) {
    return 'flags must be listed once each, in FEATURE_FLAGS order';
  }
  return null;
}

/**
 * Which fields of a stored summary disagree with the spec it claims to
 * summarise.
 *
 * Every node prices and gates a sealed app on its stored summary alone, and
 * only a node holding the key can compare it with the contents. Understating
 * it underpays; the unseal that can check does, and refuses the container.
 *
 * @param {FeatureSummary|null} stored - the summary carried in the clear
 * @param {FluxAppSpecV9} spec - the decrypted spec it describes, constructed
 * @returns {Array<{path: string[], code: string, message: string,
 *   meta: {declared: number | string[], actual: number | string[]}}>} empty when they agree
 */
export function featureSummaryMismatch(stored, spec) {
  if (!stored) return [];
  const actual = featureSummary(spec);
  /** @type {Array<{path: string[], code: string, message: string, meta: {declared: number | string[], actual: number | string[]}}>} */
  const entries = FEATURE_COUNT_KEYS
    .filter((key) => stored[key] !== actual[key])
    .map((key) => ({
      path: ['features', key],
      code: CODES.FEATURE_SUMMARY_MISMATCH,
      message: `features.${key} declares ${stored[key]} but the spec has ${actual[key]}`,
      meta: { declared: stored[key], actual: actual[key] },
    }));
  const declaredFlags = stored.flags.join(',');
  const actualFlags = actual.flags.join(',');
  if (declaredFlags !== actualFlags) {
    entries.push({
      path: ['features', 'flags'],
      code: CODES.FEATURE_SUMMARY_MISMATCH,
      message: `features.flags declares [${declaredFlags}] but the spec uses [${actualFlags}]`,
      meta: { declared: stored.flags, actual: actual.flags },
    });
  }
  return entries;
}
