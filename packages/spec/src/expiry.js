import { ValidationError } from './ValidationError.js';
import { CODES } from './errorCodes.js';
import { requireChain } from './Chain.js';
import { Activation, HeightSchedule } from './Activation.js';
/** @import { ChainClock, TermEndClock, TermExpiry } from './types.js' */

/**
 * `Number.isFinite`, as the guard the compiler reads it as.
 * @param {unknown} value
 * @returns {value is number}
 */
function isFiniteNumber(value) {
  return Number.isFinite(value);
}

/**
 * Expiry policies — the two ways a Flux app can reach the end of its paid life.
 *
 * These are pure functions so both spec hierarchies (cleartext `FluxAppSpecBase`
 * and sealed `SealedSpecBase`) can answer `isExpired` for themselves without
 * either duplicating the arithmetic or a caller asking what version it holds.
 */

/**
 * The default lifetime of an app that states no `expire` (v1-v5): 22,000 blocks
 * of 120 seconds, the block time it was chosen under.
 */
export const DEFAULT_LIFETIME_SECONDS = 2640000;

// consensus: max-subscription-seconds
/**
 * The longest subscription a legacy app may buy at once: 264,000 blocks of 120
 * seconds, a year. One duration, so a block-time change cannot make "a year"
 * mean two lengths either side of it.
 */
export const MAX_SUBSCRIPTION_SECONDS = 31680000;

/**
 * `expire` had to be a whole number of these blocks until the interval rule was
 * dropped (`EXPIRE_INTERVAL_DROPPED`).
 */
export const BLOCKS_ALLOWANCE_INTERVAL = 1000;

/** The height from which `expire` no longer had to be a multiple of BLOCKS_ALLOWANCE_INTERVAL. */
export const EXPIRE_INTERVAL_DROPPED = new Activation({ main: 1625000, labnet: 0 });

/**
 * The shortest subscription a legacy app may buy, in blocks, walked down twice
 * on mainnet: a week, three hours, one block.
 *
 * Legacy has no way to say "cancel" — the only way to end an app early is to
 * buy the smallest subscription there is — which is why this floor fell to a
 * single block. v9 replaced the whole arrangement with `ttl: 0` as an explicit
 * cancellation. A block count, not a duration: one block is the smallest
 * expressible non-zero subscription on any chain.
 */
export const MIN_SUBSCRIPTION_BLOCKS = new HeightSchedule({
  // consensus: min-subscription-blocks
  main: [{ from: 0, value: 5000 }, { from: 1630040, value: 100 }, { from: 1964447, value: 1 }],
  labnet: [{ from: 0, value: 1 }],
});

/**
 * v1-v8: the block height an app registered at `height` on `chain` expires at.
 *
 * `expire` is a count of blocks at the block time in force where it was bought,
 * and what the owner paid for is the time those blocks represent, so a term that
 * crosses a block-time change ends where that time runs out. An absent `expire`
 * (v1-v5) is the default lifetime.
 *
 * Throws rather than computing a height from inputs that cannot support one.
 * Arithmetic on a non-number yields NaN, every comparison against NaN is false,
 * and the app is then reported alive at every height forever. `0` keeps its
 * falsy-default treatment: no message on chain carries one.
 *
 * @param {{height: number, expire: number|null|undefined, chain: import('./Chain.js').Chain}} params
 * @returns {number}
 */
export function expiresAtHeightFor({ height, expire, chain }) {
  requireChain(chain, 'expiresAtHeightFor');
  if (!isFiniteNumber(height)) {
    throw new Error(`expiresAtHeightFor: height must be a number, got ${typeof height} (${height})`);
  }
  if (expire !== undefined && expire !== null && !isFiniteNumber(expire)) {
    throw new Error(`expiresAtHeightFor: expire must be a number when present, got ${typeof expire} (${expire})`);
  }
  const seconds = expire ? expire * chain.blockSecondsAt(height) : DEFAULT_LIFETIME_SECONDS;
  return chain.heightAfter(height, seconds);
}

/**
 * The time a legacy subscription buys, in seconds.
 *
 * @param {{height: number, expire: number|null|undefined, chain: import('./Chain.js').Chain}} params
 * @returns {number}
 */
