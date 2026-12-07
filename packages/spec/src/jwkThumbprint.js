/**
 * A session key's public JWK and its RFC 7638 thumbprint.
 *
 * A session key is Ed25519 (`{"crv":"Ed25519","kty":"OKP","x":…}`, RFC 8037)
 * or P-256 (`{"crv":"P-256","kty":"EC","x":…,"y":…}`, RFC 7518). The key
 * travels as its canonical JWK — exactly the required members, in
 * lexicographic order, with no whitespace (RFC 7638 §3.2) — encoded as
 * base64url. Its thumbprint is the base64url SHA-256 of those same bytes, so
 * one key has one encoding and one name.
 */

import { sha256 } from '@noble/hashes/sha2.js';
import { p256 } from '@noble/curves/nist.js';
import { utf8ToBytes } from './bytes.js';
import { decodeBase64url, encodeBase64url } from './base64.js';
import { present } from './present.js';

/** The key types a session key may be, by JWK `crv`. */
export const SESSION_KEY_CURVES = Object.freeze(['Ed25519', 'P-256']);

/** The RFC 9421 algorithm a signature by a key of each curve names. */
export const SESSION_KEY_ALG = Object.freeze({ Ed25519: 'ed25519', 'P-256': 'ecdsa-p256-sha256' });

/**
 * The canonical JWK text of a public key (RFC 7638 §3.2).
 *
 * @param {{crv: string, x: Uint8Array, y?: Uint8Array|undefined}} key - raw coordinates
 * @returns {string}
 * @throws {TypeError} when the key is not an Ed25519 or P-256 public key
 */
export function canonicalJwk({ crv, x, y }) {
  if (crv === 'Ed25519') {
    if (!(x instanceof Uint8Array) || x.length !== 32 || y !== undefined) throw new TypeError('an Ed25519 key is x alone, 32 bytes');
    return `{"crv":"Ed25519","kty":"OKP","x":"${encodeBase64url(x)}"}`;
  }
  if (crv === 'P-256') {
    if (!(x instanceof Uint8Array) || x.length !== 32 || !(y instanceof Uint8Array) || y.length !== 32) {
      throw new TypeError('a P-256 key is x and y, 32 bytes each');
    }
    return `{"crv":"P-256","kty":"EC","x":"${encodeBase64url(x)}","y":"${encodeBase64url(y)}"}`;
  }
  throw new TypeError(`a session key is Ed25519 or P-256, not ${crv}`);
}

/**
 * The RFC 7638 thumbprint of a canonical JWK text: base64url SHA-256.
 *
 * @param {string} jwkText - from `canonicalJwk`
 * @returns {string} 43 characters
 */
export function jwkThumbprint(jwkText) {
  return encodeBase64url(sha256(utf8ToBytes(jwkText)));
}

const ED25519_JWK = /^\{"crv":"Ed25519","kty":"OKP","x":"([A-Za-z0-9_-]{43})"\}$/;
const P256_JWK = /^\{"crv":"P-256","kty":"EC","x":"([A-Za-z0-9_-]{43})","y":"([A-Za-z0-9_-]{43})"\}$/;

/**
 * Read a session key from the base64url text it travels as.
 *
 * Accepts only the canonical JWK, so a key has one encoding. A P-256 key must
 * be a point on the curve; an Ed25519 key's group rules are the verifier's
 * (`verifyEd25519`).
 *
 * @param {string} encoded - base64url of the canonical JWK text
 * @returns {{crv: string, publicKey: Uint8Array, jwk: string, thumbprint: string, alg: string}|null}
 *   `publicKey` is 32 bytes for Ed25519 and the 65-byte uncompressed point for
 *   P-256; null when the text is not a canonical session key
 */
export function parseSessionKey(encoded) {
  const bytes = decodeBase64url(encoded);
  if (bytes === null) return null;
  let jwk;
  try {
    jwk = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  let m = ED25519_JWK.exec(jwk);
  if (m) {
    const x = decodeBase64url(present(m[1], "the key's x coordinate"));
    if (x === null || x.length !== 32) return null;
    return { crv: 'Ed25519', publicKey: x, jwk, thumbprint: jwkThumbprint(jwk), alg: SESSION_KEY_ALG.Ed25519 };
  }
  m = P256_JWK.exec(jwk);
  if (m) {
    const x = decodeBase64url(present(m[1], "the key's x coordinate"));
    const y = decodeBase64url(present(m[2], "the key's y coordinate"));
    if (x === null || y === null || x.length !== 32 || y.length !== 32) return null;
    const publicKey = new Uint8Array(65);
    publicKey[0] = 4;
    publicKey.set(x, 1);
    publicKey.set(y, 33);
    try {
      p256.Point.fromBytes(publicKey).assertValidity();
    } catch {
      return null;
    }
    return { crv: 'P-256', publicKey, jwk, thumbprint: jwkThumbprint(jwk), alg: SESSION_KEY_ALG['P-256'] };
  }
  return null;
}

/**
 * The base64url text a session key travels as.
 *
 * @param {{crv: string, x: Uint8Array, y?: Uint8Array|undefined}} key
 * @returns {string}
 */
export function encodeSessionKey(key) {
  return encodeBase64url(utf8ToBytes(canonicalJwk(key)));
}
