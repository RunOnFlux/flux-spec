/**
 * Canonical-form rules for secp256k1 message signatures.
 *
 * A signature is verified against a message, but the network identifies a
 * message by a hash taken over the payload AND the signature bytes
 * (`computeMessageHashV2`). So any signature that can be re-encoded into
 * different bytes while still verifying yields a second message that every
 * node accepts as validly signed and treats as distinct — the owner's real
 * signature under a new identity, mintable by anyone who observed the first.
 * Deduplication cannot collapse them, because their hashes differ.
 *
 * There are three such re-encodings, and all three are closed here. Two are
 * properties of secp256k1:
 *
 *   - **High S.** For any valid `(r, s)`, `(r, n - s)` is equally valid for the
 *     same key and message, with the recovery parity flipped. Bitcoin has
 *     required the low-S form since BIP 62/146 for exactly this reason.
 *   - **Redundant header bytes.** The leading byte of a Bitcoin message
 *     signature encodes the address type as well as the recovery id, and the
 *     `v` byte of an Ethereum signature has both a `0/1` and a `27/28`
 *     spelling. Accepting more than one spelling per recovery id leaves the
 *     rest of the byte string free to vary.
 *
 * The third is not about the bytes at all:
 *
 *   - **Textual re-spelling.** The legacy identity hash is taken over the
 *     signature as TEXT, while every check reads it as BYTES, and both
 *     decoders are lenient. `Buffer.from(s, 'base64')` skips characters
 *     outside the alphabet, tolerates absent or surplus padding, accepts the
 *     base64url alphabet, and stops once it has 65 bytes — so a leading space,
 *     a dropped `=`, or the whole signature written twice all decode to the
 *     same key-recovering bytes and hash to different messages. The set is not
 *     enumerable, so the rule is stated as an identity rather than a
 *     blacklist: the text must be exactly what re-encoding its own bytes
 *     produces. `canonicalSignatureText` is that spelling, the one clients
 *     emit.
 *
 * These rules belong to the INGRESS door, not to verification. A signature
 * is checked against them when a live message arrives — the owner's own
 * submission, or a broadcast the node is being asked to relay — because that
 * is where a second identity would be minted. A message the chain has already
 * accepted is replayed, not admitted: a node that refuses one cannot follow
 * the chain, and refusing it changes nothing an attacker can reach, since a
 * re-encoded copy submitted today arrives at the ingress door and is refused
 * there.
 *
 * Messages on chain carry spellings these rules refuse — a bare `0/1`
 * Ethereum `v`, and base64 text that is not its bytes' re-encoding — so the
 * rules apply at ingress only: at verification they would make those messages
 * unsyncable. They replay untouched and are refused only as live traffic.
 *
 * A v9 (v2-format) message does not depend on any of this for its identity:
 * `computeMessageHashV2` hashes the signature's BYTES, so re-spelling cannot
 * mint a second message there however the text is written. The rule is
 * applied to v2 at ingress so that one message has one stored spelling. The
 * legacy format's identity is `sha256(payload + signature-text)`, fixed by
 * every message already on chain, so for v1 this rule is the whole of the
 * defence.
 *
 * This is a consensus rule, and a consensus rule written down twice is one
 * that will eventually disagree with itself. FluxOS enforces it too — it
 * recovers Bitcoin signers through `bitcoinjs-message` and Ethereum ones
 * through this package's `verifyEthMessage` — and reaches these functions
 * through the CJS bridge, so both sides run identical code.
 */

import { present } from '@runonflux/flux-spec/internal';

// consensus: secp256k1-n
/** Order of the secp256k1 curve. */
export const SECP256K1_N = BigInt('0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141');

// consensus: secp256k1-half-n
/** Signatures with S above this are the malleable twin of a low-S signature. */
export const SECP256K1_HALF_N = SECP256K1_N / 2n;

/**
 * @param {Uint8Array} bytes
 * @returns {bigint}
 */
