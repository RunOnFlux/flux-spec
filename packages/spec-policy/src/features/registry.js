import { ENCRYPTION_FORCING_FEATURES, ARCANE_REQUIRING_FEATURES } from '@runonflux/flux-spec';
import { entriesOf, fromKeys } from '@runonflux/flux-spec/internal';
import { FEATURE_FEE_TAGS } from '../chain/featureFeeTags.js';

/** @import { FeatureRegistryEntry, FeatureDefinition, FeatureKey } from './types.js' */
/** @import { PricingInputs } from '../pricing/types.js' */

/**
 * The feature registry — one immutable definition per v9 feature, keyed by its
 * FeatureKey, so every feature has exactly one. The rest of the package derives
 * from it: FEATURE_BIT and FEATURE_DETECTORS are projections of it
 * (buildFeatureBitMap / buildFeatureDetectorMap), and each feature's fee is the
 * FEATURE_FEE_TAGS entry it names.
 *
 * Wire discipline: fee tags and featureBit are on-chain identifiers, permanent
 * once published, so they are explicit literals, never derived from position.
 * Entries may be reordered freely.
 *
 * Definition shape:
 *   group            billing/display bucket, carried onto the breakdown leaf
 *   feeKind          'flat' (present-or-not) | 'perUnit' (count x rate)
 *   units(inputs)    quantity for pricing: flat -> 0|1, perUnit -> the count.
 *                    The usage detector is universally units(inputs) > 0.
 *   feeTagName       the wire field name of its fee, a FEATURE_FEE_TAGS key
 *                    (non-uniform: Fee vs Rate)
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

/** @type {Readonly<Record<FeatureKey, Readonly<FeatureDefinition>>>} */
export const FEATURES = Object.freeze({
  httpLb: { group: 'loadBalancing', feeKind: 'flat', units: flagUnits('hasHttpLb'), feeTagName: 'httpLbFee', featureBit: 8 },
  tcpLb: { group: 'loadBalancing', feeKind: 'flat', units: flagUnits('hasTcpLb'), feeTagName: 'tcpLbFee', featureBit: 9 },
  customDomains: { group: 'loadBalancing', feeKind: 'perUnit', units: countUnits('customDomainCount'), feeTagName: 'customDomainRate', featureBit: 11, requiresAny: ['httpLb', 'tcpLb'] },
  managedCerts: { group: 'loadBalancing', feeKind: 'perUnit', units: countUnits('managedCertCount'), feeTagName: 'managedCertRate', featureBit: 12, parent: 'httpLb' },
  backendTls: { group: 'loadBalancing', feeKind: 'flat', units: flagUnits('hasBackendTls'), feeTagName: 'backendTlsFee', featureBit: 14, parent: 'httpLb', requiresArcane: true },
  stickySessions: { group: 'loadBalancing', feeKind: 'flat', units: flagUnits('hasStickySessions'), feeTagName: 'stickySessionFee', featureBit: 13, requiresAny: ['httpLb', 'tcpLb'] },
  dataCenter: { group: 'placement', feeKind: 'flat', units: flagUnits('hasDataCenter'), feeTagName: 'dataCenterFee', featureBit: 15 },
  geoRestrict: { group: 'placement', feeKind: 'flat', units: flagUnits('hasGeoRestrict'), feeTagName: 'geoRestrictFee', featureBit: null },
  encryptedSpec: { group: 'security', feeKind: 'flat', units: flagUnits('hasEncryptedSpec'), feeTagName: 'encryptedSpecFee', featureBit: null, requiresArcane: true },
  gracefulShutdown: { group: 'lifecycle', feeKind: 'flat', units: flagUnits('hasGracefulShutdown'), feeTagName: 'gracefulShutdownFee', featureBit: 20, requiresArcane: true },
  preStop: { group: 'lifecycle', feeKind: 'flat', units: flagUnits('hasPreStop'), feeTagName: 'preStopFee', featureBit: 21, requiresArcane: true },
  telemetry: { group: 'platform', feeKind: 'flat', units: flagUnits('hasTelemetry'), feeTagName: 'telemetryFee', featureBit: 19, forcesEncryption: true, requiresArcane: true },
  mesh: { group: 'platform', feeKind: 'flat', units: flagUnits('hasMesh'), feeTagName: 'meshFee', featureBit: 16, requiresArcane: true },
  contentBlobs: { group: 'platform', feeKind: 'flat', units: flagUnits('hasContentBlobs'), feeTagName: 'contentBlobsFee', featureBit: 18, forcesEncryption: true, requiresArcane: true },
  dnsLb: { group: 'loadBalancing', feeKind: 'flat', units: flagUnits('hasDnsLb'), feeTagName: 'dnsLbFee', featureBit: 10 },
  sync: { group: 'storage', feeKind: 'flat', units: flagUnits('hasSync'), feeTagName: 'syncFee', featureBit: null },
  // networkSharing is the `network: true` dial on a dependencies edge, so it is
  // a strict child of appRelationships:
  // a network-bearing edge needs both bits granted.
  networkSharing: { group: 'platform', feeKind: 'flat', units: flagUnits('hasNetworkSharing'), feeTagName: 'networkSharingFee', featureBit: 17, parent: 'appRelationships' },
  contentSlots: { group: 'platform', feeKind: 'flat', units: flagUnits('hasContentSlots'), feeTagName: 'contentSlotsFee', featureBit: 22 },
  namedReplicas: { group: 'placement', feeKind: 'flat', units: flagUnits('hasNamedReplicas'), feeTagName: 'namedReplicasFee', featureBit: 23 },
  appRelationships: { group: 'platform', feeKind: 'flat', units: flagUnits('hasDependencies'), feeTagName: 'appRelationshipsFee', featureBit: 24 },
});

/** Every feature's key, in the registry's order. */
export const FEATURE_KEYS = Object.freeze(entriesOf(FEATURES).map(([key]) => key));

/** @type {ReadonlyArray<Readonly<FeatureRegistryEntry>>} */
export const FEATURE_REGISTRY = Object.freeze(entriesOf(FEATURES).map(([key, { group, feeKind, units, ...rest }]) => Object.freeze({
  key, group, feeKind, units, feeTag: FEATURE_FEE_TAGS[rest.feeTagName], ...rest,
})));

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
 * key -> usage detector (inputs => bool). Universally units(inputs) > 0, so the
 * detector can never disagree with the pricing quantity.
 *
 * @returns {Readonly<Record<import('./types.js').FeatureKey, (inputs: PricingInputs) => boolean>>}
 */
export function buildFeatureDetectorMap() {
  return Object.freeze(fromKeys(FEATURE_KEYS, (key) => (/** @type {PricingInputs} */ inputs) => FEATURES[key].units(inputs) > 0));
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
