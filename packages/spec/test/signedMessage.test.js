import { expect } from 'chai';
import crypto from 'node:crypto';
import { btcMagicHash, assertPairedSurrogates } from '../src/index.js';

// A second source of truth: the digest built with Node's own hashing and Buffer.
/** @param {string} message */
function nodeMagicHash(message) {
  const bytes = Buffer.from(message, 'utf8');
  const n = bytes.length;
  let size;
  if (n < 0xfd) size = Buffer.from([n]);
  else if (n <= 0xffff) { size = Buffer.alloc(3); size[0] = 0xfd; size.writeUInt16LE(n, 1); }
  else { size = Buffer.alloc(5); size[0] = 0xfe; size.writeUInt32LE(n, 1); }
  /** @param {Buffer} b */
  const sha = (b) => crypto.createHash('sha256').update(b).digest();
  return sha(sha(Buffer.concat([Buffer.from('\x18Bitcoin Signed Message:\n'), size, bytes])));
}

describe('the Bitcoin signed-message digest', () => {
  it('is the double SHA-256 of the prefix, the compact-size length and the message, at every size boundary', () => {
    for (const length of [0, 1, 252, 253, 0xffff, 0x10000]) {
      const message = 'a'.repeat(length);
      expect(Buffer.from(btcMagicHash(message)).equals(nodeMagicHash(message)), String(length)).to.equal(true);
    }
  });

  it('hashes the UTF-8 bytes, so a length counts bytes rather than characters', () => {
    const message = 'zelappregister€✓🙂';
    expect(Buffer.from(btcMagicHash(message)).equals(nodeMagicHash(message))).to.equal(true);
  });

  it('refuses a text with an unpaired surrogate, which has no single UTF-8 byte string', () => {
    expect(() => btcMagicHash('a\ud800b')).to.throw(/unpaired high surrogate at index 1/);
    expect(() => btcMagicHash('a\udc00')).to.throw(/unpaired low surrogate at index 1/);
    expect(() => assertPairedSurrogates('pair 🙂')).to.not.throw();
  });
});
