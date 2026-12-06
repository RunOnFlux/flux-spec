import { expect } from 'chai';
import { ValidationError, CODES } from '@runonflux/flux-spec';
import {
  encodeVarint,
  decodeVarint,
  varintByteLength,
  VARINT_MAX_SAFE,
} from '../../../src/chain/varint.js';

/**
 * The single entry a one-verdict ValidationError carries.
 * @param {() => unknown} fn
 * @returns {import('@runonflux/flux-spec').ErrorEntry}
 */
function onlyEntry(fn) {
  try {
    fn();
  } catch (err) {
    expect(err, `expected a ValidationError, got ${err}`).to.be.instanceOf(ValidationError);
    if (!(err instanceof ValidationError)) throw err;
    expect(err.errors).to.have.lengthOf(1);
    const [only] = err.errors;
    if (only === undefined) throw new Error('expected one entry');
    return only;
  }
  throw new Error('expected the call to throw, but it returned');
}

describe('varint codec', () => {
  describe('encodeVarint', () => {
    it('encodes 0 as a single zero byte', () => {
      // Zero is special-cased: we still want one byte on the wire so
      // decoders have something to read, and we want that byte to be 0x00
      // (no continuation, no data) rather than skipping the field entirely.
      expect(Array.from(encodeVarint(0))).to.deep.equal([0x00]);
    });

    it('encodes small values (1-127) as a single byte with no continuation', () => {
      // The 1-byte ceiling is 127 because the high bit is the continuation
      // flag. Any value in 0-127 fits in 7 bits without needing to chain.
      expect(Array.from(encodeVarint(1))).to.deep.equal([0x01]);
      expect(Array.from(encodeVarint(42))).to.deep.equal([0x2a]);
      expect(Array.from(encodeVarint(127))).to.deep.equal([0x7f]);
    });

    it('encodes 128 as two bytes (first 2-byte value)', () => {
      // 128 = 0b10000000 = low-7 bits of zero + high bit of 1.
      // Encoding: [0x80 continuation + zero low 7, 0x01 high 7].
      expect(Array.from(encodeVarint(128))).to.deep.equal([0x80, 0x01]);
    });

    it('encodes 16383 as two bytes (last 2-byte value)', () => {
      // 16383 = 2^14 - 1 = 0b11111111111111 = two full 7-bit groups.
      expect(Array.from(encodeVarint(16383))).to.deep.equal([0xff, 0x7f]);
    });

    it('encodes 16384 as three bytes (first 3-byte value)', () => {
      expect(Array.from(encodeVarint(16384))).to.deep.equal([0x80, 0x80, 0x01]);
    });

    it('encodes 1 FLUX (10^8 satoshis) within 5 bytes', () => {
      // 100_000_000 = 0b101111101011110000100000000 (27 bits) → 4 bytes
      // Sanity check the realistic "one FLUX" value that will appear as
      // a commodity rate in production price messages.
      const encoded = encodeVarint(100_000_000);
      expect(encoded.length).to.equal(4);
    });

    it('rejects non-integer input', () => {
      expect(() => encodeVarint(1.5)).to.throw(TypeError, /integer/);
      expect(() => encodeVarint(NaN)).to.throw(TypeError, /integer/);
      expect(() => encodeVarint(Infinity)).to.throw(TypeError, /integer/);
    });

    it('rejects negative input', () => {
      expect(() => encodeVarint(-1)).to.throw(TypeError, /non-negative/);
      expect(() => encodeVarint(-VARINT_MAX_SAFE)).to.throw(TypeError, /non-negative/);
    });

    it('rejects values above Number.MAX_SAFE_INTEGER', () => {
      expect(() => encodeVarint(VARINT_MAX_SAFE + 1)).to.throw(
        TypeError,
        /MAX_SAFE_INTEGER/,
      );
    });

    it('encodes Number.MAX_SAFE_INTEGER without truncation', () => {
      // 2^53 - 1 needs 53 data bits = 8 × 7-bit groups, so 8 bytes.
      // This is the documented ceiling — beyond here we refuse input.
      const encoded = encodeVarint(VARINT_MAX_SAFE);
      expect(encoded.length).to.equal(8);
      const { value } = decodeVarint(encoded);
      expect(value).to.equal(VARINT_MAX_SAFE);
    });
  });

  describe('decodeVarint', () => {
    it('decodes a single zero byte to 0', () => {
      const { value, bytesRead } = decodeVarint(new Uint8Array([0x00]));
      expect(value).to.equal(0);
      expect(bytesRead).to.equal(1);
    });

    it('decodes a single 1-byte value and reports bytesRead=1', () => {
      const { value, bytesRead } = decodeVarint(new Uint8Array([0x2a]));
      expect(value).to.equal(42);
      expect(bytesRead).to.equal(1);
    });

    it('decodes a 2-byte value', () => {
      const { value, bytesRead } = decodeVarint(new Uint8Array([0x80, 0x01]));
      expect(value).to.equal(128);
      expect(bytesRead).to.equal(2);
    });

    it('decodes from a non-zero offset into a larger buffer', () => {
      // Simulates mid-message reading: callers advance through a packed
      // buffer of (tag, value) pairs and pass the running offset.
      const buf = new Uint8Array([0xff, 0xff, 0x2a, 0xff]);
      const { value, bytesRead } = decodeVarint(buf, 2);
      expect(value).to.equal(42);
      expect(bytesRead).to.equal(1);
    });

    it('rejects reads that run off the end of the buffer mid-varint', () => {
      // A truncated varint ends with a continuation-bit-set byte but has
      // no next byte to read. Must error, not return a partial value.
      expect(() => decodeVarint(new Uint8Array([0x80]))).to.throw(
        ValidationError,
        /truncated/,
      );
      const entry = onlyEntry(() => decodeVarint(new Uint8Array([0x80])));
      expect(entry.code).to.equal(CODES.PAYLOAD_LENGTH_MISMATCH);
      expect(entry.path).to.deep.equal([]);
      expect(entry.meta).to.deep.equal({ offset: 1, bufferLength: 1 });
    });

    it('rejects reads with offset at or beyond buffer length', () => {
      const buf = new Uint8Array([0x01, 0x02]);
      expect(() => decodeVarint(buf, 2)).to.throw(ValidationError, /out of range/);
      expect(() => decodeVarint(buf, 99)).to.throw(ValidationError, /out of range/);
      const entry = onlyEntry(() => decodeVarint(buf, 99));
      expect(entry.code).to.equal(CODES.PAYLOAD_LENGTH_MISMATCH);
      expect(entry.meta).to.deep.equal({ offset: 99, bufferLength: 2 });
    });

    it('rejects values that would exceed Number.MAX_SAFE_INTEGER', () => {
      // A malformed or hostile message could pack 10+ continuation bytes.
      // We cap at 9 bytes and reject rather than accumulate precision-lost
      // values. OUT_OF_RANGE, not MALFORMED_ENCODING: the bytes decode fine,
      // the number they decode to is the problem.
      const evil = new Uint8Array([
        0xff, 0xff, 0xff, 0xff, 0xff,
        0xff, 0xff, 0xff, 0xff, 0x7f,
      ]);
      expect(() => decodeVarint(evil)).to.throw(ValidationError);
      const entry = onlyEntry(() => decodeVarint(evil));
      expect(entry.code).to.equal(CODES.OUT_OF_RANGE);
      expect(entry.meta?.['maximum']).to.equal(VARINT_MAX_SAFE);
    });

    it('rejects a sequence that never terminates inside the 9-byte ceiling', () => {
      // Every byte carries the continuation bit but the accumulated value
      // stays small, so the 9-byte ceiling is what stops it — the bytes do
      // not decode as a varint at all, hence MALFORMED_ENCODING.
      const runaway = new Uint8Array([0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x00]);
      const entry = onlyEntry(() => decodeVarint(runaway));
      expect(entry.code).to.equal(CODES.MALFORMED_ENCODING);
      expect(entry.meta).to.deep.equal({ offset: 0, maxBytes: 9 });
    });

    it('rejects non-Uint8Array input as a caller bug, not a wire verdict', () => {
      // The class is the discriminator: a chain walker catching ValidationError
      // must NOT swallow this one, because it means our own code passed the
      // wrong kind of thing.
      // @ts-expect-error a caller in plain JavaScript can pass a non-Uint8Array
      expect(() => decodeVarint([0x01, 0x02])).to.throw(TypeError, /Uint8Array/);
      // @ts-expect-error a caller in plain JavaScript can pass a non-Uint8Array
      expect(() => decodeVarint('01')).to.throw(TypeError, /Uint8Array/);
      // @ts-expect-error a caller in plain JavaScript can pass a non-Uint8Array
      expect(() => decodeVarint([0x01, 0x02])).to.not.throw(ValidationError);
    });
  });

  describe('encode/decode round trip', () => {
    // Test every representative byte-length boundary and a few interior
    // points. If any of these fail, either the encoder and decoder have
    // diverged or the 7-bit grouping math is wrong.
    const cases = [
      0,
      1,
      42,
      127,          // last 1-byte value
      128,          // first 2-byte value
      255,
      16383,        // last 2-byte value
      16384,        // first 3-byte value
      2097151,      // last 3-byte value
      2097152,      // first 4-byte value
      100_000_000,  // 1 FLUX in satoshis
      268435455,    // last 4-byte value
      268435456,    // first 5-byte value
      VARINT_MAX_SAFE,
    ];

    for (const n of cases) {
      it(`round-trips ${n}`, () => {
        const encoded = encodeVarint(n);
        const { value, bytesRead } = decodeVarint(encoded);
        expect(value).to.equal(n);
        expect(bytesRead).to.equal(encoded.length);
      });
    }
  });

  describe('varintByteLength', () => {
    it('matches the actual byte count from encodeVarint for boundary values', () => {
      const cases = [0, 1, 127, 128, 16383, 16384, 100_000_000, VARINT_MAX_SAFE];
      for (const n of cases) {
        expect(varintByteLength(n)).to.equal(encodeVarint(n).length);
      }
    });

    it('returns 1 for zero', () => {
      expect(varintByteLength(0)).to.equal(1);
    });

    it('returns 2 at the 1-byte/2-byte boundary', () => {
      expect(varintByteLength(127)).to.equal(1);
      expect(varintByteLength(128)).to.equal(2);
    });

    it('rejects the same invalid inputs as encodeVarint', () => {
      expect(() => varintByteLength(-1)).to.throw(TypeError, /non-negative/);
      expect(() => varintByteLength(1.5)).to.throw(TypeError, /integer/);
      expect(() => varintByteLength(VARINT_MAX_SAFE + 1)).to.throw(
        TypeError,
        /MAX_SAFE_INTEGER/,
      );
    });
  });
});
