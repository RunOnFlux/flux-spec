import { buildFeatureDetectorMap } from '../features/registry.js';

/**
 * Read a constructed v9 spec and produce a flat structured count object
 * that PricingEngine multiplies by on-chain rates to compute fees.
 *
 * This is a pure function with no external reads. The walker takes a
 * constructed spec and returns the structured inputs object defined below.
 *
 * Kept outside FluxAppSpecV9 on purpose: the spec class in @runonflux/flux-spec
 * should not carry pricing vocabulary. If it did, every browser bundle
 * that imports the spec class for form validation would pull in port-
 * tier classification, feature detection, and satoshi arithmetic.
 * Putting the walker in spec-policy keeps the schema library free of
 * those concerns, and the walker's output is still a plain object
 * that spec-policy's PricingEngine, a frontend cost preview, and any
 * future billing system can all consume the same way.
 *
 * Instance scaling:
 *
 *   - CPU, RAM, and disk (including component-level rootFsGb and swapGb) scale with
 *     spec.instances. A 3-instance app uses 3× the per-component
 *     resource totals.
 *   - Port counts scale with instances — each instance occupies its
 *     own UPnP cluster slot for every port it binds. A named replica
 *     binds the ports of its own effective view, so its override
 *     decides the tier of the port it occupies.
 *   - Static IP scales with instances (each instance gets its own IP
 *     when staticIp is true).
 *   - All feature fees (LB, domains, certs, placement, lifecycle,
 *     security) are flat per spec and do NOT scale with instances.
 *
 * Unit conventions:
 *
 *   - `cpuMillicores` is the exact quantity: whole thousandths of a core
 *     across all components, times instances. `cpuUnits` is the same
 *     quantity in the price list's unit, 0.1 core, and is fractional off
 *     the tenth: 0.25 cores is 2.5 units. Price message cpuRate is per
 *     0.1 core, and the engine charges the exact quantity pro rata.
 *   - `memoryMb` is the exact quantity: whole megabytes across all
 *     components, times instances. `memoryUnits` is it in the price list's
 *     100-MB unit, 512 MB being 5.12. Price message memoryRate is per
 *     100 MB.
 *   - `storageUnits` is an integer count of 1-GB units, summed across
 *     `persistentStorage.sizeGb + rootFsGb + swap.sizeGb` for every
 *     component, times instances. `rootFsGb` is the container root
 *     filesystem budget (image + writable layer).
 *   - `stdPortCount` and `premPortCount` are counts of host ports
 *     after tier classification, times instances.
 *
 * @typedef {Object} PricingInputs
 * @property {number} cpuMillicores
 *   Whole thousandths of a core across all components, multiplied by
 *   instances.
 * @property {number} memoryMb
 *   Whole megabytes across all components, multiplied by instances.
 * @property {number} cpuUnits
 *   `cpuMillicores` in 0.1-core units; fractional off the tenth.
 * @property {number} memoryUnits
 *   `memoryMb` in 100-MB units; fractional off the hundred.
 * @property {number} storageUnits
 *   Total GB of storage across all components (persistent + root
 *   filesystem + swap), multiplied by instances.
 * @property {number} stdPortCount
 *   Count of standard-tier hostPorts bound across all instances.
 * @property {number} premPortCount
 *   Count of premium-tier hostPorts bound across all instances.
 * @property {boolean} staticIp
 *   True if placement.staticIp is set. Pricing downstream multiplies
 *   the rate by instances (a 3-instance app with staticIp needs 3 IPs).
 * @property {number} instances
 *   Raw instance count, exposed for downstream price math that needs
 *   it (e.g., staticIp multiplication).
 * @property {boolean} hasHttpLb
 *   True if any component has a loadBalancing entry with mode="http".
 * @property {boolean} hasTcpLb
 *   True if any component has a loadBalancing entry with mode="tcp".
 * @property {number} customDomainCount
 *   Sum of custom domain names across every loadBalancing entry.
 * @property {number} managedCertCount
 *   Count of loadBalancing entries with managedCertificates=true.
 * @property {boolean} hasBackendTls
 *   True if any LB entry has a non-null backendTls block.
 * @property {boolean} hasStickySessions
 *   True if any LB entry has a non-null stickySessions block.
 * @property {boolean} hasDataCenter
 *   True if placement.dataCenter is set.
 * @property {boolean} hasGeoRestrict
 *   True if placement.geoAllow or placement.geoDeny is non-null and
 *   non-empty. Either allow or deny is enough to count as restricted.
 * @property {boolean} hasEncryptedSpec
 *   Whether the spec was submitted encrypted. Driven by the caller-supplied
 *   `options.isEncrypted` flag, NOT inferred from any field: the pricer sees
 *   only the decrypted canonical shape, so the caller (which holds the domain
 *   spec) reads the real encryption status and passes it.
 * @property {boolean} hasGracefulShutdown
 *   True if any component has a non-null shutdown config block.
 * @property {boolean} hasPreStop
 *   True if any component has a non-null preStop hook.
 * @property {boolean} hasTelemetry
 *   True if the spec has a non-null telemetry block (any provider).
 * @property {boolean} hasMesh
 *   True if spec.network.mesh is true.
 * @property {boolean} hasDependencies
 *   True if the spec declares any dependencies edge (inter-app
 *   relationships used at all).
 * @property {boolean} hasNetworkSharing
 *   True if any dependencies edge carries network: true (app-to-app
 *   docker-network sharing declared). Child of hasDependencies by
 *   construction — a network edge is an edge.
 * @property {boolean} hasContentBlobs
 *   True if any component mount has a non-null contentRef.
 * @property {boolean} hasContentSlots
 *   True if any component mount has a non-null contentSlot.
 * @property {boolean} hasNamedReplicas
 *   True if the placement pins replica names to identities (mode 'pinned').
 * @property {boolean} hasDnsLb
 *   True if any loadBalancing entry uses the PowerDNS provider
 *   (provider === "powerdns"). Distinct from hasHttpLb / hasTcpLb which
 *   track HAProxy-based routing.
 * @property {boolean} hasSync
 *   True if any component's persistentStorage has a non-null sync
 *   config (Syncthing replication active). Priced via syncFee in
 *   v9.x — the positive fee reflects Syncthing peer-to-peer bandwidth
 *   overhead.
 */

