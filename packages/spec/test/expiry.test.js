import { assert, expect } from 'chai';
import {
  isExpiredByTtl, isExpiredByHeight, expiresAtHeightFor,
  assertExpireWithinAllowance, expireAllowanceEntry, BLOCKS_ALLOWANCE_INTERVAL, CURRENT_ERA_HEIGHT,
  MIN_SUBSCRIPTION_BLOCKS, MAX_SUBSCRIPTION_SECONDS, DEFAULT_LIFETIME_SECONDS, subscriptionSeconds,
  remainingSecondsByHeight, remainingSecondsByTtl, remainingSecondsAtTime, termEndTime,
} from '../src/expiry.js';
import { Chain } from '../src/Chain.js';
import { ValidationError } from '../src/ValidationError.js';
import { CODES } from '../src/errorCodes.js';
import { FluxAppSpecV9 } from '../src/spec/FluxAppSpecV9.js';
import { FluxAppSpecBase } from '../src/spec/FluxAppSpecBase.js';

// Every mainnet number below is a pinned literal: mainnet's verdicts must not move.
const MAIN = Chain.MAIN;
const PON_FORK_HEIGHT = 2_020_000;

/** @typedef {import('../src/spec/types.js').FluxAppSpecBaseFields & {expire: number}} HeightTermFields */

/**
 * A v1-v8 spec reduced to its term: the base class holding a block-count `expire`.
 * @extends {FluxAppSpecBase<HeightTermFields>}
 */
class HeightTerm extends FluxAppSpecBase {
  /** @override */
  get expire() { return this._field('expire'); }
}

/**
 * The fields a HeightTerm is read for. A term asks only its version and expire,
 * so this double carries none of the other fields a spec stores.
 * @param {number} expire
 */
const termFields = (expire) => /** @type {HeightTermFields} */ ({ version: 8, expire });

// This function throws rather than returning a verdict when its inputs cannot
// support one, and the reason is written into it: `NaN < n` and `n < undefined`
// are both false, so bad arithmetic would report every app alive forever.
describe('isExpiredByTtl', () => {
  const registeredAt = 1_700_000_000;
  const ttl = 2_592_000;

  it('answers from a real clock', () => {
    expect(isExpiredByTtl({ registeredAt, ttl, tipBlockTime: registeredAt + ttl + 1 })).to.equal(true);
    expect(isExpiredByTtl({ registeredAt, ttl, tipBlockTime: registeredAt + ttl - 1 })).to.equal(false);
  });

  it('treats ttl 0 as a cancellation, before any arithmetic', () => {
    // Expired whatever the times say.
    expect(isExpiredByTtl({ ttl: 0, registeredAt: 1_700_000_000, tipBlockTime: 1_700_000_000 })).to.equal(true);
    expect(isExpiredByTtl({ ttl: 0, registeredAt: null, tipBlockTime: null })).to.equal(true);
  });

  // All three inputs: an absent clock would reach the comparison and answer
  // "alive".
  for (const field of ['ttl', 'registeredAt', 'tipBlockTime']) {
    for (const [label, value] of [['undefined', undefined], ['null', null], ['a string', '123']]) {
      it(`refuses ${label} for ${field} rather than reporting the app alive`, () => {
        const params = { registeredAt, ttl, tipBlockTime: registeredAt + 1, [field]: value };
        expect(() => isExpiredByTtl(params)).to.throw(new RegExp(`isExpiredByTtl: ${field}`));
      });
    }
  }
});

