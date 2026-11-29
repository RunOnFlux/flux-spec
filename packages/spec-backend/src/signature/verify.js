import crypto from 'node:crypto';
import { recoverPublicKeyAsync, Point } from '@noble/secp256k1';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { base58CheckEncode, btcMagicHash, assertPairedSurrogates } from '@runonflux/flux-spec';
import {
  assertCanonicalRS, assertScalarsInRange, decodeP2pkhHeader, decodeEthV, ethRecoveryId,
  assertCanonicalText,
} from './canonical.js';

/**
 * BTC + ETH message signature recovery and verification.
 *
 * Recovery answers which address signed a message; verification is recovery
 * compared with the address expected, so the two can never disagree.
 *
 * EC point recovery runs on an injectable curve (`nobleCurve` by default:
 * @noble/secp256k1, 5KB, 0-dep, audited, runs anywhere). @noble/hashes gives
 * Keccak-256 (Ethereum); SHA-256 and RIPEMD-160 use Node's built-in crypto
 * module (OpenSSL).
 *
 * All recovery is async — @noble/secp256k1 async API requires zero hash
 * configuration (uses Web Crypto internally).
 */

// ── Helpers ──────────────────────────────────────────────────────────

function sha256(data) {
  return crypto.createHash('sha256').update(data).digest();
}

function hash160(data) {
  return crypto.createHash('ripemd160').update(sha256(data)).digest();
}

// ── The curve ────────────────────────────────────────────────────────

/**
 * The elliptic-curve arithmetic recovery runs on.
 *
 * `recoverPublicKey(signature, recovery, digest, compressed)` answers the
 * secp256k1 public key that the 64-byte compact signature `r || s` with
 * recovery id `recovery` (0-3) over the 32-byte `digest` recovers to: 33 bytes
 * when `compressed`, 65 otherwise. It throws, or rejects, when the signature
 * recovers to no key. It may answer synchronously or with a promise.
 *
 * A host with a faster implementation (a native binding) passes its own, which
 * must answer exactly as this one does for every input.
 *
 * @typedef {{recoverPublicKey: (signature: Uint8Array, recovery: number,
 *   digest: Uint8Array, compressed: boolean) => (Uint8Array|Promise<Uint8Array>)}} RecoveryCurve
 */

/** @type {RecoveryCurve} */
export const nobleCurve = Object.freeze({
  async recoverPublicKey(signature, recovery, digest, compressed) {
    // @noble/secp256k1's recovered format: recovery byte first, then r || s.
    const recoverable = new Uint8Array(65);
    recoverable[0] = recovery;
    recoverable.set(signature, 1);
    const key = await recoverPublicKeyAsync(recoverable, digest, { prehash: false });
    return compressed ? key : Point.fromBytes(key).toBytes(false);
  },
});

// ── Bitcoin message recovery and verification ────────────────────────

/** The Bitcoin message magic hash, as `@runonflux/flux-spec` defines it. */
export { btcMagicHash };

/**
 * Decode a Bitcoin message signature (65 bytes: 1 flag + 32r + 32s).
 *
 * Rejects any encoding that is not the canonical one for its signature — a
 * non-P2PKH header byte, or a high-S twin. See `canonical.js`: a signature
 * with more than one verifying encoding gives one signed message more than one
 * network identity.
 */
function decodeBtcSignature(signatureBase64, allowLegacyEncoding) {
  const buf = Buffer.from(signatureBase64, 'base64');
  if (buf.length !== 65) throw new Error(`Invalid signature length: ${buf.length}`);

  // The header decode is not relaxed on the replay door: it names the address
  // TYPE, and reinterpreting a segwit header as its P2PKH counterpart is the
  // one thing `decodeP2pkhHeader` exists to refuse.
  const { recovery, compressed } = decodeP2pkhHeader(buf[0]);
  const r = buf.subarray(1, 33);
  const s = buf.subarray(33, 65);
  if (allowLegacyEncoding) {
    assertScalarsInRange(r, s);
  } else {
    assertCanonicalRS(r, s);
    // The spelling, not the bytes. Everything above reads `buf`, which is the
    // same for every spelling of this signature; the legacy identity hash
    // reads the text, which is not.
    assertCanonicalText(signatureBase64, buf, 'btc');
  }

  return { recovery, compressed, signature: buf.subarray(1) };
}

/**
 * Derive a P2PKH address (1...) from a public key.
 */
