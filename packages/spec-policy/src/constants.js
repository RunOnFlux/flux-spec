/**
 * Consensus-critical constants for the spec policy layer.
 *
 * These values are compiled into the package and matter for chain state
 * agreement. Changing any of them is a consensus surface change and
 * requires a coordinated FluxOS release with an activation height.
 */

/**
 * Block depth at which a soft-fork message becomes effective after
 * first appearing on chain.
 *
 * Pinned to fluxd's MAX_REORG_LENGTH (fluxd/src/main.h), which is
 * enforced as a hard consensus rule: any block attempting a reorg
 * deeper than this value is rejected with
 * `bad-fork-prior-to-maxreorgdepth`. A message at this depth is
 * therefore mathematically unrollable — no valid chain state exists
 * that can invalidate it.
 *
 * A message first seen in a block at height H has
 * `effectiveHeight = H + SOFT_FORK_EFFECTIVE_DEPTH`. When resolving
 * state at query height Q, fork-history classes apply only entries
 * whose effectiveHeight is ≤ Q.
 *
 * At 30-second post-PON blocks, the effective delay is ~20 minutes.
 *
 * This constant MUST NEVER be lower than fluxd's MAX_REORG_LENGTH,
 * or state could be applied that a legal reorg later invalidates.
 * If fluxd raises its reorg limit in a future release, this constant
 * must be raised to match in a coordinated FluxOS release.
 */
export const SOFT_FORK_EFFECTIVE_DEPTH = 40;

// consensus: price-notice-seconds
/**
 * How long a v9 price, rate or modifier message waits after its block's time
 * before it counts, in seconds.
 *
 * A v9 fee is fixed at its message's signed time, so a quote of the message
 * must know every price message that counts at that time. One that counts at
 * time T was mined at least this long before T, so it is already on chain when
 * T is quoted. A message also counts only once it is SOFT_FORK_EFFECTIVE_DEPTH
 * blocks below the block that confirms the payment — an hour is about 120
 * blocks at 30-second blocks, so the depth is met unless blocks run nearly
 * three times slower than normal for the whole hour.
 */
export const PRICE_NOTICE_SECONDS = 60 * 60;
