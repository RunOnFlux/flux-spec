import { ENCRYPTION_FORCING_FEATURES, ARCANE_REQUIRING_FEATURES } from '@runonflux/flux-spec';

/** @import { FeatureRegistryEntry, FeatureKey } from './types.js' */
/** @import { PricingInputs } from '../pricing/types.js' */

/**
 * The feature registry — one immutable entry per v9 feature, and the single
 * definition the rest of the package derives from.
 *
 * Each entry below is the one place a feature is defined; the tables
 * (TAG_BY_NAME, FEATURE_BIT, FEATURE_DETECTORS) are projections of it
 * (buildFeatureFeeTagMap / buildFeatureBitMap / buildFeatureDetectorMap).
 *
 * Wire discipline: feeTag and featureBit are on-chain identifiers, permanent
 * once published, so they are explicit literals, never derived from position.
 * Entries may be reordered freely.
 *
 * Entry shape:
 *   key              canonical feature name — the single identity
 *   group            billing/display bucket, carried onto the breakdown leaf
 *   feeKind          'flat' (present-or-not) | 'perUnit' (count x rate)
 *   units(inputs)    quantity for pricing: flat -> 0|1, perUnit -> the count.
 *                    The usage detector is universally units(inputs) > 0.
 *   feeTag           on-chain price-message tag number (PriceMessage 0x02)
 *   feeTagName       the wire field name for that tag (non-uniform: Fee vs Rate)
 *   featureBit       grant-bitmap position, or null for an ungated feature
 *   parent           strict gating parent (subtree disabled if parent ungranted)
 *   requiresAny      multi-mode hosts: at least one must be granted
 *   forcesEncryption present only when true; mirrors the feature subset of
 *                    flux-spec's ENCRYPTION_FORCING_FEATURES (cross-checked).
 *                    Forcing may be per-variant within a feature (telemetry
 *                    forces only for credential-carrying providers — see
 *                    TelemetryProvider.carriesCredentials).
 *   requiresArcane   present only when true; mirrors flux-spec's
 *                    ARCANE_REQUIRING_FEATURES (cross-checked) — using the
 *                    feature restricts placement to attested ArcaneOS nodes.
 *                    encryptedSpec carries it too (envelope-level: only
 *                    Arcane can unseal), enforced intrinsically by
 *                    RegisteredSpec.requiresArcane().
 */

/**
 * Units accessor for a flat (present-or-not) feature: 1 when the flag is set.
 * @param {keyof PricingInputs} field
 * @returns {(inputs: PricingInputs) => number}
 */
const flagUnits = (field) => (inputs) => (inputs[field] === true ? 1 : 0);

/**
 * Units accessor for a per-unit feature: the count, clamped to a non-negative integer-ish.
 * @param {keyof PricingInputs} field
 * @returns {(inputs: PricingInputs) => number}
 */
const countUnits = (field) => (inputs) => {
  const n = inputs[field];
  if (typeof n !== 'number' || n < 0) return 0;
  return n;
};

