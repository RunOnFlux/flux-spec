import { ValidationError, CODES } from '@runonflux/flux-spec';

/**
 * UnclaimedPaymentMessage — the void of a paid app message whose contents
 * never appeared.
 *
 * Version byte 0x06. Signed by the key OracleKeyMessage establishes for
 * ROLE.AVAILABILITY; a copy from any other signer is refused at the chain
 * walker, which knows the signer. Names one app message by the hash its
 * payment carries.
 *
 * The chain carries only an app message's payment, one OP_RETURN holding the
 * message hash; the contents are gossiped, and can be paid for, withheld, and
 * released later, when in chain order they would override every message
 * after them. A void stops that: a paid hash named by a void inside its void
 * window is decided refused, contents that arrive for it are ignored, and the
 * node stops asking its peers for it.
 *
 * The void window of a payment at height h: a void at height v takes effect
 * iff h + VOID_WINDOW_OPENS_AFTER_BLOCKS <= v < h + PAYMENT_FINAL_AFTER_BLOCKS.
 * The first bound is how long the contents have to appear (an honest
 * submission gossips them before paying; the temporary message lives an
 * hour). The second is how long the monitor has to publish, so no void can
 * reach a message older than that, and an app message is final at
 * h + PAYMENT_FINAL_AFTER_BLOCKS: no earlier withheld message can appear
 * after it. Every input is a chain fact, so every node reaches the same
 * answer, a year later included.
 *
 * Wire layout (33 bytes):
 *   Byte 0:     version byte = 0x06
 *   Bytes 1-32: the app message hash the payment carries (32 bytes)
 */

/**
 * Version byte at the start of every UnclaimedPaymentMessage payload.
 */
export const UNCLAIMED_PAYMENT_MESSAGE_VERSION_BYTE = 0x06;

/**
 * Length of an app message hash.
 */
export const APP_MESSAGE_HASH_LENGTH = 32;

/**
 * Exact payload length.
 */
export const UNCLAIMED_PAYMENT_MESSAGE_LENGTH = 1 + APP_MESSAGE_HASH_LENGTH;

/**
 * Blocks after the payment before a void can take effect: the contents'
 * chance to appear. 60 minutes at 30-second blocks.
 */
export const VOID_WINDOW_OPENS_AFTER_BLOCKS = 120;

/**
 * Blocks the void window stays open: the monitor's chance to publish, and the
 * longest it can be down without a payment escaping it. 24 hours.
 */
export const VOID_WINDOW_LENGTH_BLOCKS = 2880;

/**
 * Blocks after the payment at which an app message is final: no void can
 * reach it, so no earlier withheld message can appear after it.
 */
export const PAYMENT_FINAL_AFTER_BLOCKS = VOID_WINDOW_OPENS_AFTER_BLOCKS + VOID_WINDOW_LENGTH_BLOCKS;

const HEX_HASH = /^[0-9a-f]{64}$/;

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return out;
}

/**
 * Parsed representation of an UnclaimedPaymentMessage.
 *
 * @typedef {Object} ParsedUnclaimedPaymentMessage
 * @property {Uint8Array} hash
 *   The 32-byte app message hash the void names.
 * @property {string} hashHex
 *   The same hash as 64 lower-case hex characters, the form app payments
 *   and app messages carry it in.
 * @property {number} bytesConsumed
 *   Always 33. Exposed for caller symmetry with variable-length parsers.
 */

/**
 * Parse an UnclaimedPaymentMessage from a byte buffer.
 *
 * Does NOT verify that the transaction signer holds the availability role —
 * that check belongs to the chain walker, which knows the chain context.
 * This parser decodes payload bytes only.
 *
 * @param {Uint8Array} bytes - raw OP_RETURN payload
 * @returns {ParsedUnclaimedPaymentMessage}
 * @throws {TypeError} if `bytes` is not a Uint8Array (a programmer error)
 * @throws {ValidationError} PAYLOAD_LENGTH_MISMATCH on wrong length,
 *         VERSION_MISMATCH on a version-byte mismatch
 */
