import { expect } from 'chai';
import { PriceModifierHistory } from '../../../src/chain/PriceModifierHistory.js';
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

/**
 * A parsed modifier message, built directly rather than through the bytes.
 * Matches the shape PriceModifierMessage.parse produces: the recognised tags in
 * `fields`, anything else segregated into `unknown`.
 */
/**
 * @param {import('../../../src/chain/types.js').ModifierFields} fields
 * @param {Map<number, number>} [unknown]
 * @returns {import('../../../src/chain/types.js').ParsedPriceModifierMessage}
 */
function modifier(fields, unknown = new Map()) {
  return { fields, unknown, bytesConsumed: 0 };
}

/**
 * This class decides what a customer is charged.
 *
 * It is the in-memory pile of on-chain discount and surcharge messages, and
 * PricingEngine.at prices every v9 message with what it resolves.
 *
 * Ordering and reorg rollback are chainOrder's, and tested there. What only this
 * class states is `resolveAt`: newest-wins, and the confirmation-depth gate. Both
 * are also mutation entries in scripts/mutations.mjs.
 */
describe('PriceModifierHistory', () => {
  describe('resolveAt — newest message wins, per field', () => {
    it('takes the later value when two messages set the same field', () => {
      const h = new PriceModifierHistory();
      h.add(modifier({ fiatMarkupBp: 100 }), 1000, 0, T(1000));
      h.add(modifier({ fiatMarkupBp: 250 }), 2000, 0, T(2000));

      expect(h.resolveAt(atHeight(2000 + DEPTH)).fiatMarkupBp).to.equal(250);
    });

    it('keeps the earlier value for a field the later message does not set', () => {
      // The whole point of the sparse tagged form: a message states only what it
      // changes, so an unmentioned field must survive rather than reset.
      const h = new PriceModifierHistory();
      h.add(modifier({ fiatMarkupBp: 100, updateDiscountBp: 900 }), 1000, 0, T(1000));
      h.add(modifier({ fiatMarkupBp: 250 }), 2000, 0, T(2000));

      const resolved = h.resolveAt(atHeight(2000 + DEPTH));
      expect(resolved.fiatMarkupBp, 'restated, so it moves').to.equal(250);
      expect(resolved.updateDiscountBp, 'not restated, so it stands').to.equal(900);
    });

    it('resolves discount and surcharge parameters from one history', () => {
      // Both live in message type 0x04, either side of the tag-16 boundary.
      const h = new PriceModifierHistory();
      const duration = {
        durationBucket1MinSeconds: 1, durationBucket1DiscountBp: 500,
        durationBucket2MinSeconds: 2, durationBucket2DiscountBp: 600,
        durationBucket3MinSeconds: 3, durationBucket3DiscountBp: 700,
      };
      const instance = {
        instanceTier1Breakpoint: 1, instanceTier1SurchargeBp: 250,
        instanceTier2Breakpoint: 2, instanceTier2SurchargeBp: 350,
        instanceTier3Breakpoint: 3, instanceTier3SurchargeBp: 450,
      };
      h.add(modifier(duration), 1000, 0, T(1000));
      h.add(modifier(instance), 1100, 0, T(1100));

      expect(h.resolveAt(atHeight(1100 + DEPTH))).to.deep.equal({ ...duration, ...instance });
    });

    it('breaks a same-height tie by transaction order', () => {
      // Two messages in one block: the later transaction is the later word.
      const h = new PriceModifierHistory();
      h.add(modifier({ fiatMarkupBp: 100 }), 1000, 0, T(1000));
      h.add(modifier({ fiatMarkupBp: 250 }), 1000, 1, T(1000));

      expect(h.resolveAt(atHeight(1000 + DEPTH)).fiatMarkupBp).to.equal(250);
    });

    it('is unaffected by the order the messages were added in', () => {
      // Backfill: discovered late, but it belongs earlier and must not win.
      const h = new PriceModifierHistory();
      h.add(modifier({ fiatMarkupBp: 250 }), 2000, 0, T(2000));
      h.add(modifier({ fiatMarkupBp: 100 }), 1000, 0, T(1000));

      expect(h.resolveAt(atHeight(2000 + DEPTH)).fiatMarkupBp).to.equal(250);
    });

    it('reports nothing at all when no message has matured', () => {
      const h = new PriceModifierHistory();
      h.add(modifier({ fiatMarkupBp: 100 }), 1000, 0, T(1000));

      expect(h.resolveAt(atHeight(1000))).to.deep.equal({});
    });
  });

  describe('resolveAt — a value counts only once it is deep enough', () => {
    it('ignores a message until exactly H + DEPTH', () => {
      const h = new PriceModifierHistory();
      h.add(modifier({ fiatMarkupBp: 100 }), 1000, 0, T(1000));

      expect(h.resolveAt(atHeight(1000 + DEPTH - 1)), 'one short of the depth').to.deep.equal({});
      expect(h.resolveAt(atHeight(1000 + DEPTH)).fiatMarkupBp, 'exactly at the depth').to.equal(100);
    });

    it('lets the older value stand while the newer one is still shallow', () => {
      // The case the gate exists for: a fresh message must not price anything
      // until it is deep enough to survive a reorg.
      const h = new PriceModifierHistory();
      h.add(modifier({ fiatMarkupBp: 100 }), 1000, 0, T(1000));
      h.add(modifier({ fiatMarkupBp: 250 }), 2000, 0, T(2000));

      expect(h.resolveAt(atHeight(2000 + DEPTH - 1)).fiatMarkupBp, 'the new one is not deep enough')
        .to.equal(100);
      expect(h.resolveAt(atHeight(2000 + DEPTH)).fiatMarkupBp).to.equal(250);
    });
  });

  describe('resolveAt — what it will not report', () => {
    it('never returns a tag this version does not recognise', () => {
      // The parser segregates unrecognised tags into `unknown` and resolveAt reads
      // only `fields`, so a tag added by a later version cannot become a pricing
      // parameter here.
      const h = new PriceModifierHistory();
      h.add(modifier({ fiatMarkupBp: 100 }, new Map([[30, 999]])), 1000, 0, T(1000));

      const resolved = h.resolveAt(atHeight(1000 + DEPTH));
      expect(resolved).to.deep.equal({ fiatMarkupBp: 100 });
      expect(Object.values(resolved)).to.not.include(999);
    });

    it('never reports a field this version does not name, even one handed to it in fields', () => {
      const h = new PriceModifierHistory();
      // @ts-expect-error a caller in plain JavaScript can put a name no message defines in fields
      h.add(modifier({ fiatMarkupBp: 100, laterMarkupBp: 7 }), 1000, 0, T(1000));
      expect(h.resolveAt(atHeight(1000 + DEPTH))).to.deep.equal({ fiatMarkupBp: 100 });
    });
  });

  describe('rollback', () => {
    it('drops entries at or above the reorg height and restores the earlier answer', () => {
      const h = new PriceModifierHistory();
      h.add(modifier({ fiatMarkupBp: 100 }), 1000, 0, T(1000));
      h.add(modifier({ fiatMarkupBp: 250 }), 2000, 0, T(2000));
      expect(h.resolveAt(atHeight(2000 + DEPTH)).fiatMarkupBp).to.equal(250);

      const removed = h.removeAtHeight(2000);
      expect(removed, 'the reorged entry is reported').to.equal(1);
      expect(h.size).to.equal(1);
      expect(h.resolveAt(atHeight(2000 + DEPTH)).fiatMarkupBp, 'back to what stood before').to.equal(100);
    });

    it('removes nothing when the reorg is above everything held', () => {
      const h = new PriceModifierHistory();
      h.add(modifier({ fiatMarkupBp: 100 }), 1000, 0, T(1000));

      expect(h.removeAtHeight(5000)).to.equal(0);
      expect(h.size).to.equal(1);
    });
  });

  describe('what it refuses to hold', () => {
    it('rejects a message that is not a parsed modifier message', () => {
      const h = new PriceModifierHistory();
      for (const bad of [null, undefined, 42, 'a message', {}, { notFields: 1 }]) {
        // @ts-expect-error a caller in plain JavaScript can pass any value as the message
        expect(() => h.add(bad, 1000, 0, T(1000)), JSON.stringify(bad) ?? 'undefined')
          .to.throw(TypeError, /ParsedPriceModifierMessage/);
      }
      expect(h.size, 'nothing was kept').to.equal(0);
    });

    it('rejects a moment it cannot resolve at', () => {
      const h = new PriceModifierHistory();
      for (const bad of [1000, null, { time: 1.5, height: 1000 }, { time: 1000, height: -1 }, { time: '1000', height: 1000 }]) {
        // @ts-expect-error a caller in plain JavaScript can pass any value as the moment
        expect(() => h.resolveAt(bad), JSON.stringify(bad)).to.throw(TypeError, /PriceModifierHistory\.resolveAt/);
      }
    });

    it('rejects a message without its block time', () => {
      const h = new PriceModifierHistory();
      // @ts-expect-error a caller in plain JavaScript can omit the block time
      expect(() => h.add(modifier({ fiatMarkupBp: 1 }), 1000, 0)).to.throw(TypeError, /blockTime/);
      expect(h.size).to.equal(0);
    });

    it('rejects a non-integer or negative rollback height', () => {
      const h = new PriceModifierHistory();
      for (const bad of [-1, 1.5, NaN, '1000', null]) {
        // @ts-expect-error a caller in plain JavaScript can pass any value as the height
        expect(() => h.removeAtHeight(bad), String(bad)).to.throw(TypeError, /chainHeight/);
      }
    });
  });
});