/** @type {ReadonlyArray<Readonly<FeatureRegistryEntry>>} */
export const FEATURE_REGISTRY = Object.freeze([
  { key: 'httpLb', group: 'loadBalancing', feeKind: 'flat', units: flagUnits('hasHttpLb'), feeTag: 128, feeTagName: 'httpLbFee', featureBit: 8 },
  { key: 'tcpLb', group: 'loadBalancing', feeKind: 'flat', units: flagUnits('hasTcpLb'), feeTag: 129, feeTagName: 'tcpLbFee', featureBit: 9 },
  { key: 'customDomains', group: 'loadBalancing', feeKind: 'perUnit', units: countUnits('customDomainCount'), feeTag: 130, feeTagName: 'customDomainRate', featureBit: 11, requiresAny: ['httpLb', 'tcpLb'] },
  { key: 'managedCerts', group: 'loadBalancing', feeKind: 'perUnit', units: countUnits('managedCertCount'), feeTag: 131, feeTagName: 'managedCertRate', featureBit: 12, parent: 'httpLb' },
  { key: 'backendTls', group: 'loadBalancing', feeKind: 'flat', units: flagUnits('hasBackendTls'), feeTag: 132, feeTagName: 'backendTlsFee', featureBit: 14, parent: 'httpLb', requiresArcane: true },
  { key: 'stickySessions', group: 'loadBalancing', feeKind: 'flat', units: flagUnits('hasStickySessions'), feeTag: 133, feeTagName: 'stickySessionFee', featureBit: 13, requiresAny: ['httpLb', 'tcpLb'] },
  { key: 'dataCenter', group: 'placement', feeKind: 'flat', units: flagUnits('hasDataCenter'), feeTag: 134, feeTagName: 'dataCenterFee', featureBit: 15 },
  { key: 'geoRestrict', group: 'placement', feeKind: 'flat', units: flagUnits('hasGeoRestrict'), feeTag: 135, feeTagName: 'geoRestrictFee', featureBit: null },
  { key: 'encryptedSpec', group: 'security', feeKind: 'flat', units: flagUnits('hasEncryptedSpec'), feeTag: 136, feeTagName: 'encryptedSpecFee', featureBit: null, requiresArcane: true },
  { key: 'gracefulShutdown', group: 'lifecycle', feeKind: 'flat', units: flagUnits('hasGracefulShutdown'), feeTag: 137, feeTagName: 'gracefulShutdownFee', featureBit: 20, requiresArcane: true },
  { key: 'preStop', group: 'lifecycle', feeKind: 'flat', units: flagUnits('hasPreStop'), feeTag: 138, feeTagName: 'preStopFee', featureBit: 21, requiresArcane: true },
  { key: 'telemetry', group: 'platform', feeKind: 'flat', units: flagUnits('hasTelemetry'), feeTag: 139, feeTagName: 'telemetryFee', featureBit: 19, forcesEncryption: true, requiresArcane: true },
  { key: 'mesh', group: 'platform', feeKind: 'flat', units: flagUnits('hasMesh'), feeTag: 140, feeTagName: 'meshFee', featureBit: 16, requiresArcane: true },
  { key: 'contentBlobs', group: 'platform', feeKind: 'flat', units: flagUnits('hasContentBlobs'), feeTag: 141, feeTagName: 'contentBlobsFee', featureBit: 18, forcesEncryption: true, requiresArcane: true },
  { key: 'dnsLb', group: 'loadBalancing', feeKind: 'flat', units: flagUnits('hasDnsLb'), feeTag: 142, feeTagName: 'dnsLbFee', featureBit: 10 },
  { key: 'sync', group: 'storage', feeKind: 'flat', units: flagUnits('hasSync'), feeTag: 143, feeTagName: 'syncFee', featureBit: null },
  // networkSharing is the `network: true` dial on a dependencies edge, so it is
  // a strict child of appRelationships:
  // a network-bearing edge needs both bits granted.
  { key: 'networkSharing', group: 'platform', feeKind: 'flat', units: flagUnits('hasNetworkSharing'), feeTag: 144, feeTagName: 'networkSharingFee', featureBit: 17, parent: 'appRelationships' },
  { key: 'contentSlots', group: 'platform', feeKind: 'flat', units: flagUnits('hasContentSlots'), feeTag: 145, feeTagName: 'contentSlotsFee', featureBit: 22 },
  { key: 'namedReplicas', group: 'placement', feeKind: 'flat', units: flagUnits('hasNamedReplicas'), feeTag: 146, feeTagName: 'namedReplicasFee', featureBit: 23 },
  { key: 'appRelationships', group: 'platform', feeKind: 'flat', units: flagUnits('hasDependencies'), feeTag: 147, feeTagName: 'appRelationshipsFee', featureBit: 24 },
]);

/**
 * key -> grant-bitmap position, for the gated features only (featureBit != null).
 * Sorted by bit so the projection reads in ascending bit order.
 */
/**
 * @param {Readonly<FeatureRegistryEntry>} e
 * @returns {e is Readonly<FeatureRegistryEntry> & {featureBit: number}}
 */
const isGated = (e) => e.featureBit != null;

/**
 * @param {Readonly<FeatureRegistryEntry>} e
 * @returns {e is Readonly<FeatureRegistryEntry> & {parent: FeatureKey}}
 */
const hasParent = (e) => e.parent != null;

/**
 * @param {Readonly<FeatureRegistryEntry>} e
 * @returns {e is Readonly<FeatureRegistryEntry> & {requiresAny: readonly FeatureKey[]}}
 */
