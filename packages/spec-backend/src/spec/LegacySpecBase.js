import {
  FluxAppSpecBase, isExpiredByHeight, expiryByHeight, subscriptionSeconds, remainingSecondsByHeight,
} from '@runonflux/flux-spec';

/** @import { ChainClock, ExpiryClock, TermExpiry } from '@runonflux/flux-spec' */
/** @import { LegacySpecFields } from './types.js' */

/**
 * The base of every v1-v8 spec: a term stated in blocks. `expire` is the
 * block count; v1-v5 state none and run the default lifetime.
 *
 * @template {LegacySpecFields & {version: number}} [F=LegacySpecFields & {version: number}] - what the version stores
 * @extends {FluxAppSpecBase<F>}
 */
export class LegacySpecBase extends FluxAppSpecBase {
  /** @returns {number|null} the term in blocks; null when the spec states none, the default lifetime */
  // eslint-disable-next-line class-methods-use-this
  get expire() { return null; }

  /**
   * @param {{registeredAt: ?number, height: number}} state
   * @param {ExpiryClock} clock
   * @returns {boolean}
   * @override
   */
  isExpired(state, clock) {
    return isExpiredByHeight({
      height: state.height, expire: this.expire, currentHeight: clock.currentHeight, chain: this.chain,
    });
  }

  /**
   * @param {{registeredAt: ?number, height: number}} state
   * @returns {TermExpiry}
   * @override
   */
  expiresAt(state) {
    return expiryByHeight({ height: state.height, expire: this.expire, chain: this.chain });
  }

  /**
   * `expire` blocks, or the default lifetime, in seconds across every
   * block-rate change.
   *
   * @param {{height: number}} state
   * @returns {number}
   * @override
   */
  termSeconds(state) {
    return subscriptionSeconds({ height: state.height, expire: this.expire, chain: this.chain });
  }

  /**
   * @param {{registeredAt: ?number, height: number}} state
   * @param {ChainClock} clock
   * @returns {number}
   * @override
   */
  remainingSeconds(state, clock) {
    return remainingSecondsByHeight({
      height: state.height, expire: this.expire, currentHeight: clock.currentHeight, chain: this.chain,
    });
  }
}
