/**
 * Feature fee name → price-message tag number, in USD microdollars, from 128
 * (2-byte tags). These numbers are wire-format identifiers and MUST NEVER change
 * once a message carrying the tag has been published on-chain; each feature in
 * the registry names its fee here.
 *
 * @type {Readonly<Record<import('../features/types.js').FeatureFeeTagName, number>>}
 */
export const FEATURE_FEE_TAGS = Object.freeze({
  httpLbFee: 128,
  tcpLbFee: 129,
  customDomainRate: 130,
  managedCertRate: 131,
  backendTlsFee: 132,
  stickySessionFee: 133,
  dataCenterFee: 134,
  geoRestrictFee: 135,
  encryptedSpecFee: 136,
  gracefulShutdownFee: 137,
  preStopFee: 138,
  telemetryFee: 139,
  meshFee: 140,
  contentBlobsFee: 141,
  dnsLbFee: 142,
  syncFee: 143,
  networkSharingFee: 144,
  contentSlotsFee: 145,
  namedReplicasFee: 146,
  appRelationshipsFee: 147,
});
