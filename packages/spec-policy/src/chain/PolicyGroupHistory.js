/**
 * In-memory accumulator of parsed PolicyGroupMessages, supporting
 * effective-height resolution and reorg-safe rollback.
 *
 * Stores two datasets:
 *   - Group definitions: groupId → chronological list of bitmap upserts/deletes
 *   - Memberships: fluxid → groupId → chronological list of add/remove actions
 *
 * A message at chain height H becomes effective at H + SOFT_FORK_EFFECTIVE_DEPTH.
 *
 * Group 0 (DEFAULT_GROUP_ID) has implicit membership for all fluxids.
 * No membership message is needed for group 0.
 */

import { SOFT_FORK_EFFECTIVE_DEPTH } from '../constants.js';
import {
  assertChainPosition, insertByChainPosition, truncateFromHeight,
} from './chainOrder.js';
import { GROUP_ACTION, DEFAULT_GROUP_ID } from './PolicyGroupMessage.js';

/**
 * A definition at its position.
 * @typedef {{chainHeight: number, txIndex: number, bitmap: number, actionByte: number}} DefinitionEntry
 */

/**
 * A membership change at its position.
 * @typedef {{chainHeight: number, txIndex: number, actionByte: number}} MembershipEntry
 */

// ── Helpers ────────────────────────────────────────────────────────────

/**
 * @param {Uint8Array} bytes
 * @returns {string}
 */
function bytesToHex(bytes) {
  let hex = '';
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Walk a sorted list newest-first and return the first entry whose
 * effective height ≤ queryHeight, or null.
 *
 * @template {{chainHeight: number}} T
 * @param {T[]} list
 * @param {number} queryHeight
 * @returns {T | null}
 */
function findEffective(list, queryHeight) {
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const entry = /** @type {T} */ (list[i]);
    if (entry.chainHeight + SOFT_FORK_EFFECTIVE_DEPTH <= queryHeight) {
      return entry;
    }
  }
  return null;
}

// ── PolicyGroupHistory ─────────────────────────────────────────────────

export class PolicyGroupHistory {
  /**
   * Group definitions: groupId → [{chainHeight, bitmap, actionByte}]
   * @type {Map<number, DefinitionEntry[]>}
   */
  #definitions = new Map();

  /**
   * Memberships: fluxidHex → Map<groupId, [{chainHeight, actionByte}]>
   * @type {Map<string, Map<number, MembershipEntry[]>>}
   */
  #memberships = new Map();

  /**
   * Add a parsed PolicyGroupMessage at a chain height.
   *
   * Definition messages are indexed by groupId. Membership batch
   * messages are expanded — one entry per fluxid in the batch.
   *
   * @param {import('./types.js').ParsedDefinition | import('./types.js').ParsedMembership} message
   * @param {number} chainHeight
   * @param {number} txIndex - index of its transaction within that block
   */
  add(message, chainHeight, txIndex) {
    assertChainPosition('PolicyGroupHistory.add', chainHeight, txIndex);
    if (message == null || typeof message !== 'object' || typeof message.subtype !== 'string') {
      throw new TypeError(
        'PolicyGroupHistory.add: message must be a parsed PolicyGroupMessage',
      );
    }

    if (message.subtype === 'definition') {
      this.#addDefinition(message, chainHeight, txIndex);
    } else if (message.subtype === 'membership') {
      this.#addMembership(message, chainHeight, txIndex);
    } else {
      throw new Error(`PolicyGroupHistory.add: unknown subtype "${/** @type {{subtype: string}} */ (message).subtype}"`);
    }
  }

