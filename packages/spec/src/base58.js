import { sha256 } from '@noble/hashes/sha2.js';

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const ALPHABET_MAP = new Uint8Array(128).fill(0xff);
for (let i = 0; i < ALPHABET.length; i += 1) {
  ALPHABET_MAP[ALPHABET.charCodeAt(i)] = i;
}

const CHECKSUM_BYTES = 4;

/**
 * Encode bytes to base58.
 *
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function base58Encode(bytes) {
  let leadingZeros = 0;
  while (leadingZeros < bytes.length && bytes[leadingZeros] === 0) {
    leadingZeros += 1;
  }

  // log(256)/log(58) ~= 1.366, so the character count cannot exceed
  // ceil(length * 1366 / 1000) + 1.
  const size = Math.ceil(bytes.length * 1366 / 1000) + 1;
  const digits = new Uint8Array(size);

  for (let i = leadingZeros; i < bytes.length; i += 1) {
    let carry = /** @type {number} */ (bytes[i]);
    for (let j = size - 1; j >= 0; j -= 1) {
      carry += 256 * /** @type {number} */ (digits[j]);
      digits[j] = carry % 58;
      carry = Math.floor(carry / 58);
    }
  }

  let start = 0;
  while (start < size && digits[start] === 0) {
    start += 1;
  }

  let encoded = '1'.repeat(leadingZeros);
  for (const digit of digits.subarray(start)) {
    encoded += ALPHABET[digit];
  }
  return encoded;
}

/**
 * Decode a base58 string to bytes.
 *
 * @param {string} str
 * @returns {Uint8Array}
 * @throws {Error} On empty input or a character outside the alphabet.
 */
export function base58Decode(str) {
  if (typeof str !== 'string' || str.length === 0) {
    throw new Error('base58Decode: input must be a non-empty string');
  }

  let leadingZeros = 0;
  while (leadingZeros < str.length && str[leadingZeros] === '1') {
    leadingZeros += 1;
  }

  // log(58)/log(256) ~= 0.733, so the byte length cannot exceed
  // ceil(length * 733 / 1000) + 1.
  const size = Math.ceil(str.length * 733 / 1000) + 1;
  const buf = new Uint8Array(size);

  for (let i = leadingZeros; i < str.length; i += 1) {
    const charCode = str.charCodeAt(i);
    if (charCode >= 128 || ALPHABET_MAP[charCode] === 0xff) {
      throw new Error(`base58Decode: invalid character '${str[i]}' at position ${i}`);
    }
    let carry = /** @type {number} */ (ALPHABET_MAP[charCode]);
    for (let j = size - 1; j >= 0; j -= 1) {
      carry += 58 * /** @type {number} */ (buf[j]);
      buf[j] = carry & 0xff;
      carry >>= 8;
    }
  }

  // Leading zeros in the buffer come from the over-allocation, not the input.
  let start = 0;
  while (start < size && buf[start] === 0) {
    start += 1;
  }

  const result = new Uint8Array(leadingZeros + (size - start));
  result.set(buf.subarray(start), leadingZeros);
  return result;
}

/**
 * Encode a payload as base58check - the payload followed by the first four
 * bytes of its double SHA-256.
 *
 * @param {Uint8Array} payload
 * @returns {string}
 */
export function base58CheckEncode(payload) {
  const checksum = sha256(sha256(payload)).subarray(0, CHECKSUM_BYTES);
  const data = new Uint8Array(payload.length + CHECKSUM_BYTES);
  data.set(payload, 0);
  data.set(checksum, payload.length);
  return base58Encode(data);
}

/**
 * Decode a base58check string to its payload.
 *
 * @param {string} str
 * @returns {Uint8Array|null} The payload, or null if the encoding or the
 * checksum does not hold.
 */
export function base58CheckDecode(str) {
  let decoded;
  try {
    decoded = base58Decode(str);
  } catch {
    return null;
  }

  if (decoded.length <= CHECKSUM_BYTES) return null;

  const payload = decoded.subarray(0, decoded.length - CHECKSUM_BYTES);
  const expected = sha256(sha256(payload));

  for (let i = 0; i < CHECKSUM_BYTES; i += 1) {
    if (decoded[payload.length + i] !== expected[i]) return null;
  }

  return payload;
}
