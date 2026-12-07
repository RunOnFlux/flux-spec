import { ValidationError, CODES } from '@runonflux/flux-spec';
import { present } from '@runonflux/flux-spec/internal';

/**
 * OracleKeyMessage — on-chain establishment of a scoped signing key.
 *
 * Version byte 0x05. Published by the foundation multisig (the trust anchor
 * of PriceMessage, PriceModifierMessage and PolicyGroupMessage). Carries one
 * compressed secp256k1 pubkey and the ROLE it signs for. A role is a scoped
 * delegation: consensus accepts from the key only the message type its role
 * names.
 *
 *   ROLE.ORACLE (0x01)        RateMessage (0x03): the FLUX/USD rate, published
 *                             by the automated oracle.
 *   ROLE.AVAILABILITY (0x02)  UnclaimedPaymentMessage (0x06): the void of a
 *                             paid app message whose contents never appeared,
 *                             published by the availability monitor.
 *
 * Each role rotates on its own. A fresh OracleKeyMessage with the same role
 * replaces that role's key SOFT_FORK_EFFECTIVE_DEPTH blocks after it appears
 * (OracleKeyHistory.resolveAt); a message for one role leaves the other's key
 * standing. Until a role's first message is effective, OracleKeyHistory
 * resolves no key for it and nothing signed for that role is applied;
 * messageDispatch parses regardless.
 *
 * Wire layout (35 bytes):
 *   Byte 0:     version byte = 0x05
 *   Byte 1:     role, a value of ROLE
 *   Bytes 2-34: compressed secp256k1 pubkey (33 bytes): 0x02 or 0x03, then
 *               the 32-byte X coordinate
 *
 * No expiry and no scope beyond the role: expiry is the role's next message,
 * scope is the role, enforced at dispatch.
 */

/**
 * Version byte at the start of every OracleKeyMessage payload.
 */
export const ORACLE_KEY_MESSAGE_VERSION_BYTE = 0x05;

/**
 * Exact payload length.
 */
export const ORACLE_KEY_MESSAGE_LENGTH = 35;

/**
 * Length of a compressed secp256k1 pubkey (leading prefix byte + 32-byte X).
 */
export const COMPRESSED_PUBKEY_LENGTH = 33;

/**
 * The roles a key is established for, by the byte that names each on the wire.
 */
export const ROLE = Object.freeze({
  ORACLE: 0x01,
  AVAILABILITY: 0x02,
});

/**
 * The name of each role, by its byte.
 */
export const ROLE_NAME = Object.freeze({
  [ROLE.ORACLE]: 'oracle',
  [ROLE.AVAILABILITY]: 'availability',
});

/** @type {ReadonlySet<number>} */
const ROLE_BYTES = new Set(Object.values(ROLE));

/**
 * Whether a value is a role byte.
 * @param {unknown} role
 * @returns {role is RoleByte}
 */
export function isRole(role) {
  return typeof role === 'number' && ROLE_BYTES.has(role);
}

/**
 * Refuse a value that is no role, as `encode` does.
 * @param {unknown} role
 * @returns {asserts role is RoleByte}
 * @throws {Error} on a value that is no role
 */
export function assertRole(role) {
  if (!isRole(role)) {
    throw new Error(`OracleKeyMessage.encode: role must be a value of ROLE, got ${role}`);
  }
}

/**
 * The role byte a role's name stands for.
 * @param {string} name 'oracle' or 'availability'
 * @returns {RoleByte}
 * @throws {TypeError} on a name that is no role
 */
export function roleFromName(name) {
  const found = Object.values(ROLE).find((role) => ROLE_NAME[role] === name);
  if (found === undefined) {
    throw new TypeError(`OracleKeyMessage.roleFromName: no role is named ${JSON.stringify(name)}`);
  }
  return found;
}

/** @import { ParsedOracleKeyMessage } from './types.js' */
/** @import { RoleByte } from './types.js' */

/**
 * Parse an OracleKeyMessage from a byte buffer.
 *
 * Does NOT verify that the transaction signer is the foundation
 * multisig — that check belongs to messageDispatch (which knows the
 * chain context). This parser decodes payload bytes only.
 *
 * @param {Uint8Array} bytes - raw OP_RETURN payload
 * @returns {ParsedOracleKeyMessage}
 * @throws {TypeError} if `bytes` is not a Uint8Array (a programmer error)
 * @throws {ValidationError} PAYLOAD_LENGTH_MISMATCH on wrong length,
 *         VERSION_MISMATCH on a version-byte mismatch, INVALID_VALUE on a
 *         byte that is no role or an invalid pubkey prefix
 */
