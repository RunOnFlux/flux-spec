import {
  assertChainPosition, insertByChainPosition, truncateFromHeight,
} from './chainOrder.js';
import { hasOwnKey } from '@runonflux/flux-spec/internal';
import { assertBlockTime, assertPriceMoment, countsAt } from './priceMoment.js';
import { TAG_BY_NAME } from './PriceModifierMessage.js';

/**
 * In-memory accumulator of parsed PriceModifierMessages, resolved at a
 * price moment with reorg-safe rollback. A message counts at a moment by
 * the rule every price history shares (priceMoment.js `countsAt`).
 *
 * Parallel in shape to PriceMessageHistory — same tagged-varint
 * semantics: sparse updates, last-set-wins per field across messages, and
 * unknown tags absent. They are absent because the PARSER segregates them into
 * `unknown` and `resolveAt` reads only `fields`, so a tag a later version adds
 * can never become a pricing parameter here; it is not a decision this class
 * makes at resolve time. PricingEngine.at reads it for the modifiers in
 * force at a price moment.
 *
 * Covers both discount parameters (tags 1-7) and surcharge parameters
 * (tags 16-21) in a single history, since they share the same message
 * type (0x04).
 */
export class PriceModifierHistory {
  /** @type {Array<import('./types.js').PriceModifierEntry>} */
  #entries = [];

  /** @returns {number} */
  get size() {
    return this.#entries.length;
  }

  /**
   * @param {import('./types.js').ParsedPriceModifierMessage} message
   * @param {number} chainHeight
   * @param {number} txIndex - index of its transaction within that block
   * @param {number} blockTime - that block's time, in seconds
   */
  add(message, chainHeight, txIndex, blockTime) {
    assertChainPosition('PriceModifierHistory.add', chainHeight, txIndex);
    assertBlockTime('PriceModifierHistory.add', blockTime);
    if (message == null || typeof message !== 'object' || !('fields' in message)) {
      throw new TypeError(
        'PriceModifierHistory.add: message must be a ParsedPriceModifierMessage',
      );
    }

    const entry = {
      chainHeight, txIndex, blockTime, message,
    };
    insertByChainPosition(this.#entries, entry);
  }

  /**
   * @param {number} chainHeight
   * @returns {number}
   */
  removeAtHeight(chainHeight) {
    if (!Number.isInteger(chainHeight) || chainHeight < 0) {
      throw new TypeError(
        `PriceModifierHistory.removeAtHeight: chainHeight must be a non-negative integer, got ${chainHeight}`,
      );
    }
    return truncateFromHeight(this.#entries, chainHeight);
  }

  /**
   * Resolve the tag values in force at a price moment.
   *
   * @param {import('./types.js').PriceMoment} at - see priceMoment.js
   * @returns {import('./types.js').ModifierFields}
   */
  resolveAt(at) {
    assertPriceMoment('PriceModifierHistory.resolveAt', at);
    /** @type {import('./types.js').ModifierFields} */
    const result = {};
    for (let i = this.#entries.length - 1; i >= 0; i -= 1) {
      const entry = /** @type {import('./types.js').PriceModifierEntry} */ (this.#entries[i]);
      // consensus: price-modifier-counts
      if (!countsAt(entry, at)) continue;
      const { fields } = entry.message;
      for (const [name, value] of Object.entries(fields)) {
        // consensus: price-modifier-newest-wins
        if (hasOwnKey(TAG_BY_NAME, name) && !(name in result)) {
          result[name] = value;
        }
      }
    }
    return result;
  }

  /**
   * Iterate stored entries in chain order (oldest first).
   *
   * @returns {Iterable<import('./types.js').PriceModifierEntry>}
   */
  entries() {
    return this.#entries[Symbol.iterator]();
  }
}
