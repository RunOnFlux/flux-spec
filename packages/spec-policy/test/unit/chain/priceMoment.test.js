import { expect } from 'chai';
import { countsAt, assertPriceMoment, assertBlockTime } from '../../../src/chain/priceMoment.js';
import { PriceMessageHistory } from '../../../src/chain/PriceMessageHistory.js';
import { RateMessageHistory } from '../../../src/chain/RateMessageHistory.js';
import { PriceModifierHistory } from '../../../src/chain/PriceModifierHistory.js';
import { parse as parsePriceMessage, encode as encodePriceMessage } from '../../../src/chain/PriceMessage.js';
import { PRICE_NOTICE_SECONDS, SOFT_FORK_EFFECTIVE_DEPTH } from '../../../src/constants.js';

const NOTICE = PRICE_NOTICE_SECONDS;
const DEPTH = SOFT_FORK_EFFECTIVE_DEPTH;

// Post-PON blocks, 30 seconds apart.
const H = 2_000_000;
/** @param {number} height */
const blockTime = (height) => 1_700_000_000 + (height - H) * 30;

describe('priceMoment', () => {
  describe('countsAt', () => {
    const position = { chainHeight: H, blockTime: blockTime(H) };

    it('counts a message once it is the notice old and the depth deep', () => {
      expect(countsAt(position, { time: blockTime(H) + NOTICE, height: H + DEPTH })).to.equal(true);
    });

    it('does not count it a second short of the notice, however deep', () => {
      expect(countsAt(position, { time: blockTime(H) + NOTICE - 1, height: H + 10 * DEPTH })).to.equal(false);
    });

    it('does not count it a block short of the depth, however old', () => {
      expect(countsAt(position, { time: blockTime(H) + 10 * NOTICE, height: H + DEPTH - 1 })).to.equal(false);
    });

    it('is an hour: a message forty blocks deep at 30-second blocks is twenty minutes old and does not count', () => {
      expect(NOTICE).to.equal(3600);
      expect(countsAt(position, { time: blockTime(H + DEPTH), height: H + DEPTH })).to.equal(false);
      expect(countsAt(position, { time: blockTime(H + 120), height: H + 120 })).to.equal(true);
    });
  });

  describe('assertPriceMoment', () => {
    it('accepts whole seconds and a height', () => {
      expect(() => assertPriceMoment('t', { time: 0, height: 0 })).to.not.throw();
    });

    for (const bad of [undefined, null, 5, { time: 1 }, { height: 1 }, { time: -1, height: 1 }, { time: 1.5, height: 1 }, { time: 1, height: 1.5 }, { time: '1', height: 1 }]) {
      it(`refuses ${JSON.stringify(bad)}`, () => {
        // @ts-expect-error a caller in plain JavaScript can pass any value as the moment
        expect(() => assertPriceMoment('who', bad)).to.throw(TypeError, /^who:/);
      });
    }
  });

  describe('assertBlockTime', () => {
    for (const bad of [undefined, null, -1, 1.5, '1700000000']) {
      it(`refuses ${JSON.stringify(bad)}`, () => {
        // @ts-expect-error a caller in plain JavaScript can pass any value as the block time
        expect(() => assertBlockTime('who', bad)).to.throw(TypeError, /^who: blockTime/);
      });
    }
  });

  // Each history resolves by the shared rule: a message deep enough by blocks
  // but not yet an hour old is not in force.
  describe('every price history waits out the notice', () => {
    /**
     * A history holding `message` mined at H, read through `read`.
     * @template M, R
     * @param {string} name
     * @param {() => {
     *   add(message: M, chainHeight: number, txIndex: number, blockTime: number): void,
     *   resolveAt(at: import('../../../src/chain/types.js').PriceMoment): R,
     * }} make
     * @param {M} message
     * @param {(resolved: R) => number | undefined} read
     * @param {number} expected
     */
    const historyCase = (name, make, message, read, expected) => ({
      name,
      expected,
      /** @returns {(at: import('../../../src/chain/types.js').PriceMoment) => number | undefined} */
      holding: () => {
        const h = make();
        h.add(message, H, 0, blockTime(H));
        return (at) => read(h.resolveAt(at));
      },
    });
    const histories = [
      historyCase(
        'PriceMessageHistory',
        () => new PriceMessageHistory(),
        parsePriceMessage(encodePriceMessage({ cpuRate: 7 })),
        (resolved) => resolved.cpuRate,
        7,
      ),
      historyCase(
        'RateMessageHistory',
        () => new RateMessageHistory(),
        { timestamp: 1, fluxUsdPriceE4: 700, bytesConsumed: 9 },
        (resolved) => resolved?.fluxUsdPriceE4,
        700,
      ),
      historyCase(
        'PriceModifierHistory',
        () => new PriceModifierHistory(),
        { fields: { fiatMarkupBp: 70 }, unknown: new Map(), bytesConsumed: 0 },
        (resolved) => resolved.fiatMarkupBp,
        70,
      ),
    ];

    for (const { name, holding, expected } of histories) {
      it(`${name}: not in force forty blocks on, in force an hour on`, () => {
        const readAt = holding();
        expect(readAt({ time: blockTime(H + DEPTH), height: H + DEPTH })).to.not.equal(expected);
        expect(readAt({ time: blockTime(H) + NOTICE, height: H + 120 })).to.equal(expected);
      });
    }
  });

  // A schedule split over two transactions is never in force by halves: the
  // second, mined before the first counts, takes the first with it — and
  // "before the first counts" now includes its hour.
  describe('PriceMessageHistory groups by the hour as well as the depth', () => {
    const first = parsePriceMessage(encodePriceMessage({ cpuRate: 1 }));
    const second = parsePriceMessage(encodePriceMessage({ memoryRate: 2 }));

    it('holds the first back with a second mined deeper than the depth but within its hour', () => {
      const h = new PriceMessageHistory();
      h.add(first, H, 0, blockTime(H));
      h.add(second, H + 60, 0, blockTime(H + 60)); // 30 minutes on: 60 blocks deep, not yet an hour
      // The first alone would count here; the group waits for the second.
      const firstAlone = { time: blockTime(H) + NOTICE, height: H + 120 };
      expect(h.resolveAt(firstAlone)).to.deep.equal({});
      const both = { time: blockTime(H + 60) + NOTICE, height: H + 180 };
      expect(h.resolveAt(both)).to.deep.equal({ cpuRate: 1, memoryRate: 2 });
    });

    it('lets the first stand alone when the second is mined after it counted', () => {
      const h = new PriceMessageHistory();
      h.add(first, H, 0, blockTime(H));
      h.add(second, H + 130, 0, blockTime(H + 130)); // over an hour on and deeper than the depth
      expect(h.resolveAt({ time: blockTime(H + 130), height: H + 130 })).to.deep.equal({ cpuRate: 1 });
    });
  });
});
