/**
 * PolicyGroupMessage — on-chain message for policy group management.
 *
 * Version byte 0x20. Two subtypes:
 *
 *   0x01 — Group definition: sets the feature bitmap for a policy group
 *   0x02 — Membership batch: assigns/removes fluxids to/from a group
 *
 * Group 0 is the `default` group. Every fluxid is implicitly a member of
 * group 0 — no membership message is needed. The foundation publishes a
 * group definition message for group 0 to set the baseline feature set
 * available to all users.
 *
 * Wire formats:
 *
 *   Definition (8 bytes):
 *     [0x20] [0x01] [groupId:1] [bitmap:4 LE] [action:1]
 *
 *   Membership batch (4 + variable):
 *     [0x20] [0x02] [groupId:1] [action:1] [addrType:1 + addr:N] ...
 *     Address types: 0x01 = Bitcoin P2PKH (21 bytes), 0x02 = Ethereum (20 bytes)
 *     Action applies to all fluxids in the batch.
 *
 * Both fit comfortably within the 80-byte OP_RETURN limit.
 */

import {
  ValidationError, CODES, base58CheckDecode, isValidSigningIdentity,
} from '@runonflux/flux-spec';
import { decodeGrantBitmap, FEATURE_PARENT, FEATURE_REQUIRES_ANY } from './featureBits.js';

// ── Constants ──────────────────────────────────────────────────────────

export const POLICY_GROUP_VERSION_BYTE = 0x20;

export const SUBTYPE = Object.freeze({
  definition: 0x01,
  membership: 0x02,
});

export const SUBTYPE_NAME = Object.freeze(
  Object.fromEntries(Object.entries(SUBTYPE).map(([name, byte]) => [byte, name])),
);

/**
 * The action a group message performs. Two of the byte's 256 values are defined,
 * and a parser keeps whatever byte arrived — `action` is null for anything else,
 * so a message from a release this node predates still parses. Nothing is granted
 * on the strength of one: PolicyGroupHistory grants only on `upsert`, on both the
 * definition and the membership side. Adding a third action is a consensus change
 * and needs an activation height; until one exists, an undefined byte grants
 * nothing everywhere.
 */
export const GROUP_ACTION = Object.freeze({
  upsert: 0x01,
  delete: 0x02,
});

export const GROUP_ACTION_NAME = Object.freeze(
  Object.fromEntries(Object.entries(GROUP_ACTION).map(([name, byte]) => [byte, name])),
);

export const DEFAULT_GROUP_ID = 0;

/**
 * Address type prefixes for the membership batch wire format.
 * Each type implies a fixed byte length for the address that follows.
 */
export const ADDR_TYPE = Object.freeze({
  bitcoin: 0x01,
  ethereum: 0x02,
});

export const ADDR_TYPE_NAME = Object.freeze(
  Object.fromEntries(Object.entries(ADDR_TYPE).map(([name, byte]) => [byte, name])),
);

/**
 * Byte length of the address payload for each address type (excludes
 * the 1-byte type prefix).
 */
const ADDR_BYTE_LENGTH = Object.freeze({
  [ADDR_TYPE.bitcoin]: 21,   // 1 version + 20 pubkey hash
  [ADDR_TYPE.ethereum]: 20,  // raw 20-byte address
});

// ── Wire format lengths ────────────────────────────────────────────────

const DEFINITION_LENGTH = 8;
const MEMBERSHIP_HEADER_LENGTH = 4;

// ── Parsing ────────────────────────────────────────────────────────────

/**
 * @typedef {Object} ParsedDefinition
 * @property {'definition'} subtype
 * @property {number} groupId
 * @property {number} bitmap - 32-bit feature bitmap
 * @property {number} actionByte
 * @property {string|null} action
 * @property {number} bytesConsumed
 */

/**
 * @typedef {Object} ParsedMembershipFluxid
 * @property {number} addrType - ADDR_TYPE value
 * @property {string|null} addrTypeName
 * @property {Uint8Array} bytes - raw address bytes (21 for bitcoin, 20 for ethereum)
 */

