/**
 * Unsigned varint codec using protobuf wire format conventions.
 *
 * Varint encoding uses 7 bits of data per byte with the high bit as a
 * continuation flag. Small values are cheap (1-2 bytes), large values
 * grow linearly. Used by PriceMessage for both tag bytes and payload
 * values; also suitable for any field where most values are small and
 * rare-worst-case values are not large enough to justify fixed-width.
 *
 * This codec is unsigned only. Negative numbers are not supported —
 * callers that need signed values should zigzag-encode before calling
 * encodeVarint. Every price message value is a non-negative integer
 * (microdollars, satoshis or seconds), so the unsigned form needs no
 * zigzag layer.
 *
 * Error classes split along the trust boundary. `encodeVarint` and
 * `varintByteLength` are handed a value by our own code, so a bad one is a
 * programmer error and throws a bare `TypeError`. `decodeVarint` is handed
 * untrusted chain bytes, so every verdict it reaches is a `ValidationError`
 * carrying a WIRE code — that is what lets a chain walker tell "the sender
 * published rubbish" apart from "our parser has a bug".
 */
import { ValidationError, CODES } from '@runonflux/flux-spec';
import { present } from '@runonflux/flux-spec/internal';

/**
 * Maximum value encodable as a single byte (1-byte varint ceiling).
 * Values 0-127 fit in one byte; 128 requires two.
 */
export const VARINT_1BYTE_MAX = 127;

/**
 * Maximum value we accept as a varint input. Bounded at Number.MAX_SAFE_INTEGER
 * (2^53 - 1) because the JS `number` type cannot represent larger integers
 * without precision loss, and values that would need more than ~53 bits of
 * data are ~8 varint bytes — already larger than anything a v9 rate field
 * could plausibly need. Callers passing a larger value get a hard error
 * rather than silent truncation.
 */
export const VARINT_MAX_SAFE = Number.MAX_SAFE_INTEGER;

/**
 * Encode an unsigned integer as a varint byte sequence.
 *
 * @param {number} value - non-negative integer, ≤ VARINT_MAX_SAFE
 * @returns {Uint8Array} varint byte sequence, always ≥ 1 byte long
 * @throws {TypeError} on non-integer, negative, or unsafe-integer input
 */
export function encodeVarint(value) {
  if (!Number.isInteger(value)) {
    throw new TypeError(`varint value must be an integer, got ${value}`);
  }
  if (value < 0) {
    throw new TypeError(`varint value must be non-negative, got ${value}`);
  }
  if (value > VARINT_MAX_SAFE) {
    throw new TypeError(
      `varint value exceeds Number.MAX_SAFE_INTEGER (${VARINT_MAX_SAFE}), got ${value}`,
    );
  }

  // Special-case zero: one byte with no continuation, no data bits.
  if (value === 0) return new Uint8Array([0]);

  const bytes = [];
  let v = value;
  // Emit 7-bit groups low-to-high until v is exhausted. Set the continuation
  // bit (0x80) on every group except the last.
  while (v > 0) {
    let byte = v & 0x7f;
    // Use division for the shift to preserve precision above 32 bits.
    v = Math.floor(v / 128);
    if (v > 0) byte |= 0x80;
    bytes.push(byte);
  }
  return new Uint8Array(bytes);
}

/**
 * Decode a varint from a byte buffer starting at `offset`.
 *
 * @param {Uint8Array} bytes - source buffer
 * @param {number} [offset=0] - byte index to start reading from
 * @returns {{ value: number, bytesRead: number }}
 *   `value` is the decoded unsigned integer.
 *   `bytesRead` is how many bytes were consumed, so callers advancing
 *   through a buffer can compute `offset + bytesRead` for the next read.
 * @throws {TypeError} if `bytes` is not a Uint8Array (a programmer error)
 * @throws {ValidationError} PAYLOAD_LENGTH_MISMATCH if the varint runs past
 *         the end of the buffer without a terminating byte
 * @throws {ValidationError} OUT_OF_RANGE if the decoded value would exceed
 *         VARINT_MAX_SAFE (a malformed or hostile message with > 8
 *         continuation bytes)
 * @throws {ValidationError} MALFORMED_ENCODING if the sequence runs past the
 *         9-byte ceiling
 */