function toBigInt(bytes) {
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) | BigInt(byte);
  return value;
}

/**
 * Throw unless `r` and `s` are 32 bytes each and inside the curve order.
 *
 * Validity, not canonical form: a scalar out of range does not name a point,
 * so no key can be recovered from it. Both doors apply this. The canonical
 * rules that only the ingress door applies are the ones above it.
 *
 * @param {Uint8Array} rBytes - 32-byte R
 * @param {Uint8Array} sBytes - 32-byte S
 * @throws {Error}
 */
export function assertScalarsInRange(rBytes, sBytes) {
  if (rBytes.length !== 32 || sBytes.length !== 32) {
    throw new Error('Non-canonical signature: R and S must be 32 bytes each');
  }
  const r = toBigInt(rBytes);
  const s = toBigInt(sBytes);
  if (r <= 0n || r >= SECP256K1_N) {
    throw new Error('Non-canonical signature: R out of range');
  }
  if (s <= 0n || s >= SECP256K1_N) {
    throw new Error('Non-canonical signature: S out of range');
  }
}

/**
 * Throw unless `(r, s)` is the canonical low-S form with both scalars inside
 * the curve order.
 *
 * @param {Uint8Array} rBytes - 32-byte R
 * @param {Uint8Array} sBytes - 32-byte S
 * @throws {Error}
 */
export function assertCanonicalRS(rBytes, sBytes) {
  assertScalarsInRange(rBytes, sBytes);
  if (toBigInt(sBytes) > SECP256K1_HALF_N) {
    throw new Error('Non-canonical signature: high S value');
  }
}

/**
 * Decode the leading byte of a Bitcoin message signature as a P2PKH header.
 *
 * 27-30 are uncompressed P2PKH and 31-34 compressed. 35-42 assert a
 * P2SH-P2WPKH or P2WPKH address — a different address type from the P2PKH one
 * a `1...` address names — and are rejected rather than reinterpreted: masking
 * the type bits away would make a segwit header decode identically to its P2PKH
 * counterpart, so one `(r, s)` would verify under two different leading bytes.
 *
 * @param {number} headerByte
 * @returns {{ recovery: number, compressed: boolean }}
 * @throws {Error}
 */
export function decodeP2pkhHeader(headerByte) {
  if (!Number.isInteger(headerByte) || headerByte < 27 || headerByte > 34) {
    throw new Error(`Non-canonical signature: header byte ${headerByte} is not a P2PKH header (27-34)`);
  }
  const flag = headerByte - 27;
  return { recovery: flag & 3, compressed: flag >= 4 };
}

/**
 * Decode the `v` byte of an Ethereum message signature.
 *
 * Only 27/28 are accepted — what `personal_sign` produces. Also accepting the
 * bare `0/1` form would give every signature two encodings.
 *
 * @param {number} vByte
 * @returns {number} recovery id, 0 or 1
 * @throws {Error}
 */
export function decodeEthV(vByte) {
  if (vByte !== 27 && vByte !== 28) {
    throw new Error(`Non-canonical signature: v byte ${vByte} must be 27 or 28`);
  }
  return vByte - 27;
}

/**
 * Read the recovery id out of an Ethereum `v` byte in either spelling.
 *
 * For the replay door only. Messages on chain carry the bare `0/1` form, so a
 * node that cannot read it cannot follow the chain; see this module's header.
 *
 * @param {number} vByte
 * @returns {number} recovery id, 0 or 1
 * @throws {Error}
 */
export function ethRecoveryId(vByte) {
  if (vByte === 27 || vByte === 28) return vByte - 27;
  if (vByte === 0 || vByte === 1) return vByte;
  throw new Error(`Unreadable signature: v byte ${vByte} is not a recovery id`);
}

/**
 * Whether a signature is in canonical form, for callers that verify through
 * another library and only need the gate. Accepts the wire encodings: base64
 * 65-byte (Bitcoin), or hex 65-byte with or without an `0x` prefix (Ethereum).
 *
 * @param {string} signature
 * @param {'btc'|'eth'} kind
 * @returns {boolean}
 */