/**
 * Produce a PricingInputs object from a v9 spec's resource and feature
 * summaries, plus its instances and placement.
 *
 * A readable spec and a sealed one are priced by the same numbers: the
 * summaries a sealed container carries in the clear are the ones the readable
 * spec computes, so no node needs the contents to price an app.
 *
 * Does not validate the spec — callers are expected to have already
 * run schema + semantic validation via FluxAppSpecV9.validateSemantics
 * before pricing. A malformed spec may produce nonsense numbers but
 * should not crash.
 *
 * @param {Object} spec - a constructed spec: a FluxAppSpecV9, a sealed
 *   SealedSpecV9, or anything that answers resourceTotals(),
 *   featureSummary() and a Placement. A canonical object is constructed with
 *   `FluxAppSpecV9.fromCanonical` first.
 * @throws {TypeError} if the spec is not constructed, or answers null to either summary
 * @param {{isEncrypted: boolean}} options - caller context not present in the
 *   spec body. `isEncrypted` drives hasEncryptedSpec (the encryptedSpec fee).
 *   The pricer cannot observe encryption from the decrypted shape, so the
 *   caller must state it explicitly: it is required, never defaulted, so an
 *   update that turns on encryption cannot mis-detect its own feature set.
 * @returns {PricingInputs}
 */
