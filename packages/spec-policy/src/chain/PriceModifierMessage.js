import { ValidationError, CODES } from '@runonflux/flux-spec';
import { encodeVarint, decodeVarint, skipField } from './varint.js';
import { MAX_DISCOUNT_BASIS_POINTS, MAX_SURCHARGE_BASIS_POINTS } from '../pricing/AdjustmentEntry.js';

/** @typedef {import('./types.js').ModifierFieldName} ModifierFieldName */
/** @typedef {import('./types.js').ModifierFields} ModifierFields */
/** @typedef {import('./types.js').ParsedPriceModifierMessage} ParsedPriceModifierMessage */

/**
 * v9.x on-chain price modifier message — tagged-varint binary format.
 *
 * A PriceModifierMessage carries parameters for both discounts and
 * surcharges as a sparse set of (tag, value) pairs. Published by the
 * foundation multisig. Parallel to PriceMessage in wire format, but
 * uses a separate tag space and dispatch byte (0x04) so modifier
 * updates don't share a tag namespace with commodity/feature pricing.
 *
 * Modifier *rules* live in code (pricing/networkAdjustments.js),
 * consensus-relevant, require a coordinated release to change.
 * Modifier *parameters* (the numbers the rules consume) live here and
 * can be changed via a single OP_RETURN without a code release.
 *
 * Wire layout:
 *   Byte 0:     version byte = 0x04
 *   Bytes 1-N:  sequence of (tag varint, value varint) pairs
 *
 * Tag encoding uses the same protobuf convention as PriceMessage:
 *   tagVarint = (fieldNumber << 3) | wireType
 * All current fields use wire type 0 (varint value).
 *
 * Tag allocation:
 *   1-6     Discount parameters (duration buckets)
 *   7       Reserved (was marketplaceMultiplierBase; never reuse the number)
 *   8       fiatMarkupBp (display-only fiat markup)
 *   9       updateDiscountBp (flat update discount, basis points)
 *   10-15   Reserved (discount expansion)
 *   16-21   Surcharge parameters (instance tier breakpoints + surcharges)
 *   22-31   Reserved (surcharge expansion)
 *   32-127  Reserved (general expansion)
 *
 * Clear directional boundary at tag 16: discounts below, surcharges
 * above. Both use paired threshold+value tags, same pattern.
 *
 * The duration buckets and the instance tiers are each a table
 * (MODIFIER_TABLES): a message that sets any field of a table sets all of
 * it, with every threshold at least 1 and the thresholds strictly
 * ascending. Resolution keeps the newest value of each field, so the table
 * in force is always one message's whole, valid table.
 *
 * Tag numbers are permanent once any message carrying them is
 * published. This file's TAG_BY_NAME table may grow; entries may not
 * be renumbered or removed.
 */

export const PRICE_MODIFIER_VERSION_BYTE = 0x04;

// Backward-compatible alias.
export const DISCOUNT_MESSAGE_VERSION_BYTE = PRICE_MODIFIER_VERSION_BYTE;

/** @type {Readonly<Record<ModifierFieldName, number>>} */
export const TAG_BY_NAME = Object.freeze({
  // --- Discount parameters (1-byte tags, 1-7) ---

  // Duration bucket 1 (e.g., 90-day commitment). Discount in basis points (300 = 3%).
  durationBucket1MinSeconds: 1,
  durationBucket1DiscountBp: 2,

  // Duration bucket 2 (e.g., 180-day commitment)
  durationBucket2MinSeconds: 3,
  durationBucket2DiscountBp: 4,

  // Duration bucket 3 (e.g., 365-day commitment)
  durationBucket3MinSeconds: 5,
  durationBucket3DiscountBp: 6,

  // Tag 7 is retired; never reuse the number.

  // Fiat payment markup in basis points (500 = 5%). Display endpoints
  // multiply the FLUX-equivalent USD price by (1 + fiatMarkupBp/10000) to
  // derive the fiat/USDC price. Consensus is unaffected — this is purely
  // a display/bridge concern. The v9 counterpart of the legacy fluxmultiplier.
  fiatMarkupBp: 8,

  // Flat update discount in basis points (1000 = 10%), applied to the net
  // chargeable (new price minus unused-time credit) in priceUpdate.
  // Absent => 0 (no update discount).
  updateDiscountBp: 9,

  // Tags 10-15 reserved for discount expansion

  // --- Surcharge parameters (2-byte tags, 16-21) ---

  // Instance tier 1 — breakpoint (instance count) + surcharge in basis points (500 = 5%)
  instanceTier1Breakpoint: 16,
  instanceTier1SurchargeBp: 17,

  // Instance tier 2
  instanceTier2Breakpoint: 18,
  instanceTier2SurchargeBp: 19,

  // Instance tier 3
  instanceTier3Breakpoint: 20,
  instanceTier3SurchargeBp: 21,

  // Tags 22-31 reserved for surcharge expansion
  // Tags 32-127 reserved for general expansion
});

