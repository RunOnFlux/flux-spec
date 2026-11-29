import { ValidationError, CODES } from '@runonflux/flux-spec';

/**
 * v9.x on-chain rate message — FLUX/USD exchange rate oracle payload.
 *
 * A RateMessage carries a timestamp + FLUX/USD exchange rate. It is
 * published by the oracle signing key, whose public key OracleKeyMessage
 * establishes. Every FluxOS node
 * parses these messages from chain history and folds them into a
 * RateMessageHistory, which PricingEngine consults whenever a
 * USD-denominated floor needs to be converted to FLUX.
 *
 * Authority is not carried in the payload — it's established by which
 * transaction signer published the OP_RETURN. Consensus verifies the
 * tx-signer address matches the currently-effective oracle pubkey
 * (OracleKeyHistory.resolveAt(chainHeight)). A RateMessage from any
 * other address is rejected.
 *
 * Wire layout (fixed 9 bytes):
 *   Byte 0:     version byte = 0x03
 *   Bytes 1-4:  unix timestamp (seconds, uint32 big-endian)
 *   Bytes 5-8:  fluxUsdPriceE4 (uint32 big-endian)
 *               — price × 10000, so $0.0577 encodes as 577
 *               — 4 decimal places of precision on USD-per-FLUX
 *
 * 9 bytes total — fits trivially in an 80-byte OP_RETURN, leaving
 * room for future extensions (confidence intervals, signer metadata,
 * etc.) without touching the wire format today.
 *
 * A zero fluxUsdPriceE4 is encodeable but means "no rate available":
 * pricing falls back to the FLUX-denominated minPriceFluxSats backstop.
 */

/**
 * Version byte at the start of every RateMessage payload. Dispatched
 * on by the chain message router to select this parser.
 */
export const RATE_MESSAGE_VERSION_BYTE = 0x03;

// consensus: rate-message-length
/**
 * Exact payload length. RateMessages are fixed-layout, not tagged-varint,
 * so the length is invariant. 1 byte version + 4 byte timestamp + 4 byte
 * rate = 9 bytes total.
 */
export const RATE_MESSAGE_LENGTH = 9;

/**
 * Parsed representation of a rate message.
 *
 * @typedef {Object} ParsedRateMessage
 * @property {number} timestamp
 *   Unix timestamp (seconds) the oracle embedded in the message. Not
 *   the block timestamp — the oracle's view of when it was signing.
 *   Useful for detecting replay / stale-state-by-omission.
 * @property {number} fluxUsdPriceE4
 *   FLUX price in USD, scaled by 10000. E.g., 577 means 1 FLUX = $0.0577.
 *   Integer, always in [0, 2^32 - 1].
 * @property {number} bytesConsumed
 *   Always 9. Exposed for caller symmetry with variable-length parsers.
 */

/**
 * Parse a RateMessage from a byte buffer.
 *
 * Does NOT validate the transaction signer, and neither does
 * messageDispatch, which sees bytes and nothing else. The caller that
 * knows the transaction and the block height checks the signer against
 * OracleKeyHistory before applying a rate. This parser just decodes the
 * payload bytes.
 *
 * @param {Uint8Array} bytes - raw OP_RETURN payload (after any hex decode)
 * @returns {ParsedRateMessage}
 * @throws {TypeError} if `bytes` is not a Uint8Array (a programmer error)
 * @throws {ValidationError} PAYLOAD_LENGTH_MISMATCH on wrong length,
 *         VERSION_MISMATCH on a version-byte mismatch — both verdicts on
 *         untrusted chain bytes, not caller bugs
 */
export function parse(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError('RateMessage.parse requires a Uint8Array');
  }
  if (bytes.length !== RATE_MESSAGE_LENGTH) {
    throw new ValidationError([{
      path: [],
      code: CODES.PAYLOAD_LENGTH_MISMATCH,
      message: `RateMessage.parse: expected exactly ${RATE_MESSAGE_LENGTH} bytes, got ${bytes.length}`,
      meta: { expected: RATE_MESSAGE_LENGTH, actual: bytes.length },
    }]);
  }
  if (bytes[0] !== RATE_MESSAGE_VERSION_BYTE) {
    throw new ValidationError([{
      path: [],
      code: CODES.VERSION_MISMATCH,
      message: `RateMessage.parse: expected version byte 0x${RATE_MESSAGE_VERSION_BYTE.toString(16).padStart(2, '0')}, got 0x${bytes[0].toString(16).padStart(2, '0')}`,
      meta: { expected: RATE_MESSAGE_VERSION_BYTE, actual: bytes[0] },
    }]);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const timestamp = view.getUint32(1, /* littleEndian = */ false);
  const fluxUsdPriceE4 = view.getUint32(5, /* littleEndian = */ false);

  return {
    timestamp,
    fluxUsdPriceE4,
    bytesConsumed: RATE_MESSAGE_LENGTH,
  };
}

/**
 * Encode a RateMessage to bytes.
 *
 * @param {Object} opts
 * @param {number} opts.timestamp - unix seconds, uint32
 * @param {number} opts.fluxUsdPriceE4 - FLUX/USD × 10000, uint32
 * @returns {Uint8Array} 9-byte payload
 */
