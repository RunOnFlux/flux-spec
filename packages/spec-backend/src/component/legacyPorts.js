import { Port } from '@runonflux/flux-spec';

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