export function isCanonicalSignature(signature, kind) {
  try {
    if (typeof signature !== 'string' || signature.length === 0) return false;
    if (kind === 'eth') {
      const hex = signature.startsWith('0x') ? signature.slice(2) : signature;
      if (!/^[0-9a-fA-F]{130}$/.test(hex)) return false;
      // 130 hex digits, checked above: 65 pairs.
      const pairs = /** @type {RegExpMatchArray} */ (hex.match(/../g));
      const bytes = Uint8Array.from(pairs.map((b) => parseInt(b, 16)));
      decodeEthV(present(bytes[64], 'the recovery byte of a 65-byte eth signature'));
      assertCanonicalRS(bytes.subarray(0, 32), bytes.subarray(32, 64));
      assertCanonicalText(signature, bytes, 'eth');
      return true;
    }
    const bytes = Uint8Array.from(Buffer.from(signature, 'base64'));
    if (bytes.length !== 65) return false;
    decodeP2pkhHeader(present(bytes[0], 'the header byte of a 65-byte signature'));
    assertCanonicalRS(bytes.subarray(1, 33), bytes.subarray(33, 65));
    assertCanonicalText(signature, bytes, 'btc');
    return true;
  } catch {
    return false;
  }
}

/**
 * The one spelling a 65-byte signature is written as: `0x` and lowercase hex
 * for Ethereum, standard padded base64 for Bitcoin. Both are what every client
 * on the chain already emits.
 *
 * @param {Uint8Array} bytes - the 65 signature bytes
 * @param {'btc'|'eth'} kind
 * @returns {string}
 */
export function canonicalSignatureText(bytes, kind) {
  const buf = Buffer.from(bytes);
  return kind === 'eth' ? `0x${buf.toString('hex')}` : buf.toString('base64');
}

/**
 * Throw unless the signature is written as its own bytes re-encode.
 *
 * Stated as a round trip rather than as a list of rejected spellings, because
 * the spellings are not enumerable: any run of characters the decoder ignores
 * produces another one. Comparing against the re-encoding rejects every
 * variant including the ones nobody has thought of.
 *
 * @param {string} signature - the signature exactly as it arrived
 * @param {Uint8Array} bytes - what it decoded to
 * @param {'btc'|'eth'} kind
 * @throws {Error}
 */
export function assertCanonicalText(signature, bytes, kind) {
  const canonical = canonicalSignatureText(bytes, kind);
  if (signature !== canonical) {
    throw new Error(
      'Signature is correctly signed but not canonically encoded: expected '
      + `'${canonical}', got '${signature}'. The bytes are identical; only the `
      + 'spelling differs. Re-encode and resubmit.',
    );
  }
}

/**
 * The 65 signature bytes, whichever of the two encodings the text uses.
 *
 * Used to identify a v2-format message, where the hash covers these bytes
 * rather than the text that carried them. The two encodings cannot be
 * confused: 65 bytes is 88 characters of base64 and 130 of hex, so the shape
 * decides, and anything that is neither throws rather than being coerced into
 * a hash over the wrong input.
 *
 * @param {string} signature
 * @returns {Buffer} the 65 bytes
 * @throws {Error} when the text is not a 65-byte signature in either encoding
 */
export function signatureBytes(signature) {
  if (typeof signature !== 'string' || signature.length === 0) {
    throw new Error('signatureBytes: expected a non-empty signature string');
  }
  const hex = signature.startsWith('0x') ? signature.slice(2) : signature;
  if (/^[0-9a-fA-F]{130}$/.test(hex)) return Buffer.from(hex, 'hex');
  const buf = Buffer.from(signature, 'base64');
  if (buf.length === 65) return buf;
  throw new Error(
    `signatureBytes: not a 65-byte signature in either encoding (got ${buf.length} bytes from base64)`,
  );
}