// The block-based half of the same rule, and it refuses for the same reason:
// `height + "never"` is a string, `currentHeight >= NaN` is false at every
// height, and the app never expires.
describe('isExpiredByHeight', () => {
  const height = 1_000_000;
  const expire = 5_000;

  it('answers from a real chain height', () => {
    // The control. Without it, every refusal below is satisfied by a function
    // that refuses everything.
    expect(isExpiredByHeight({ chain: MAIN, height, expire, currentHeight: height + expire })).to.equal(true);
    expect(isExpiredByHeight({ chain: MAIN, height, expire, currentHeight: height + expire - 1 })).to.equal(false);
  });

  it('still defaults an absent expire, which is v1-v5 every time', () => {
    // Absence is a shape the format allows — v1-v5 have no such field — so it
    // is not a bad input and must keep taking the default. Both defaults: a
    // pre-fork registration lasts 22,000 blocks and a post-fork one 4x that,
    // because post-fork blocks come 4x faster.
    expect(expiresAtHeightFor({ chain: MAIN, height, expire: null })).to.equal(height + 22_000);
    expect(expiresAtHeightFor({ chain: MAIN, height: PON_FORK_HEIGHT + 1_000, expire: null }))
      .to.equal(PON_FORK_HEIGHT + 1_000 + 22_000 * 4);
    expect(expiresAtHeightFor({ chain: MAIN, height, expire: null })).to.equal(height + 22_000);
    expect(isExpiredByHeight({ chain: MAIN, height, expire: null, currentHeight: height + 1 })).to.equal(false);
  });

  it('still spends a pre-fork expiry that crosses the fork at 4x', () => {
    // Pinned so the guards cannot be mistaken for the whole function.
    const before = PON_FORK_HEIGHT - 1_000;
    expect(expiresAtHeightFor({ chain: MAIN, height: before, expire: 5_000 }))
      .to.equal(PON_FORK_HEIGHT + 4_000 * 4);
  });

  for (const [label, value] of [['undefined', undefined], ['null', null], ['a string', '123'], ['NaN', NaN]]) {
    it(`refuses ${label} for height rather than reporting the app alive`, () => {
      // @ts-expect-error a caller in plain JavaScript can pass a height that is not a number
      expect(() => isExpiredByHeight({ chain: MAIN, height: value, expire, currentHeight: height + 1 }))
        .to.throw(/expiresAtHeightFor: height/);
    });

    it(`refuses ${label} for currentHeight rather than reporting the app alive`, () => {
      // @ts-expect-error a caller in plain JavaScript can pass a current height that is not a number
      expect(() => isExpiredByHeight({ chain: MAIN, height, expire, currentHeight: value }))
        .to.throw(/isExpiredByHeight: currentHeight/);
    });
  }

  // Absent is checked above and takes the default. Present and unusable is a
  // different question, and falling through to the default would answer it by
  // guessing.
  for (const [label, value] of [['a string', 'never'], ['NaN', NaN], ['Infinity', Infinity], ['an object', {}]]) {
    it(`refuses ${label} for a present expire`, () => {
      // @ts-expect-error a caller in plain JavaScript can pass an expire that is not a number
      expect(() => isExpiredByHeight({ chain: MAIN, height, expire: value, currentHeight: height + 1 }))
        .to.throw(/expiresAtHeightFor: expire/);
    });
  }

  it('expires an app a million blocks past its lease', () => {
    // The verdict the NaN arithmetic could never reach: false at every height.
    expect(isExpiredByHeight({ chain: MAIN, height, expire, currentHeight: height + 1_000_000 })).to.equal(true);
  });
});

