// The types this area's public API hands out, declared here so the package entry
// re-exports them whole and a consumer can name them.

/**
 * A feature's canonical name: the key of its feature registry entry.
 * @typedef {'httpLb'|'tcpLb'|'customDomains'|'managedCerts'|'backendTls'|'stickySessions'
 *   |'dataCenter'|'geoRestrict'|'encryptedSpec'|'gracefulShutdown'|'preStop'|'telemetry'
 *   |'mesh'|'contentBlobs'|'dnsLb'|'sync'|'networkSharing'|'contentSlots'|'namedReplicas'
 *   |'appRelationships'} FeatureKey
 */

/**
 * The billing and display bucket a feature is carried under.
 * @typedef {'loadBalancing'|'placement'|'security'|'lifecycle'|'platform'|'storage'} FeatureGroup
 */

/**
 * The price-message field name of a feature's fee.
 * @typedef {'httpLbFee'|'tcpLbFee'|'customDomainRate'|'managedCertRate'|'backendTlsFee'
 *   |'stickySessionFee'|'dataCenterFee'|'geoRestrictFee'|'encryptedSpecFee'
 *   |'gracefulShutdownFee'|'preStopFee'|'telemetryFee'|'meshFee'|'contentBlobsFee'
 *   |'dnsLbFee'|'syncFee'|'networkSharingFee'|'contentSlotsFee'|'namedReplicasFee'
 *   |'appRelationshipsFee'} FeatureFeeTagName
 */

/**
 * How a feature's fee is charged: present-or-not, or count times rate.
 * @typedef {'flat'|'perUnit'} FeatureFeeKind
 */

/**
 * One feature's registry entry, the single definition its fee tag, gate bit and
 * detector are projected from.
 * @typedef {object} FeatureRegistryEntry
 * @property {FeatureKey} key
 * @property {FeatureGroup} group
 * @property {FeatureFeeKind} feeKind
 * @property {(inputs: import('../pricing/types.js').PricingInputs) => number} units - quantity
 *   for pricing: flat 0 or 1, perUnit the count
 * @property {number} feeTag - the price-message tag number
 * @property {FeatureFeeTagName} feeTagName
 * @property {number|null} featureBit - grant-bitmap position, null for an ungated feature
 * @property {FeatureKey} [parent] - strict gating parent
 * @property {readonly FeatureKey[]} [requiresAny] - hosts, at least one of which must be granted
 * @property {true} [forcesEncryption]
 * @property {true} [requiresArcane]
 */

/**
 * One feature's definition in the registry, keyed there by its FeatureKey; its
 * fee's tag number is FEATURE_FEE_TAGS[feeTagName].
 * @typedef {Omit<FeatureRegistryEntry, 'key'|'feeTag'>} FeatureDefinition
 */

export {};