export function encode({ timestamp, fluxUsdPriceE4 }) {
  if (!Number.isInteger(timestamp) || timestamp < 0 || timestamp > 0xffffffff) {
    throw new TypeError(
      `RateMessage.encode: timestamp must be a uint32 (0..${0xffffffff}), got ${timestamp}`,
    );
  }
  if (!Number.isInteger(fluxUsdPriceE4) || fluxUsdPriceE4 < 0 || fluxUsdPriceE4 > 0xffffffff) {
    throw new TypeError(
      `RateMessage.encode: fluxUsdPriceE4 must be a uint32 (0..${0xffffffff}), got ${fluxUsdPriceE4}`,
    );
  }

  const bytes = new Uint8Array(RATE_MESSAGE_LENGTH);
  const view = new DataView(bytes.buffer);
  bytes[0] = RATE_MESSAGE_VERSION_BYTE;
  view.setUint32(1, timestamp, /* littleEndian = */ false);
  view.setUint32(5, fluxUsdPriceE4, /* littleEndian = */ false);
  return bytes;
}

/**
 * Convert a USD-cent amount to FLUX satoshis using a published oracle rate:
 * sats = usdCents × 10^10 / fluxUsdPriceE4, rounded. For example 99 cents at
 * fluxUsdPriceE4 = 577 is 1,715,771,231 sats.
 *
 * Returns 0 if fluxUsdPriceE4 is zero (no rate published); the caller checks
 * for that case and falls back to a FLUX-denominated floor.
 *
 * Integer inputs keep the product far below 2^53, so the result is
 * bit-exact across engines.
 *
 * @param {number} usdCents
 * @param {number} fluxUsdPriceE4
 * @returns {number} integer satoshis
 */
export function convertUsdCentsToSats(usdCents, fluxUsdPriceE4) {
  if (!Number.isFinite(usdCents) || usdCents < 0) {
    throw new TypeError(
      `convertUsdCentsToSats: usdCents must be a non-negative finite number, got ${usdCents}`,
    );
  }
  if (!Number.isFinite(fluxUsdPriceE4) || fluxUsdPriceE4 < 0) {
    throw new TypeError(
      `convertUsdCentsToSats: fluxUsdPriceE4 must be a non-negative finite number, got ${fluxUsdPriceE4}`,
    );
  }
  if (fluxUsdPriceE4 === 0) return 0;
  return Math.round((usdCents * 1e10) / fluxUsdPriceE4);
}

/**
 * Convert a USD microdollar amount to FLUX satoshis using the oracle rate.
 *
 * Microdollars = USD × 10^6. $0.15 = 150,000.
 * fluxUsdPriceE4 = USD-per-FLUX × 10,000. $0.0577 = 577.
 *
 * Formula: sats = microdollars × 10^6 / fluxUsdPriceE4
 *
 * Example: cpuRate = 150,000 ($0.15), fluxUsdPriceE4 = 577 ($0.0577).
 * sats = 150,000 × 10^6 / 577 = 259,965,337.9 → 259,965,338 sats ≈ 2.60 FLUX.
 *
 * Safe-integer check: largest plausible microdollar total ≈ 10^9
 * (= $1,000 app). 10^9 × 10^6 = 10^15, within 2^53.
 *
 * @param {number} microdollars - USD × 10^6
 * @param {number} fluxUsdPriceE4 - FLUX/USD × 10^4
 * @returns {number} integer satoshis
 */
export function convertMicrodollarsToSats(microdollars, fluxUsdPriceE4) {
  if (!Number.isFinite(microdollars) || microdollars < 0) {
    throw new TypeError(
      `convertMicrodollarsToSats: microdollars must be a non-negative finite number, got ${microdollars}`,
    );
  }
  if (!Number.isFinite(fluxUsdPriceE4) || fluxUsdPriceE4 < 0) {
    throw new TypeError(
      `convertMicrodollarsToSats: fluxUsdPriceE4 must be a non-negative finite number, got ${fluxUsdPriceE4}`,
    );
  }
  if (fluxUsdPriceE4 === 0) return 0;
  return Math.round((microdollars * 1e6) / fluxUsdPriceE4);
}

/**
 * Convert FLUX satoshis to USD microdollars using the oracle rate: the inverse
 * of `convertMicrodollarsToSats`.
 *
 * Formula: microdollars = sats × fluxUsdPriceE4 / 10^6
 *
 * @param {number} sats - integer FLUX satoshis
 * @param {number} fluxUsdPriceE4 - FLUX/USD × 10^4
 * @returns {number} integer microdollars
 */
export function convertSatsToMicrodollars(sats, fluxUsdPriceE4) {
  if (!Number.isInteger(sats) || sats < 0) {
    throw new TypeError(`convertSatsToMicrodollars: sats must be a non-negative integer, got ${sats}`);
  }
  if (!Number.isFinite(fluxUsdPriceE4) || fluxUsdPriceE4 < 0) {
    throw new TypeError(
      `convertSatsToMicrodollars: fluxUsdPriceE4 must be a non-negative finite number, got ${fluxUsdPriceE4}`,
    );
  }
  return Math.round((sats * fluxUsdPriceE4) / 1e6);
}
