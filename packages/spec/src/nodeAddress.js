/**
 * A node's address, as apps name nodes and nodes name themselves: `ip:port`, or
 * a bare IP standing for that IP at the default API port.
 */

/** The port a node's API listens on when an address names none. */
export const DEFAULT_NODE_API_PORT = 16_127;

/**
 * A node address in its one comparable form: as given when it names a port,
 * otherwise at the default API port. Two addresses name the same node exactly
 * when their canonical forms are equal, so a stored canonical form can be
 * matched by equality.
 *
 * @param {string|null|undefined} address
 * @returns {string|null}
 */
export function canonicalNodeAddress(address) {
  if (!address) return null;
  if (address.includes(':')) return address;
  return `${address}:${DEFAULT_NODE_API_PORT}`;
}

/**
 * Whether two addresses name the same node.
 *
 * @param {string|null|undefined} a
 * @param {string|null|undefined} b
 * @returns {boolean}
 */
export function nodeAddressesMatch(a, b) {
  if (!a || !b) return false;
  return canonicalNodeAddress(a) === canonicalNodeAddress(b);
}
