/**
 * Host ports no app may bind, whatever its spec version: FluxOS's own API, UI
 * and syncthing ports, the range kept for local applications, and the
 * management services a node never hands to an app (ssh, telnet, smtp, rdp,
 * vnc, snmp, dns, ntp, rexec, rlogin, mongo). Ranges are inclusive at both
 * ends. Every node refuses an app that binds one.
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
 * Whether no app may bind a host port.
 * @param {number} port
 * @returns {boolean}
 */
export function isBannedHostPort(port) {
  if (BANNED_HOST_PORTS.individual.includes(port)) return true;
  return BANNED_HOST_PORTS.ranges.some(([lo, hi]) => port >= lo && port <= hi);
}

/**
 * Host ports that carry the premium port rate, whatever the spec version: the
 * privileged range and a few named ports. An app may bind them; it pays more
 * for each. Ranges are inclusive at both ends.
 *
 * @type {Readonly<{ranges: ReadonlyArray<readonly [number, number]>, individual: readonly number[]}>}
 */
export const PREMIUM_HOST_PORTS = Object.freeze({
  ranges: Object.freeze([
    Object.freeze(/** @type {const} */ ([0, 1023])),
  ]),
  // consensus: premium-host-ports
  individual: Object.freeze([8080, 8081, 8443, 6667]),
});

/**
 * Whether a host port carries the premium port rate.
 * @param {number} port
 * @returns {boolean}
 */
export function isPremiumHostPort(port) {
  if (PREMIUM_HOST_PORTS.individual.includes(port)) return true;
  return PREMIUM_HOST_PORTS.ranges.some(([lo, hi]) => port >= lo && port <= hi);
}
