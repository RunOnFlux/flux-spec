import { expect } from 'chai';
import { UnclaimedPaymentHistory } from '../../../src/chain/UnclaimedPaymentHistory.js';
import { parse, encode, VOID_WINDOW_OPENS_AFTER_BLOCKS, PAYMENT_FINAL_AFTER_BLOCKS } from '../../../src/chain/UnclaimedPaymentMessage.js';

const HASH_A = 'aa'.repeat(32);
const HASH_B = 'bb'.repeat(32);
/** @param {string} hashHex */
function voidOf(hashHex) {
  return parse(encode({ hash: hashHex }));
}

describe('UnclaimedPaymentHistory', () => {
  describe('add + voidOf', () => {
    it('finds no void for a hash nobody named', () => {
      const h = new UnclaimedPaymentHistory();
      expect(h.voidOf(HASH_A, 1000)).to.equal(null);
      expect(h.voidsNaming(HASH_A)).to.deep.equal([]);
    });

    it('finds the void naming a hash when it falls inside the payment\'s window', () => {
      const h = new UnclaimedPaymentHistory();
      const paid = 10_000;
      h.add(voidOf(HASH_A), paid + VOID_WINDOW_OPENS_AFTER_BLOCKS + 5, 2);
      const found = h.voidOf(HASH_A, paid);
      expect(found).to.not.equal(null);
      expect(found?.chainHeight).to.equal(paid + VOID_WINDOW_OPENS_AFTER_BLOCKS + 5);
      expect(found?.txIndex).to.equal(2);
      expect(found?.message.hashHex).to.equal(HASH_A);
    });

    it('a void outside the window has no effect: too early, or after the message is final', () => {
      const h = new UnclaimedPaymentHistory();
      const paid = 10_000;
      h.add(voidOf(HASH_A), paid + VOID_WINDOW_OPENS_AFTER_BLOCKS - 1, 0);
      h.add(voidOf(HASH_A), paid + PAYMENT_FINAL_AFTER_BLOCKS, 0);
      expect(h.voidOf(HASH_A, paid)).to.equal(null);
      expect(h.voidsNaming(HASH_A)).to.have.length(2);
    });

    it('answers the earliest void inside the window, and only for the hash it names', () => {
      const h = new UnclaimedPaymentHistory();
      const paid = 10_000;
      h.add(voidOf(HASH_A), paid + 500, 0);
      h.add(voidOf(HASH_A), paid + 200, 3);
      h.add(voidOf(HASH_B), paid + 150, 0);
      expect(h.voidOf(HASH_A, paid)?.chainHeight).to.equal(paid + 200);
      expect(h.voidOf(HASH_B, paid)?.chainHeight).to.equal(paid + 150);
      expect(h.voidOf('cc'.repeat(32), paid)).to.equal(null);
    });

    it('rejects a message that is not a parsed void', () => {
      const h = new UnclaimedPaymentHistory();
      // @ts-expect-error a caller in plain JavaScript can pass any object as the message
      expect(() => h.add({ hashHex: 'nope' }, 1000, 0)).to.throw(TypeError, /must be a ParsedUnclaimedPaymentMessage/);
      expect(() => h.add(voidOf(HASH_A), 1.5, 0)).to.throw(TypeError);
    });
  });

  describe('removeAtHeight', () => {
    it('drops the voids at or above the cutoff, and a hash they alone named is unnamed again', () => {
      const h = new UnclaimedPaymentHistory();
      h.add(voidOf(HASH_A), 10_200, 0);
      h.add(voidOf(HASH_B), 10_300, 0);
      h.add(voidOf(HASH_B), 10_400, 0);
      expect(h.removeAtHeight(10_300)).to.equal(2);
      expect(h.size).to.equal(1);
      expect(h.voidOf(HASH_B, 10_000)).to.equal(null);
      expect(h.voidsNaming(HASH_B)).to.deep.equal([]);
      expect(h.voidOf(HASH_A, 10_000)?.chainHeight).to.equal(10_200);
    });

    it('allows reorg replay: after remove, add, voidOf reflects the new chain', () => {
      const h = new UnclaimedPaymentHistory();
      h.add(voidOf(HASH_A), 10_200, 0);
      h.removeAtHeight(10_200);
      h.add(voidOf(HASH_A), 10_250, 1);
      expect(h.voidOf(HASH_A, 10_000)?.chainHeight).to.equal(10_250);
    });
  });

  describe('entries', () => {
    it('yields entries in chain order', () => {
      const h = new UnclaimedPaymentHistory();
      h.add(voidOf(HASH_B), 2000, 0);
      h.add(voidOf(HASH_A), 1000, 0);
      expect([...h.entries()].map((e) => e.chainHeight)).to.deep.equal([1000, 2000]);
    });
  });
});
