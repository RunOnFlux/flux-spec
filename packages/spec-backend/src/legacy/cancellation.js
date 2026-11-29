import { MIN_SUBSCRIPTION_BLOCKS } from '@runonflux/flux-spec';
import { CURRENT_ERA_HEIGHT } from '../validation/documentValidator.js';

/**
 * The `expire` a v6-v8 cancellation carries: the shortest subscription the
 * chain sells now. A v1-v8 document cannot say "cancel"; the owner ends an app
 * early by buying this, and the app runs out that many blocks after the update
 * is mined.
 *
 * @param {import('@runonflux/flux-spec').Chain} chain
 * @returns {number}
 */
export function cancellationExpire(chain) {
  return MIN_SUBSCRIPTION_BLOCKS.at(chain, CURRENT_ERA_HEIGHT);
}

/**
 * The refusal of a version with no term field (v1-v5): it has nothing to
 * shorten, and runs out at the default lifetime after its last update.
 *
 * @param {import('@runonflux/flux-spec').FluxAppSpecBase} spec
 * @returns {Error}
 */
export function cannotCancel(spec) {
  return new Error(
    `A v${spec.version} spec cannot express a cancellation: it has no term to shorten, `
    + 'and the app ends at its default lifetime after its last update',
  );
}