// How much subscription may be bought. The rule is here and the numbers arrive
// from the caller: which ceiling applies at which height is a property of the
// format, what a year of blocks costs is a node operator's policy, and a
// library holding its own copy of the latter is a second source that can
// disagree with the node's.
describe('assertExpireWithinAllowance', () => {
  // ONE ceiling, a year: the block counts either side of the fork are it converted.
  /** @param {number} height */
  const at = (height) => ({ height, maxSeconds: MAX_SUBSCRIPTION_SECONDS, chain: MAIN });
  const POST_FORK = 2_500_000;
  const PRE_FORK_GATED = 1_600_000;          // below the interval-rule height
  const PRE_FORK_UNGATED = 1_700_000;        // above it, still before the PON fork

  /**
   * @param {number} expire
   * @param {{height: number, maxSeconds: number, chain: Chain}} context
   */
  const refusal = (expire, context) => {
    try { assertExpireWithinAllowance(expire, context); return null; } catch (e) { return e; }
  };

  it('names the height it judged at, and says "now" when the caller stated none', () => {
    const atTip = expireAllowanceEntry(1_056_001, at(POST_FORK));
    expect(atTip?.message).to.equal(`Invalid expire: at most 1056000 blocks may be bought at height ${POST_FORK}`);
    expect(atTip?.meta).to.deep.equal({ maximum: 1_056_000, height: POST_FORK });
    const now = expireAllowanceEntry(1_056_001, at(CURRENT_ERA_HEIGHT));
    expect(now?.message).to.equal('Invalid expire: at most 1056000 blocks may be bought now');
    expect(now?.meta).to.deep.equal({ maximum: 1_056_000 });
  });

  it('converts the one ceiling to the block counts the network uses either side of the fork', () => {
    expect(MAIN.blocksFor(MAX_SUBSCRIPTION_SECONDS, POST_FORK)).to.equal(1_056_000);
    expect(MAIN.blocksFor(MAX_SUBSCRIPTION_SECONDS, PRE_FORK_UNGATED)).to.equal(264_000);
  });

  it('accepts a submission at exactly the ceiling, either side of the fork', () => {
    // The entry form is what a version class collects; the thrower is it, thrown.
    expect(expireAllowanceEntry(1_056_000, at(POST_FORK))).to.equal(null);
    expect(expireAllowanceEntry(1_056_001, at(POST_FORK))).to.include({ code: 'OUT_OF_RANGE' });
    expect(expireAllowanceEntry(1_056_001, at(POST_FORK))?.path).to.deep.equal(['expire']);
    // The control. Every refusal below is otherwise satisfied by a rule that
    // refuses everything.
    expect(refusal(1_056_000, at(POST_FORK)), 'post-fork ceiling').to.be.null;
    expect(refusal(264_000, at(PRE_FORK_UNGATED)), 'pre-fork ceiling').to.be.null;
  });

  it('refuses one block past the ceiling for the height it is judged at', () => {
    /** @type {[number, number, number][]} */
    const cases = [
      [1_056_001, POST_FORK, 1_056_000],
      [264_001, PRE_FORK_UNGATED, 264_000],
    ];
    for (const [expire, height, maximum] of cases) {
      const error = refusal(expire, at(height));
      assert.instanceOf(error, ValidationError, `${expire} at ${height}`);
      expect(error.errors[0]?.code).to.equal(CODES.OUT_OF_RANGE);
      expect(error.errors[0]?.path).to.deep.equal(['expire']);
      expect(error.errors[0]?.meta?.['maximum']).to.equal(maximum);
    }
  });

  it('picks the ceiling by the fork height, not by the larger of the two', () => {
    // The post-fork ceiling is 4x the pre-fork one, so a rule that always took
    // the larger would accept this and a rule that always took the smaller
    // would refuse the case above.
    expect(refusal(1_000_000, at(POST_FORK)), 'allowed after the fork').to.be.null;
    expect(refusal(1_000_000, at(PRE_FORK_UNGATED)), 'refused before it').to.be.instanceOf(ValidationError);
  });

  it('applies the multiple-of-1000 rule only below the height it was dropped at', () => {
    // 13,575 messages on chain are not multiples of 1000, and every one of them
    // sits above the height the rule was dropped at. Applied ungated, this
    // refuses all of them and every node running it forks off the network.
    expect(refusal(21_500, at(PRE_FORK_UNGATED)), 'above the height: allowed').to.be.null;
    expect(refusal(21_500, at(POST_FORK)), 'well above it: allowed').to.be.null;

    const error = refusal(21_500, at(PRE_FORK_GATED));
    assert.instanceOf(error, ValidationError, 'below the height: refused');
    expect(error.errors[0]?.meta?.['multipleOf']).to.equal(BLOCKS_ALLOWANCE_INTERVAL);
    expect(error.errors[0]?.meta?.['appliesBelowHeight']).to.equal(1_625_000);

    expect(refusal(21_000, at(PRE_FORK_GATED)), 'a multiple below it: allowed').to.be.null;
  });

  it('refuses a subscription shorter than the floor in force at that height', () => {
    // Legacy has no cancellation sentinel — ending an app early means buying the
    // smallest subscription there is — so this floor was walked down from a week
    // to three hours to one block. v9 replaced that with `ttl: 0`, which is why
    // it can hold a floor of one day.
    /** @type {[number, number, number][]} */
    const cases = [
      [4_999, 1_000_000, 5_000],
      [99, PRE_FORK_UNGATED, 100],
      [0, POST_FORK, 1],
      [-1_000, POST_FORK, 1],
    ];
    for (const [expire, height, minimum] of cases) {
      const error = refusal(expire, at(height));
      assert.instanceOf(error, ValidationError, `${expire} at ${height}`);
      expect(error.errors[0]?.code).to.equal(CODES.OUT_OF_RANGE);
      expect(error.errors[0]?.meta?.['minimum']).to.equal(minimum);
    }
  });

  it('accepts a submission exactly on each floor', () => {
    // The control, and the third case is live: one block is how an owner cancels.
    expect(refusal(5_000, at(1_000_000)), 'the week').to.be.null;
    expect(refusal(100, at(PRE_FORK_UNGATED)), 'the three hours').to.be.null;
    expect(refusal(1, at(POST_FORK)), 'the cancellation block').to.be.null;
  });

  it('picks the floor by height, so a closed regime cannot bind a new app', () => {
    // 100 was the floor once and is below today's; a rule that always took the
    // largest floor would refuse a cancellation, and one that always took the
    // smallest would have let a 1-block app onto a chain that required a week.
    expect(MIN_SUBSCRIPTION_BLOCKS.at(MAIN, 1_000_000)).to.equal(5_000);
    expect(MIN_SUBSCRIPTION_BLOCKS.at(MAIN, PRE_FORK_UNGATED)).to.equal(100);
    expect(MIN_SUBSCRIPTION_BLOCKS.at(MAIN, POST_FORK)).to.equal(1);
    expect(refusal(1, at(1_000_000)), 'one block when a week was required').to.be.instanceOf(ValidationError);
  });

  it('refuses to judge at all when an input cannot support a verdict', () => {
    // A bound that silently does not run is a bound the caller believes in and
    // does not have. The allowances arrive from outside, so an absent one is the
    // likely mistake and must be loud.
    for (const context of [
      undefined,
      { height: POST_FORK },
      { maxSeconds: MAX_SUBSCRIPTION_SECONDS, chain: MAIN },
      { ...at(POST_FORK), height: undefined },
      { ...at(POST_FORK), maxSeconds: 'lots' },
      { ...at(POST_FORK), chain: undefined },
    ]) {
      // @ts-expect-error a caller in plain JavaScript can leave out or misstate the allowance context
      expect(() => assertExpireWithinAllowance(5_000, context)).to.throw(/expireAllowanceEntry/);
    }
    // @ts-expect-error a caller in plain JavaScript can pass an expire that is not a number
    expect(() => assertExpireWithinAllowance('5000', at(POST_FORK))).to.throw(/expire must be a number/);
  });
});

