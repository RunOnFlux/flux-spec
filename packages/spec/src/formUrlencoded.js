/**
 * Query-string names and values: decoded as application/x-www-form-urlencoded
 * parsing decodes them (WHATWG URL §5.1), and encoded as RFC 9421 §2.2.8
 * re-encodes a named query parameter.
 */

import { utf8ToBytes } from './bytes.js';

/**
 * @param {number} b - a byte
 * @returns {boolean}
 */
function isHex(b) {
  return (b >= 0x30 && b <= 0x39) || (b >= 0x41 && b <= 0x46) || (b >= 0x61 && b <= 0x66);
}

/**
 * @param {string} text
 * @returns {string}
 */
function percentDecode(text) {
  const bytes = utf8ToBytes(text);
  const out = [];
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] === 0x25 && i + 2 < bytes.length && isHex(/** @type {number} */ (bytes[i + 1])) && isHex(/** @type {number} */ (bytes[i + 2]))) {
      out.push(parseInt(String.fromCharCode(/** @type {number} */ (bytes[i + 1]), /** @type {number} */ (bytes[i + 2])), 16));
      i += 2;
    } else {
      out.push(bytes[i]);
    }
  }
  return new TextDecoder('utf-8').decode(Uint8Array.from(out));
}

/**
 * A query-string name or value as form parsing reads it: "+" is a space, and
 * percent-encoded octets are decoded as UTF-8.
 *
 * @param {string} text
 * @returns {string}
 */
export function formDecode(text) {
  return percentDecode(text.replace(/\+/g, ' '));
}

/**
 * A name or value re-encoded as RFC 9421 §2.2.8 writes it: every UTF-8 byte
 * other than an ASCII letter, digit, "*", "-", "." or "_" as %XX, a space
 * included, as the RFC's own example writes it.
 *
 * @param {string} text
 * @returns {string}
 */
export function formEncode(text) {
  let out = '';
  for (const byte of utf8ToBytes(text)) {
    const c = String.fromCharCode(byte);
    out += /[A-Za-z0-9*\-._]/.test(c) ? c : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}
