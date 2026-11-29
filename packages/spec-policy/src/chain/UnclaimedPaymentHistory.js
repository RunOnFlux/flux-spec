import {
  assertChainPosition, insertByChainPosition, truncateFromHeight,
} from './chainOrder.js';
import { voidsPayment } from './UnclaimedPaymentMessage.js';

const HEX_HASH = /^[0-9a-f]{64}$/;

/**
 * In-memory accumulator of parsed UnclaimedPaymentMessages, keyed by the app
 * message hash each names, with reorg-safe rollback.
 *
 * A void takes effect at the height it is recorded, with no effective depth:
 * a rewind that drops it (removeAtHeight) gives the hash back to the decider,
 * which decides it anew. Whether a void reaches a payment is the void
 * window's rule, UnclaimedPaymentMessage.voidsPayment, read against the
 * payment's own height.
 */
export class UnclaimedPaymentHistory {
  /**
   * Entries in ascending chain order — `(chainHeight, txIndex)`, the ordering
   * `chainOrder.js` owns for every fork history.
   * @type {Array<{chainHeight: number, txIndex: number, message: import('./UnclaimedPaymentMessage.js').ParsedUnclaimedPaymentMessage}>}
   */
  #entries = [];

  /** hashHex -> the entries naming it, in chain order */
  #byHash = new Map();

  /**
   * @returns {number}
   */
  get size() {
    return this.#entries.length;
  }

  /**
   * Add a parsed UnclaimedPaymentMessage observed at a specific chain height.
   *
   * @param {import('./UnclaimedPaymentMessage.js').ParsedUnclaimedPaymentMessage} message
   * @param {number} chainHeight
   * @param {number} txIndex - index of its transaction within that block
   */
  add(message, chainHeight, txIndex) {
    assertChainPosition('UnclaimedPaymentHistory.add', chainHeight, txIndex);
    if (
      message == null
      || typeof message !== 'object'
      || typeof message.hashHex !== 'string'
      || !HEX_HASH.test(message.hashHex)
    ) {
      throw new TypeError(
        'UnclaimedPaymentHistory.add: message must be a ParsedUnclaimedPaymentMessage (the output of UnclaimedPaymentMessage.parse)',
      );
    }
    const entry = { chainHeight, txIndex, message };
    insertByChainPosition(this.#entries, entry);
    const named = this.#byHash.get(message.hashHex) ?? [];
    insertByChainPosition(named, entry);
    this.#byHash.set(message.hashHex, named);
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
        `UnclaimedPaymentHistory.removeAtHeight: chainHeight must be a non-negative integer, got ${chainHeight}`,
      );
    }
    const removed = truncateFromHeight(this.#entries, chainHeight);
    for (const [hashHex, named] of this.#byHash) {
      truncateFromHeight(named, chainHeight);
      if (named.length === 0) this.#byHash.delete(hashHex);
    }
    return removed;
  }

  /**
   * Every void naming a hash, in chain order; empty when none does.
   *
   * @param {string} hashHex
   * @returns {Array<{chainHeight: number, txIndex: number, message: import('./UnclaimedPaymentMessage.js').ParsedUnclaimedPaymentMessage}>}
   */
  voidsNaming(hashHex) {
    return [...(this.#byHash.get(hashHex) ?? [])];
  }

  /**
   * The void that takes effect on a payment: the earliest void naming its
   * hash inside the payment's void window, or null when the payment stands.
   *
   * @param {string} hashHex the app message hash the payment carries
   * @param {number} paymentHeight the height the payment was mined at
   * @returns {{chainHeight: number, txIndex: number, message: import('./UnclaimedPaymentMessage.js').ParsedUnclaimedPaymentMessage} | null}
   */
  voidOf(hashHex, paymentHeight) {
    const named = this.#byHash.get(hashHex);
    if (!named) return null;
    return named.find((entry) => voidsPayment(entry.chainHeight, paymentHeight)) ?? null;
  }

  /**
   * Iterate stored entries in chain order (oldest first). Exposed
   * for diagnostics and testing.
   *
   * @returns {Iterable<{chainHeight: number, txIndex: number, message: import('./UnclaimedPaymentMessage.js').ParsedUnclaimedPaymentMessage}>}
   */
  entries() {
    return this.#entries[Symbol.iterator]();
  }
}