/**
 * @typedef {Object} ParsedMembership
 * @property {'membership'} subtype
 * @property {number} groupId
 * @property {number} actionByte
 * @property {string|null} action
 * @property {ParsedMembershipFluxid[]} fluxids
 * @property {number} bytesConsumed
 */

/**
 * Parse a PolicyGroupMessage from a byte buffer.
 *
 * Every verdict on the bytes is a `ValidationError`; a bare `TypeError` out of
 * here means the caller handed us the wrong kind of thing.
 *
 * @param {Uint8Array} bytes
 * @returns {ParsedDefinition | ParsedMembership}
 * @throws {TypeError} if `bytes` is not a Uint8Array (a programmer error)
 * @throws {ValidationError} on any rejected message
 */
export function parse(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError('PolicyGroupMessage.parse requires a Uint8Array');
  }
  if (bytes.length < 2) {
    throw new ValidationError([{
      path: [],
      code: CODES.PAYLOAD_LENGTH_MISMATCH,
      message: 'PolicyGroupMessage.parse: buffer too short for header',
      meta: { minimumLength: 2, actual: bytes.length },
    }]);
  }
  if (bytes[0] !== POLICY_GROUP_VERSION_BYTE) {
    throw new ValidationError([{
      path: [],
      code: CODES.VERSION_MISMATCH,
      message: `PolicyGroupMessage.parse: expected version byte 0x${POLICY_GROUP_VERSION_BYTE.toString(16).padStart(2, '0')}, got 0x${bytes[0].toString(16).padStart(2, '0')}`,
      meta: { expected: POLICY_GROUP_VERSION_BYTE, actual: bytes[0] },
    }]);
  }

  const subtypeByte = bytes[1];

  if (subtypeByte === SUBTYPE.definition) {
    return parseDefinition(bytes);
  }
  if (subtypeByte === SUBTYPE.membership) {
    return parseMembership(bytes);
  }

  throw new ValidationError([{
    path: ['subtype'],
    code: CODES.INVALID_VALUE,
    message: `PolicyGroupMessage.parse: unknown subtype 0x${subtypeByte.toString(16).padStart(2, '0')}`,
    meta: { expected: Object.values(SUBTYPE), actual: subtypeByte },
    value: subtypeByte,
  }]);
}

function parseDefinition(bytes) {
  if (bytes.length !== DEFINITION_LENGTH) {
    throw new ValidationError([{
      path: [],
      code: CODES.PAYLOAD_LENGTH_MISMATCH,
      message: `PolicyGroupMessage.parse: definition message requires exactly ${DEFINITION_LENGTH} bytes, got ${bytes.length}`,
      meta: { subtype: 'definition', expected: DEFINITION_LENGTH, actual: bytes.length },
    }]);
  }

  const groupId = bytes[2];
  const view = new DataView(bytes.buffer, bytes.byteOffset + 3, 4);
  const bitmap = view.getUint32(0, /* littleEndian = */ true);
  const actionByte = bytes[7];

  return {
    subtype: 'definition',
    groupId,
    bitmap,
    actionByte,
    action: GROUP_ACTION_NAME[actionByte] ?? null,
    bytesConsumed: DEFINITION_LENGTH,
  };
}

