import { expect } from 'chai';
import {
  assertChainPosition, insertByChainPosition, truncateFromHeight,
} from '../../../src/chain/chainOrder.js';

/** A positioned entry, tagged so the resulting order can be read back. */
function at(chainHeight, txIndex, tag) {
  return { chainHeight, txIndex, tag };
}

/** The tags of a list, in the order the list holds them. */
function order(list) {
  return list.map((e) => e.tag).join(' ');
}

describe('chainOrder', () => {
  describe('assertChainPosition', () => {
    it('accepts a position, including the coinbase index', () => {
      expect(() => assertChainPosition('X.add', 0, 0)).to.not.throw();
      expect(() => assertChainPosition('X.add', 2900000, 41)).to.not.throw();
    });

    it('refuses a height that cannot place a message', () => {
      for (const bad of [undefined, null, -1, 1.5, '100', NaN, Infinity]) {
        expect(() => assertChainPosition('X.add', bad, 0), String(bad))
          .to.throw(TypeError, /chainHeight/);
      }
    });

    it('refuses a position that cannot order a message within its block', () => {
      for (const bad of [undefined, null, -1, 1.5, '0', NaN, Infinity]) {
        expect(() => assertChainPosition('X.add', 100, bad), String(bad))
          .to.throw(TypeError, /txIndex/);
      }
    });

    it('names the caller, so a refusal says which history refused', () => {
      expect(() => assertChainPosition('RateMessageHistory.add', 100, -1))
        .to.throw(TypeError, /^RateMessageHistory\.add:/);
    });
  });

  describe('insertByChainPosition', () => {
    it('appends when messages arrive in chain order', () => {
      const list = [];
      insertByChainPosition(list, at(100, 0, 'a'));
      insertByChainPosition(list, at(100, 4, 'b'));
      insertByChainPosition(list, at(101, 0, 'c'));
      expect(order(list)).to.equal('a b c');
    });

    it('places an out-of-order height where it belongs', () => {
      const list = [];
      insertByChainPosition(list, at(300, 0, 'high'));
      insertByChainPosition(list, at(100, 0, 'low'));
      insertByChainPosition(list, at(200, 0, 'mid'));
      expect(order(list)).to.equal('low mid high');
    });

    // The fork this module exists to close: within one block, arrival order is
    // whatever the feed path happened to deliver, and it decides which message is
    // in force. The position decides it instead, so both arrival orders agree.
    it('orders two messages in one block by position, either way round', () => {
      const forward = [];
      insertByChainPosition(forward, at(100, 3, 'first'));
      insertByChainPosition(forward, at(100, 7, 'second'));

      const backward = [];
      insertByChainPosition(backward, at(100, 7, 'second'));
      insertByChainPosition(backward, at(100, 3, 'first'));

      expect(order(forward)).to.equal('first second');
      expect(order(backward)).to.equal('first second');
    });

    it('interleaves a whole block delivered after a later one', () => {
      const list = [];
      insertByChainPosition(list, at(200, 1, 'later-block'));
      insertByChainPosition(list, at(100, 9, 'earlier-b'));
      insertByChainPosition(list, at(100, 2, 'earlier-a'));
      expect(order(list)).to.equal('earlier-a earlier-b later-block');
    });

    it('keeps the arrival order of two entries at one position', () => {
      // A re-scan offering the same transaction twice must not reorder what is
      // already there — there is nothing left to order it by.
      const list = [];
      insertByChainPosition(list, at(100, 5, 'first-seen'));
      insertByChainPosition(list, at(100, 5, 'seen-again'));
      expect(order(list)).to.equal('first-seen seen-again');
    });
  });

  describe('truncateFromHeight', () => {
    it('drops every position in the reorganised blocks and reports the count', () => {
      const list = [];
      insertByChainPosition(list, at(100, 0, 'keep'));
      insertByChainPosition(list, at(200, 0, 'drop-a'));
      insertByChainPosition(list, at(200, 6, 'drop-b'));
      insertByChainPosition(list, at(201, 0, 'drop-c'));
      expect(truncateFromHeight(list, 200)).to.equal(3);
      expect(order(list)).to.equal('keep');
    });

    it('takes a whole block or none of it — a position cannot survive its block', () => {
      const list = [];
      insertByChainPosition(list, at(200, 0, 'a'));
      insertByChainPosition(list, at(200, 9, 'b'));
      expect(truncateFromHeight(list, 200)).to.equal(2);
      expect(list).to.have.lengthOf(0);
    });

    it('removes nothing above the tail, and says so', () => {
      const list = [];
      insertByChainPosition(list, at(100, 0, 'a'));
      expect(truncateFromHeight(list, 500)).to.equal(0);
      expect(order(list)).to.equal('a');
    });
  });
});
