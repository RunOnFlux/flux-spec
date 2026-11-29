// Isomorphic byte helpers: identical results in Node (16+) and browsers, so
// @runonflux/flux-spec carries no Node-only `Buffer` dependency. UTF-8
// encoding and concatenation reuse @noble/hashes (already a dependency and the
// package's canonical string->bytes primitive); base64 uses the global
// btoa/atob present in both runtimes.
import { utf8ToBytes, concatBytes } from '@noble/hashes/utils.js';

export { utf8ToBytes, concatBytes };

/**
 * UTF-8 byte length of a string — equivalent to Buffer.byteLength(s, 'utf8').
 * @param {string} s
 * @returns {number}
 */
export function utf8ByteLength(s) {
  return utf8ToBytes(s).length;
}

/**
 * Base64-encode raw bytes.
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/**
 * Decode base64 into raw bytes.
 * @param {string} b64
 * @returns {Uint8Array}
 */
export function base64ToBytes(b64) {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}