export function extractPricingInputs(spec, options) {
  if (spec == null || typeof spec.resourceTotals !== 'function' || typeof spec.featureSummary !== 'function') {
    throw new TypeError('extractPricingInputs: spec must be a constructed v9 spec; construct a canonical object with FluxAppSpecV9.fromCanonical');
  }
  if (options == null || typeof options.isEncrypted !== 'boolean') {
    throw new TypeError('extractPricingInputs: options.isEncrypted must be a boolean');
  }
  const isEncrypted = options.isEncrypted;

  const instances = typeof spec.instances === 'number' ? spec.instances : 1;

  // The two summaries every spec answers the same way: a readable spec computes
  // them from its components, a sealed one reads the copies its container
  // carries in the clear.
  const totals = spec.resourceTotals();
  const features = spec.featureSummary();
  if (totals == null || features == null) {
    throw new TypeError(
      'extractPricingInputs: this spec states no resource or feature summary, so it cannot be priced without its contents',
    );
  }
  const uses = (flag) => features.flags.includes(flag);

  // The exact quantities, whole millicores and whole megabytes times
  // instances: a v9 cpu is stated to at most three decimals, so the total
  // crosses to the whole number its decimal names. The unit counts are the
  // same quantities in the price list's units, fractional where the spec is
  // off the tenth or the hundred; the engine prices the exact quantity.
  const cpuMillicores = Math.round(totals.cpu * 1000) * instances;
  const memoryMb = totals.memoryMb * instances;
  const cpuUnits = cpuMillicores / 100;
  const memoryUnits = memoryMb / 100;
  const storageUnits = totals.hostDiskGb * instances;

  // Placement-level flags (spec-level, not instance-scaled here —
  // the staticIp rate will be multiplied by instances inside
  // PricingEngine, not here).
  const { placement } = spec;
  const staticIp = placement.staticIp === true;
  const hasDataCenter = placement.dataCenter === true;
  const hasGeoRestrict = placement.hasGeoRestrictions();
  // Named-replica placement. `mode` is the derived, materialized summary of the
  // assignment: 'pinned' = replica names are pinned to these identities,
  // 'candidate' = they are loose. The identity arrays cannot tell the two apart
  // by design — the names that would distinguish them live in the sealed
  // Assignment — so mode is also the only signal that reads correctly for an
  // encrypted spec, whose assignment this layer cannot see.
  const placementMode = placement.mode();
  const hasNamedReplicas = placementMode === 'pinned';

  return {
    cpuMillicores,
    memoryMb,
    cpuUnits,
    memoryUnits,
    storageUnits,
    stdPortCount: features.stdPortCount,
    premPortCount: features.premPortCount,
    staticIp,
    instances,
    hasHttpLb: uses('httpLb'),
    hasTcpLb: uses('tcpLb'),
    hasDnsLb: uses('dnsLb'),
    customDomainCount: features.customDomainCount,
    managedCertCount: features.managedCertCount,
    hasBackendTls: uses('backendTls'),
    hasStickySessions: uses('stickySessions'),
    hasDataCenter,
    hasGeoRestrict,
    hasEncryptedSpec: isEncrypted,
    hasGracefulShutdown: uses('gracefulShutdown'),
    hasPreStop: uses('preStop'),
    hasTelemetry: uses('telemetry'),
    hasMesh: uses('mesh'),
    hasDependencies: uses('dependencies'),
    hasNetworkSharing: uses('networkSharing'),
    hasContentBlobs: uses('contentBlobs'),
    hasContentSlots: uses('contentSlots'),
    hasNamedReplicas,
    hasSync: uses('sync'),
  };
}

/**
 * Feature name → predicate that detects whether a spec uses the feature,
 * given a PricingInputs object. Consumed by FeatureEntitlements (gating at
 * registration time).
 *
 * Projected from the feature registry (features/registry.js): each detector is
 * `units(inputs) > 0` over that feature's registry entry, so detection, gating,
 * and pricing can never disagree on what "uses a feature" means.
 *
 * @type {Readonly<Object<string, (inputs: PricingInputs) => boolean>>}
 */
export const FEATURE_DETECTORS = buildFeatureDetectorMap();

/**
 * Given a PricingInputs object, return the set of feature names the
 * spec actually uses.
 *
 * @param {PricingInputs} inputs
 * @returns {Set<string>}
 */
export function usedFeaturesFromInputs(inputs) {
  const features = new Set();
  for (const [name, detector] of Object.entries(FEATURE_DETECTORS)) {
    if (detector(inputs)) features.add(name);
  }
  return features;
}

/**
 * The set of feature keys a spec uses, computed directly from the spec.
 *
 * The bare-spec counterpart of PricingEngine's usedFeatureKeys (which reads an
 * already-computed price breakdown). Use this when there is no breakdown to
 * reuse — e.g. feature-entitlement gating at submission time. Both routes
 * funnel through the same feature registry, so they cannot disagree on what
 * "uses a feature" means. isEncrypted is required (it flows into the single
 * chokepoint, extractPricingInputs) so encryption-derived features are seen.
 *
 * @param {Object} spec - a constructed v9 spec, as extractPricingInputs takes
 * @param {boolean} isEncrypted - whether the spec was submitted encrypted
 * @returns {Set<string>}
 */
export function usedFeatures(spec, isEncrypted) {
  return usedFeaturesFromInputs(extractPricingInputs(spec, { isEncrypted }));
}
