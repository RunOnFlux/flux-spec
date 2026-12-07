import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { ripemd160 } from '@noble/hashes/legacy.js';
import { concatBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import {
  assertPairedSurrogates, base58CheckDecode, base58CheckEncode, btcMagicHash,
} from '@runonflux/flux-spec';
import { present } from '@runonflux/flux-spec/internal';

/**
 * Signing a message as an app owner or a node does: a Bitcoin-format message
 * signature over `@runonflux/flux-spec`'s digest (`btcMagicHash`), the form every
 * node checks an owner's signature in.
 *
 * Deterministic (RFC 6979) and low-S, so one key signs one message one way, and
 * the signature is the canonical encoding a node accepts.
 */

/** @import { WifPrivateKey } from './types.js' */

/** The WIF version byte of a mainnet private key, the one Flux owner keys use. */
const WIF_VERSION = 0x80;

/**
 * The private key a WIF carries, and whether its address is of the compressed
 * public key.
 *
 * @param {string} wif
 * @returns {WifPrivateKey}
 * @throws {Error} when the string is not a mainnet WIF private key
 */
export function privateKeyFromWif(wif) {
  if (typeof wif !== 'string') throw new TypeError('privateKeyFromWif: wif must be a string');
  const bytes = base58CheckDecode(wif);
  if (bytes === null) throw new Error('Not a WIF private key: not base58check');
  const compressed = bytes.length === 34 && bytes[33] === 0x01;
  if (bytes[0] !== WIF_VERSION || !(bytes.length === 33 || compressed)) {
    throw new Error('Not a WIF private key: expected a mainnet key of 32 bytes');
  }
  return { privateKey: bytes.slice(1, 33), compressed };
}

/**
 * Sign a message in the Bitcoin signed-message format.
 *
 * The 65 bytes are the header (27 + the recovery id, + 4 when the signer's
 * address is of the compressed public key) and then r ‖ s.
 *
 * @param {string} message - the text signed, as every node hashes it
 * @param {Uint8Array} privateKey - 32 bytes
 * @param {{compressed?: boolean|undefined}} [options] - whether the signer's address is of
 *   the compressed public key; true for a key whose WIF says so
 * @returns {string} base64
 * @throws {Error} on a text with an unpaired surrogate, or a key that is not a
 *   valid secp256k1 private key
 */
export function signBtcMessage(message, privateKey, { compressed = true } = {}) {
  if (!(privateKey instanceof Uint8Array) || privateKey.length !== 32) {
    throw new TypeError('signBtcMessage: privateKey must be 32 bytes');
  }
  const recovered = secp256k1.sign(btcMagicHash(message), privateKey, {
    prehash: false,
    lowS: true,
    format: 'recovered',
  });
  const signature = new Uint8Array(65);
  signature[0] = 27 + present(recovered[0], 'the recovery byte of a recovered signature') + (compressed ? 4 : 0);
  signature.set(recovered.subarray(1), 1);
  let binary = '';
  for (const byte of signature) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/**
 * Sign a message as an Ethereum wallet does with `personal_sign` (EIP-191):
 * Keccak-256 of "\x19Ethereum Signed Message:\n" + the UTF-8 length + the
 * UTF-8 message.
 *
 * Deterministic (RFC 6979) and low-S, with `v` written 27 or 28: the encoding a
 * node accepts.
 *
 * @param {string} message
 * @param {Uint8Array} privateKey - 32 bytes
 * @returns {string} 0x-prefixed hex, r ‖ s ‖ v
 */
export function signEthMessage(message, privateKey) {
  if (!(privateKey instanceof Uint8Array) || privateKey.length !== 32) {
    throw new TypeError('signEthMessage: privateKey must be 32 bytes');
  }
  assertPairedSurrogates(message);
  const bytes = utf8ToBytes(message);
  const digest = keccak_256(concatBytes(utf8ToBytes(`\x19Ethereum Signed Message:\n${bytes.length}`), bytes));
  const recovered = secp256k1.sign(digest, privateKey, { prehash: false, lowS: true, format: 'recovered' });
  const out = new Uint8Array(65);
  out.set(recovered.subarray(1), 0);
  out[64] = 27 + present(recovered[0], 'the recovery byte of a recovered signature');
  return `0x${Array.from(out, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * The Ethereum address of a private key, lowercase.
 *
 * @param {Uint8Array} privateKey
 * @returns {string}
 */
export function ethAddressOf(privateKey) {
  const point = secp256k1.getPublicKey(privateKey, false);
  const hash = keccak_256(point.subarray(1)).subarray(-20);
  return `0x${Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * The P2PKH address (a Flux ID) of a private key.
 *
 * @param {Uint8Array} privateKey
 * @param {{compressed?: boolean|undefined}} [options]
 * @returns {string}
 */
export function p2pkhAddressOf(privateKey, { compressed = true } = {}) {
  const hash = ripemd160(sha256(secp256k1.getPublicKey(privateKey, compressed)));
  return base58CheckEncode(concatBytes(Uint8Array.of(0x00), hash));
}
