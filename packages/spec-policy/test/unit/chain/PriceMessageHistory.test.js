import { expect } from 'chai';
import { PriceMessageHistory } from '../../../src/chain/PriceMessageHistory.js';
import { parse as parsePriceMessage, encode as encodePriceMessage } from '../../../src/chain/PriceMessage.js';
import { PRICE_NOTICE_SECONDS, SOFT_FORK_EFFECTIVE_DEPTH } from '../../../src/constants.js';

// Blocks an hour apart, and a moment an hour per block: the notice is always
// met, so the depth alone decides. The notice has its own tests (priceMoment).
/** @param {number} height */
const T = (height) => height * PRICE_NOTICE_SECONDS;
/**
 * @param {number} height
 * @returns {import('../../../src/chain/types.js').PriceMoment}
 */
const atHeight = (height) => ({ time: height * PRICE_NOTICE_SECONDS, height });

/**
 * A parsed price message from named fields, for test setup.
 * @param {import('../../../src/chain/types.js').PriceFields} fields
 */
function msg(fields) {
  return parsePriceMessage(encodePriceMessage(fields));
}

// For the tests below, "effective" means chainHeight + SOFT_FORK_EFFECTIVE_DEPTH
// has been reached. We use queryHeight = chainHeight + SOFT_FORK_EFFECTIVE_DEPTH
// as the boundary and compute one-less / one-more around it.
const N = SOFT_FORK_EFFECTIVE_DEPTH;

describe('two messages in one block resolve by position, not by arrival', () => {
  // The same two messages, applied in either order, must resolve to one answer:
  // a block walk, an address index grouped by address and a sort on height alone
  // each deliver them in a different order.
  /** @type {import('../../../src/chain/types.js').ParsedPriceMessage} */
  const EARLIER = { fields: { cpuRate: 300000 }, unknown: new Map(), bytesConsumed: 5 };
  /** @type {import('../../../src/chain/types.js').ParsedPriceMessage} */
  const LATER = { fields: { cpuRate: 33333 }, unknown: new Map(), bytesConsumed: 5 };
  const H = 100;
  const Q = H + SOFT_FORK_EFFECTIVE_DEPTH;

  it('takes the later transaction in the block, whichever arrived first', () => {
    const inOrder = new PriceMessageHistory();
    inOrder.add(EARLIER, H, 3, T(H));
    inOrder.add(LATER, H, 7, T(H));

    const reversed = new PriceMessageHistory();
    reversed.add(LATER, H, 7, T(H));
    reversed.add(EARLIER, H, 3, T(H));

    expect(inOrder.resolveAt(atHeight(Q)).cpuRate).to.equal(33333);
    expect(reversed.resolveAt(atHeight(Q)).cpuRate).to.equal(33333);
  });

  it('refuses a message that does not say where in the block it sat', () => {
    const h = new PriceMessageHistory();
    // @ts-expect-error a caller in plain JavaScript can omit arguments
    expect(() => h.add(EARLIER, H)).to.throw(TypeError, /txIndex/);
    expect(() => h.add(EARLIER, H, -1, T(H))).to.throw(TypeError, /txIndex/);
    expect(() => h.add(EARLIER, H, 1.5, T(H))).to.throw(TypeError, /txIndex/);
  });
});