// The block arithmetic, pinned as literals across both eras and the fork boundary. Consensus depends on these
// numbers: every node computes the same expiry height for the same app, so a
// refactor of HOW they are derived must not move any of them.
//
// Generated from the implementation and frozen — a table recomputed the way the
// subject computes it agrees with the subject whatever it does.
describe('expiresAtHeightFor — the arithmetic does not move', () => {
  /** @type {[number, number | null, number][]} */
  const PINNED = [
    [1, null, 22001],
    [1, 1000, 1001],
    [1, 22000, 22001],
    [1, 88000, 88001],
    [1, 264000, 264001],
    [1, 1056000, 1056001],
    [100000, null, 122000],
    [100000, 1000, 101000],
    [100000, 22000, 122000],
    [100000, 88000, 188000],
    [100000, 264000, 364000],
    [100000, 1056000, 1156000],
    [1000000, null, 1022000],
    [1000000, 1000, 1001000],
    [1000000, 22000, 1022000],
    [1000000, 88000, 1088000],
    [1000000, 264000, 1264000],
    [1000000, 1056000, 2164000],
    [1624999, null, 1646999],
    [1624999, 1000, 1625999],
    [1624999, 22000, 1646999],
    [1624999, 88000, 1712999],
    [1624999, 264000, 1888999],
    [1624999, 1056000, 4663996],
    [1625000, null, 1647000],
    [1625000, 1000, 1626000],
    [1625000, 22000, 1647000],
    [1625000, 88000, 1713000],
    [1625000, 264000, 1889000],
    [1625000, 1056000, 4664000],
    [2019999, null, 2107996],
    [2019999, 1000, 2023996],
    [2019999, 22000, 2107996],
    [2019999, 88000, 2371996],
    [2019999, 264000, 3075996],
    [2019999, 1056000, 6243996],
    [2020000, null, 2108000],
    [2020000, 1000, 2021000],
    [2020000, 22000, 2042000],
    [2020000, 88000, 2108000],
    [2020000, 264000, 2284000],
    [2020000, 1056000, 3076000],
    [2020001, null, 2108001],
    [2020001, 1000, 2021001],
    [2020001, 22000, 2042001],
    [2020001, 88000, 2108001],
    [2020001, 264000, 2284001],
    [2020001, 1056000, 3076001],
    [2500000, null, 2588000],
    [2500000, 1000, 2501000],
    [2500000, 22000, 2522000],
    [2500000, 88000, 2588000],
    [2500000, 264000, 2764000],
    [2500000, 1056000, 3556000],
    [3000000, null, 3088000],
    [3000000, 1000, 3001000],
    [3000000, 22000, 3022000],
    [3000000, 88000, 3088000],
    [3000000, 264000, 3264000],
    [3000000, 1056000, 4056000],
  ];

  it('reproduces every pinned (height, expire) pair', () => {
    for (const [height, expire, expected] of PINNED) {
      expect(expiresAtHeightFor({ chain: MAIN, height, expire }), `height ${height}, expire ${expire}`).to.equal(expected);
    }
  });

  it('covers both eras and the fork crossing, so the table can fail', () => {
    // The control: a table entirely on one side of the fork would pass against
    // an implementation that had forgotten the other.
    const crossing = PINNED.filter(([h, e]) => h < PON_FORK_HEIGHT && e !== null && h + e > PON_FORK_HEIGHT);
    expect(crossing.length, 'pairs whose subscription crosses the fork').to.be.greaterThan(0);
    expect(PINNED.some(([h]) => h >= PON_FORK_HEIGHT), 'pairs registered after it').to.be.true;
    expect(PINNED.some(([h]) => h < PON_FORK_HEIGHT), 'pairs registered before it').to.be.true;
  });
});

