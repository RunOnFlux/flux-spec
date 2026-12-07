import { isPremiumHostPort } from './hostPorts.js';
import { CODES } from './errorCodes.js';

/** @import { FluxAppSpecV9 } from './spec/FluxAppSpecV9.js' */

/**
 * A load balancer of any provider, with the fields only an HTTP balancer has.
 * @typedef {import('./lb/LoadBalancerProvider.js').LoadBalancerProvider
 *   & Partial<Pick<import('./lb/HAProxyHttpLoadBalancer.js').HAProxyHttpLoadBalancer, 'managedCertificates'|'backendTls'>>} LoadBalancerEntry
 */

/** @import { FeatureSummary } from './types.js' */

/** @import { PortedComponent } from './types.js' */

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
 * A summary frozen, its flags included.
 * @param {FeatureSummary} summary
 * @returns {FeatureSummary}
 */
export function frozenFeatureSummary(summary) {
  return Object.freeze({ ...summary, flags: Object.freeze([...summary.flags]) });
}

/**
 * The summary of an app that uses nothing this summary counts.
 * @returns {FeatureSummary}
 */
export function emptyFeatureSummary() {
  return frozenFeatureSummary({
    stdPortCount: 0, premPortCount: 0, customDomainCount: 0, managedCertCount: 0, flags: [],
  });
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
  /** @type {number[]} */
  const ports = [];
  for (const name of replicaNames) ports.push(...declaredHostPorts(comp.effectiveForReplica(name)));
  return ports;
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
      if (isPremiumHostPort(hostPort)) premPorts += 1;
      else stdPorts += 1;
    }

    if (isObject(comp.loadBalancing)) {
      for (const entry of Object.values(comp.loadBalancing)) {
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
  return frozenFeatureSummary({
    stdPortCount: stdPorts * portInstances,
    premPortCount: premPorts * portInstances,
    customDomainCount,
    managedCertCount,
    flags: FEATURE_FLAGS.filter((flag) => used.has(flag)),
  });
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
    const count = summary[key];
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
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
 * @param {Readonly<Omit<FeatureSummary, 'flags'> & {flags: readonly string[]}>|null} stored - the
 *   summary carried in the clear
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
      meta: { declared: [...stored.flags], actual: [...actual.flags] },
    });
  }
  return entries;
}
