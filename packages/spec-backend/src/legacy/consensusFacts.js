import { Activation } from '@runonflux/flux-spec';

/**
 * Facts about the network that the frozen versions are judged against.
 *
 * Each is a value every node on a network holds identically: the height a rule
 * changed at on that network. A node reading a different value for any of them disagrees with the
 * fleet about which documents are valid, so none is configuration. Each version
 * class states its own rule against these facts; this file holds only the facts.
 */

// consensus: host-port-range-change
/** From this height an app's host ports may sit anywhere in HOST_PORT_RANGE; below it, in the legacy range. */
export const HOST_PORT_RANGE_CHANGE = new Activation({ main: 1420000, labnet: 0 });

/** Inclusive host port bounds, either side of HOST_PORT_RANGE_CHANGE. */
export const HOST_PORT_RANGE_LEGACY = Object.freeze({ min: 31000, max: 39999 });
export const HOST_PORT_RANGE = Object.freeze({ min: 1, max: 65535 });

/**
 * The host port range in force at a height on a chain.
 * @param {import('@runonflux/flux-spec').Chain|null|undefined} chain - refused when absent
 * @param {number} height
 * @returns {{min: number, max: number}}
 */
export function hostPortRangeAt(chain, height) {
  return HOST_PORT_RANGE_CHANGE.isActive(chain, height) ? HOST_PORT_RANGE : HOST_PORT_RANGE_LEGACY;
}

// consensus: compose-ten-components
/** Below this height a compose app could declare five components; from it, ten. */
export const COMPOSE_TEN_COMPONENTS = new Activation({ main: 1300000, labnet: 0 });

// consensus: v8-single-instance
/** From this height a v8 app may run a single instance. */
export const V8_SINGLE_INSTANCE = new Activation({ main: 2176519, labnet: 0 });