// One fact with four consumers: the default lifetime, the ceiling on what may be
// bought, the remainder of a subscription crossing a rate change, and the legacy
// block-to-ttl conversion, all read from the chain's block-time list.
describe('Chain.MAIN block times', () => {
  it('reports the rate the chain actually ran at, either side of the fork', () => {
    expect(MAIN.blockSecondsAt(0)).to.equal(120);
    expect(MAIN.blockSecondsAt(PON_FORK_HEIGHT - 1)).to.equal(120);
    expect(MAIN.blockSecondsAt(PON_FORK_HEIGHT)).to.equal(30);
    expect(MAIN.blockSecondsAt(PON_FORK_HEIGHT + 1)).to.equal(30);
    expect(MAIN.blockSecondsAt(10_000_000)).to.equal(30);
  });

  it('refuses a height it cannot place', () => {
    for (const bad of [undefined, null, 'x', NaN]) {
      // @ts-expect-error a caller in plain JavaScript can pass a height that is not a number
      expect(() => MAIN.blockSecondsAt(bad)).to.throw(/blockSecondsAt: height/);
    }
  });

  it('converts a duration to the blocks in force at a height', () => {
    expect(MAIN.blocksFor(DEFAULT_LIFETIME_SECONDS, PON_FORK_HEIGHT - 1)).to.equal(22_000);
    expect(MAIN.blocksFor(DEFAULT_LIFETIME_SECONDS, PON_FORK_HEIGHT)).to.equal(88_000);
    expect(MAIN.blocksFor(MAX_SUBSCRIPTION_SECONDS, PON_FORK_HEIGHT)).to.equal(1_056_000);
  });

  it('is the single source the conversions read', () => {
    // A rate change is one entry in the list. If any consumer still held its own
    // copy, this ratio and the arithmetic above would disagree.
    const ratio = MAIN.blockSecondsAt(0) / MAIN.blockSecondsAt(PON_FORK_HEIGHT);
    expect(expiresAtHeightFor({ chain: MAIN, height: PON_FORK_HEIGHT, expire: null }))
      .to.equal(PON_FORK_HEIGHT + 22_000 * ratio);
  });
});