export function subscriptionSeconds({ height, expire, chain }) {
  requireChain(chain, 'subscriptionSeconds');
  return chain.secondsBetween(height, expiresAtHeightFor({ height, expire, chain }));
}

// consensus: current-era-height
/**
 * The height a rule is judged at when the caller states none.
 *
 * Past every gate the frozen versions ever had, so the rules in force now
 * apply. Each of their gates relaxed a rule — a wider host port range, more
 * components, fewer instances, a shorter subscription floor and a longer
 * ceiling — so the current era is the loosest, and a document judged at it is
 * never refused for a rule its own height did not impose. A caller holding a
 * real height passes it and gets that height's verdict. A message judged at it
 * says "now", and its entry carries no height.
 */
export const CURRENT_ERA_HEIGHT = Number.MAX_SAFE_INTEGER;

/**
 * Refuse an `expire` outside what the network sells at this height.
 *
 * The ceiling arrives from the caller in seconds and is converted at the height:
 * one duration, so "a year" is the same length either side of a block-time
 * change. Judged at the height it is given: for a submission that is the chain
 * tip, for a stored or received document its own height.
 *
 * Throws rather than returning a verdict when the inputs cannot support one: a
 * bound that silently does not run is a bound the caller believes in and does
 * not have.
 *
 * @param {number} expire - blocks of subscription being bought
 * @param {object} params
 * @param {number} params.height - the chain height the expire is judged at
 * @param {number} params.maxSeconds - the longest subscription sold
 * @param {import('./Chain.js').Chain} params.chain
 * @returns {?import('./types.js').ErrorEntryInput} an OUT_OF_RANGE entry at `['expire']`, or null
 */
export function expireAllowanceEntry(expire, params) {
  if (params === undefined) throw new TypeError('expireAllowanceEntry: state the height, maxSeconds and chain');
  const { height, maxSeconds, chain } = params;
  const judgedAt = height === CURRENT_ERA_HEIGHT ? 'now' : `at height ${height}`;
  const heightMeta = height === CURRENT_ERA_HEIGHT ? {} : { height };
  requireChain(chain, 'expireAllowanceEntry');
  for (const [name, value] of [['expire', expire], ['height', height], ['maxSeconds', maxSeconds]]) {
    if (!isFiniteNumber(value)) {
      throw new Error(`expireAllowanceEntry: ${name} must be a number, got ${typeof value} (${value})`);
    }
  }

  const floor = MIN_SUBSCRIPTION_BLOCKS.at(chain, height);
  if (expire < floor) {
    return {
      path: ['expire'],
      code: CODES.OUT_OF_RANGE,
      message: `Invalid expire: at least ${floor} block${floor === 1 ? '' : 's'} must be bought ${judgedAt}`,
      meta: { minimum: floor, ...heightMeta },
      value: expire,
    };
  }

  const allowance = chain.blocksFor(maxSeconds, height);
  if (expire > allowance) {
    return {
      path: ['expire'],
      code: CODES.OUT_OF_RANGE,
      message: `Invalid expire: at most ${allowance} blocks may be bought ${judgedAt}`,
      meta: { maximum: allowance, ...heightMeta },
      value: expire,
    };
  }

  if (!EXPIRE_INTERVAL_DROPPED.isActive(chain, height) && expire % BLOCKS_ALLOWANCE_INTERVAL !== 0) {
    const droppedAt = EXPIRE_INTERVAL_DROPPED.heightOn(chain);
    return {
      path: ['expire'],
      code: CODES.OUT_OF_RANGE,
      message: `Invalid expire: must be a multiple of ${BLOCKS_ALLOWANCE_INTERVAL} blocks below height ${droppedAt}`,
      meta: { multipleOf: BLOCKS_ALLOWANCE_INTERVAL, appliesBelowHeight: droppedAt, ...heightMeta },
      value: expire,
    };
  }

  return null;
}

/**
 * `expireAllowanceEntry`, thrown.
 *
 * @param {number} expire - blocks of subscription being bought
 * @param {{height: number, maxSeconds: number, chain: import('./Chain.js').Chain}} context - as expireAllowanceEntry takes it
 * @throws {ValidationError} OUT_OF_RANGE
 */