/** @type {Readonly<Record<number, ModifierFieldName>>} */
export const NAME_BY_TAG = Object.freeze(/** @type {Record<number, ModifierFieldName>} */ (
  Object.fromEntries(
    Object.entries(TAG_BY_NAME).map(([name, tag]) => [tag, name]),
  )
));

/**
 * Per-field value ceilings, enforced on BOTH encode (so a broken message can't be
 * published) and parse (so a broken message is rejected on ingest). These gate
 * whether an on-chain message is valid, so they are consensus rules — generous
 * and stable. Discounts cap at 100% (past it the price goes negative); surcharges
 * and the fiat markup are markups with no natural 100% ceiling, so they ride the
 * generous markup bound. Thresholds (minSeconds, breakpoints) are unbounded above.
 * Caps are imported from AdjustmentEntry so the wire format and the pricing model
 * can't disagree on what a published surcharge/discount may be.
 */
const FIELD_MAX_VALUE = Object.freeze({
  durationBucket1DiscountBp: MAX_DISCOUNT_BASIS_POINTS,
  durationBucket2DiscountBp: MAX_DISCOUNT_BASIS_POINTS,
  durationBucket3DiscountBp: MAX_DISCOUNT_BASIS_POINTS,
  updateDiscountBp: MAX_DISCOUNT_BASIS_POINTS,
  instanceTier1SurchargeBp: MAX_SURCHARGE_BASIS_POINTS,
  instanceTier2SurchargeBp: MAX_SURCHARGE_BASIS_POINTS,
  instanceTier3SurchargeBp: MAX_SURCHARGE_BASIS_POINTS,
  fiatMarkupBp: MAX_SURCHARGE_BASIS_POINTS,
});

/**
 * The tables a message sets whole: each row is a threshold and the value
 * that applies from it, in ascending threshold order.
 *
 * @type {Readonly<Record<'durationBuckets' | 'instanceTiers',
 *   ReadonlyArray<Readonly<{threshold: ModifierFieldName, value: ModifierFieldName}>>>>}
 */
export const MODIFIER_TABLES = Object.freeze({
  durationBuckets: Object.freeze(/** @type {const} */ ([1, 2, 3]).map((n) => Object.freeze({
    threshold: `durationBucket${n}MinSeconds`, value: `durationBucket${n}DiscountBp`,
  }))),
  instanceTiers: Object.freeze(/** @type {const} */ ([1, 2, 3]).map((n) => Object.freeze({
    threshold: `instanceTier${n}Breakpoint`, value: `instanceTier${n}SurchargeBp`,
  }))),
});

/**
 * Reject a field set that sets part of a table, or a table whose thresholds
 * are not each at least 1 and strictly ascending.
 *
 * @param {ModifierFields} fields
 * @throws {ValidationError} MISSING_FIELD or OUT_OF_RANGE
 */
