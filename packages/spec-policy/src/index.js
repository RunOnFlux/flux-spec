/**
 * `@runonflux/flux-spec-policy`
 *
 * Policy layer for v9 Flux app specs. This package answers the question
 * "under what terms is a spec valid for registration" — which has two
 * orthogonal axes:
 *
 *   - Pricing: what FLUX fee is required to register this spec
 *   - Entitlements: is the submitting fluxid allowed to use the features
 *     this spec references at all
 *
 * Both axes are driven by on-chain soft-fork messages (price messages
 * for rates and fees, policy group messages for feature access) that
 * ride the foundation multisig OP_RETURN channel. Messages become
 * effective N blocks after they appear on chain, where N matches
 * fluxd's MAX_REORG_LENGTH so state transitions cannot be rolled back
 * by a legal reorg.
 */

// Consensus-critical constants.
export { PRICE_NOTICE_SECONDS, SOFT_FORK_EFFECTIVE_DEPTH } from './constants.js';

// Feature bit definitions — shared by PolicyGroupMessage and
// FeatureEntitlements.
export {
  FEATURE_BIT, FEATURE_PARENT, FEATURE_REQUIRES_ANY, UNGATED_FEATURES, ancestorsOf,
  encodeGrantBitmap, decodeGrantBitmap,
} from './chain/featureBits.js';

// Chain message parsers + encoders.
export * as PriceMessage from './chain/PriceMessage.js';
export * as RateMessage from './chain/RateMessage.js';
export * as PriceModifierMessage from './chain/PriceModifierMessage.js';
export * as OracleKeyMessage from './chain/OracleKeyMessage.js';
export * as UnclaimedPaymentMessage from './chain/UnclaimedPaymentMessage.js';
export * as PolicyGroupMessage from './chain/PolicyGroupMessage.js';
export { dispatch, LEGACY_PRICE_MESSAGE_FIRST_BYTE } from './chain/messageDispatch.js';

// Payload builder — high-level encode/verify for OP_RETURN payloads.
export {
  buildPriceMessage,
  buildModifierMessage,
  buildRateMessage,
  buildOracleKeyMessage,
  buildUnclaimedPaymentMessage,
  buildGroupDefinition,
  buildGroupMembership,
  verifyPayload,
  buildOpReturnScript,
  unwrapOpReturnScript,
  buildFromConfig,
  buildBroadcastPlan,
  encodePriceBatched,
  OP_RETURN_LIMIT,
} from './chain/payloadBuilder.js';

// Bootstrap rate calibration — sticker USD -> on-chain microdollar rates.
export {
  fluxNativeMicrodollars,
  calibrateCommodityRates,
  COMMODITY_RATE_TAGS,
} from './chain/calibration.js';

// Bootstrap config schema validation (config/bootstrap-schema.json).
export { validateBootstrapConfig } from './chain/bootstrapConfig.js';

// Fork history containers.
export { PriceMessageHistory } from './chain/PriceMessageHistory.js';
export { RateMessageHistory } from './chain/RateMessageHistory.js';
export { PriceModifierHistory } from './chain/PriceModifierHistory.js';
export { OracleKeyHistory } from './chain/OracleKeyHistory.js';
export { UnclaimedPaymentHistory } from './chain/UnclaimedPaymentHistory.js';
export { PolicyGroupHistory } from './chain/PolicyGroupHistory.js';

// Oracle helpers.
export { convertUsdCentsToSats, convertMicrodollarsToSats, convertSatsToMicrodollars } from './chain/RateMessage.js';

// Low-level varint codec.
export {
  encodeVarint,
  decodeVarint,
  varintByteLength,
  VARINT_1BYTE_MAX,
  VARINT_MAX_SAFE,
} from './chain/varint.js';

// Pricing engine.
export { PricingEngine } from './pricing/PricingEngine.js';
export {
  validateAdjustmentEntry,
  computeAdjustmentAmount,
  applyAdjustments,
} from './pricing/AdjustmentEntry.js';
export {
  extractPricingInputs,
  usedFeaturesFromInputs,
  usedFeatures,
  FEATURE_DETECTORS,
} from './pricing/extractPricingInputs.js';
export { classifyPort, PORT_TIER } from './pricing/portTiers.js';
export { usedFeatureKeys, meteredQuantities } from './pricing/PricingEngine.js';

// Entitlements resolver.
export { FeatureEntitlements, requiredGrantsFor } from './entitlements/FeatureEntitlements.js';

// Legacy fork entry conversion.

// Legacy (v1-v8) pricing. Constructed with its inputs and then asked, like
// PricingEngine — but deliberately not part of it: that works in whole
// satoshis, these are decimal FLUX ceiled to cents, and moving a rounding
// moves a consensus fee.
export {
  LegacyPricingEngine,
  checkLegacyFreeUpdate,
  legacyDefaultExpire,
  legacyDiscounts,
  legacyDurationDiscount,
  applyLegacyDiscounts,
  unusedSubscriptionFraction,
  LEGACY_PRICING_HEIGHTS,
  LEGACY_RESOURCE_TIERS,
  LEGACY_DURATION_BUCKETS,
  MAX_FREE_EXTENSION_BLOCKS,
  FREE_UPDATE_WINDOWS,
} from './pricing/LegacyPricingEngine.js';

// Dollar prices: the .49/.99 rounding and the v9 fiat price.
export { roundUpToCharmPrice, fiatPrice } from './pricing/charmPrice.js';

// Free-update policy helper.
export { checkFreeUpdate } from './pricing/freeUpdatePolicy.js';

// Both packages throw these. Re-exported so a consumer that imports only this
// package can classify what it catches without also depending on @runonflux/flux-spec.
export { ValidationError, CanonicalInvariantError } from '@runonflux/flux-spec';

export * from './types.js';