// The unit that makes a rate change stop mattering. Asking how much of a
// subscription is left is a question about time, and measuring it in blocks
// forces one side of the comparison to be inflated — which gives a different
// answer depending on which side you pick, on a number that decides a refund.
describe('Chain.MAIN secondsBetween', () => {
  it('measures a span inside one rate era', () => {
    expect(MAIN.secondsBetween(1_000_000, 1_020_000)).to.equal(20_000 * 120);
    expect(MAIN.secondsBetween(PON_FORK_HEIGHT + 1_000, PON_FORK_HEIGHT + 21_000))
      .to.equal(20_000 * 30);
  });

  it('sums across a rate change rather than picking one side', () => {
    // The control for the two above: a function that used a single rate would
    // match one of them and not this.
    expect(MAIN.secondsBetween(2_000_000, 2_060_000))
      .to.equal(20_000 * 120 + 40_000 * 30);
  });

  it('is zero for no span and negated when reversed', () => {
    expect(MAIN.secondsBetween(PON_FORK_HEIGHT, PON_FORK_HEIGHT)).to.equal(0);
    expect(MAIN.secondsBetween(2_060_000, 2_000_000)).to.equal(-MAIN.secondsBetween(2_000_000, 2_060_000));
  });

  it('refuses a height it cannot place', () => {
    // @ts-expect-error a caller in plain JavaScript can pass a height that is not a number
    expect(() => MAIN.secondsBetween(undefined, 1)).to.throw(/secondsBetween: fromHeight/);
    // @ts-expect-error a caller in plain JavaScript can pass a height that is not a number
    expect(() => MAIN.secondsBetween(1, 'x')).to.throw(/secondsBetween: toHeight/);
  });

  it('agrees with the block arithmetic about what a subscription buys', () => {
    // `expiresAtHeightFor` stretches the far side of a rate change precisely so
    // the TIME bought is preserved. Stated in seconds, that stretch is invisible
    // — which is the point: the two are one fact, and this is the unit where it
    // needs no adjustment.
    const height = 2_000_000;
    const expire = 40_000;
    expect(subscriptionSeconds({ chain: MAIN, height, expire })).to.equal(expire * MAIN.blockSecondsAt(height));

    // And a subscription that never crosses a change is the trivial case.
    expect(subscriptionSeconds({ chain: MAIN, height: 1_000_000, expire: 5_000 })).to.equal(5_000 * 120);
    expect(subscriptionSeconds({ chain: MAIN, height: 2_500_000, expire: 5_000 })).to.equal(5_000 * 30);
  });
});