function parseMembership(bytes) {
  if (bytes.length < MEMBERSHIP_HEADER_LENGTH) {
    throw new ValidationError([{
      path: [],
      code: CODES.PAYLOAD_LENGTH_MISMATCH,
      message: `PolicyGroupMessage.parse: membership message requires at least ${MEMBERSHIP_HEADER_LENGTH} bytes, got ${bytes.length}`,
      meta: { subtype: 'membership', minimumLength: MEMBERSHIP_HEADER_LENGTH, actual: bytes.length },
    }]);
  }

  const groupId = bytes[2];
  const actionByte = bytes[3];
  const fluxids = [];

  let offset = MEMBERSHIP_HEADER_LENGTH;
  while (offset < bytes.length) {
    const addrType = bytes[offset];
    const addrLen = ADDR_BYTE_LENGTH[addrType];
    if (addrLen === undefined) {
      throw new ValidationError([{
        path: ['fluxids', fluxids.length, 'addrType'],
        code: CODES.INVALID_VALUE,
        message: `PolicyGroupMessage.parse: unknown address type 0x${addrType.toString(16).padStart(2, '0')} at offset ${offset}`,
        meta: { expected: Object.values(ADDR_TYPE), actual: addrType, offset },
        value: addrType,
      }]);
    }
    offset += 1;

    if (offset + addrLen > bytes.length) {
      throw new ValidationError([{
        path: ['fluxids', fluxids.length],
        code: CODES.PAYLOAD_LENGTH_MISMATCH,
        message: `PolicyGroupMessage.parse: incomplete address at offset ${offset - 1}, need ${addrLen} bytes but only ${bytes.length - offset} remain`,
        meta: {
          addrType, offset: offset - 1, expected: addrLen, actual: bytes.length - offset,
        },
      }]);
    }

    fluxids.push({
      addrType,
      addrTypeName: ADDR_TYPE_NAME[addrType] ?? null,
      bytes: bytes.slice(offset, offset + addrLen),
    });
    offset += addrLen;
  }

  if (fluxids.length === 0) {
    throw new ValidationError([{
      path: ['fluxids'],
      code: CODES.MISSING_FIELD,
      message: 'PolicyGroupMessage.parse: membership message contains no fluxids',
      meta: { minimumCount: 1, actual: 0 },
    }]);
  }

  return {
    subtype: 'membership',
    groupId,
    actionByte,
    action: GROUP_ACTION_NAME[actionByte] ?? null,
    fluxids,
    bytesConsumed: offset,
  };
}

// ── Encoding ───────────────────────────────────────────────────────────

/**
 * Encode a group definition message.
 *
 * @param {Object} opts
 * @param {number} opts.groupId - 0-255
 * @param {number} opts.bitmap - 32-bit feature bitmap
 * @param {number|string} opts.action - GROUP_ACTION byte or name
 * @returns {Uint8Array} 8-byte message
 */
export function encodeDefinition({ groupId, bitmap, action }) {
  assertByte(groupId, 'groupId');
  if (!Number.isInteger(bitmap) || bitmap < 0 || bitmap > 0xffffffff) {
    throw new TypeError(`encodeDefinition: bitmap must be a 32-bit unsigned integer, got ${bitmap}`);
  }
  // Reject a bitmap that sets bits with no allocated feature: a hand-built
  // bootstrap bitmap with a typo would otherwise silently gate/open a
  // non-existent feature on-chain. decodeGrantBitmap reports unallocated bits.
  const { features: granted, unknownBits } = decodeGrantBitmap(bitmap);
  if (unknownBits.length > 0) {
    throw new RangeError(
      `encodeDefinition: bitmap sets unallocated bit(s) ${unknownBits.join(', ')} — only allocated feature bits may be granted`,
    );
  }
  // Self-consistency: a granted child needs its parent granted, and a granted
  // multi-mode feature needs at least one host. Otherwise the consumer
  // (FeatureEntitlements) still denies the feature — the grant silently does
  // nothing. Reject at construction so the foundation can't publish a dead grant.
  for (const name of Object.keys(granted)) {
    const parent = FEATURE_PARENT[name];
    if (parent && !granted[parent]) {
      throw new RangeError(
        `encodeDefinition: feature "${name}" is granted but its parent "${parent}" is not — a child grant without its parent gates nothing`,
      );
    }
    const hosts = FEATURE_REQUIRES_ANY[name];
    if (hosts && !hosts.some((h) => granted[h])) {
      throw new RangeError(
        `encodeDefinition: feature "${name}" is granted but none of its required hosts (${hosts.join(', ')}) are — it needs at least one`,
      );
    }
  }
  const actionByte = resolveAction(action);

  const out = new Uint8Array(DEFINITION_LENGTH);
  out[0] = POLICY_GROUP_VERSION_BYTE;
  out[1] = SUBTYPE.definition;
  out[2] = groupId;
  const view = new DataView(out.buffer);
  view.setUint32(3, bitmap, /* littleEndian = */ true);
  out[7] = actionByte;
  return out;
}