export function decodeVarint(bytes, offset = 0) {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError('decodeVarint requires a Uint8Array');
  }
  if (offset < 0 || offset >= bytes.length) {
    throw new ValidationError([{
      path: [],
      code: CODES.PAYLOAD_LENGTH_MISMATCH,
      message: `varint offset ${offset} out of range for buffer length ${bytes.length}`,
      meta: { offset, bufferLength: bytes.length },
    }]);
  }

  let value = 0;
  let shift = 1;
  let bytesRead = 0;
  // 9 bytes is enough for any value up to Number.MAX_SAFE_INTEGER (2^53 - 1
  // needs 8 × 7 = 56 bits → 8 bytes; we allow 9 as headroom for the
  // boundary case and to give a meaningful error on malformed longer
  // sequences rather than an infinite loop).
  const MAX_BYTES = 9;

  while (offset + bytesRead < bytes.length && bytesRead < MAX_BYTES) {
    // The loop condition keeps the index inside the buffer.
    const byte = present(bytes[offset + bytesRead], 'a varint byte below the buffer length');
    bytesRead += 1;

    // Low 7 bits carry data, multiplied by the current shift factor.
    // Using multiplication instead of << to avoid 32-bit bitwise overflow
    // for high values.
    value += (byte & 0x7f) * shift;
    shift *= 128;

    if (value > VARINT_MAX_SAFE) {
      throw new ValidationError([{
        path: [],
        code: CODES.OUT_OF_RANGE,
        message: `varint decoded value exceeds Number.MAX_SAFE_INTEGER at byte offset ${offset + bytesRead - 1}`,
        meta: { offset: offset + bytesRead - 1, maximum: VARINT_MAX_SAFE },
      }]);
    }

    // High bit clear means we've read the last group.
    if ((byte & 0x80) === 0) {
      return { value, bytesRead };
    }
  }

  // Fell through without seeing a terminator.
  if (bytesRead >= MAX_BYTES) {
    throw new ValidationError([{
      path: [],
      code: CODES.MALFORMED_ENCODING,
      message: `varint exceeded maximum ${MAX_BYTES}-byte length starting at offset ${offset}`,
      meta: { offset, maxBytes: MAX_BYTES },
    }]);
  }
  throw new ValidationError([{
    path: [],
    code: CODES.PAYLOAD_LENGTH_MISMATCH,
    message: `varint truncated: buffer ended mid-value at offset ${offset + bytesRead}`,
    meta: { offset: offset + bytesRead, bufferLength: bytes.length },
  }]);
}

/**
 * Compute the byte length an unsigned integer would occupy as a varint,
 * without actually encoding. Useful for size-budgeting checks before
 * committing to a message layout.
 *
 * @param {number} value - non-negative integer, ≤ VARINT_MAX_SAFE
 * @returns {number} byte count
 * @throws {TypeError} on non-integer, negative, or unsafe-integer input
 */
export function varintByteLength(value) {
  if (!Number.isInteger(value)) {
    throw new TypeError(`varint value must be an integer, got ${value}`);
  }
  if (value < 0) {
    throw new TypeError(`varint value must be non-negative, got ${value}`);
  }
  if (value > VARINT_MAX_SAFE) {
    throw new TypeError(
      `varint value exceeds Number.MAX_SAFE_INTEGER (${VARINT_MAX_SAFE}), got ${value}`,
    );
  }
  if (value === 0) return 1;
  let len = 0;
  let v = value;
  while (v > 0) {
    len += 1;
    v = Math.floor(v / 128);
  }
  return len;
}

/** Protobuf wire types. Groups are deprecated and are never skipped. */
export const WIRE_TYPE = Object.freeze({
  VARINT: 0, FIXED64: 1, LEN: 2, START_GROUP: 3, END_GROUP: 4, FIXED32: 5,
});

/**
 * Advance past a field of any wire type protobuf still uses, so a message can
 * gain a field an older reader does not know without that reader refusing the
 * whole message. Groups are refused: protobuf dropped them and they need a
 * matched end marker to skip.
 *
 * @param {Uint8Array} bytes
 * @param {number} offset - first byte of the field's value
 * @param {number} wireType
 * @param {number} fieldNumber
 * @param {string} label - the parser, for the message
 * @returns {number} the offset after the field
 * @throws {ValidationError} for a group wire type, or a field that runs past the buffer
 */
export function skipField(bytes, offset, wireType, fieldNumber, label) {
  let end;
  if (wireType === WIRE_TYPE.VARINT) {
    end = offset + decodeVarint(bytes, offset).bytesRead;
  } else if (wireType === WIRE_TYPE.FIXED64) {
    end = offset + 8;
  } else if (wireType === WIRE_TYPE.FIXED32) {
    end = offset + 4;
  } else if (wireType === WIRE_TYPE.LEN) {
    const length = decodeVarint(bytes, offset);
    end = offset + length.bytesRead + length.value;
  } else {
    throw new ValidationError([{
      path: [],
      code: CODES.MALFORMED_ENCODING,
      message: `${label}: unsupported wire type ${wireType} for field ${fieldNumber} at offset ${offset}`,
      meta: {
        wireType, fieldNumber, offset, supportedWireTypes: [WIRE_TYPE.VARINT, WIRE_TYPE.FIXED64, WIRE_TYPE.LEN, WIRE_TYPE.FIXED32],
      },
    }]);
  }
  if (end > bytes.length) {
    throw new ValidationError([{
      path: [],
      code: CODES.PAYLOAD_LENGTH_MISMATCH,
      message: `${label}: field ${fieldNumber} runs past the end of the buffer`,
      meta: {
        fieldNumber, wireType, offset, need: end, have: bytes.length,
      },
    }]);
  }
  return end;
}
