import { ValidationError, CODES } from '@runonflux/flux-spec';
import { encodeVarint, decodeVarint, skipField } from './varint.js';
import { buildFeatureFeeTagMap } from '../features/registry.js';
import { MIN_STANDARD_PERIOD_SECONDS } from '../pricing/PricingEngine.js';

/**
 * v9 on-chain price message — tagged-varint binary format.
 *
 * A price message carries commodity rates and feature fees as a sparse
 * set of (tag, value) pairs. The foundation publishes these via OP_RETURN
 * soft-fork transactions; FluxOS nodes parse them out of chain history
 * and accumulate them into a PriceMessageHistory. The message does NOT
 * carry every field every time — most updates touch one or two fields,
 * which the sparse encoding makes ~4-6 bytes each.
 *
 * Wire layout:
 *   Byte 0:     version byte = 0x02
 *   Bytes 1-N:  sequence of (tag varint, value varint) pairs
 *
 * Tag encoding uses protobuf wire-format convention:
 *   tagVarint = (fieldNumber << 3) | wireType
 * Every current field uses wire type 0 (varint value), so the tag is
 * literally `fieldNumber * 8`. Field numbers 1-15 produce 1-byte tag
 * varints (since 15 << 3 = 0x78 < 0x80, no continuation bit set);
 * field numbers 16-2047 produce 2-byte tag varints; and so on.
 *
 * Field number allocation:
 *   1-15     core commodity rates, floors, and global pricing params
 *            (1-byte tags, most frequently updated). Currently used: 1-9.
 *   16-127   reserved for extended commodity expansion (2-byte tags)
 *   128-255  feature fees, assigned upward from 128 by the feature registry
 *            (features/registry.js); the rest reserved (2-byte tags)
 *   256-2047 reserved far expansion (2-byte tags)
 *
 * Forward compatibility:
 *   A tag this version does not name is skipped, whatever its wire type
 *   among the four protobuf still uses (varint, fixed64, length-delimited,
 *   fixed32); groups are refused. An unknown varint tag is also preserved
 *   in the `unknown` map of parsed messages. A future FluxOS release that
 *   knows the new tag gets the value; an older release skips it silently.
 *   A tag this version does name is a varint, and any other wire type on
 *   it is malformed.
 *
 * Duplicate tags within a single message:
 *   Last-write-wins, matching protobuf convention. Parsers do not reject
 *   duplicates; the final occurrence of a given tag determines the value
 *   observable in the parsed output.
 *
 * Tag numbers are PERMANENT once any message carrying them is published.
 * This file's TAG_BY_NAME table must only grow, never rename an existing
 * entry. Renaming the JavaScript symbol is fine as long as the tag number
 * stays the same; the binary format doesn't care about JS identifiers.
 */

/**
 * Version byte at the start of every v9 price message payload. Dispatched
 * on by the chain message router (messageDispatch.js) to select this class's
 * parser over the others it routes to.
 */
export const PRICE_MESSAGE_VERSION_BYTE = 0x02;

/**
 * Canonical name → tag number mapping for price message fields.
 *
 * All commodity rates and feature fees are in USD microdollars
 * (USD × 10^6). $0.15 = 150,000. The PricingEngine converts to
 * FLUX satoshis at query time using the oracle's fluxUsdPriceE4
 * rate, keeping USD pricing stable regardless of FLUX/USD volatility.
 *
 * Exception: minPriceFluxSats (tag 8) is in FLUX satoshis — it's
 * the oracle-down backstop that works without a FLUX/USD rate.
 *
 * These numbers are wire-format identifiers and MUST NEVER change once
 * a message carrying the tag has been published on-chain. Renaming the
 * JS key is fine; reassigning a tag is not.
 *
 * Frozen so typos throw instead of silently creating new fields.
 */