export function assertExpireWithinAllowance(expire, context) {
  const entry = expireAllowanceEntry(expire, context);
  if (entry) throw new ValidationError([entry]);
}

/**
 * v1-v8 block-based expiry.
 *
 * The chain height is checked here because `expiresAtHeightFor` never sees it,
 * and `n >= undefined` is false: an absent tip reports every app alive forever.
 *
 * @param {{height: number, expire: number|null|undefined, currentHeight: number, chain: import('./Chain.js').Chain}} params
 * @returns {boolean}
 */
export function isExpiredByHeight({ height, expire, currentHeight, chain }) {
  requireChain(chain, 'isExpiredByHeight');
  if (!isFiniteNumber(currentHeight)) {
    throw new Error(`isExpiredByHeight: currentHeight must be a number, got ${typeof currentHeight} (${currentHeight})`);
  }
  return currentHeight >= expiresAtHeightFor({ height, expire, chain });
}

/**
 * A v9 term at a block time: cancelled (`ttl === 0`, answered before any
 * arithmetic), or where it ends and the time it is judged at.
 *
 * Throws rather than answering when the inputs cannot support one. An app whose
 * expiry CANNOT be evaluated is not the same as an app that is alive, and the
 * arithmetic would quietly say so: `NaN < n` and `n < undefined` are false, so a
 * missing `ttl`, `registeredAt` or block time would report every app alive
 * forever. `Number.isFinite`, not typeof: `typeof NaN === 'number'`.
 *
 * @param {{registeredAt: ?number, ttl: ?number, tipBlockTime: ?number}} params
 * @returns {{cancelled: true} | {cancelled: false, end: number, tipBlockTime: number}}
 */
function ttlTermAt({ registeredAt, ttl, tipBlockTime }) {
  if (!isFiniteNumber(ttl)) {
    throw new Error(`isExpiredByTtl: ttl must be a number, got ${typeof ttl} (${ttl})`);
  }
  if (ttl === 0) return { cancelled: true };
  if (!isFiniteNumber(registeredAt)) {
    throw new Error(`isExpiredByTtl: registeredAt must be a number, got ${typeof registeredAt} (${registeredAt})`);
  }
  if (!isFiniteNumber(tipBlockTime)) {
    throw new Error(`isExpiredByTtl: tipBlockTime must be a number, got ${typeof tipBlockTime} (${tipBlockTime})`);
  }
  return { cancelled: false, end: registeredAt + ttl, tipBlockTime };
}

/**
 * v9 time-based expiry: a cancellation is expired; any other term once a block
 * time is past its end. Throws on inputs that cannot be judged (`ttlTermAt`).
 *
 * @param {{registeredAt: ?number, ttl: ?number, tipBlockTime: ?number}} params
 * @returns {boolean}
 */
export function isExpiredByTtl(params) {
  const term = ttlTermAt(params);
  return term.cancelled || term.end < term.tipBlockTime;
}

/**
 * Where a v1-v8 term ends, as a value to store and compare: the app is expired at
 * every height at or above `height`, as `isExpiredByHeight` decides.
 *
 * @param {{height: number, expire: number|null|undefined, chain: import('./Chain.js').Chain}} state
 * @returns {{height: number}}
 */
export function expiryByHeight({ height, expire, chain }) {
  requireChain(chain, 'expiryByHeight');
  return { height: expiresAtHeightFor({ height, expire, chain }) };
}

/**
 * Where a v9 term ends, as a value to store and compare: the app is expired at
 * every block time after `time`, as `isExpiredByTtl` decides. A cancellation
 * (`ttl === 0`) ends at 0, which every block time is after.
 *
 * @param {{registeredAt: ?number, ttl: number}} state
 * @returns {{time: number}}
 */
export function expiryByTtl({ registeredAt, ttl }) {
  if (!isFiniteNumber(ttl)) {
    throw new Error(`expiryByTtl: ttl must be a number, got ${typeof ttl} (${ttl})`);
  }
  if (ttl === 0) return { time: 0 };
  if (!isFiniteNumber(registeredAt)) {
    throw new Error(`expiryByTtl: registeredAt must be a number, got ${typeof registeredAt} (${registeredAt})`);
  }
  return { time: registeredAt + ttl };
}