function validateTables(fields) {
  for (const [table, rows] of Object.entries(MODIFIER_TABLES)) {
    const names = rows.flatMap((row) => [row.threshold, row.value]);
    const missing = names.filter((name) => !(name in fields));
    if (missing.length === names.length) continue;
    // consensus: modifier-table-whole
    if (missing.length > 0) {
      throw new ValidationError(missing.map((name) => ({
        path: ['fields', name],
        code: CODES.MISSING_FIELD,
        message: `PriceModifierMessage: ${table} is set whole; ${name} is missing`,
        meta: { table },
      })));
    }
    let minimum = 1;
    for (const { threshold } of rows) {
      // The table is whole, so every threshold is present.
      const thresholdValue = /** @type {number} */ (fields[threshold]);
      // consensus: modifier-table-thresholds
      if (thresholdValue < minimum) {
        throw new ValidationError([{
          path: ['fields', threshold],
          code: CODES.OUT_OF_RANGE,
          message: `PriceModifierMessage: ${threshold} ${thresholdValue} is below ${minimum}; ${table} thresholds are at least 1 and strictly ascending`,
          meta: { minimum, actual: thresholdValue, table },
          value: thresholdValue,
        }]);
      }
      // consensus: modifier-table-ascending
      minimum = thresholdValue + 1;
    }
  }
}

/**
 * Reject a field set carrying an out-of-range value. Shared by encode and parse
 * so the same bound is enforced when publishing and when ingesting. Only checks
 * the upper bound for the bounded fields present; non-negativity and integer-ness
 * are guaranteed by the varint codec.
 *
 * One consensus bound, so one class on both sides: a ValidationError is the
 * verdict a chain walker wants and is still true of an out-of-range input.
 *
 * @param {ModifierFields} fields
 * @throws {ValidationError} OUT_OF_RANGE if any bounded field exceeds its
 *   maximum; MISSING_FIELD or OUT_OF_RANGE on a table set in part or out of order
 */
function validateFields(fields) {
  for (const [name, max] of Object.entries(FIELD_MAX_VALUE)) {
    const actual = fields[/** @type {ModifierFieldName} */ (name)];
    if (actual !== undefined && actual > max) {
      throw new ValidationError([{
        path: ['fields', name],
        code: CODES.OUT_OF_RANGE,
        message: `PriceModifierMessage: ${name} ${actual} exceeds the maximum ${max}`,
        meta: { maximum: max, actual },
        value: actual,
      }]);
    }
  }
  validateTables(fields);
}

const WIRE_TYPE_VARINT = 0;

/**
 * @param {number} fieldNumber
 * @param {number} wireType
 * @returns {Uint8Array}
 */
function encodeTag(fieldNumber, wireType) {
  return encodeVarint((fieldNumber << 3) | wireType);
}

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
 *
 * @param {number} tagVarint
 * @param {number} offset - where the tag starts, for the message
 * @returns {{ fieldNumber: number, wireType: number }}
 */
function splitTag(tagVarint, offset) {
  const fieldNumber = Math.floor(tagVarint / 8);
  if (fieldNumber === 0) {
    throw new ValidationError([{
      path: [],
      code: CODES.MALFORMED_ENCODING,
      message: `PriceModifierMessage.parse: field number 0 is reserved at offset ${offset}`,
      meta: { fieldNumber, offset },
    }]);
  }
  if (fieldNumber > MAX_FIELD_NUMBER) {
    throw new ValidationError([{
      path: [],
      code: CODES.MALFORMED_ENCODING,
      message: `PriceModifierMessage.parse: field number ${fieldNumber} exceeds the protobuf maximum at offset ${offset}`,
      meta: { fieldNumber, maximum: MAX_FIELD_NUMBER },
    }]);
  }
  return {
    fieldNumber,
    wireType: tagVarint % 8,
  };
}

/**
 * Parse a v9.x price modifier message.
 *
 * Every verdict on the bytes is a `ValidationError`; a bare `TypeError` out of
 * here means the caller handed us the wrong kind of thing.
 *
 * @param {Uint8Array} bytes
 * @returns {ParsedPriceModifierMessage}
 * @throws {TypeError} if `bytes` is not a Uint8Array (a programmer error)
 * @throws {ValidationError} VERSION_MISMATCH, PAYLOAD_LENGTH_MISMATCH,
 *         MALFORMED_ENCODING, MISSING_FIELD or OUT_OF_RANGE on a rejected message
 */
