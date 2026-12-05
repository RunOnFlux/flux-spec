import { assert, expect } from 'chai';
import { base58Encode, base58Decode, base58CheckEncode, base58CheckDecode } from '../src/base58.js';

const FLUX_ID = '1Jwh4djGdRPvgLwXNGsGCoPE7uu4vihbEg';

/** @param {...number} values */
function bytes(...values) {
  return Uint8Array.from(values);
}

describe('base58', () => {
  describe('encode/decode', () => {
    it('round-trips arbitrary bytes', () => {
      const payload = bytes(0x00, 0x01, 0x7f, 0x80, 0xff, 0x42, 0x13);
      expect([...base58Decode(base58Encode(payload))]).to.deep.equal([...payload]);
    });

    it('preserves leading zero bytes as leading ones', () => {
      const payload = bytes(0x00, 0x00, 0x00, 0xab);
      const encoded = base58Encode(payload);
      expect(encoded.startsWith('111')).to.equal(true);
      expect([...base58Decode(encoded)]).to.deep.equal([...payload]);
    });

    it('encodes an all-zero payload as ones alone', () => {
      expect(base58Encode(bytes(0x00, 0x00))).to.equal('11');
      expect([...base58Decode('11')]).to.deep.equal([0, 0]);
    });

    it('throws on characters outside the alphabet', () => {
      for (const forbidden of ['0', 'O', 'I', 'l', '$', ' ']) {
        expect(() => base58Decode(`1${forbidden}1`), forbidden).to.throw('invalid character');
      }
    });

    it('throws on empty or non-string input', () => {
      expect(() => base58Decode('')).to.throw('non-empty string');
      // @ts-expect-error a caller in plain JavaScript can pass no string
      expect(() => base58Decode(undefined)).to.throw('non-empty string');
    });
  });

  describe('base58check', () => {
    it('round-trips a payload through its checksum', () => {
      const payload = bytes(0x00, ...new Array(20).fill(0x11));
      const decoded = base58CheckDecode(base58CheckEncode(payload));
      assert.isNotNull(decoded);
      expect([...decoded]).to.deep.equal([...payload]);
    });

    it('decodes a real Flux ID to a 21-byte payload', () => {
      const payload = base58CheckDecode(FLUX_ID);
      expect(payload).to.not.equal(null);
      expect(payload?.length).to.equal(21);
      expect(payload?.[0]).to.equal(0x00);
    });

    it('re-encodes what it decoded', () => {
      const decoded = base58CheckDecode(FLUX_ID);
      assert.isNotNull(decoded);
      expect(base58CheckEncode(decoded)).to.equal(FLUX_ID);
    });

    it('returns null when the checksum does not hold', () => {
      expect(base58CheckDecode('1Jwh4djGdRPvgLwXNGsGCoPE7uu4vihbEh')).to.equal(null);
    });

    it('returns null rather than throwing on an undecodable string', () => {
      expect(base58CheckDecode('not base58 at all!')).to.equal(null);
      expect(base58CheckDecode('')).to.equal(null);
    });

    it('returns null when there is no room for a payload beneath the checksum', () => {
      expect(base58CheckDecode('1111')).to.equal(null);
    });
  });
});