export function pubkeyToP2PKH(pubkeyBytes) {
  const h = hash160(pubkeyBytes);
  // Version byte 0x00 for mainnet P2PKH
  const versioned = Buffer.concat([Buffer.from([0x00]), h]);
  return base58CheckEncode(versioned);
}

/**
 * The P2PKH address that signed a Bitcoin signed message.
 *
 * The signature's header byte says whether the signing key is written
 * compressed, and the address is derived from the key in that form.
 *
 * @param {string} message - The message that was signed
 * @param {string} signatureBase64 - Base64-encoded 65-byte compact signature
 * @param {{allowLegacyEncoding?: boolean, curve?: RecoveryCurve}} [options] -
 *   `allowLegacyEncoding`: see `verifySignature`
 * @returns {Promise<string|null>} null when the signature recovers to no key
 */
export async function recoverBtcAddress(message, signatureBase64, options = {}) {
  const { allowLegacyEncoding = false, curve = nobleCurve } = options;
  try {
    const hash = btcMagicHash(message);
    const { recovery, compressed, signature } = decodeBtcSignature(signatureBase64, allowLegacyEncoding);
    const key = await curve.recoverPublicKey(signature.subarray(0, 64), recovery, hash, compressed);
    return pubkeyToP2PKH(key);
  } catch {
    return null;
  }
}

/**
 * Verify a Bitcoin signed message.
 *
 * @param {string} message - The message that was signed
 * @param {string} address - Expected BTC address (P2PKH, starts with 1)
 * @param {string} signatureBase64 - Base64-encoded 65-byte compact signature
 * @param {{allowLegacyEncoding?: boolean, curve?: RecoveryCurve}} [options] - see `verifySignature`
 * @returns {Promise<boolean>}
 */
export async function verifyBtcMessage(message, address, signatureBase64, options = {}) {
  const recovered = await recoverBtcAddress(message, signatureBase64, options);
  return recovered !== null && recovered === address;
}

// ── Ethereum message recovery and verification ───────────────────────

/**
 * Compute the Ethereum message hash.
 * Format: "\x19Ethereum Signed Message:\n" + byte length + message → keccak256
 *
 * The message is hashed as UTF-8, which is the byte string EIP-191 defines the
 * digest over and the one every wallet signs: ethers and viem agree digit for
 * digit with this function, on ASCII and beyond it. Any other text→bytes rule
 * is a private one that no signer implements, and a rule that maps two texts to
 * one digest hands an attacker the owner's signature over a spec the owner
 * never approved.
 *
 * Keccak-256 via @noble/hashes — Node's 'sha3-256' is FIPS SHA3-256
 * (different padding), not the Keccak-256 that Ethereum uses.
 */
function ethMessageHash(message) {
  assertPairedSurrogates(message);
  const messageBuffer = Buffer.from(message, 'utf8');
  const preamble = Buffer.from(`\x19Ethereum Signed Message:\n${messageBuffer.length}`, 'utf8');
  return keccak_256(Buffer.concat([preamble, messageBuffer]));
}

/**
 * The address that signed an Ethereum signed message, lower-case.
 *
 * @param {string} message - The message that was signed
 * @param {string} signatureHex - Hex-encoded 65-byte signature (with or without 0x prefix)
 * @param {{allowLegacyEncoding?: boolean, curve?: RecoveryCurve}} [options] -
 *   `allowLegacyEncoding`: see `verifySignature`
 * @returns {Promise<string|null>} null when the signature recovers to no key
 */
export async function recoverEthAddress(message, signatureHex, options = {}) {
  const { allowLegacyEncoding = false, curve = nobleCurve } = options;
  try {
    const sigHex = signatureHex.startsWith('0x') ? signatureHex.slice(2) : signatureHex;
    const sigBuf = Buffer.from(sigHex, 'hex');
    if (sigBuf.length !== 65) return null;

    // Only the 27/28 spelling, and only low-S. Accepting the bare 0/1 form as
    // well would give every signature a second encoding, and every re-encoding
    // is a second network identity for one signed message — see canonical.js.
    const r = sigBuf.subarray(0, 32);
    const s = sigBuf.subarray(32, 64);
    let v;
    if (allowLegacyEncoding) {
      v = ethRecoveryId(sigBuf[64]);
      assertScalarsInRange(r, s);
    } else {
      v = decodeEthV(sigBuf[64]);
      assertCanonicalRS(r, s);
      assertCanonicalText(signatureHex, sigBuf, 'eth');
    }

    const hash = ethMessageHash(message);

    // An Ethereum address is the last 20 bytes of the Keccak-256 of the
    // uncompressed key without its 04 prefix.
    const key = await curve.recoverPublicKey(sigBuf.subarray(0, 64), v, hash, false);
    const addrBytes = keccak_256(key.slice(1)).slice(-20);
    return '0x' + Buffer.from(addrBytes).toString('hex');
  } catch {
    return null;
  }
}