const isMultiMode = (e) => Array.isArray(e.requiresAny);

/** @returns {Readonly<Record<string, number>>} */
export function buildFeatureBitMap() {
  const gated = FEATURE_REGISTRY.filter(isGated)
    .sort((a, b) => a.featureBit - b.featureBit);
  return Object.freeze(Object.fromEntries(gated.map((e) => [e.key, e.featureBit])));
}

/**
 * child key -> strict parent key.
 * @returns {Readonly<Record<string, string>>}
 */
export function buildFeatureParentMap() {
  const withParent = FEATURE_REGISTRY.filter(hasParent);
  return Object.freeze(Object.fromEntries(withParent.map((e) => [e.key, e.parent])));
}

/**
 * multi-mode key -> host keys (at least one must be granted).
 * @returns {Readonly<Record<string, readonly string[]>>}
 */
export function buildFeatureRequiresAnyMap() {
  const multi = FEATURE_REGISTRY.filter(isMultiMode);
  return Object.freeze(Object.fromEntries(multi.map((e) => [
    e.key, Object.freeze([...e.requiresAny]),
  ])));
}

/**
 * keys of the always-on core — ungated features (featureBit == null).
 * @returns {readonly string[]}
 */
export function buildUngatedFeatures() {
  return Object.freeze(FEATURE_REGISTRY.filter((e) => e.featureBit == null).map((e) => e.key));
}

/**
 * wire tag name -> tag number, for every feature fee. Merged with the commodity
 * tags inside PriceMessage to form the full TAG_BY_NAME.
 *
 * @returns {Readonly<Record<import('./types.js').FeatureFeeTagName, number>>}
 */
export function buildFeatureFeeTagMap() {
  const priced = FEATURE_REGISTRY.filter((e) => e.feeTag != null);
  return Object.freeze(/** @type {Record<import('./types.js').FeatureFeeTagName, number>} */ (
    Object.fromEntries(priced.map((e) => [e.feeTagName, e.feeTag]))
  ));
}

/**
 * key -> usage detector (inputs => bool). Universally units(inputs) > 0, so the
 * detector can never disagree with the pricing quantity.
 *
 * @returns {Readonly<Record<import('./types.js').FeatureKey, (inputs: PricingInputs) => boolean>>}
 */
export function buildFeatureDetectorMap() {
  return Object.freeze(/** @type {Record<import('./types.js').FeatureKey, (inputs: PricingInputs) => boolean>} */ (
    Object.fromEntries(FEATURE_REGISTRY.map((e) => [e.key, (/** @type {PricingInputs} */ inputs) => e.units(inputs) > 0]))
  ));
}

/**
 * Names from flux-spec's ENCRYPTION_FORCING_FEATURES that are NOT priced/gated
 * features (they have no registry entry), kept here so the cross-check can prove
 * the whole forcing list is accounted for. imageAuth/secretEnvironment are
 * component credential fields, not features.
 */
export const NON_FEATURE_FORCING = Object.freeze(['imageAuth', 'secretEnvironment']);

/**
 * Forcing-name -> registry feature key, for the forcing names that ARE features.
 * `content` (the forcing field) is the `contentBlobs` feature.
 */
export const FORCING_NAME_TO_FEATURE = Object.freeze({
  telemetry: 'telemetry',
  content: 'contentBlobs',
});

/**
 * Arcane-requiring-name -> registry feature key. Every name in flux-spec's
 * ARCANE_REQUIRING_FEATURES maps to a feature here; `content` is the
 * `contentBlobs` feature and `shutdown` is `gracefulShutdown`. The
 * `encryptedSpec` registry row also carries requiresArcane without a mapping —
 * it is an envelope property, not a spec field, enforced intrinsically by
 * RegisteredSpec.requiresArcane().
 */
export const ARCANE_NAME_TO_FEATURE = Object.freeze({
  telemetry: 'telemetry',
  content: 'contentBlobs',
  shutdown: 'gracefulShutdown',
  preStop: 'preStop',
  backendTls: 'backendTls',
  mesh: 'mesh',
});

/** Re-exported so consumers/tests resolve both lists from one place. */
export { ENCRYPTION_FORCING_FEATURES, ARCANE_REQUIRING_FEATURES };