// Commodity rates, floors, and the global pricing param (tags 1-9). These are
// NOT features (no detector, no gate bit), so they stay literal here. The
// feature-fee tags (128 up) are a projection of the feature registry, merged
// into TAG_BY_NAME below so the wire table stays one frozen object.
const COMMODITY_TAGS = {
  // Commodity rates in USD microdollars (1-3, 1-byte tags)
  cpuRate: 1,       // per 0.1 core per month
  memoryRate: 2,    // per 100 MB per month
  storageRate: 3,   // per GB per month

  // Network rates in USD microdollars (4-6, 1-byte tags)
  stdPortRate: 4,   // per standard-tier host port per month
  premPortRate: 5,  // per premium-tier host port per month
  staticIpRate: 6,  // per static IP per month

  // Floors (7-8, 1-byte tags)
  // consensus: price-message-min-price-tag
  minPrice: 7,          // USD floor in microdollars — converted to sats via oracle
  minPriceFluxSats: 8,  // FLUX backstop in satoshis — used when oracle is unavailable

  // Global pricing param (9, 1-byte tag). Lives in 0x02 — not 0x04 — because it
  // defines the time basis the commodity/feature rates are quoted "per", so it
  // must resolve under the same PriceMessageHistory as the rates it scales.
  standardPeriodSeconds: 9,  // seconds per priced period; price() scales by ttl/this

  // Tags 10-15 reserved for future per-unit rates (gpu, bandwidth, etc.)
  // Tags 16-127 reserved for extended rate expansion
};

export const TAG_BY_NAME = Object.freeze({
  ...COMMODITY_TAGS,
  // Feature fees in USD microdollars (from 128, 2-byte tags), projected from the
  // feature registry.
  ...buildFeatureFeeTagMap(),
});

/**
 * Inverse lookup: tag number → canonical name. Built once at module load.
 */
export const NAME_BY_TAG = Object.freeze(
  Object.fromEntries(
    Object.entries(TAG_BY_NAME).map(([name, tag]) => [tag, name]),
  ),
);

/**
 * Smallest value each bounded field may carry on the wire. Every rate and fee may
 * be zero — that is "not priced yet", which the sparse format is built around —
 * so only the one field that is not a price appears here.
 *
 * standardPeriodSeconds is the divisor: price() scales the per-period base by
 * ttl/standardPeriodSeconds. A zero is not a shorter period, it is an undefined
 * price: a node resolving one could not quote. The bound is imported from the pricing
 * model so the wire format and the engine cannot disagree about what a published
 * period may be.
 */
const FIELD_MIN_VALUE = Object.freeze({
  standardPeriodSeconds: MIN_STANDARD_PERIOD_SECONDS,
});

/**
 * The first bounded field carrying less than its minimum, or null when the set is
 * in range. Shared by encode and parse so one bound is asked in both directions:
 * the tool cannot publish a message the network must reject.
 *
 * It reports rather than throws, because the two doors do not throw the same
 * class. A ValidationError in this module is a verdict on chain bytes — a chain
 * walker branches on it to tell "the sender published garbage, skip it" from "our
 * parser is broken" — and an encode failure is the second of those, our own
 * tooling handing us a value it made up.
 *
 * @param {Object<string, number>} fields
 * @returns {{ name: string, minimum: number, actual: number } | null}
 */
function belowMinimum(fields) {
  for (const [name, minimum] of Object.entries(FIELD_MIN_VALUE)) {
    if (name in fields && fields[name] < minimum) {
      return { name, minimum, actual: fields[name] };
    }
  }
  return null;
}

/**
 * The wire type of every field this version names: all are varints. A later
 * version may add a field of another wire type; a reader that does not name
 * it skips it, and a reader that names it as a varint refuses it.
 */
const WIRE_TYPE_VARINT = 0;

/**
 * Pack a protobuf tag-byte varint from field number + wire type.
 * @param {number} fieldNumber
 * @param {number} wireType
 * @returns {Uint8Array}
 */
function encodeTag(fieldNumber, wireType) {
  return encodeVarint((fieldNumber << 3) | wireType);
}

/**
 * Split a decoded protobuf tag varint into field number + wire type.
 * @param {number} tagVarint
 * @returns {{ fieldNumber: number, wireType: number }}
 */
// protobuf's field-number ceiling: 2^29-1. Anything past it is malformed.
const MAX_FIELD_NUMBER = 0x1FFFFFFF;

/**
 * Split a tag varint into its field number and wire type.
 *
 * Divided rather than shifted: `>>>` truncates to 32 bits, so a tag of 2^32+8
 * would yield field 1 and be read as that field's value while every other
 * parser sees an unknown field and ignores it — the same signed bytes meaning
 * two different things.
 *
 * A field number past protobuf's 2^29-1 ceiling is malformed rather than a
 * field from the future, so it is refused instead of filed under unknown.
 */
