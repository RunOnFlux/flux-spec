import { buildFeatureDetectorMap } from '../features/registry.js';

/**
 * Read a constructed v9 spec and produce a flat structured count object
 * that PricingEngine multiplies by on-chain rates to compute fees.
 *
 * This is a pure function with no external reads. The walker takes a
 * constructed spec and returns a PricingInputs.
 *
 * Kept outside FluxAppSpecV9 on purpose: the spec class in @runonflux/flux-spec
 * should not carry pricing vocabulary. If it did, every browser bundle
 * that imports the spec class for form validation would pull in port-
 * tier classification, feature detection, and satoshi arithmetic.
 * Putting the walker in spec-policy keeps the schema library free of
 * those concerns, and the walker's output is still a plain object
 * that spec-policy's PricingEngine, a frontend cost preview, and any
 * future billing system can all consume the same way.
 */

/** @typedef {import('./types.js').PricingInputs} PricingInputs */
/** @typedef {import('./types.js').PriceableSpec} PriceableSpec */
/** @typedef {import('../features/types.js').FeatureKey} FeatureKey */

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
 * @param {PriceableSpec} spec - a constructed spec: a FluxAppSpecV9, a sealed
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
  const uses = (/** @type {string} */ flag) => features.flags.includes(flag);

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
 * @type {Readonly<Record<FeatureKey, (inputs: PricingInputs) => boolean>>}
 */
export const FEATURE_DETECTORS = buildFeatureDetectorMap();

/**
 * Given a PricingInputs object, return the set of feature names the
 * spec actually uses.
 *
 * @param {PricingInputs} inputs
 * @returns {Set<FeatureKey>}
 */
export function usedFeaturesFromInputs(inputs) {
  /** @type {Set<FeatureKey>} */
  const features = new Set();
  for (const [name, detector] of Object.entries(FEATURE_DETECTORS)) {
    if (detector(inputs)) features.add(/** @type {FeatureKey} */ (name));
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
 * @param {PriceableSpec} spec - a constructed v9 spec, as extractPricingInputs takes
 * @param {boolean} isEncrypted - whether the spec was submitted encrypted
 * @returns {Set<FeatureKey>}
 */
export function usedFeatures(spec, isEncrypted) {
  return usedFeaturesFromInputs(extractPricingInputs(spec, { isEncrypted }));
}
