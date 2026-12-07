import { expect } from 'chai';
import { RateMessageHistory } from '../../../src/chain/RateMessageHistory.js';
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

const DEPTH = SOFT_FORK_EFFECTIVE_DEPTH;

// Helper: build a synthetic parsed rate message without going through
// the bytes. Matches the ParsedRateMessage shape RateMessage.parse
// produces.
/**
 * @param {number} timestamp
 * @param {number} fluxUsdPriceE4
 * @returns {import('../../../src/chain/types.js').ParsedRateMessage}
 */
function rate(timestamp, fluxUsdPriceE4) {
  return { timestamp, fluxUsdPriceE4, bytesConsumed: 9 };
}

describe('RateMessageHistory', () => {
  describe('add + size', () => {
    it('starts empty', () => {
      const h = new RateMessageHistory();
      expect(h.size).to.equal(0);
    });

    it('appends entries in chain order (fast path)', () => {
      const h = new RateMessageHistory();
      h.add(rate(100, 500), 1000, 0, T(1000));
      h.add(rate(200, 550), 2000, 0, T(2000));
      h.add(rate(300, 600), 3000, 0, T(3000));
      expect(h.size).to.equal(3);
    });

    it('splices out-of-order additions into correct position', () => {
      // Backfill scenario: we discover messages in an odd order.
      const h = new RateMessageHistory();
      h.add(rate(100, 500), 3000, 0, T(3000));
      h.add(rate(200, 550), 1000, 0, T(1000));  // lower height — must insert before
      h.add(rate(300, 600), 2000, 0, T(2000));  // middle
      const entries = [...h.entries()];
      expect(entries.map((e) => e.chainHeight)).to.deep.equal([1000, 2000, 3000]);
    });

    it('rejects non-integer chainHeight', () => {
      const h = new RateMessageHistory();
      expect(() => h.add(rate(100, 500), 1.5, 0, T(1.5))).to.throw(
        TypeError,
        /chainHeight must be a non-negative integer/,
      );
    });

    it('rejects negative chainHeight', () => {
      const h = new RateMessageHistory();
      expect(() => h.add(rate(100, 500), -1, 0, T(-1))).to.throw(
        TypeError,
        /chainHeight must be a non-negative integer/,
      );
    });

    it('rejects a non-ParsedRateMessage shape', () => {
      const h = new RateMessageHistory();
      // @ts-expect-error a caller in plain JavaScript can pass any value as the message
      expect(() => h.add({ not: 'a rate' }, 1000, 0, T(1000))).to.throw(
        TypeError,
        /must be a ParsedRateMessage/,
      );
      // @ts-expect-error a caller in plain JavaScript can pass any value as the message
      expect(() => h.add(null, 1000, 0, T(1000))).to.throw(TypeError);
    });
  });

  describe('resolveAt', () => {
    it('returns null when empty', () => {
      const h = new RateMessageHistory();
      expect(h.resolveAt(atHeight(999999))).to.equal(null);
    });

    it('returns null while the most recent entry is not yet effective', () => {
      // Entry at height 1000, query at 1000 + DEPTH - 1 → not yet effective.
      const h = new RateMessageHistory();
      h.add(rate(100, 500), 1000, 0, T(1000));
      expect(h.resolveAt(atHeight(1000 + DEPTH - 1))).to.equal(null);
    });

    it('returns the entry at exactly chainHeight + DEPTH', () => {
      // Boundary: the entry becomes effective at chainHeight + DEPTH,
      // not chainHeight + DEPTH + 1.
      const h = new RateMessageHistory();
      h.add(rate(100, 500), 1000, 0, T(1000));
      const result = h.resolveAt(atHeight(1000 + DEPTH));
      expect(result).to.not.equal(null);
      expect(result?.fluxUsdPriceE4).to.equal(500);
    });

    it('returns the most recent effective entry when multiple exist', () => {
      const h = new RateMessageHistory();
      h.add(rate(100, 500), 1000, 0, T(1000));
      h.add(rate(200, 550), 2000, 0, T(2000));
      h.add(rate(300, 600), 3000, 0, T(3000));
      // Query at 2000 + DEPTH: only first two are effective, latest wins.
      const result = h.resolveAt(atHeight(2000 + DEPTH));
      expect(result?.fluxUsdPriceE4).to.equal(550);
    });

    it('ignores not-yet-effective entries when a newer one is pending', () => {
      // Entries at 1000 and 3000. Query at 2000 + DEPTH.
      // 1000 is effective (1000 + DEPTH < 2000 + DEPTH). 3000 is not.
      const h = new RateMessageHistory();
      h.add(rate(100, 500), 1000, 0, T(1000));
      h.add(rate(200, 600), 3000, 0, T(3000));
      const result = h.resolveAt(atHeight(2000 + DEPTH));
      expect(result?.fluxUsdPriceE4).to.equal(500);
    });

    it('rejects a moment it cannot resolve at', () => {
      const h = new RateMessageHistory();
      // @ts-expect-error a caller in plain JavaScript can pass any value as the moment
      expect(() => h.resolveAt(1000)).to.throw(TypeError, /\{ time, height \}/);
      expect(() => h.resolveAt({ time: -1, height: 1000 })).to.throw(TypeError, /time must be/);
      expect(() => h.resolveAt({ time: 1000, height: 1.5 })).to.throw(TypeError, /height must be/);
    });

    it('rejects a message without its block time', () => {
      const h = new RateMessageHistory();
      // @ts-expect-error a caller in plain JavaScript can omit the block time
      expect(() => h.add(rate(100, 500), 1000, 0)).to.throw(TypeError, /blockTime/);
      expect(h.size).to.equal(0);
    });
  });

  describe('removeAtHeight', () => {
    it('drops entries at or above the cutoff', () => {
      const h = new RateMessageHistory();
      h.add(rate(100, 500), 1000, 0, T(1000));
      h.add(rate(200, 550), 2000, 0, T(2000));
      h.add(rate(300, 600), 3000, 0, T(3000));
      const removed = h.removeAtHeight(2000);
      expect(removed).to.equal(2);
      expect(h.size).to.equal(1);
    });

    it('drops nothing when cutoff is above every entry', () => {
      const h = new RateMessageHistory();
      h.add(rate(100, 500), 1000, 0, T(1000));
      const removed = h.removeAtHeight(9999);
      expect(removed).to.equal(0);
      expect(h.size).to.equal(1);
    });

    it('is a no-op on an empty history', () => {
      const h = new RateMessageHistory();
      expect(h.removeAtHeight(1000)).to.equal(0);
    });

    it('allows replay-after-reorg: after remove + re-add, resolveAt reflects the new chain', () => {
      const h = new RateMessageHistory();
      h.add(rate(100, 500), 1000, 0, T(1000));
      h.add(rate(200, 550), 2000, 0, T(2000));
      // Simulate reorg: branch diverges at 1500, canonical chain has
      // a different rate at 2000.
      h.removeAtHeight(1500);
      h.add(rate(250, 650), 2000, 0, T(2000));
      const result = h.resolveAt(atHeight(2000 + DEPTH));
      expect(result?.fluxUsdPriceE4).to.equal(650);
    });

    it('rejects non-integer chainHeight', () => {
      const h = new RateMessageHistory();
      expect(() => h.removeAtHeight(1.5)).to.throw(
        TypeError,
        /chainHeight must be a non-negative integer/,
      );
    });
  });

  describe('entries', () => {
    it('yields entries in chain order', () => {
      const h = new RateMessageHistory();
      h.add(rate(100, 500), 1000, 0, T(1000));
      h.add(rate(200, 550), 2000, 0, T(2000));
      const heights = [...h.entries()].map((e) => e.chainHeight);
      expect(heights).to.deep.equal([1000, 2000]);
    });
  });
});