export function parse(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError('PriceModifierMessage.parse requires a Uint8Array');
  }
  if (bytes.length === 0) {
    throw new ValidationError([{
      path: [],
      code: CODES.PAYLOAD_LENGTH_MISMATCH,
      message: 'PriceModifierMessage.parse: empty buffer',
      meta: { bufferLength: 0, minimumLength: 1 },
    }]);
  }
  const versionByte = /** @type {number} */ (bytes[0]);
  if (versionByte !== PRICE_MODIFIER_VERSION_BYTE) {
    throw new ValidationError([{
      path: [],
      code: CODES.VERSION_MISMATCH,
      message: `PriceModifierMessage.parse: expected version byte 0x${PRICE_MODIFIER_VERSION_BYTE.toString(16).padStart(2, '0')}, got 0x${versionByte.toString(16).padStart(2, '0')}`,
      meta: { expected: PRICE_MODIFIER_VERSION_BYTE, actual: versionByte },
    }]);
  }

  /** @type {ModifierFields} */
  const fields = {};
  /** @type {Map<number, number>} */
  const unknown = new Map();
  let offset = 1;

  while (offset < bytes.length) {
    const tagRead = decodeVarint(bytes, offset);
    offset += tagRead.bytesRead;
    const { fieldNumber, wireType } = splitTag(tagRead.value, offset - tagRead.bytesRead);
    const name = Object.hasOwn(NAME_BY_TAG, fieldNumber) ? NAME_BY_TAG[fieldNumber] : undefined;

    if (wireType !== WIRE_TYPE_VARINT) {
      // A field this version names is a varint by definition; any other wire
      // type on it is malformed. A field it does not name is one from a later
      // version, and is skipped so this reader does not refuse a message it
      // otherwise understands.
      if (name) {
        throw new ValidationError([{
          path: [],
          code: CODES.MALFORMED_ENCODING,
          message: `PriceModifierMessage.parse: unsupported wire type ${wireType} for field ${fieldNumber} at offset ${offset - tagRead.bytesRead}`,
          meta: {
            wireType,
            expectedWireType: WIRE_TYPE_VARINT,
            fieldNumber,
            offset: offset - tagRead.bytesRead,
          },
        }]);
      }
      offset = skipField(bytes, offset, wireType, fieldNumber, 'PriceModifierMessage.parse');
      continue;
    }

    if (offset >= bytes.length) {
      throw new ValidationError([{
        path: [],
        code: CODES.PAYLOAD_LENGTH_MISMATCH,
        message: `PriceModifierMessage.parse: tag for field ${fieldNumber} has no value (buffer truncated)`,
        meta: { fieldNumber, offset, bufferLength: bytes.length },
      }]);
    }
    const valueRead = decodeVarint(bytes, offset);
    offset += valueRead.bytesRead;

    if (name) {
      fields[name] = valueRead.value;
    } else {
      unknown.set(fieldNumber, valueRead.value);
    }
  }

  validateFields(fields);
  return { fields, unknown, bytesConsumed: offset };
}

/**
 * Encode a set of named fields as a v9.x price modifier message.
 *
 * @param {ModifierFields} fields
 * @returns {Uint8Array}
 */
export function encode(fields) {
  if (fields === null || typeof fields !== 'object') {
    throw new TypeError('PriceModifierMessage.encode requires an object');
  }
  validateFields(fields);

  /** @type {Uint8Array[]} */
  const chunks = [new Uint8Array([PRICE_MODIFIER_VERSION_BYTE])];

  for (const [name, value] of Object.entries(fields)) {
    if (!Object.hasOwn(TAG_BY_NAME, name)) {
      throw new Error(`PriceModifierMessage.encode: unknown field name "${name}"`);
    }
    const fieldNumber = TAG_BY_NAME[/** @type {ModifierFieldName} */ (name)];
    let tagBytes;
    let valueBytes;
    try {
      tagBytes = encodeTag(fieldNumber, WIRE_TYPE_VARINT);
      valueBytes = encodeVarint(/** @type {number} */ (value));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new TypeError(
        `PriceModifierMessage.encode: invalid value for "${name}": ${msg}`,
      );
    }
    chunks.push(tagBytes, valueBytes);
  }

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
 * The encoded size in bytes of a field set, including the version byte.
 *
 * @param {ModifierFields} fields
 * @returns {number}
 */
export function byteLength(fields) {
  return encode(fields).length;
}