export function parse(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError('OracleKeyMessage.parse requires a Uint8Array');
  }
  if (bytes.length !== ORACLE_KEY_MESSAGE_LENGTH) {
    throw new ValidationError([{
      path: [],
      code: CODES.PAYLOAD_LENGTH_MISMATCH,
      message: `OracleKeyMessage.parse: expected exactly ${ORACLE_KEY_MESSAGE_LENGTH} bytes, got ${bytes.length}`,
      meta: { expected: ORACLE_KEY_MESSAGE_LENGTH, actual: bytes.length },
    }]);
  }
  const versionByte = present(bytes[0], 'the version byte');
  if (versionByte !== ORACLE_KEY_MESSAGE_VERSION_BYTE) {
    throw new ValidationError([{
      path: [],
      code: CODES.VERSION_MISMATCH,
      message: `OracleKeyMessage.parse: expected version byte 0x${ORACLE_KEY_MESSAGE_VERSION_BYTE.toString(16).padStart(2, '0')}, got 0x${versionByte.toString(16).padStart(2, '0')}`,
      meta: { expected: ORACLE_KEY_MESSAGE_VERSION_BYTE, actual: versionByte },
    }]);
  }
  // The length check above holds every index read here.
  const role = present(bytes[1], 'the role byte');
  if (!isRole(role)) {
    throw new ValidationError([{
      path: ['role'],
      code: CODES.INVALID_VALUE,
      message: `OracleKeyMessage.parse: role must be one of ${[...ROLE_BYTES].map((r) => `0x${r.toString(16).padStart(2, '0')}`).join(', ')}, got 0x${role.toString(16).padStart(2, '0')}`,
      meta: { expected: [...ROLE_BYTES], actual: role },
      value: role,
    }]);
  }
  const prefix = present(bytes[2], "the public key's prefix byte");
  if (prefix !== 0x02 && prefix !== 0x03) {
    throw new ValidationError([{
      path: ['pubkey', 0],
      code: CODES.INVALID_VALUE,
      message: `OracleKeyMessage.parse: pubkey prefix must be 0x02 or 0x03 (compressed secp256k1), got 0x${prefix.toString(16).padStart(2, '0')}`,
      meta: { expected: [0x02, 0x03], actual: prefix },
      value: prefix,
    }]);
  }

  // Copy the pubkey bytes so callers can hold a reference without
  // pinning the OP_RETURN backing buffer.
  const pubkey = bytes.slice(2, 2 + COMPRESSED_PUBKEY_LENGTH);

  return {
    role,
    pubkey,
    bytesConsumed: ORACLE_KEY_MESSAGE_LENGTH,
  };
}

/**
 * Encode an OracleKeyMessage.
 *
 * @param {Object} opts
 * @param {number} opts.role - a value of ROLE
 * @param {Uint8Array} opts.pubkey - 33-byte compressed secp256k1 pubkey
 * @returns {Uint8Array} 35-byte payload
 */
export function encode({ role, pubkey }) {
  assertRole(role);
  if (!(pubkey instanceof Uint8Array)) {
    throw new TypeError('OracleKeyMessage.encode: pubkey must be a Uint8Array');
  }
  if (pubkey.length !== COMPRESSED_PUBKEY_LENGTH) {
    throw new Error(
      `OracleKeyMessage.encode: pubkey must be ${COMPRESSED_PUBKEY_LENGTH} bytes (compressed secp256k1), got ${pubkey.length}`,
    );
  }
  const prefix = present(pubkey[0], "the public key's prefix byte");
  if (prefix !== 0x02 && prefix !== 0x03) {
    throw new Error(
      `OracleKeyMessage.encode: pubkey prefix must be 0x02 or 0x03, got 0x${prefix.toString(16).padStart(2, '0')}`,
    );
  }

  const out = new Uint8Array(ORACLE_KEY_MESSAGE_LENGTH);
  out[0] = ORACLE_KEY_MESSAGE_VERSION_BYTE;
  out[1] = role;
  out.set(pubkey, 2);
  return out;
}
