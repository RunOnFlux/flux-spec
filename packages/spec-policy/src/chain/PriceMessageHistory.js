import {
  assertChainPosition, insertByChainPosition, truncateFromHeight,
} from './chainOrder.js';
import { hasOwnKey } from '@runonflux/flux-spec/internal';
import { assertBlockTime, assertPriceMoment, countsAt } from './priceMoment.js';
import { TAG_BY_NAME } from './PriceMessage.js';

/**
 * In-memory accumulator of parsed v9 price messages, resolved at a price
 * moment with reorg-safe rollback.
 *
 * A PriceMessageHistory is the tag-level state store for commodity
 * rates and feature fees. It is fed by the fluxos chain listener as
 * soft-fork messages are discovered in the canonical chain, and
 * queried by PricingEngine whenever a fee is computed at a moment.
 *
 * The history stores parsed messages with their chain position and their
 * block's time. A message counts at a moment by the rule every price
 * history shares (priceMoment.js `countsAt`): old enough by time and deep
 * enough by height.
 *
 * Messages mined close together take effect together: a message mined
 * before the one before it counts takes effect when that group's last
 * message does. A schedule that needed more than one transaction is
 * therefore never in force by halves, whichever blocks its halves land
 * in, so long as each lands before the one before it counts. Every
 * entry counts no earlier than it would alone, so the reorg guarantee
 * holds.
 *
 * The in-memory representation is a single chronologically-sorted
 * array of entries. On add(), the entry is inserted in height order.
 * On resolveAt(), the array is walked from newest to oldest, folding
 * field values into a result map, with the newest occurrence of each
 * tag winning. Entries not in force at the moment are skipped but do
 * not block older entries from contributing.
 *
 * Reorg handling: removeAtHeight(h) drops every entry with
 * `chainHeight >= h`. The caller (fluxos chain listener) is
 * responsible for finding the common ancestor height on a reorg and
 * calling removeAtHeight with it, then replaying the new canonical
 * chain's messages via add().
 *
 * Unknown tags from parsed messages (tags that were in the binary
 * payload but not in PriceMessage.TAG_BY_NAME at parse time) are
 * preserved in the stored entry but do not surface in resolveAt
 * output. A future FluxOS release that knows the new tag can still
 * recover the value by re-parsing or by walking entries() directly.
 */
export class PriceMessageHistory {
  /**
   * Entries in ascending chain order — `(chainHeight, txIndex)`, the ordering
   * `chainOrder.js` owns for every fork history.
   * Each entry: `{ chainHeight, txIndex, message }`. Two messages can be mined in
   * one block, and their order within it decides which rate is in force — so the
   * position of the transaction is stored rather than inferred from the order the
   * entries arrived in, which none of the three feed paths agrees on.
   *
   * @type {Array<import('./types.js').PriceMessageEntry>}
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
   * Add a parsed price message observed at a position in the chain.
   *
   * @param {import('./types.js').ParsedPriceMessage} message
   * @param {number} chainHeight - block height where the message was mined
   * @param {number} txIndex - index of its transaction within that block
   * @param {number} blockTime - that block's time, in seconds
   */
  add(message, chainHeight, txIndex, blockTime) {
    assertChainPosition('PriceMessageHistory.add', chainHeight, txIndex);
    assertBlockTime('PriceMessageHistory.add', blockTime);
    if (message == null || typeof message !== 'object' || !('fields' in message)) {
      throw new TypeError(
        'PriceMessageHistory.add: message must be a ParsedPriceMessage (the output of PriceMessage.parse)',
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
   * Called by the fluxos chain listener when a reorg invalidates
   * blocks from `chainHeight` onward. After removal, the caller
   * replays messages from the new canonical chain starting at that
   * height via add().
   *
   * Entries with chainHeight < h are untouched even if they do not count
   * yet — reorg rollback operates on where a message was mined, not on
   * when it counts.
   *
   * @param {number} chainHeight
   * @returns {number} number of entries removed
   */
  removeAtHeight(chainHeight) {
    if (!Number.isInteger(chainHeight) || chainHeight < 0) {
      throw new TypeError(
        `PriceMessageHistory.removeAtHeight: chainHeight must be a non-negative integer, got ${chainHeight}`,
      );
    }
    return truncateFromHeight(this.#entries, chainHeight);
  }

  /**
   * Resolve the tag values in force at a price moment.
   *
   * An entry contributes only once it counts at the moment, and only once
   * the last entry of its group does, so a group of messages mined close
   * together takes effect as one. For tags that are set by several entries
   * in force, the value from the entry latest in the chain wins — the highest
   * `(chainHeight, txIndex)`, which is protobuf last-write-wins applied across
   * messages rather than only within one, and settles two messages mined in the
   * same block.
   *
   * Unknown tags (those not in PriceMessage.TAG_BY_NAME at the time
   * the message was parsed) are not exposed here. Callers that want
   * to inspect them must walk entries() directly.
   *
   * @param {import('./types.js').PriceMoment} at - see priceMoment.js
   * @returns {import('./types.js').PriceFields}
   */
  resolveAt(at) {
    assertPriceMoment('PriceMessageHistory.resolveAt', at);
    /** @type {import('./types.js').PriceFields} */
    const result = {};
    // Walk newest-first so the first occurrence of each tag wins. An entry
    // the entry after it was mined before it counted shares that entry's
    // group, and a group counts when its last entry does.
    /** @type {import('./types.js').PriceMessageEntry | null} */
    let later = null;
    /** @type {import('./types.js').PriceMessageEntry | null} */
    let groupLast = null;
    for (let i = this.#entries.length - 1; i >= 0; i -= 1) {
      const entry = /** @type {import('./types.js').PriceMessageEntry} */ (this.#entries[i]);
      const joinsLater = later !== null
        // consensus: price-message-group
        && !countsAt(entry, { time: later.blockTime, height: later.chainHeight });
      // An entry joins a later one's group only once a later entry has set it.
      groupLast = joinsLater ? /** @type {import('./types.js').PriceMessageEntry} */ (groupLast) : entry;
      later = entry;
      if (!countsAt(groupLast, at)) {
        // Not in force at the moment — skip without blocking older
        // entries that are.
        continue;
      }
      const { fields } = entry.message;
      for (const [name, value] of Object.entries(fields)) {
        // First encounter (newest-first) wins; don't overwrite with
        // an older value.
        if (hasOwnKey(TAG_BY_NAME, name) && !(name in result)) {
          result[name] = value;
        }
      }
    }
    return result;
  }

  /**
   * Iterate stored entries in chain order (oldest first). Exposed
   * for diagnostics, testing, and for callers that need to rebuild
   * derived state from raw history without going through resolveAt.
   *
   * Returned entries share references with internal state — callers
   * must not mutate them.
   *
   * @returns {Iterable<import('./types.js').PriceMessageEntry>}
   */
  entries() {
    return this.#entries[Symbol.iterator]();
  }
}