describe('remainingSecondsByHeight', () => {
  it('is the whole subscription at the height it was bought, and 0 from its end', () => {
    const term = { chain: MAIN, height: 1_000_000, expire: 22000 };
    const end = expiresAtHeightFor(term);
    expect(remainingSecondsByHeight({ ...term, currentHeight: term.height })).to.equal(subscriptionSeconds(term));
    expect(remainingSecondsByHeight({ ...term, currentHeight: end - 1 })).to.equal(120);
    expect(remainingSecondsByHeight({ ...term, currentHeight: end })).to.equal(0);
    expect(remainingSecondsByHeight({ ...term, currentHeight: end + 5000 })).to.equal(0);
  });

  it('counts the post-fork remainder of a term that crosses the fork in post-fork blocks', () => {
    const term = { chain: MAIN, height: PON_FORK_HEIGHT - 1000, expire: 22000 };
    // 1,000 base-rate blocks before the fork, 21,000 base-rate blocks' worth after it.
    expect(remainingSecondsByHeight({ ...term, currentHeight: PON_FORK_HEIGHT })).to.equal(21000 * 120);
  });

  it('gives a pre-v6 app with no expire the default lifetime', () => {
    const height = PON_FORK_HEIGHT + 10;
    expect(remainingSecondsByHeight({ chain: MAIN, height, expire: null, currentHeight: height })).to.equal(22000 * 120);
  });

  it('refuses a chain height it cannot measure against', () => {
    // @ts-expect-error a caller in plain JavaScript can leave out the current height
    expect(() => remainingSecondsByHeight({ chain: MAIN, height: 1, expire: 22000, currentHeight: undefined })).to.throw(/currentHeight/);
  });
});

describe('remainingSecondsByTtl', () => {
  it('is the seconds from the block time to the end of the term, and 0 once it has passed', () => {
    const term = { registeredAt: 1_000_000, ttl: 86400 };
    expect(remainingSecondsByTtl({ ...term, tipBlockTime: 1_000_000 })).to.equal(86400);
    expect(remainingSecondsByTtl({ ...term, tipBlockTime: 1_086_000 })).to.equal(400);
    expect(remainingSecondsByTtl({ ...term, tipBlockTime: 1_086_401 })).to.equal(0);
  });

  it('is 0 for a cancellation', () => {
    expect(remainingSecondsByTtl({ registeredAt: 1_000_000, ttl: 0, tipBlockTime: 1_000_000 })).to.equal(0);
  });

  it('refuses inputs it cannot measure', () => {
    // @ts-expect-error a caller in plain JavaScript can leave out registeredAt
    expect(() => remainingSecondsByTtl({ registeredAt: undefined, ttl: 86400, tipBlockTime: 1 })).to.throw(/registeredAt/);
    expect(() => remainingSecondsByTtl({ registeredAt: 1, ttl: 86400, tipBlockTime: NaN })).to.throw(/tipBlockTime/);
  });
});

// What an update priced at a time is credited: the term read as its start time
// plus its length, whatever version it is.
describe('remainingSecondsAtTime', () => {
  const term = { registeredAt: 1_000_000, termSeconds: 86400 };

  it('is the start plus the length less the time, never below 0 nor above the length', () => {
    expect(remainingSecondsAtTime({ ...term, time: 1_000_000 })).to.equal(86400);
    expect(remainingSecondsAtTime({ ...term, time: 1_086_000 })).to.equal(400);
    expect(remainingSecondsAtTime({ ...term, time: 1_086_400 })).to.equal(0);
    expect(remainingSecondsAtTime({ ...term, time: 1_086_401 })).to.equal(0);
    expect(remainingSecondsAtTime({ ...term, time: 999_000 }), 'a time before the start').to.equal(86400);
  });

  it('refuses inputs it cannot measure', () => {
    // @ts-expect-error a caller in plain JavaScript can pass a null registeredAt
    expect(() => remainingSecondsAtTime({ ...term, registeredAt: null, time: 1 })).to.throw(TypeError, /registeredAt/);
    expect(() => remainingSecondsAtTime({ ...term, time: NaN })).to.throw(TypeError);
  });

  it('reads a v1-v8 term as its block count in seconds from the time of the block that began it', () => {
    const spec = new HeightTerm(termFields(22000), MAIN);
    const state = { registeredAt: 1_700_000_000, height: 2_900_000 };
    const length = spec.termSeconds(state);
    expect(length).to.equal(22000 * 30);
    expect(spec.remainingSecondsAt(state, 1_700_000_000 + 1000)).to.equal(length - 1000);
    expect(spec.remainingSecondsAt(state, 1_700_000_000 + length + 1)).to.equal(0);
  });

  it('reads a v9 term as its ttl from its start', () => {
    const spec = FluxAppSpecV9.fromSubmission({
      version: 9, name: 'app', description: 'd', owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm', instances: 3, ttl: 86400,
      contacts: { email: ['a@b.c'] },
      components: { web: { name: 'web', description: 'w', image: 'nginx:latest', cpu: 0.5, memory: 300, rootFsGb: 2, ports: { tcp_80: { containerPort: 80, hostPort: 31000 } } } },
    }, { chain: Chain.MAIN });
    expect(spec.remainingSecondsAt({ registeredAt: 1_700_000_000, height: 2_900_000 }, 1_700_000_000 + 400)).to.equal(86000);
  });
});

