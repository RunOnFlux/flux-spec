import { sha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';

/**
 * The slot the node's own mesh address occupies — the base of its block. The
 * tun holds it, so no component may: componentKeysFor mints no key that gives
 * it, as it mints none that gives a slot another component of the app holds.
 */
export const MESH_NODE_SLOT = 0;

/**
 * A component's 32-bit mesh address slot — the low 32 bits of the overlay
 * IPv6 address every node derives for that component.
 *
 * Derived from the component's KEY (componentKeysFor), so a renamed component
 * keeps its address and a cluster that stored it goes on reaching it, and
 * reordering or adding components never renumbers the rest. componentKeysFor
 * mints each new key so that its slot is free in the app, so no two
 * components of an app share one.
 *
 * The single implementation: FluxOS's mesh runtime derives addresses with it
 * through the CJS bridge.
 *
 * Addresses are permanent once an overlay is live — never change this
 * derivation for existing inputs.
 *
 * @param {string} appName the spec's app name, verbatim
 * @param {string} componentKey the component's key
 * @returns {number} the slot, 0..4294967295
 */
export function meshComponentSlot(appName, componentKey) {
  if (typeof appName !== 'string' || appName === '') {
    throw new TypeError('appName must be a non-empty string');
  }
  if (typeof componentKey !== 'string' || componentKey === '') {
    throw new TypeError('componentKey must be a non-empty string');
  }
  const digest = sha256(utf8ToBytes(`flux-mesh-component${appName}${componentKey}`));
  return new DataView(digest.buffer, digest.byteOffset, digest.byteLength).getUint32(0);
}