function splitTag(tagVarint, offset) {
  const fieldNumber = Math.floor(tagVarint / 8);
  if (fieldNumber === 0) {
    throw new ValidationError([{
      path: [],
      code: CODES.MALFORMED_ENCODING,
      message: `PriceMessage.parse: field number 0 is reserved at offset ${offset}`,
      meta: { fieldNumber, offset },
    }]);
  }
  if (fieldNumber > MAX_FIELD_NUMBER) {
    throw new ValidationError([{
      path: [],
      code: CODES.MALFORMED_ENCODING,
      message: `PriceMessage.parse: field number ${fieldNumber} exceeds the protobuf maximum at offset ${offset}`,
      meta: { fieldNumber, maximum: MAX_FIELD_NUMBER },
    }]);
  }
  return {
    fieldNumber,
    wireType: tagVarint % 8,
  };
}

/**
 * Parsed representation of a price message.
 *
 * @typedef {Object} ParsedPriceMessage
 * @property {Object<string, number>} fields
 *   Known fields keyed by canonical name. Missing names mean the message
 *   did not set that field — not that the field is zero. Callers resolving
 *   a full rate table must merge across messages in fork history.
 * @property {Map<number, number>} unknown
 *   Tag numbers that weren't in TAG_BY_NAME, preserved for forward
 *   compatibility and debugging. Usually empty.
 * @property {number} bytesConsumed
 *   Total number of input bytes read, including the version byte. Useful
 *   for validating that no trailing garbage followed the message.
 */

/**
 * Parse a v9 price message from a byte buffer.
 *
 * Every verdict on the bytes is a `ValidationError` — this is a parse of
 * untrusted chain data, and the caller (a chain walker) needs to tell a
 * rejected message apart from a bug in this parser. The version-byte and
 * empty-buffer checks stay verdicts even though `dispatch()` pre-filters
 * them, because `parse` is public API called directly.
 *
 * @param {Uint8Array} bytes - raw OP_RETURN payload (after any hex decoding)
 * @returns {ParsedPriceMessage}
 * @throws {TypeError} if `bytes` is not a Uint8Array (a programmer error)
 * @throws {ValidationError} VERSION_MISMATCH if the version byte is wrong
 * @throws {ValidationError} MALFORMED_ENCODING if a non-varint wire type is
 *         encountered (not currently used by any published field)
 * @throws {ValidationError} PAYLOAD_LENGTH_MISMATCH if the buffer is empty or
 *         an embedded varint is truncated
 * @throws {ValidationError} OUT_OF_RANGE if a bounded field is below its minimum
 */
export function parse(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError('PriceMessage.parse requires a Uint8Array');
  }
  if (bytes.length === 0) {
    throw new ValidationError([{
      path: [],
      code: CODES.PAYLOAD_LENGTH_MISMATCH,
      message: 'PriceMessage.parse: empty buffer',
      meta: { bufferLength: 0, minimumLength: 1 },
    }]);
  }
  if (bytes[0] !== PRICE_MESSAGE_VERSION_BYTE) {
    throw new ValidationError([{
      path: [],
      code: CODES.VERSION_MISMATCH,
      message: `PriceMessage.parse: expected version byte 0x${PRICE_MESSAGE_VERSION_BYTE.toString(16).padStart(2, '0')}, got 0x${bytes[0].toString(16).padStart(2, '0')}`,
      meta: { expected: PRICE_MESSAGE_VERSION_BYTE, actual: bytes[0] },
    }]);
  }

  const fields = {};
  const unknown = new Map();
  let offset = 1; // skip version byte

  while (offset < bytes.length) {
    // Tag varint
    const tagRead = decodeVarint(bytes, offset);
    offset += tagRead.bytesRead;
    const { fieldNumber, wireType } = splitTag(tagRead.value, offset - tagRead.bytesRead);

    if (wireType !== WIRE_TYPE_VARINT) {
      // A field this version names is a varint by definition; any other wire
      // type on it is malformed. A field it does not name is one from a later
      // version, and is skipped so this reader does not refuse a message it
      // otherwise understands.
      if (NAME_BY_TAG[fieldNumber]) {
        throw new ValidationError([{
          path: [],
          code: CODES.MALFORMED_ENCODING,
          message: `PriceMessage.parse: unsupported wire type ${wireType} for field ${fieldNumber} at offset ${offset - tagRead.bytesRead}`,
          meta: {
            wireType,
            expectedWireType: WIRE_TYPE_VARINT,
            fieldNumber,
            offset: offset - tagRead.bytesRead,
          },
        }]);
      }
      offset = skipField(bytes, offset, wireType, fieldNumber, 'PriceMessage.parse');
      continue;
    }

    // Value varint
    if (offset >= bytes.length) {
      throw new ValidationError([{
        path: [],
        code: CODES.PAYLOAD_LENGTH_MISMATCH,
        message: `PriceMessage.parse: tag for field ${fieldNumber} has no value (buffer truncated)`,
        meta: { fieldNumber, offset, bufferLength: bytes.length },
      }]);
    }
    const valueRead = decodeVarint(bytes, offset);
    offset += valueRead.bytesRead;

    const name = NAME_BY_TAG[fieldNumber];
    if (name) {
      // Last-write-wins for duplicate tags, matching protobuf semantics.
      fields[name] = valueRead.value;
    } else {
      // Unknown tag — preserve raw value for forward compat / debugging.
      unknown.set(fieldNumber, valueRead.value);
    }
  }

  // Asked here rather than per pair: duplicate tags are last-write-wins, so the
  // value that matters is the one the message ends on. A whole-message refusal is
  // the point — dropping the offending tag would leave the rates the message did
  // carry in force against a period nobody published.
  const under = belowMinimum(fields);
  if (under) {
    throw new ValidationError([{
      path: ['fields', under.name],
      code: CODES.OUT_OF_RANGE,
      message: `PriceMessage.parse: ${under.name} ${under.actual} is below the minimum ${under.minimum}`,
      meta: { minimum: under.minimum, actual: under.actual },
      value: under.actual,
    }]);
  }

  return {
    fields,
    unknown,
    bytesConsumed: offset,
  };
}