describe('isCancellation', () => {
  it('is a v9 spec of ttl 0, and no other', () => {
    const spec = FluxAppSpecV9.fromSubmission({
      version: 9, name: 'app', description: 'd', owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm', instances: 3, ttl: 2592000,
      contacts: { email: ['a@b.c'] },
      components: { web: { name: 'web', description: 'w', image: 'nginx:latest', cpu: 0.5, memory: 300, rootFsGb: 2, ports: { tcp_80: { containerPort: 80, hostPort: 31000 } } } },
    }, { chain: Chain.MAIN });
    expect(spec.isCancellation).to.equal(false);
    expect(spec.cancellation().isCancellation).to.equal(true);
    expect(new HeightTerm(termFields(22000), MAIN).isCancellation).to.equal(false);
  });
});

describe('termEndTime: when a term ends, as a time', () => {
  // A spec answers where its term ends (expiresAt); termEndTime turns that into a time.
  it('a v9 term ends ttl seconds after registeredAt, whatever the chain says', () => {
    const spec = FluxAppSpecV9.fromSubmission({
      version: 9, name: 'app', description: 'd', owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm', instances: 3, ttl: 2592000,
      contacts: { email: ['a@b.c'] },
      components: { web: { name: 'web', description: 'w', image: 'nginx:latest', cpu: 0.5, memory: 300, rootFsGb: 2, ports: { tcp_80: { containerPort: 80, hostPort: 31000 } } } },
    }, { chain: Chain.MAIN });
    expect(termEndTime(spec.expiresAt({ registeredAt: 1_700_000_000, height: 2_900_000 }), { tipBlockTime: 1, currentHeight: 1 }, Chain.MAIN)).to.equal(1_700_000_000 + 2592000);
    expect(() => termEndTime(spec.expiresAt({ registeredAt: null, height: 2_900_000 }), { tipBlockTime: 1, currentHeight: 1 }, Chain.MAIN)).to.throw(/registeredAt/);
  });

  it('a v1-v8 term ends at its end height: that block\'s time once mined, a projection from the tip before', () => {
    const spec = new HeightTerm(termFields(22000), MAIN);
    const height = 2_900_000;
    const endHeight = expiresAtHeightFor({ chain: MAIN, height, expire: 22000 });
    /** @type {number[]} */
    const seen = [];
    const ended = termEndTime(spec.expiresAt({ registeredAt: null, height }), {
      tipBlockTime: 1_800_000_000, currentHeight: endHeight + 5, blockTimeAt: (h) => { seen.push(h); return 1_750_000_000; },
    }, MAIN);
    expect(ended).to.equal(1_750_000_000);
    expect(seen).to.deep.equal([endHeight]);
    const running = termEndTime(spec.expiresAt({ registeredAt: null, height }), { tipBlockTime: 1_800_000_000, currentHeight: endHeight - 10 }, MAIN);
    expect(running).to.equal(1_800_000_000 + MAIN.secondsBetween(endHeight - 10, endHeight));
    expect(() => termEndTime(spec.expiresAt({ registeredAt: null, height }), { tipBlockTime: 1, currentHeight: endHeight }, MAIN)).to.throw(/blockTimeAt/);
  });
});
