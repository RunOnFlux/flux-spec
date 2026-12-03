import { ed25519 } from '@noble/curves/ed25519.js';
import { p256 } from '@noble/curves/nist.js';
import {
  EMPTY_CONTENT_DIGEST, URL_TARGET_PARAM, contentDigest, encodeSessionKey, jwkThumbprint, canonicalJwk,
  requestSignatureBase, requestSignatureFields, signedUrl, buildAuthorization,
} from '@runonflux/flux-spec';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { signBtcMessage, signEthMessage } from './messageSigning.js';

/**
 * The keyed side of session grants: signing a line with a wallet key, and
 * signing a request with a session key K.
 *
 * A session key is a signer: `{ alg, key, keyid, sign(bytes) }`, where `key`
 * is the base64url canonical JWK the request carries, `keyid` its thumbprint,
 * and `sign` answers K's 64-byte signature over the bytes. A browser builds
 * one over a non-extractable WebCrypto key; `rawSessionSigner` builds one over
 * key bytes held in memory.
 */

/** @typedef {import('./types.js').SessionSigner} SessionSigner */
/** @typedef {import('./types.js').Wallet} Wallet */
/** @typedef {import('./types.js').GrantCredential} GrantCredential */
/** @typedef {import('./types.js').SessionRequestHeaders} SessionRequestHeaders */
/** @typedef {import('@runonflux/flux-spec').AuthorizationParams} AuthorizationParams */

// P-256 group order: a low-S signature has s <= n/2.
const P256_N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

/**
 * A P-256 signature in its low-S form: s replaced with n − s when high. Every
 * ECDSA signature has both forms; a node accepts only the low one, and
 * WebCrypto may return either.
 *
 * @param {Uint8Array} signature - 64 bytes, r ‖ s
 * @returns {Uint8Array}
 */
export function lowSP256Signature(signature) {
  if (!(signature instanceof Uint8Array) || signature.length !== 64) throw new TypeError('a P-256 signature is 64 bytes');
  let s = 0n;
  for (const b of signature.subarray(32)) s = (s << 8n) | BigInt(b);
  if (s <= P256_N >> 1n) return signature;
  let low = P256_N - s;
  const out = Uint8Array.from(signature);
  for (let i = 63; i >= 32; i -= 1) {
    out[i] = Number(low & 0xffn);
    low >>= 8n;
  }
  return out;
}

/**
 * A session signer over key bytes held in memory.
 *
 * @param {'Ed25519'|'P-256'} crv
 * @param {Uint8Array} secretKey - 32 bytes
 * @returns {SessionSigner}
 */
export function rawSessionSigner(crv, secretKey) {
  if (crv === 'Ed25519') {
    const x = ed25519.getPublicKey(secretKey);
    return {
      alg: 'ed25519',
      key: encodeSessionKey({ crv, x }),
      keyid: jwkThumbprint(canonicalJwk({ crv, x })),
      publicKey: x,
      sign: async (bytes) => ed25519.sign(bytes, secretKey),
    };
  }
  if (crv === 'P-256') {
    const point = p256.getPublicKey(secretKey, false);
    const coords = { crv, x: point.slice(1, 33), y: point.slice(33) };
    return {
      alg: 'ecdsa-p256-sha256',
      key: encodeSessionKey(coords),
      keyid: jwkThumbprint(canonicalJwk(coords)),
      publicKey: point,
      sign: async (bytes) => lowSP256Signature(p256.sign(bytes, secretKey, { prehash: true, lowS: true })),
    };
  }
  throw new TypeError(`a session key is Ed25519 or P-256, not ${crv}`);
}

/**
 * Sign a line with a wallet key: a Bitcoin message signature for a Flux ID's
 * key, `personal_sign` for an Ethereum key.
 *
 * @param {string} line
 * @param {Wallet} wallet
 * @returns {string}
 */
export function signLine(line, wallet) {
  if (wallet.kind === 'btc') return signBtcMessage(line, wallet.privateKey, { compressed: wallet.compressed ?? true });
  if (wallet.kind === 'eth') return signEthMessage(line, wallet.privateKey);
  throw new TypeError(`a wallet is btc or eth, not ${/** @type {{kind?: unknown}} */ (wallet).kind}`);
}

/**
 * Sign a request with a session key, header form: the `flux-target`,
 * `content-digest`, `signature-input`, `signature` and `authorization`
 * headers.
 *
 * @param {{method: string, target: string, body?: Uint8Array, contentDigest?: string, fluxTarget: string}} request -
 *   `contentDigest` for a body hashed incrementally; neither for no body
 * @param {{signer: SessionSigner, created: number, nonce: string, credential: Omit<AuthorizationParams, 'key'>}} signing -
 *   `credential` holds the Authorization parameters other than the key: grant, sig, and any
 *   delegation or approval
 * @returns {Promise<SessionRequestHeaders>}
 */
export async function signSessionRequest(request, { signer, created, nonce, credential }) {
  const digest = request.contentDigest ?? (request.body ? contentDigest(request.body) : EMPTY_CONTENT_DIGEST);
  const headers = { 'flux-target': request.fluxTarget, 'content-digest': digest };
  const params = { created, nonce, keyid: signer.keyid, alg: signer.alg };
  const base = requestSignatureBase({ method: request.method, target: request.target, headers }, params);
  const signature = await signer.sign(utf8ToBytes(base));
  const fields = requestSignatureFields(params, signature);
  return {
    ...headers,
    'signature-input': fields.signatureInput,
    signature: fields.signature,
    authorization: buildAuthorization({ ...credential, key: signer.key }),
  };
}

/**
 * Sign a download URL with a session key: the request target with
 * `flux-target` and the five credential parameters added.
 *
 * @param {{method?: string, target: string, fluxTarget: string}} request - `target` is the path and query
 * @param {{signer: SessionSigner, created: number, nonce: string, credential: GrantCredential}} signing
 * @returns {Promise<string>} the signed request target
 */
export async function signSessionUrl(request, { signer, created, nonce, credential }) {
  const named = `${request.target}${request.target.includes('?') ? '&' : '?'}${URL_TARGET_PARAM}=${encodeURIComponent(request.fluxTarget)}`;
  const params = { created, nonce, keyid: signer.keyid, alg: signer.alg };
  const base = requestSignatureBase({ method: request.method ?? 'GET', target: named }, params, 'url');
  const fields = requestSignatureFields(params, await signer.sign(utf8ToBytes(base)), 'url');
  return signedUrl(named, { grant: credential.grant, sig: credential.sig, key: signer.key, ...fields });
}