/**
 * Encode a set of named fields as a v9 price message.
 *
 * @param {Object<string, number>} fields
 *   Map of canonical field names (from TAG_BY_NAME) to satoshi values.
 *   Every value must be a non-negative integer ≤ Number.MAX_SAFE_INTEGER.
 *   Unknown names throw.
 * @returns {Uint8Array} the full message payload, ready for OP_RETURN
 * @throws {Error} on unknown field names
 * @throws {TypeError} on invalid numeric values, including a bounded field below
 *         its minimum — the same bound parse enforces, in this side's class
 */
export function encode(fields) {
  if (fields === null || typeof fields !== 'object') {
    throw new TypeError('PriceMessage.encode requires an object');
  }
  const under = belowMinimum(fields);
  if (under) {
    throw new TypeError(
      `PriceMessage.encode: invalid value for "${under.name}": `
      + `${under.actual} is below the minimum ${under.minimum}`,
    );
  }

  // Collect bytes in order. We emit fields in the caller's key order,
  // which is deterministic in modern JS (insertion order) but callers
  // that care about a canonical byte layout should iterate tags in
  // ascending order themselves. The parser is order-insensitive.
  const chunks = [new Uint8Array([PRICE_MESSAGE_VERSION_BYTE])];

  for (const [name, value] of Object.entries(fields)) {
    if (!Object.hasOwn(TAG_BY_NAME, name)) {
      throw new Error(`PriceMessage.encode: unknown field name "${name}"`);
    }
    const fieldNumber = TAG_BY_NAME[name];
    // encodeVarint will validate the value; surface any error with the
    // field name attached so operators can fix their input.
    let tagBytes;
    let valueBytes;
    try {
      tagBytes = encodeTag(fieldNumber, WIRE_TYPE_VARINT);
      valueBytes = encodeVarint(value);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new TypeError(
        `PriceMessage.encode: invalid value for "${name}": ${msg}`,
      );
    }
    chunks.push(tagBytes, valueBytes);
  }

  // Concatenate the chunks into one Uint8Array.
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

/**
 * Compute the encoded size in bytes of a proposed field set without
 * actually encoding. Useful for size-budgeting against the 80-byte
 * OP_RETURN policy limit before deciding whether to split a message.
 *
 * @param {Object<string, number>} fields
 * @returns {number} total byte count including the version byte
 */
export function byteLength(fields) {
  // Simple path: call encode and report length. The allocation cost is
  // negligible at these sizes (tens of bytes) and keeps size math in
  // lock-step with actual encoding so the two can never diverge.
  return encode(fields).length;
}
