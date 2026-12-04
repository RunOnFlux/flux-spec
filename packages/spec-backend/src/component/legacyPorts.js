import { Port } from '@runonflux/flux-spec';

/** @import { LegacyPortPair } from './types.js' */

/**
 * A legacy component's ports. A v1-v8 node publishes every declared port on
 * both protocols, so each host port is two entries, `tcp_<hostPort>` and
 * `udp_<hostPort>`, bound to the container port at the same position.
 *
 * @param {Array<number|string|null|undefined>} hostPorts
 * @param {Array<number|string|null|undefined>} containerPorts - one per host port
 * @returns {Readonly<Record<string, Port>>} frozen
 */
export function legacyPorts(hostPorts, containerPorts) {
  /** @type {Record<string, Port>} */
  const result = {};
  for (let i = 0; i < hostPorts.length; i++) {
    const hostPort = Number(hostPorts[i]);
    const containerPort = Number(containerPorts[i]);
    result[`tcp_${hostPort}`] = Port.from({ containerPort, hostPort, protocol: 'tcp' });
    result[`udp_${hostPort}`] = Port.from({ containerPort, hostPort, protocol: 'udp' });
  }
  return Object.freeze(result);
}

/**
 * The port pairs of a component that lists its ports: each host port bound to
 * the container port at the same position, routed with the domain at that
 * position.
 *
 * @param {Array<number|string>} hostPorts
 * @param {Array<number|string>} containerPorts - one per host port
 * @param {string[]} domains - one per host port, or fewer
 * @returns {LegacyPortPair[]}
 */
export function listedPortPairs(hostPorts, containerPorts, domains) {
  return hostPorts.map((hostPort, i) => ({
    hostPort: Number(hostPort),
    containerPort: Number(containerPorts[i]),
    route: { domain: domains[i] },
  }));
}
