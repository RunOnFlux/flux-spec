// RFC 4648 section 6 base32, lower case, without padding: letters a-z and
// digits 2-7, so an encoded value is case-insensitive and fits where DNS labels
// and file names do.
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

/**
 * Encode bytes to lower-case RFC 4648 base32 with no padding.
 *
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function base32Encode(bytes) {
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ALPHABET[(buffer >>> bits) & 31];
    }
    buffer &= (1 << bits) - 1;
  }
  if (bits > 0) out += ALPHABET[(buffer << (5 - bits)) & 31];
  return out;
}
