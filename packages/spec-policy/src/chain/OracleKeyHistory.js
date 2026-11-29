import { SOFT_FORK_EFFECTIVE_DEPTH } from '../constants.js';
import {
  assertChainPosition, insertByChainPosition, truncateFromHeight,
} from './chainOrder.js';
import { isRole } from './OracleKeyMessage.js';

/**
 * In-memory accumulator of parsed OracleKeyMessages, supporting
 * effective-height resolution per role and reorg-safe rollback.
 *
 * One pubkey is authoritative per role at a time. Same effective-height rule
 * as every history — a message at chain height H becomes effective at
 * H + SOFT_FORK_EFFECTIVE_DEPTH. resolveAt returns the role's currently
 * effective pubkey, or null while the role has none.
 *
 * Reorg handling: removeAtHeight(h) drops every entry with
 * chainHeight >= h. Same pattern as every other history class.
 */
export class OracleKeyHistory {
  /**
   * Entries in ascending chain order — `(chainHeight, txIndex)`, the ordering
   * `chainOrder.js` owns for every fork history.
   * @type {Array<{chainHeight: number, txIndex: number, message: import('./OracleKeyMessage.js').ParsedOracleKeyMessage}>}
   */
  #entries = [];

  /**
   * @returns {number}
   */
  get size() {
    return this.#entries.length;
  }

  /**
   * Add a parsed OracleKeyMessage observed at a specific chain height.
   *
   * @param {import('./OracleKeyMessage.js').ParsedOracleKeyMessage} message
   * @param {number} chainHeight
   * @param {number} txIndex - index of its transaction within that block
   */
  add(message, chainHeight, txIndex) {
    assertChainPosition('OracleKeyHistory.add', chainHeight, txIndex);
    if (
      message == null
      || typeof message !== 'object'
      || !(message.pubkey instanceof Uint8Array)
      || !isRole(message.role)
    ) {
      throw new TypeError(
        'OracleKeyHistory.add: message must be a ParsedOracleKeyMessage (the output of OracleKeyMessage.parse)',
      );
    }

    const entry = { chainHeight, txIndex, message };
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
        `OracleKeyHistory.removeAtHeight: chainHeight must be a non-negative integer, got ${chainHeight}`,
      );
    }
    return truncateFromHeight(this.#entries, chainHeight);
  }

  /**
   * Resolve the pubkey effective for a role at a given query height.
   *
   * Returns null while the role has no effective key: none published, or the
   * most recent one not yet past its effective depth. The caller applying a
   * message signed for the role checks its transaction's signer against this
   * and applies nothing on null; messageDispatch does not, it parses bytes
   * only.
   *
   * @param {number} queryHeight
   * @param {number} role - a value of OracleKeyMessage.ROLE
   * @returns {import('./OracleKeyMessage.js').ParsedOracleKeyMessage | null}
   */
  resolveAt(queryHeight, role) {
    if (!Number.isInteger(queryHeight) || queryHeight < 0) {
      throw new TypeError(
        `OracleKeyHistory.resolveAt: queryHeight must be a non-negative integer, got ${queryHeight}`,
      );
    }
    if (!isRole(role)) {
      throw new TypeError(`OracleKeyHistory.resolveAt: role must be a value of ROLE, got ${role}`);
    }

    for (let i = this.#entries.length - 1; i >= 0; i -= 1) {
      const entry = this.#entries[i];
      if (entry.message.role === role && entry.chainHeight + SOFT_FORK_EFFECTIVE_DEPTH <= queryHeight) {
        return entry.message;
      }
    }
    return null;
  }

  /**
   * Iterate stored entries in chain order (oldest first). Exposed
   * for diagnostics and testing.
   *
   * @returns {Iterable<{chainHeight: number, txIndex: number, message: import('./OracleKeyMessage.js').ParsedOracleKeyMessage}>}
   */
  entries() {
    return this.#entries[Symbol.iterator]();
  }
}
