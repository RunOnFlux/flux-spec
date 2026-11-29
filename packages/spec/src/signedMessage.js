import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes, utf8ToBytes } from '@noble/hashes/utils.js';

/**
 * The digest a Bitcoin-format message signature signs: the text an owner or a
 * node signs, hashed as every node hashes it to check that signature.
 */

/**
 * Refuse a text that has more than one UTF-8 byte string.
 *
 * A signed message is hashed as UTF-8 bytes, so the text must have exactly one
 * byte string. Unpaired surrogates are the one place that mapping is not
 * injective: a lone high surrogate, a lone low surrogate and U+FFFD all encode
 * to `ef bf bd`, which would let two different texts share a digest and put one
 * owner's signature over a message they did not sign. Every signed text this
 * library builds passes through JSON encoding or canonical JSON, which escape
 * a lone surrogate to six ASCII characters, so the door is reached only by a
 * caller that signs or verifies a string it did not build.
 *
 * Refused for every address type, on every door. A message the chain already
 * carries is unaffected: no permanent message contains one, so this rule needs
 * no replay exemption.
 *
 * @param {string} message
 * @throws {Error} naming the index of the first unpaired surrogate
 */
export function assertPairedSurrogates(message) {
  for (let i = 0; i < message.length; i += 1) {
    const code = message.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = message.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        throw new Error(`unpaired high surrogate at index ${i}`);
      }
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      throw new Error(`unpaired low surrogate at index ${i}`);
    }
  }
}

/**
 * Bitcoin compact-size encoding — the length prefix inside the signed-message
 * digest. All four forms: < 0xFD is one byte, then 0xFD + uint16, 0xFE + uint32,
 * 0xFF + uint64, each little-endian.
 *
 * Complete rather than sized to the messages seen so far: a prefix that stops at
 * a form puts an undeclared wall on the size of a message whose signature can be
 * checked, and the legacy wire cap is already past the uint16 form.
 *
 * @param {number} n - a byte length
 * @returns {Uint8Array}
 */
function compactSize(n) {
  if (n < 0xfd) return Uint8Array.of(n);
  const width = n <= 0xffff ? 2 : n <= 0xffffffff ? 4 : 8;
  const out = new Uint8Array(1 + width);
  out[0] = width === 2 ? 0xfd : width === 4 ? 0xfe : 0xff;
  let rest = BigInt(n);
  for (let i = 1; i <= width; i += 1) {
    out[i] = Number(rest & 0xffn);
    rest >>= 8n;
  }
  return out;
}

// consensus: btc-message-prefix
const BTC_MESSAGE_PREFIX = utf8ToBytes('\x18Bitcoin Signed Message:\n');

/**
 * The Bitcoin message magic hash: double SHA-256 of the prefix, the message's
 * UTF-8 length as a compact size, and the message.
 *
 * @param {string} message
 * @returns {Uint8Array} 32 bytes
 * @throws {Error} on an unpaired surrogate (assertPairedSurrogates)
 */
export function btcMagicHash(message) {
  assertPairedSurrogates(message);
  const bytes = utf8ToBytes(message);
  return sha256(sha256(concatBytes(BTC_MESSAGE_PREFIX, compactSize(bytes.length), bytes)));
}