describe('PriceMessageHistory', () => {
  describe('add and size', () => {
    it('starts empty', () => {
      const h = new PriceMessageHistory();
      expect(h.size).to.equal(0);
    });

    it('reports size after adds', () => {
      const h = new PriceMessageHistory();
      h.add(msg({ cpuRate: 3 }), 100, 0, T(100));
      h.add(msg({ memoryRate: 1 }), 200, 0, T(200));
      expect(h.size).to.equal(2);
    });

    it('rejects non-integer or negative chainHeight', () => {
      const h = new PriceMessageHistory();
      expect(() => h.add(msg({ cpuRate: 3 }), 1.5, 0, T(1.5))).to.throw(TypeError);
      expect(() => h.add(msg({ cpuRate: 3 }), -1, 0, T(-1))).to.throw(TypeError);
    });

    it('rejects a non-parsed-message argument', () => {
      const h = new PriceMessageHistory();
      // @ts-expect-error a caller in plain JavaScript can pass any value as the message
      expect(() => h.add({ cpuRate: 3 }, 100, 0, T(100))).to.throw(
        TypeError,
        /ParsedPriceMessage/,
      );
      // @ts-expect-error a caller in plain JavaScript can pass any value as the message
      expect(() => h.add(null, 100, 0, T(100))).to.throw(TypeError);
    });

    it('accepts adds in chain order (fast path)', () => {
      const h = new PriceMessageHistory();
      h.add(msg({ cpuRate: 3 }), 100, 0, T(100));
      h.add(msg({ memoryRate: 1 }), 200, 0, T(200));
      h.add(msg({ storageRate: 1 }), 300, 0, T(300));
      expect(h.size).to.equal(3);
    });

    it('accepts adds out of chain order (splice path)', () => {
      // Backfilling from a snapshot: entries may arrive with a new
      // chainHeight that's before the current tail. The history must
      // insert them in the correct sorted position.
      const h = new PriceMessageHistory();
      h.add(msg({ cpuRate: 3 }), 300, 0, T(300));
      h.add(msg({ memoryRate: 1 }), 100, 0, T(100));
      h.add(msg({ storageRate: 1 }), 200, 0, T(200));
      const chainHeights = Array.from(h.entries()).map((e) => e.chainHeight);
      expect(chainHeights).to.deep.equal([100, 200, 300]);
    });

    it('accepts two adds at the same chain height and preserves insertion order', () => {
      // Two price messages in the same block use canonical transaction
      // order within that block. The history preserves insertion order
      // among same-height entries as a stable sort fallback.
      const h = new PriceMessageHistory();
      h.add(msg({ cpuRate: 3 }), 100, 0, T(100));
      h.add(msg({ cpuRate: 5 }), 100, 0, T(100));
      const ents = Array.from(h.entries());
      expect(ents.length).to.equal(2);
      // The second add overwrites in resolveAt() because newest-first
      // walk sees it first. Verified in resolveAt tests.
    });
  });

  describe('resolveAt — effective-height rule', () => {
    it('returns empty for an empty history', () => {
      const h = new PriceMessageHistory();
      expect(h.resolveAt(atHeight(1000))).to.deep.equal({});
    });

    it('skips an entry whose effective height has not yet been reached', () => {
      // A message added at height 100 is not effective until
      // 100 + N = 140. Queries before 140 must not see it.
      const h = new PriceMessageHistory();
      h.add(msg({ cpuRate: 3 }), 100, 0, T(100));
      expect(h.resolveAt(atHeight(100 + N - 1))).to.deep.equal({});
    });

    it('includes an entry at exactly its effective height', () => {
      const h = new PriceMessageHistory();
      h.add(msg({ cpuRate: 3 }), 100, 0, T(100));
      expect(h.resolveAt(atHeight(100 + N))).to.deep.equal({ cpuRate: 3 });
    });

    it('includes an entry past its effective height', () => {
      const h = new PriceMessageHistory();
      h.add(msg({ cpuRate: 3 }), 100, 0, T(100));
      expect(h.resolveAt(atHeight(100 + N + 50))).to.deep.equal({ cpuRate: 3 });
    });

    it('applies newer effective entries over older ones for the same tag', () => {
      // Two cpuRate updates: the later one wins once it becomes
      // effective.
      const h = new PriceMessageHistory();
      h.add(msg({ cpuRate: 3 }), 100, 0, T(100));
      h.add(msg({ cpuRate: 5 }), 200, 0, T(200));
      expect(h.resolveAt(atHeight(200 + N))).to.deep.equal({ cpuRate: 5 });
    });

    it('keeps the older value visible while the newer entry is not yet effective', () => {
      // At queries between height 100's effective point and height
      // 200's effective point, the old value is still the right one.
      const h = new PriceMessageHistory();
      h.add(msg({ cpuRate: 3 }), 100, 0, T(100));
      h.add(msg({ cpuRate: 5 }), 200, 0, T(200));
      const mid = 200 + N - 1;
      expect(h.resolveAt(atHeight(mid))).to.deep.equal({ cpuRate: 3 });
    });

    it('merges non-conflicting fields across multiple effective entries', () => {
      // Sparse updates: one message updates cpuRate, another updates
      // memoryRate. Both values should appear in the resolved result.
      const h = new PriceMessageHistory();
      h.add(msg({ cpuRate: 3 }), 100, 0, T(100));
      h.add(msg({ memoryRate: 1 }), 200, 0, T(200));
      expect(h.resolveAt(atHeight(200 + N))).to.deep.equal({ cpuRate: 3, memoryRate: 1 });
    });

    it('applies newest-wins for multiple entries at the same height', () => {
      // Within a single block, later transactions (by canonical
      // order) override earlier ones for the same tag.
      const h = new PriceMessageHistory();
      h.add(msg({ cpuRate: 3 }), 100, 0, T(100));
      h.add(msg({ cpuRate: 5 }), 100, 0, T(100));
      expect(h.resolveAt(atHeight(100 + N))).to.deep.equal({ cpuRate: 5 });
    });

    it('handles a mix of commodity and feature-fee tags in one query', () => {
      const h = new PriceMessageHistory();
      h.add(msg({ cpuRate: 3, memoryRate: 1 }), 100, 0, T(100));
      h.add(msg({ httpLbFee: 20000000 }), 150, 0, T(150));
      expect(h.resolveAt(atHeight(150 + N))).to.deep.equal({
        cpuRate: 3,
        memoryRate: 1,
        httpLbFee: 20000000,
      });
    });

    it('rejects a moment it cannot resolve at', () => {
      const h = new PriceMessageHistory();
      // @ts-expect-error a caller in plain JavaScript can pass any value as the moment
      expect(() => h.resolveAt(1000)).to.throw(TypeError, /\{ time, height \}/);
      expect(() => h.resolveAt({ time: 1.5, height: 1000 })).to.throw(TypeError, /time must be/);
      expect(() => h.resolveAt({ time: 1000, height: -1 })).to.throw(TypeError, /height must be/);
    });

    it('rejects a message without its block time', () => {
      const h = new PriceMessageHistory();
      // @ts-expect-error a caller in plain JavaScript can omit arguments
      expect(() => h.add(msg({ cpuRate: 1 }), 1000, 0)).to.throw(TypeError, /blockTime/);
      expect(() => h.add(msg({ cpuRate: 1 }), 1000, 0, 1.5)).to.throw(TypeError, /blockTime/);
      expect(h.size).to.equal(0);
    });
  });

  // A schedule that needs two transactions lands in two blocks. Priced from the
  // first alone, a node charges a fee the schedule never set. So a message
  // confirmed while the one before it is still inside its effective depth takes
  // effect with it, and the group goes live in one block.
  describe('resolveAt — messages confirmed within the depth of each other take effect together', () => {
    it('holds the earlier message until the later one is effective', () => {
      const h = new PriceMessageHistory();
      h.add(msg({ cpuRate: 3 }), 100, 0, T(100));
      h.add(msg({ memoryRate: 1 }), 105, 0, T(105));
      expect(h.resolveAt(atHeight(100 + N))).to.deep.equal({});
      expect(h.resolveAt(atHeight(105 + N - 1))).to.deep.equal({});
      expect(h.resolveAt(atHeight(105 + N))).to.deep.equal({ cpuRate: 3, memoryRate: 1 });
    });

    it('does not hold it for a message confirmed at or beyond its depth', () => {
      const h = new PriceMessageHistory();
      h.add(msg({ cpuRate: 3 }), 100, 0, T(100));
      h.add(msg({ memoryRate: 1 }), 100 + N, 0, T(100 + N));
      expect(h.resolveAt(atHeight(100 + N))).to.deep.equal({ cpuRate: 3 });
      expect(h.resolveAt(atHeight(100 + N + N))).to.deep.equal({ cpuRate: 3, memoryRate: 1 });
    });

    it('extends the group for every message inside the previous one\'s depth', () => {
      const h = new PriceMessageHistory();
      h.add(msg({ cpuRate: 3 }), 100, 0, T(100));
      h.add(msg({ memoryRate: 1 }), 130, 0, T(130));
      h.add(msg({ storageRate: 2 }), 160, 0, T(160));
      expect(h.resolveAt(atHeight(160 + N - 1))).to.deep.equal({});
      expect(h.resolveAt(atHeight(160 + N))).to.deep.equal({ cpuRate: 3, memoryRate: 1, storageRate: 2 });
    });

    it('keeps an earlier schedule in force while a later group is pending', () => {
      const h = new PriceMessageHistory();
      h.add(msg({ cpuRate: 3 }), 100, 0, T(100));
      h.add(msg({ cpuRate: 5 }), 300, 0, T(300));
      h.add(msg({ memoryRate: 1 }), 305, 0, T(305));
      expect(h.resolveAt(atHeight(305 + N - 1))).to.deep.equal({ cpuRate: 3 });
      expect(h.resolveAt(atHeight(305 + N))).to.deep.equal({ cpuRate: 5, memoryRate: 1 });
    });
  });

  describe('removeAtHeight — reorg support', () => {
    it('removes entries at or above the cutoff, keeping older entries', () => {
      const h = new PriceMessageHistory();
      h.add(msg({ cpuRate: 3 }), 100, 0, T(100));
      h.add(msg({ cpuRate: 5 }), 200, 0, T(200));
      h.add(msg({ cpuRate: 7 }), 300, 0, T(300));
      const removed = h.removeAtHeight(200);
      expect(removed).to.equal(2);
      expect(h.size).to.equal(1);
      expect(h.resolveAt(atHeight(100 + N))).to.deep.equal({ cpuRate: 3 });
    });

    it('removes no entries when cutoff is above all stored heights', () => {
      const h = new PriceMessageHistory();
      h.add(msg({ cpuRate: 3 }), 100, 0, T(100));
      expect(h.removeAtHeight(500)).to.equal(0);
      expect(h.size).to.equal(1);
    });

    it('removes all entries when cutoff is zero', () => {
      const h = new PriceMessageHistory();
      h.add(msg({ cpuRate: 3 }), 100, 0, T(100));
      h.add(msg({ memoryRate: 1 }), 200, 0, T(200));
      expect(h.removeAtHeight(0)).to.equal(2);
      expect(h.size).to.equal(0);
    });

    it('supports a reorg replay pattern: remove then re-add new canonical chain', () => {
      // Scenario: height 100 and 200 are on the original chain.
      // Reorg happens back to common ancestor at height 150; the new
      // canonical chain has different messages at 180 and 250.
      const h = new PriceMessageHistory();
      h.add(msg({ cpuRate: 3 }), 100, 0, T(100));
      h.add(msg({ cpuRate: 5 }), 200, 0, T(200));   // original chain

      h.removeAtHeight(150);             // common ancestor cutoff
      h.add(msg({ cpuRate: 7 }), 180, 0, T(180));   // new canonical chain
      h.add(msg({ cpuRate: 9 }), 250, 0, T(250));

      expect(h.size).to.equal(3);        // 100 + 180 + 250
      expect(h.resolveAt(atHeight(250 + N))).to.deep.equal({ cpuRate: 9 });
      expect(h.resolveAt(atHeight(180 + N))).to.deep.equal({ cpuRate: 7 });
      expect(h.resolveAt(atHeight(100 + N))).to.deep.equal({ cpuRate: 3 });
    });

    it('rejects non-integer or negative cutoff', () => {
      const h = new PriceMessageHistory();
      expect(() => h.removeAtHeight(1.5)).to.throw(TypeError);
      expect(() => h.removeAtHeight(-1)).to.throw(TypeError);
    });
  });

  describe('unknown tag handling', () => {
    it('preserves unknown tags in entries() but does not expose them in resolveAt', () => {
      // Forward compatibility: a parsed message may carry tags this
      // FluxOS version doesn't recognize. The history stores the
      // parsed message including its `unknown` map, but resolveAt
      // only exposes named fields.
      const h = new PriceMessageHistory();
      // Craft a raw-bytes message with an unknown tag (tag 10, which
      // is reserved). Field 10 wire type 0 = (10 << 3) = 80 = 0x50.
      const rawBytes = new Uint8Array([0x02, 0x50, 0x2a]);
      h.add(parsePriceMessage(rawBytes), 100, 0, T(100));
      expect(h.resolveAt(atHeight(100 + N))).to.deep.equal({});
      // But the unknown tag is still present in the stored message.
      const stored = Array.from(h.entries())[0];
      expect(stored?.message.unknown.get(10)).to.equal(42);
    });

    it('never reports a field this version does not name, even one handed to it in fields', () => {
      const h = new PriceMessageHistory();
      // @ts-expect-error a caller in plain JavaScript can put a name no message defines in fields
      h.add({ fields: { cpuRate: 300000, laterRate: 7 }, unknown: new Map(), bytesConsumed: 5 }, 100, 0, T(100));
      expect(h.resolveAt(atHeight(100 + N))).to.deep.equal({ cpuRate: 300000 });
    });
  });
});