  /**
   * @param {import('./types.js').ParsedDefinition} message
   * @param {number} chainHeight
   * @param {number} txIndex
   */
  #addDefinition(message, chainHeight, txIndex) {
    const { groupId, bitmap, actionByte } = message;
    let list = this.#definitions.get(groupId);
    if (!list) {
      list = [];
      this.#definitions.set(groupId, list);
    }
    insertByChainPosition(list, { chainHeight, txIndex, bitmap, actionByte });
  }

  /**
   * @param {import('./types.js').ParsedMembership} message
   * @param {number} chainHeight
   * @param {number} txIndex
   */
  #addMembership(message, chainHeight, txIndex) {
    const { groupId, actionByte, fluxids } = message;
    for (const fluxid of fluxids) {
      const key = bytesToHex(fluxid.bytes);
      let groupMap = this.#memberships.get(key);
      if (!groupMap) {
        groupMap = new Map();
        this.#memberships.set(key, groupMap);
      }
      let list = groupMap.get(groupId);
      if (!list) {
        list = [];
        groupMap.set(groupId, list);
      }
      insertByChainPosition(list, { chainHeight, txIndex, actionByte });
    }
  }

  /**
   * Drop all entries with chainHeight >= the given height.
   * Reorg support — called before replaying the new canonical chain.
   *
   * @param {number} chainHeight
   * @returns {number} total entries removed
   */
  removeAtHeight(chainHeight) {
    if (!Number.isInteger(chainHeight) || chainHeight < 0) {
      throw new TypeError(
        `PolicyGroupHistory.removeAtHeight: chainHeight must be a non-negative integer, got ${chainHeight}`,
      );
    }

    let total = 0;

    // Definitions
    for (const [groupId, list] of this.#definitions.entries()) {
      total += truncateFromHeight(list, chainHeight);
      if (list.length === 0) this.#definitions.delete(groupId);
    }

    // Memberships
    for (const [fluxidHex, groupMap] of this.#memberships.entries()) {
      for (const [groupId, list] of groupMap.entries()) {
        total += truncateFromHeight(list, chainHeight);
        if (list.length === 0) groupMap.delete(groupId);
      }
      if (groupMap.size === 0) this.#memberships.delete(fluxidHex);
    }

    return total;
  }

  /**
   * Resolve the effective feature bitmap for a group at a query height.
   *
   * Returns 0 if the group has no definition yet, or if the most recent
   * effective definition is a delete.
   *
   * @param {number} groupId
   * @param {number} queryHeight
   * @returns {number} 32-bit bitmap
   */
  resolveGroupBitmap(groupId, queryHeight) {
    if (!Number.isInteger(queryHeight) || queryHeight < 0) {
      throw new TypeError(
        `PolicyGroupHistory.resolveGroupBitmap: queryHeight must be a non-negative integer, got ${queryHeight}`,
      );
    }

    const list = this.#definitions.get(groupId);
    if (!list || list.length === 0) return 0;

    const entry = findEffective(list, queryHeight);
    if (!entry) return 0;
    // Only a defined grant grants: of the action byte's 256 values two are defined,
    // so any other value (a typo, a byte from a later release) grants nothing. The
    // membership half below asks the same question.
    //
    // An entry this reader cannot interpret is still the group's most recent word,
    // so it masks whatever was granted before it: a message no reader understands
    // must not keep a privilege alive.
    if (entry.actionByte !== GROUP_ACTION.upsert) return 0;
    return entry.bitmap;
  }

  /**
   * Resolve the set of group IDs a fluxid belongs to at a query height.
   *
   * Always includes DEFAULT_GROUP_ID (0) — implicit membership.
   * For each other group, the most recent effective membership entry
   * determines whether the fluxid is in the group (upsert = in,
   * delete = not in).
   *
   * @param {Uint8Array} fluxid - raw address bytes (21 for bitcoin, 20 for ethereum)
   * @param {number} queryHeight
   * @returns {Set<number>}
   */
  resolveFluxidGroups(fluxid, queryHeight) {
    if (!(fluxid instanceof Uint8Array)) {
      throw new TypeError('PolicyGroupHistory.resolveFluxidGroups: fluxid must be a Uint8Array');
    }
    if (!Number.isInteger(queryHeight) || queryHeight < 0) {
      throw new TypeError(
        `PolicyGroupHistory.resolveFluxidGroups: queryHeight must be a non-negative integer, got ${queryHeight}`,
      );
    }

    const groups = new Set([DEFAULT_GROUP_ID]);

    const key = bytesToHex(fluxid);
    const groupMap = this.#memberships.get(key);
    if (!groupMap) return groups;

    for (const [groupId, list] of groupMap.entries()) {
      if (groupId === DEFAULT_GROUP_ID) continue; // always included
      const entry = findEffective(list, queryHeight);
      if (entry && entry.actionByte === GROUP_ACTION.upsert) {
        groups.add(groupId);
      }
    }

    return groups;
  }

  // ── Metrics ──────────────────────────────────────────────────────────

  /**
   * Total definition entries stored.
   * @returns {number}
   */
  get definitionCount() {
    let total = 0;
    for (const list of this.#definitions.values()) total += list.length;
    return total;
  }

  /**
   * Total membership entries stored (across all fluxids and groups).
   * @returns {number}
   */
  get membershipCount() {
    let total = 0;
    for (const groupMap of this.#memberships.values()) {
      for (const list of groupMap.values()) total += list.length;
    }
    return total;
  }

  /**
   * Number of distinct groups with at least one definition.
   * @returns {number}
   */
  get groupCount() {
    return this.#definitions.size;
  }

  /**
   * Number of distinct fluxids with at least one membership entry.
   * @returns {number}
   */
  get fluxidCount() {
    return this.#memberships.size;
  }
}