export function parse(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError('UnclaimedPaymentMessage.parse requires a Uint8Array');
  }
  if (bytes.length !== UNCLAIMED_PAYMENT_MESSAGE_LENGTH) {
    throw new ValidationError([{
      path: [],
      code: CODES.PAYLOAD_LENGTH_MISMATCH,
      message: `UnclaimedPaymentMessage.parse: expected exactly ${UNCLAIMED_PAYMENT_MESSAGE_LENGTH} bytes, got ${bytes.length}`,
      meta: { expected: UNCLAIMED_PAYMENT_MESSAGE_LENGTH, actual: bytes.length },
    }]);
  }
  if (bytes[0] !== UNCLAIMED_PAYMENT_MESSAGE_VERSION_BYTE) {
    throw new ValidationError([{
      path: [],
      code: CODES.VERSION_MISMATCH,
      message: `UnclaimedPaymentMessage.parse: expected version byte 0x${UNCLAIMED_PAYMENT_MESSAGE_VERSION_BYTE.toString(16).padStart(2, '0')}, got 0x${bytes[0].toString(16).padStart(2, '0')}`,
      meta: { expected: UNCLAIMED_PAYMENT_MESSAGE_VERSION_BYTE, actual: bytes[0] },
    }]);
  }
  // Copy the hash so callers can hold a reference without pinning the
  // OP_RETURN backing buffer.
  const hash = bytes.slice(1, 1 + APP_MESSAGE_HASH_LENGTH);
  return {
    hash,
    hashHex: bytesToHex(hash),
    bytesConsumed: UNCLAIMED_PAYMENT_MESSAGE_LENGTH,
  };
}

/**
 * Encode an UnclaimedPaymentMessage.
 *
 * @param {Object} opts
 * @param {Uint8Array | string} opts.hash - the 32-byte app message hash, as
 *   bytes or as 64 hex characters
 * @returns {Uint8Array} 33-byte payload
 */
export function encode({ hash }) {
  let hashBytes = hash;
  if (typeof hash === 'string') {
    if (!HEX_HASH.test(hash.toLowerCase())) {
      throw new Error(`UnclaimedPaymentMessage.encode: hash must be ${APP_MESSAGE_HASH_LENGTH} bytes as 64 hex characters, got ${JSON.stringify(hash)}`);
    }
    hashBytes = hexToBytes(hash.toLowerCase());
  }
  if (!(hashBytes instanceof Uint8Array)) {
    throw new TypeError('UnclaimedPaymentMessage.encode: hash must be a Uint8Array or a hex string');
  }
  if (hashBytes.length !== APP_MESSAGE_HASH_LENGTH) {
    throw new Error(`UnclaimedPaymentMessage.encode: hash must be ${APP_MESSAGE_HASH_LENGTH} bytes, got ${hashBytes.length}`);
  }
  const out = new Uint8Array(UNCLAIMED_PAYMENT_MESSAGE_LENGTH);
  out[0] = UNCLAIMED_PAYMENT_MESSAGE_VERSION_BYTE;
  out.set(hashBytes, 1);
  return out;
}

/**
 * The void window of a payment: the heights at which a void naming its hash
 * takes effect, `from` inclusive, `to` exclusive.
 *
 * @param {number} paymentHeight
 * @returns {{from: number, to: number}}
 */
export function voidWindow(paymentHeight) {
  if (!Number.isInteger(paymentHeight) || paymentHeight < 0) {
    throw new TypeError(`UnclaimedPaymentMessage.voidWindow: paymentHeight must be a non-negative integer, got ${paymentHeight}`);
  }
  return {
    from: paymentHeight + VOID_WINDOW_OPENS_AFTER_BLOCKS,
    to: paymentHeight + PAYMENT_FINAL_AFTER_BLOCKS,
  };
}

/**
 * Whether a void at a height takes effect on a payment at a height.
 *
 * @param {number} voidHeight
 * @param {number} paymentHeight
 * @returns {boolean}
 */
export function voidsPayment(voidHeight, paymentHeight) {
  if (!Number.isInteger(voidHeight) || voidHeight < 0) {
    throw new TypeError(`UnclaimedPaymentMessage.voidsPayment: voidHeight must be a non-negative integer, got ${voidHeight}`);
  }
  const { from, to } = voidWindow(paymentHeight);
  return voidHeight >= from && voidHeight < to;
}
