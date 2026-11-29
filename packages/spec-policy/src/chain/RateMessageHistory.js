import {
  assertChainPosition, insertByChainPosition, truncateFromHeight,
} from './chainOrder.js';
import { assertBlockTime, assertPriceMoment, countsAt } from './priceMoment.js';

/**
 * In-memory accumulator of parsed RateMessages, resolved at a price moment
 * with reorg-safe rollback.
 *
 * RateMessageHistory is simpler than PriceMessageHistory because the
 * state is single-valued: there is one current FLUX/USD rate, not a
 * set of tag/value pairs. resolveAt(at) returns the most recent message
 * that counts at the moment, or null if none does.
 *
 * A message counts at a moment by the rule every price history shares
 * (priceMoment.js `countsAt`).
 *
 * Reorg handling: removeAtHeight(h) drops every entry with
 * chainHeight >= h. The caller (fluxos chain listener) is responsible
 * for detecting reorgs, finding the common ancestor height, and
 * calling removeAtHeight with it before replaying the new canonical
 * chain's messages via add().
 *
 * Pre-activation: if no RateMessage has been published yet (or none
 * counts yet at the moment), resolveAt returns null. Callers — specifically PricingEngine —
 * handle the null case by skipping the USD floor and relying on the
 * FLUX-denominated minPrice instead.
 */
export class RateMessageHistory {
  /**
   * Entries in ascending chain order — `(chainHeight, txIndex)`, the ordering
   * `chainOrder.js` owns for every fork history.
   * @type {Array<{chainHeight: number, txIndex: number, blockTime: number, message: import('./RateMessage.js').ParsedRateMessage}>}
   */
  #entries = [];

  /**
   * Number of messages currently stored.
   * @returns {number}
   */
  get size() {
    return this.#entries.length;
  }

  /**
   * Add a parsed rate message observed at a position in the chain.
   *
   * @param {import('./RateMessage.js').ParsedRateMessage} message
   * @param {number} chainHeight - block height where the message was mined
   * @param {number} txIndex - index of its transaction within that block
   * @param {number} blockTime - that block's time, in seconds
   */
  add(message, chainHeight, txIndex, blockTime) {
    assertChainPosition('RateMessageHistory.add', chainHeight, txIndex);
    assertBlockTime('RateMessageHistory.add', blockTime);
    if (
      message == null
      || typeof message !== 'object'
      || typeof message.fluxUsdPriceE4 !== 'number'
    ) {
      throw new TypeError(
        'RateMessageHistory.add: message must be a ParsedRateMessage (the output of RateMessage.parse)',
      );
    }

    const entry = {
      chainHeight, txIndex, blockTime, message,
    };
    insertByChainPosition(this.#entries, entry);
  }

  /**
   * Drop every entry whose chainHeight is >= the given height.
   *
   * @param {number} chainHeight
   * @returns {number} number of entries removed
   */
  removeAtHeight(chainHeight) {
    if (!Number.isInteger(chainHeight) || chainHeight < 0) {
      throw new TypeError(
        `RateMessageHistory.removeAtHeight: chainHeight must be a non-negative integer, got ${chainHeight}`,
      );
    }
    return truncateFromHeight(this.#entries, chainHeight);
  }

  /**
   * Resolve the rate in force at a price moment.
   *
   * Walks entries newest-first and returns the first one that counts at
   * the moment. Returns null if none does (nothing published yet, or
   * nothing old and deep enough yet).
   *
   * Callers that get null MUST handle it: PricingEngine skips the USD
   * floor when no rate is in force, so pricing still works with just
   * the FLUX-denominated minPrice.
   *
   * @param {{time: number, height: number}} at - see priceMoment.js
   * @returns {import('./RateMessage.js').ParsedRateMessage | null}
   */
  resolveAt(at) {
    assertPriceMoment('RateMessageHistory.resolveAt', at);
    for (let i = this.#entries.length - 1; i >= 0; i -= 1) {
      const entry = this.#entries[i];
      if (countsAt(entry, at)) return entry.message;
    }
    return null;
  }

  /**
   * Iterate stored entries in chain order (oldest first). Exposed for
   * diagnostics and testing.
   *
   * @returns {Iterable<{chainHeight: number, txIndex: number, blockTime: number, message: import('./RateMessage.js').ParsedRateMessage}>}
   */
  entries() {
    return this.#entries[Symbol.iterator]();
  }
}
