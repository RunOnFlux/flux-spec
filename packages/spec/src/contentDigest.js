/**
 * The `Content-Digest` field (RFC 9530) as a session-grant request carries it:
 * one member, `sha-256`, over the request's content. A request with no body
 * carries the digest of the empty content.
 */

import { sha256 } from '@noble/hashes/sha2.js';
import { parseDictionary, serializeDictionary } from './structuredFields.js';

/**
 * The field value for a content's SHA-256.
 *
 * @param {Uint8Array} hash - the 32-byte SHA-256 of the content, for a caller that hashed it incrementally
 * @returns {string}
 */
export function contentDigestFromHash(hash) {
  if (!(hash instanceof Uint8Array) || hash.length !== 32) throw new TypeError('contentDigestFromHash: a SHA-256 is 32 bytes');
  return serializeDictionary(new Map([['sha-256', { value: hash, params: new Map() }]]));
}

/**
 * The field value for a content held whole.
 *
 * @param {Uint8Array} content
 * @returns {string}
 */
export function contentDigest(content) {
  if (!(content instanceof Uint8Array)) throw new TypeError('contentDigest: content must be a Uint8Array');
  return contentDigestFromHash(sha256(content));
}

/** The value for a request with no body. */
export const EMPTY_CONTENT_DIGEST = contentDigest(new Uint8Array(0));

/**
 * The SHA-256 a field value carries.
 *
 * Accepts only the one spelling `contentDigestFromHash` writes, so a signed
 * digest has one text.
 *
 * @param {unknown} fieldValue
 * @returns {Uint8Array|null} the 32-byte hash, or null when the value is not exactly one sha-256 member
 */
export function parseContentDigest(fieldValue) {
  const dictionary = parseDictionary(fieldValue);
  if (dictionary === null || dictionary.size !== 1) return null;
  const member = dictionary.get('sha-256');
  if (!member || !(member.value instanceof Uint8Array) || member.value.length !== 32 || member.params.size !== 0) return null;
  return contentDigestFromHash(member.value) === fieldValue ? member.value : null;
}
