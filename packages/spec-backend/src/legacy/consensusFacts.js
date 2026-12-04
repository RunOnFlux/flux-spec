import { Activation } from '@runonflux/flux-spec';

/**
 * Facts about the network that the frozen versions are judged against.
 *
 * Each is a value every node on a network holds identically: the height a rule
 * changed at on that network, or the host ports the network has never let an
 * app bind. A node reading a different value for any of them disagrees with the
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

/**
 * Host ports no app of a frozen version may bind, at any height. Ranges are
 * inclusive: the FluxOS API and UI ports, the range kept for local
 * applications, and the platform's own services beside the ports no host
 * exposes (ssh, telnet, smtp, rdp, vnc, snmp, dns, ntp, mongo, syncthing).
 *
 * Frozen with the versions it judges. v9 keeps its own list in
 * SpecConstraintsV9 and the two are not one fact.
 *
 * @type {Readonly<{ranges: ReadonlyArray<readonly [number, number]>, individual: readonly number[]}>}
 */
export const BANNED_HOST_PORTS = Object.freeze({
  ranges: Object.freeze([
    Object.freeze(/** @type {const} */ ([16100, 16299])),
    Object.freeze(/** @type {const} */ ([26100, 26299])),
    Object.freeze(/** @type {const} */ ([30000, 30099])),
  ]),
  // consensus: reserved-host-ports
  individual: Object.freeze([8384, 27017, 22, 23, 25, 3389, 5900, 5800, 161, 512, 513, 5901, 3388, 4444, 123, 53]),
});

/**
 * Whether a host port is one the network refuses.
 * @param {number} port
 * @returns {boolean}
 */
export function isBannedHostPort(port) {
  if (BANNED_HOST_PORTS.individual.includes(port)) return true;
  return BANNED_HOST_PORTS.ranges.some(([lo, hi]) => port >= lo && port <= hi);
}
