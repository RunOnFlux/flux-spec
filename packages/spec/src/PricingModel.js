/**
 * Which economics a spec is priced under — the spec's own answer, read by
 * whoever holds the implementations.
 *
 * Flux has priced two generations under deliberately different rules, and the
 * split is permanent: history cannot be repriced, so a spec keeps the model it
 * was born into forever. Naming the model rather than testing a version number
 * means a later generation declares its economics once, on its version class,
 * and nothing downstream re-derives them.
 */
export const PricingModel = Object.freeze({
  /**
   * Two numbers, on purpose. The fee the chain demands is a near-zero floor;
   * what an owner is charged is a separately computed display price. v1-v8.
   */
  CHAIN_FLOOR: 'chainFloor',
  /**
   * One number. The on-chain price equals the display price, so the quote and
   * what consensus demands are the same figure. v9 onward.
   */
  UNIFIED: 'unified',
});
