import { canonicalJwk, jwkThumbprint, encodeSessionKey, decodeBase64url } from '@runonflux/flux-spec';
import { lowSP256Signature } from './sessionGrantSigning.js';

/**
 * A public key coordinate as WebCrypto exports it: base64url, always present.
 * @param {string|undefined} value
 * @param {string} name
 * @returns {Uint8Array}
 */
function coordinate(value, name) {
  const bytes = value === undefined ? null : decodeBase64url(value);
  if (bytes === null) throw new Error(`webCryptoSessionSigner: the exported key's ${name} is not base64url`);
  return bytes;
}

/**
 * A session key K held by WebCrypto.
 *
 * K is generated non-extractable: code can sign with it but never read its
 * private bytes, so a script running in the page while it is open can use K but
 * cannot carry it away. A key pair is a structured-cloneable value, so a website
 * keeps it in IndexedDB and rebuilds the signer from it with
 * `webCryptoSessionSigner`.
 */

/** @import { SessionSigner } from './types.js' */

/** @type {{name: 'Ed25519'}} */
const ED25519 = { name: 'Ed25519' };
const P256 = { name: 'ECDSA', namedCurve: 'P-256' };
const P256_SIGN = { name: 'ECDSA', hash: 'SHA-256' };

/**
 * @param {SubtleCrypto} [subtle]
 * @returns {SubtleCrypto}
 */
function subtleOf(subtle) {
  const s = subtle ?? globalThis.crypto?.subtle;
  if (!s) throw new Error('WebCrypto is not available');
  return s;
}

/**
 * Generate K: Ed25519, or P-256 where WebCrypto refuses Ed25519.
 *
 * @param {{subtle?: SubtleCrypto|undefined}} [options] - the WebCrypto to use; the global one by default
 * @returns {Promise<CryptoKeyPair>} non-extractable private key
 */
export async function generateSessionKey({ subtle } = {}) {
  const s = subtleOf(subtle);
  try {
    return await s.generateKey(ED25519, false, ['sign', 'verify']);
  } catch {
    return s.generateKey(P256, false, ['sign', 'verify']);
  }
}

/**
 * The signer for a WebCrypto key pair: `{ alg, key, keyid, publicKey, sign }`,
 * as `signSessionRequest` takes it. A P-256 signature is returned in its low-S
 * form.
 *
 * @param {CryptoKeyPair} keyPair
 * @param {{subtle?: SubtleCrypto|undefined}} [options] - as generateSessionKey takes it
 * @returns {Promise<SessionSigner>}
 */
export async function webCryptoSessionSigner(keyPair, { subtle } = {}) {
  const s = subtleOf(subtle);
  // WebCrypto exports a public key's coordinates, in their one canonical base64url spelling.
  const jwk = await s.exportKey('jwk', keyPair.publicKey);
  if (jwk.kty === 'OKP' && jwk.crv === 'Ed25519') {
    const x = coordinate(jwk.x, 'x');
    return {
      alg: 'ed25519',
      key: encodeSessionKey({ crv: 'Ed25519', x }),
      keyid: jwkThumbprint(canonicalJwk({ crv: 'Ed25519', x })),
      publicKey: x,
      sign: async (bytes) => new Uint8Array(await s.sign(ED25519, keyPair.privateKey, bytes)),
    };
  }
  if (jwk.kty === 'EC' && jwk.crv === 'P-256') {
    const coords = {
      crv: 'P-256',
      x: coordinate(jwk.x, 'x'),
      y: coordinate(jwk.y, 'y'),
    };
    const publicKey = new Uint8Array(65);
    publicKey[0] = 4;
    publicKey.set(coords.x, 1);
    publicKey.set(coords.y, 33);
    return {
      alg: 'ecdsa-p256-sha256',
      key: encodeSessionKey(coords),
      keyid: jwkThumbprint(canonicalJwk(coords)),
      publicKey,
      sign: async (bytes) => lowSP256Signature(new Uint8Array(await s.sign(P256_SIGN, keyPair.privateKey, bytes))),
    };
  }
  throw new TypeError(`a session key is Ed25519 or P-256, not ${jwk.kty} ${jwk.crv}`);
}
