import { PRICE_NOTICE_SECONDS, SOFT_FORK_EFFECTIVE_DEPTH } from '../constants.js';

/**
 * The moment a v9 fee is priced at, and which price messages count at it.
 *
 * A moment is `{ time, height }`: `time` is the message's signed time, in
 * seconds; `height` is the block that confirms its payment. A quote, which has
 * no confirming block yet, passes the next block's height — the earliest one
 * that can confirm it.
 *
 * Every price, rate and modifier history resolves at a moment through
 * `countsAt`, so the three cannot disagree about when a message is in force.
 */

/**
 * Refuse a moment that cannot be priced at.
 *
 * @param {string} who - class and method, for the message
 * @param {import('./types.js').PriceMoment} at
 * @throws {TypeError}
 */
export function assertPriceMoment(who, at) {
  if (at == null || typeof at !== 'object') {
    throw new TypeError(`${who}: the moment must be { time, height }, got ${at}`);
  }
  if (!Number.isInteger(at.time) || at.time < 0) {
    throw new TypeError(`${who}: time must be a non-negative integer of seconds, got ${at.time}`);
  }
  if (!Number.isInteger(at.height) || at.height < 0) {
    throw new TypeError(`${who}: height must be a non-negative integer, got ${at.height}`);
  }
}

/**
 * Refuse a block time a message cannot be placed at.
 *
 * @param {string} who
 * @param {number} blockTime - its block's time, in seconds
 * @throws {TypeError}
 */
export function assertBlockTime(who, blockTime) {
  if (!Number.isInteger(blockTime) || blockTime < 0) {
    throw new TypeError(
      `${who}: blockTime must be a non-negative integer of seconds — the time of the block the message was mined in, got ${blockTime}`,
    );
  }
}

/**
 * Whether a message mined at `position` counts at `at`: its block's time is at
 * least PRICE_NOTICE_SECONDS before the moment's time, and its block is at
 * least SOFT_FORK_EFFECTIVE_DEPTH below the moment's height.
 *
 * @param {{chainHeight: number, blockTime: number}} position
 * @param {import('./types.js').PriceMoment} at
 * @returns {boolean}
 */
export function countsAt(position, at) {
  // consensus: price-notice-gate
  return position.blockTime + PRICE_NOTICE_SECONDS <= at.time
    // consensus: price-depth-gate
    && position.chainHeight + SOFT_FORK_EFFECTIVE_DEPTH <= at.height;
}
