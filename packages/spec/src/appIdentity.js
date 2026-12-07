import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { base32Encode } from './base32.js';

/**
 * Which app a registration made, as opposed to which name it answers to.
 *
 * A name is a lease: once its app expires anyone can register it again, so
 * everything that outlives an app is keyed by the app's identity instead.
 *
 * The uuid is a SHA-256 name-based identifier (the construction RFC 9562 §5.8
 * and Appendix B.2 describe for UUIDv8) over the name as registered and the
 * hash of the registration message. Every node computes it from the message it
 * stores, and the owner can compute it before paying, which is what lets the
 * first owner-signed record of an app (its content manifest) name it. A
 * registration message is applied at most once, so a uuid belongs to one app.
 * A leading tag keeps the input from coinciding with any other hash Flux takes.
 *
 * Nothing is truncated: a hash cut to n bits resists collisions to n/2 bits
 * (NIST SP 800-107r1 §5.1), and an identity anyone could collide would let one
 * app take another's keys.
 */

const UUID_TAG = 'flux-app-uuid';

/**
 * A v9 identity: `b` then the uuid's 32 bytes in lower-case base32. 256 bits
 * fill 51 characters and one bit of the 52nd, so a canonical identity ends in
 * `a` or `q`; any other last character is a different spelling of some uuid,
 * and an identity has one spelling.
 */
const IDENTITY_PATTERN = /^b[a-z2-7]{51}[aq]$/;

/**
 * The uuid of the app a registration makes.
 *
 * @param {string} name - the app name as the registration spells it
 * @param {string} registrationHash - the registration message's hash
 * @returns {string} 64 lower-case hex characters
 * @throws {TypeError} when either is not a non-empty string
 */
export function appUuid(name, registrationHash) {
  if (typeof name !== 'string' || name === '' || typeof registrationHash !== 'string' || registrationHash === '') {
    throw new TypeError('appUuid: a registration has a name and a message hash');
  }
  return bytesToHex(sha256(utf8ToBytes(`${UUID_TAG}\n${name}\n${registrationHash}`)));
}

/**
 * The identity a v9 app is known by: its uuid in lower-case base32 behind a
 * leading `b`, 53 characters. It is a valid DNS label (RFC 1035 §2.3.1: a
 * letter first, letters and digits, at most 63 characters, case-insensitive)
 * and a valid name for every container, volume, network and folder built from
 * it. The leading letter is the multibase code for this encoding, the form
 * IPFS uses for content identifiers in DNS names.
 *
 * @param {string} uuid - from appUuid
 * @returns {string}
 * @throws {TypeError} when the uuid is not a non-empty string
 */
export function appIdentityFromUuid(uuid) {
  if (typeof uuid !== 'string' || uuid === '') throw new TypeError('appIdentityFromUuid: an identity is built from a uuid');
  return `b${base32Encode(hexToBytes(uuid))}`;
}

/**
 * Whether a string is a v9 app identity.
 *
 * @param {unknown} value
 * @returns {value is string}
 */
export function isAppIdentity(value) {
  return typeof value === 'string' && IDENTITY_PATTERN.test(value);
}

/**
 * The identity a registration's app is known by on every node: its uuid's
 * identity, whatever version registered it. The one thing an app registered
 * before v9 keeps of its name on a node is its syncthing folder id, which the
 * deployment view fixes by the registration's version.
 *
 * @param {string} uuid - from appUuid
 * @returns {string}
 */
export function registrationIdentity(uuid) {
  return appIdentityFromUuid(uuid);
}
