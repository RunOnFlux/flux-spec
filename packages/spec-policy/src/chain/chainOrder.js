/**
 * Where a soft-fork message sits in the chain, and the ordering every fork
 * history keeps its entries in.
 *
 * A message's position is the pair `(chainHeight, txIndex)`: the block it was
 * mined in, and the index of its transaction within that block's transaction
 * array — the quantity fluxd stores as `txindex` in its address index and returns
 * as `blockindex` from `getaddressdeltas`, and the same one a walker over a
 * verbose block gets from its own loop. Coinbase is 0.
 *
 * Height alone does not order two messages. Two can be mined in one block, and
 * the paths that feed a history do not agree on the order they arrive in: a
 * walker reads a block's transactions in order, a bootstrap reads an address
 * index grouped by address, and a restore from storage sorts on height. Resolving
 * a tie by arrival therefore lets two nodes read the same chain and hold
 * different state, which is a fork rather than a discrepancy. The pair orders
 * every message totally, so all three paths land on one answer.
 *
 * The position is required, not defaulted. A caller that does not know where in
 * the block its message sat cannot be given an ordering, and a default would put
 * the fork back exactly where someone forgot to pass it.
 */

/**
 * Refuse a position that cannot order a message.
 *
 * @param {string} who - class and method, for the message
 * @param {number} chainHeight
 * @param {number} txIndex
 * @throws {TypeError} if either is not a non-negative integer
 */
export function assertChainPosition(who, chainHeight, txIndex) {
  if (!Number.isInteger(chainHeight) || chainHeight < 0) {
    throw new TypeError(
      `${who}: chainHeight must be a non-negative integer, got ${chainHeight}`,
    );
  }
  if (!Number.isInteger(txIndex) || txIndex < 0) {
    throw new TypeError(
      `${who}: txIndex must be a non-negative integer — the position of the `
      + `transaction within its block, got ${txIndex}`,
    );
  }
}

/**
 * Whether `a` sits later in the chain than `b`.
 *
 * @param {{chainHeight: number, txIndex: number}} a
 * @param {{chainHeight: number, txIndex: number}} b
 * @returns {boolean}
 */
function isAfter(a, b) {
  if (a.chainHeight !== b.chainHeight) return a.chainHeight > b.chainHeight;
  return a.txIndex > b.txIndex;
}

/**
 * Insert an entry into a list held in ascending chain order.
 *
 * Adds in chain order are the common case and cost a push. An out-of-order add
 * — a backfill, or a bootstrap delivering one address's messages before
 * another's — scans back from the tail, which is near the insertion point for
 * anything but a full replay.
 *
 * Two entries at the same position are not ordered by anything else, so the
 * later arrival is placed after: a re-scan that offers a message twice leaves
 * the list resolving to the same value rather than reordering what is already
 * there.
 *
 * @param {Array<{chainHeight: number, txIndex: number}>} list
 * @param {{chainHeight: number, txIndex: number}} entry
 */
export function insertByChainPosition(list, entry) {
  const last = list[list.length - 1];
  if (!last || !isAfter(last, entry)) {
    list.push(entry);
    return;
  }
  let i = list.length - 1;
  while (i >= 0 && isAfter(list[i], entry)) i -= 1;
  list.splice(i + 1, 0, entry);
}

/**
 * Drop every entry at or after a chain height, and report how many went.
 *
 * A reorg invalidates whole blocks, so the cut is by height and takes every
 * position within it. `txIndex` does not participate: there is no such thing as
 * half a block being reorganised out.
 *
 * @param {Array<{chainHeight: number}>} list - held in ascending chain order
 * @param {number} chainHeight - first height to drop
 * @returns {number} entries removed
 */
export function truncateFromHeight(list, chainHeight) {
  let cutoff = list.length;
  for (let i = 0; i < list.length; i += 1) {
    if (list[i].chainHeight >= chainHeight) {
      cutoff = i;
      break;
    }
  }
  const removed = list.length - cutoff;
  list.length = cutoff;
  return removed;
}