/**
 * Encode a membership batch message.
 *
 * @param {Object} opts
 * @param {number} opts.groupId - 0-255
 * @param {Array<{ type: number, bytes: Uint8Array }>} opts.fluxids
 * @param {number|string} opts.action - GROUP_ACTION byte or name
 * @returns {Uint8Array}
 */
export function encodeMembership({ groupId, fluxids, action }) {
  assertByte(groupId, 'groupId');
  const actionByte = resolveAction(action);

  if (!Array.isArray(fluxids) || fluxids.length === 0) {
    throw new Error('encodeMembership: fluxids must be a non-empty array');
  }

  // Compute total size
  let payloadSize = MEMBERSHIP_HEADER_LENGTH;
  for (const z of fluxids) {
    const expectedLen = ADDR_BYTE_LENGTH[z.type];
    if (expectedLen === undefined) {
      throw new Error(`encodeMembership: unknown address type 0x${z.type.toString(16).padStart(2, '0')}`);
    }
    if (!(z.bytes instanceof Uint8Array) || z.bytes.length !== expectedLen) {
      throw new Error(
        `encodeMembership: address type 0x${z.type.toString(16).padStart(2, '0')} requires ${expectedLen} bytes, got ${z.bytes?.length}`,
      );
    }
    payloadSize += 1 + expectedLen;
  }

  const out = new Uint8Array(payloadSize);
  out[0] = POLICY_GROUP_VERSION_BYTE;
  out[1] = SUBTYPE.membership;
  out[2] = groupId;
  out[3] = actionByte;

  let offset = MEMBERSHIP_HEADER_LENGTH;
  for (const z of fluxids) {
    out[offset] = z.type;
    offset += 1;
    out.set(z.bytes, offset);
    offset += z.bytes.length;
  }

  return out;
}

// ── Helpers ────────────────────────────────────────────────────────────

function assertByte(value, label) {
  if (!Number.isInteger(value) || value < 0 || value > 0xff) {
    throw new TypeError(`${label} must be an integer in [0, 255], got ${value}`);
  }
}

function resolveAction(action) {
  if (typeof action === 'string') {
    if (!(action in GROUP_ACTION)) {
      throw new Error(`unknown action name "${action}"`);
    }
    return GROUP_ACTION[action];
  }
  assertByte(action, 'action');
  return action;
}

/**
 * Encode a fluxid string to a `{ type, bytes }` pair suitable for
 * encodeMembership. Auto-detects address type from the string format.
 *
 * @param {string} addressString - Bitcoin (base58) or Ethereum (0x-prefixed hex)
 * @returns {{ type: number, bytes: Uint8Array }}
 */
export function encodeFluxid(addressString) {
  if (typeof addressString !== 'string' || addressString.length === 0) {
    throw new TypeError('encodeFluxid: addressString must be a non-empty string');
  }

  // The library's one definition of a valid identity, checksum included: a grant
  // or revoke naming bytes no owner can produce is on chain and not retractable.
  if (!isValidSigningIdentity(addressString)) {
    throw new Error(`encodeFluxid: not a valid signing identity "${addressString}"`);
  }

  if (addressString.startsWith('0x')) {
    // Ethereum: strip 0x, hex-decode to 20 bytes.
    const hex = addressString.slice(2);
    const bytes = new Uint8Array(20);
    for (let i = 0; i < 20; i += 1) {
      bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return { type: ADDR_TYPE.ethereum, bytes };
  }

  // Bitcoin P2PKH: version byte and pubkey hash, the checksum already verified.
  // Taken whole rather than sliced to 21 — a slice silently truncates an
  // address whose version is two bytes, which nothing on chain carries yet.
  return { type: ADDR_TYPE.bitcoin, bytes: base58CheckDecode(addressString) };
}
