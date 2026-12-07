/**
 * Base64 and base64url (RFC 4648 §4, §5) with one accepted spelling per byte
 * string.
 *
 * A decoder that accepts several spellings of the same bytes lets one signed
 * value travel under several texts, and any check keyed on the text then sees
 * them as different. These decoders accept a text only if encoding its bytes
 * gives that text back.
 */

import { bytesToBase64, base64ToBytes } from './bytes.js';

const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const BASE64URL = /^[A-Za-z0-9_-]*$/;

/**
 * @param {Uint8Array} bytes
 * @returns {string} padded base64
 */
export function encodeBase64(bytes) {
  return bytesToBase64(bytes);
}

/**
 * @param {string} text - padded base64 in its one canonical spelling
 * @returns {Uint8Array<ArrayBuffer>|null} null when the text is not that spelling of any bytes
 */
export function decodeBase64(text) {
  if (typeof text !== 'string' || !BASE64.test(text)) return null;
  const bytes = base64ToBytes(text);
  return bytesToBase64(bytes) === text ? bytes : null;
}

/**
 * @param {Uint8Array} bytes
 * @returns {string} base64url without padding (RFC 4648 §5, §3.2)
 */
export function encodeBase64url(bytes) {
  return bytesToBase64(bytes).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

/**
 * @param {string} text - unpadded base64url in its one canonical spelling
 * @returns {Uint8Array<ArrayBuffer>|null} null when the text is not that spelling of any bytes
 */
export function decodeBase64url(text) {
  if (typeof text !== 'string' || !BASE64URL.test(text) || text.length % 4 === 1) return null;
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  const bytes = base64ToBytes(padded);
  return encodeBase64url(bytes) === text ? bytes : null;
}
