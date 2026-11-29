import { expect } from 'chai';
import { utf8ByteLength, bytesToBase64, base64ToBytes } from '../src/bytes.js';

describe('bytes helpers', () => {
  describe('utf8ByteLength', () => {
    // Parity with Buffer.byteLength(s, 'utf8'), the Node primitive it replaces.
    const strings = ['', 'ascii', 'café', '🚀 multibyte', 'a\u0000b', '日本語'];
    for (const s of strings) {
      it(`matches Buffer.byteLength for ${JSON.stringify(s)}`, () => {
        expect(utf8ByteLength(s)).to.equal(Buffer.byteLength(s, 'utf8'));
      });
    }
  });

  describe('base64 round-trip', () => {
    const samples = [
      new Uint8Array([]),
      new Uint8Array([0]),
      new Uint8Array([0, 1, 2, 253, 254, 255]),
      new Uint8Array(Array.from({ length: 256 }, (_, i) => i)),
    ];
    for (const bytes of samples) {
      it(`round-trips ${bytes.length} bytes`, () => {
        const b64 = bytesToBase64(bytes);
        expect(b64).to.equal(Buffer.from(bytes).toString('base64'));
        expect(Array.from(base64ToBytes(b64))).to.deep.equal(Array.from(bytes));
      });
    }

    it('decodes a base64 string produced by Buffer', () => {
      const bytes = new Uint8Array([10, 20, 30, 200, 210, 220]);
      const fromBuffer = Buffer.from(bytes).toString('base64');
      expect(Array.from(base64ToBytes(fromBuffer))).to.deep.equal(Array.from(bytes));
    });
  });
});