/**
 * When a v1-v8 term ends, in block time (seconds): the block time of its end
 * height once that block is mined, projected from the tip at the block rate
 * before it is.
 *
 * @param {{height: number, expire: number|null|undefined, chain: import('./Chain.js').Chain}} state
 * @param {TermEndClock} clock
 * @returns {number|Promise<number>}
 */
export function termEndTimeByHeight({ height, expire, chain }, clock) {
  requireChain(chain, 'termEndTimeByHeight');
  const endHeight = expiresAtHeightFor({ height, expire, chain });
  if (endHeight <= clock.currentHeight) {
    if (typeof clock.blockTimeAt !== 'function') {
      throw new Error(`termEndTime: the term ended at height ${endHeight}, and the clock has no blockTimeAt to read its block time`);
    }
    return clock.blockTimeAt(endHeight);
  }
  if (clock.tipBlockTime === null) {
    throw new Error(`termEndTime: the term ends at height ${endHeight}, after the tip, and the clock has no block time to project it from`);
  }
  return clock.tipBlockTime + chain.secondsBetween(clock.currentHeight, endHeight);
}

/**
 * When a v9 term ends, in block time (seconds): `ttl` seconds after the time the
 * app was registered or renewed at.
 *
 * @param {{registeredAt: ?number, ttl: number}} state
 * @returns {number}
 */
export function termEndTimeByTtl({ registeredAt, ttl }) {
  if (!isFiniteNumber(registeredAt)) {
    throw new Error('termEndTime: a v9 term is counted from registeredAt, which this state lacks');
  }
  return registeredAt + ttl;
}

/**
 * Whether a term that ends at `expiry` is over at `clock`: the comparison
 * `isExpired` makes, read from a stored expiry.
 *
 * @param {TermExpiry} expiry
 * @param {ChainClock} clock
 * @returns {boolean}
 */
export function isPastExpiry(expiry, clock) {
  if (expiry.height !== undefined) return clock.currentHeight >= expiry.height;
  return expiry.time < clock.tipBlockTime;
}

/**
 * v1-v8: the seconds of a term that are left at `currentHeight`; 0 once it is
 * over. Measured in time, across every block-time change up to its end.
 *
 * @param {{height: number, expire: number|null|undefined, currentHeight: number, chain: import('./Chain.js').Chain}} params
 * @returns {number}
 */
export function remainingSecondsByHeight({
  height, expire, currentHeight, chain,
}) {
  requireChain(chain, 'remainingSecondsByHeight');
  if (isExpiredByHeight({
    height, expire, currentHeight, chain,
  })) return 0;
  return chain.secondsBetween(currentHeight, expiresAtHeightFor({ height, expire, chain }));
}

/**
 * The seconds of a term left at `time`, the term read as its start time plus
 * its length: never below 0 and never more than the length. What an update
 * priced at `time` is credited for the term it replaces, whatever version that
 * term is — a v1-v8 term is its block count in seconds (`termSeconds`) from
 * the time of the block that began it, so every input is on chain and a quote
 * at `time` gets the figure consensus does.
 *
 * @param {{registeredAt: number, termSeconds: number, time: number}} params -
 *   `registeredAt` and `time` in seconds
 * @returns {number}
 */
export function remainingSecondsAtTime({ registeredAt, termSeconds, time }) {
  if (!isFiniteNumber(registeredAt) || !isFiniteNumber(termSeconds) || !isFiniteNumber(time)) {
    throw new TypeError('remainingSecondsAtTime: registeredAt, termSeconds and time must be numbers of seconds');
  }
  // consensus: term-credit-at-time
  return Math.max(0, Math.min(termSeconds, registeredAt + termSeconds - time));
}

/**
 * v9: the seconds of a term that are left at `tipBlockTime`; 0 once it is over,
 * and for a cancellation (`ttl === 0`).
 *
 * @param {{registeredAt: ?number, ttl: ?number, tipBlockTime: number}} params
 * @returns {number}
 */
export function remainingSecondsByTtl(params) {
  const term = ttlTermAt(params);
  return term.cancelled ? 0 : Math.max(0, term.end - term.tipBlockTime);
}