/**
 * Verify an Ethereum signed message.
 *
 * @param {string} message - The message that was signed
 * @param {string} address - Expected ETH address (0x...)
 * @param {string} signatureHex - Hex-encoded 65-byte signature (with or without 0x prefix)
 * @param {{allowLegacyEncoding?: boolean, curve?: RecoveryCurve}} [options] - see `verifySignature`
 * @returns {Promise<boolean>}
 */
export async function verifyEthMessage(message, address, signatureHex, options = {}) {
  if (typeof address !== 'string') return false;
  const recovered = await recoverEthAddress(message, signatureHex, options);
  return recovered !== null && recovered === address.toLowerCase();
}

// ── Combined recovery and verification ───────────────────────────────

/**
 * The address a signer identity signs as: an Ethereum address lower-case, a
 * public key as its P2PKH address, a P2PKH address as written.
 *
 * @param {string} identity
 * @returns {string|null} null when the identity names no key
 */
export function signerAddress(identity) {
  if (typeof identity !== 'string' || identity.length === 0) return null;
  if (identity.startsWith('0x')) return identity.toLowerCase();
  if (identity.length > 36) {
    if (!/^[0-9a-fA-F]+$/.test(identity)) return null;
    return pubkeyToP2PKH(Buffer.from(identity, 'hex'));
  }
  return identity;
}

/**
 * Every address a message signature recovers to: a Bitcoin signature's P2PKH
 * address, or an Ethereum signature's lower-case address. The two encodings
 * have different lengths, so a signature recovers under at most one.
 *
 * @param {string} message - The message that was signed
 * @param {string} signature - Base64 (BTC) or hex (ETH) signature
 * @param {{allowLegacyEncoding?: boolean, curve?: RecoveryCurve}} [options] - see `verifySignature`
 * @returns {Promise<string[]>}
 */
export async function recoverSigners(message, signature, options = {}) {
  if (!message || typeof signature !== 'string' || !signature) return [];
  const found = await Promise.all([
    recoverBtcAddress(message, signature, options),
    recoverEthAddress(message, signature, options),
  ]);
  return found.filter((address) => address !== null);
}

/**
 * A `verifyFn` for `authorizeAppEvent` and `verifySignature` on an event that
 * answers from addresses already recovered from the event's signed forms, so
 * authorizing does no curve arithmetic.
 *
 * An event is signed by a signer when one of its signed forms recovers to that
 * signer's address, so the recovered addresses of every form together answer
 * for all of them.
 *
 * @param {string[]} recovered - every address the event's signed forms recover to
 * @returns {(message: string, identity: string) => Promise<boolean>}
 */
export function verifierFromRecovered(recovered) {
  const addresses = new Set(recovered);
  return async (_message, identity) => {
    const address = signerAddress(identity);
    return address !== null && addresses.has(address);
  };
}

/**
 * Verify a message signature for either BTC or ETH addresses.
 * Drop-in replacement for FluxOS signatureVerifier.verifySignature().
 *
 * Canonical form is required by default, which is the ingress door's question.
 * `allowLegacyEncoding` opts into the replay door: the low-S rule and the
 * `27/28`-only spelling of `v` are not applied, so a message the chain already
 * carries still verifies. Scalar range and address-type decoding are checked
 * either way — those are validity, not encoding. Leniency has to be asked for
 * by name, so a caller that forgets gets the strict answer.
 *
 * @param {string} message - The message that was signed
 * @param {string} address - BTC (1.../3...) or ETH (0x...) address
 * @param {string} signature - Base64 (BTC) or hex (ETH) signature
 * @param {{allowLegacyEncoding?: boolean, curve?: RecoveryCurve}} [options] - replay door when true
 * @returns {Promise<boolean>}
 */
export async function verifySignature(message, address, signature, options = {}) {
  if (!message || !address || !signature) return false;

  if (address.startsWith('0x')) {
    return verifyEthMessage(message, address, signature, options);
  }

  // BTC — handle pubkey-as-address (length > 36)
  let btcAddress = address;
  if (address.length > 36) {
    btcAddress = pubkeyToP2PKH(Buffer.from(address, 'hex'));
  }

  return verifyBtcMessage(message, btcAddress, signature, options);
}
