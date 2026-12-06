import { expect } from 'chai';
import { ValidationError, CODES } from '@runonflux/flux-spec';
import {
  parse,
  encode,
  byteLength,
  PRICE_MESSAGE_VERSION_BYTE,
  TAG_BY_NAME,
  NAME_BY_TAG,
} from '../../../src/chain/PriceMessage.js';

/**
 * The single entry a one-verdict ValidationError carries.
 * @param {() => unknown} fn
 * @returns {import('@runonflux/flux-spec').ErrorEntry}
 */
function entryOf(fn) {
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

describe('PriceMessage', () => {
  describe('tag allocation', () => {
    it('has PRICE_MESSAGE_VERSION_BYTE = 0x02', () => {
      // If this ever changes, the chain message dispatcher must be
      // updated in lockstep and a coordinated FluxOS release is required.
      expect(PRICE_MESSAGE_VERSION_BYTE).to.equal(0x02);
    });

    it('assigns rates, floors, and global params to 1-byte tag range (1-9)', () => {
      expect(TAG_BY_NAME.cpuRate).to.equal(1);
      expect(TAG_BY_NAME.memoryRate).to.equal(2);
      expect(TAG_BY_NAME.storageRate).to.equal(3);
      expect(TAG_BY_NAME.stdPortRate).to.equal(4);
      expect(TAG_BY_NAME.premPortRate).to.equal(5);
      expect(TAG_BY_NAME.staticIpRate).to.equal(6);
      expect(TAG_BY_NAME.minPrice).to.equal(7);
      expect(TAG_BY_NAME.minPriceFluxSats).to.equal(8);
      expect(TAG_BY_NAME.standardPeriodSeconds).to.equal(9);
    });

    it('assigns feature fees to 128+ range', () => {
      expect(TAG_BY_NAME.httpLbFee).to.equal(128);
      expect(TAG_BY_NAME.tcpLbFee).to.equal(129);
      expect(TAG_BY_NAME.customDomainRate).to.equal(130);
      expect(TAG_BY_NAME.managedCertRate).to.equal(131);
      expect(TAG_BY_NAME.backendTlsFee).to.equal(132);
      expect(TAG_BY_NAME.stickySessionFee).to.equal(133);
      expect(TAG_BY_NAME.dataCenterFee).to.equal(134);
      expect(TAG_BY_NAME.geoRestrictFee).to.equal(135);
      expect(TAG_BY_NAME.encryptedSpecFee).to.equal(136);
      expect(TAG_BY_NAME.gracefulShutdownFee).to.equal(137);
      expect(TAG_BY_NAME.preStopFee).to.equal(138);
      expect(TAG_BY_NAME.telemetryFee).to.equal(139);
      expect(TAG_BY_NAME.meshFee).to.equal(140);
      expect(TAG_BY_NAME.contentBlobsFee).to.equal(141);
      expect(TAG_BY_NAME.dnsLbFee).to.equal(142);
      expect(TAG_BY_NAME.syncFee).to.equal(143);
      expect(TAG_BY_NAME.networkSharingFee).to.equal(144);
      expect(TAG_BY_NAME.contentSlotsFee).to.equal(145);
      expect(TAG_BY_NAME.namedReplicasFee).to.equal(146);
      expect(TAG_BY_NAME.appRelationshipsFee).to.equal(147);
    });

    it('reserves tags 10-15, 16-127, and 148-255', () => {
      const usedTags = new Set(Object.values(TAG_BY_NAME));
      for (let t = 10; t <= 15; t += 1) {
        expect(usedTags.has(t), `tag ${t} should be reserved`).to.equal(false);
      }
      for (let t = 16; t <= 127; t += 1) {
        expect(usedTags.has(t), `tag ${t} should be reserved`).to.equal(false);
      }
      for (let t = 148; t <= 255; t += 1) {
        expect(usedTags.has(t), `tag ${t} should be reserved`).to.equal(false);
      }
    });

    it('maintains a bidirectional name↔tag mapping with no collisions', () => {
      // TAG_BY_NAME and NAME_BY_TAG should be perfect inverses. A
      // collision here would mean two field names share a wire tag,
      // which silently corrupts every encoded message.
      const tags = Object.values(TAG_BY_NAME);
      expect(new Set(tags).size).to.equal(tags.length);
      for (const [name, tag] of Object.entries(TAG_BY_NAME)) {
        expect(NAME_BY_TAG[tag]).to.equal(name);
      }
    });
  });

  describe('encode', () => {
    it('emits a single version byte for an empty field set', () => {
      // An empty message is legal — it's a no-op update that resets
      // nothing but is still a valid wire format. Useful for testing
      // dispatch without committing to any specific field semantics.
      const bytes = encode({});
      expect(Array.from(bytes)).to.deep.equal([0x02]);
    });

    it('encodes a single 1-byte-tag field in 3 bytes (version + tag + value)', () => {
      // cpuRate = 3 microdollars → version 0x02, tag 0x08 (field 1 << 3),
      // value 0x03. Three bytes total. This is the minimum-size update
      // for a frequently-changed field.
      const bytes = encode({ cpuRate: 3 });
      expect(Array.from(bytes)).to.deep.equal([0x02, 0x08, 0x03]);
    });

    it('encodes a 2-byte-tag field (feature fee) with a 2-byte tag varint', () => {
      // httpLbFee is field 128. Tag varint = (128 << 3) = 1024, which
      // needs 2 bytes (0x80 0x08). Value 0 encodes as 0x00.
      // Total: version + 2-byte tag + 1-byte value = 4 bytes.
      const bytes = encode({ httpLbFee: 0 });
      expect(Array.from(bytes)).to.deep.equal([0x02, 0x80, 0x08, 0x00]);
    });

    it('encodes multiple fields in caller-provided order', () => {
      // Insertion order is observable, which is fine for deterministic
      // serialization as long as callers that care iterate their own
      // fields in a canonical order.
      const bytes = encode({ cpuRate: 3, memoryRate: 1 });
      expect(Array.from(bytes)).to.deep.equal([
        0x02,       // version
        0x08, 0x03, // cpuRate = 3
        0x10, 0x01, // memoryRate = 1
      ]);
    });

    it('encodes a bootstrap of the core commodity tags in under 30 bytes', () => {
      // Size budget check for the bootstrap message — the full
      // commodity set must fit under ~30 bytes so it can go in a
      // single 80-byte OP_RETURN. Assumes small values.
      const full = {
        cpuRate: 3,
        memoryRate: 1,
        storageRate: 1,
        minPrice: 100000000,  // $100 floor (microdollars)
        stdPortRate: 0,
        premPortRate: 40000000,  // $40
        staticIpRate: 40000000,
      };
      const bytes = encode(full);
      expect(bytes.length).to.be.lessThan(30);
    });

    it('throws on unknown field name', () => {
      // Protects against typos and against silent tag allocation.
      // A caller passing a made-up name should get a hard error, not
      // have the field silently dropped.
      // @ts-expect-error a caller in plain JavaScript can pass a field name no message defines
      expect(() => encode({ notARealField: 5 })).to.throw(
        Error,
        /unknown field name "notARealField"/,
      );
    });

    it('rejects negative values with field name attached', () => {
      // Rates are always non-negative. A negative value almost
      // certainly indicates a caller bug (e.g., subtracting the wrong
      // way around). Error message should name the field so operators
      // can find the source quickly.
      expect(() => encode({ cpuRate: -1 })).to.throw(TypeError, /"cpuRate"/);
    });

    it('rejects non-integer values with field name attached', () => {
      expect(() => encode({ memoryRate: 1.5 })).to.throw(TypeError, /"memoryRate"/);
    });

    it('rejects non-object input', () => {
      // @ts-expect-error a caller in plain JavaScript can pass a non-object
      expect(() => encode(null)).to.throw(TypeError, /object/);
      // @ts-expect-error a caller in plain JavaScript can pass a non-object
      expect(() => encode(undefined)).to.throw(TypeError, /object/);
      // @ts-expect-error a caller in plain JavaScript can pass a non-object
      expect(() => encode('cpuRate=3')).to.throw(TypeError, /object/);
    });

    it('leaves every encode failure bare — the class is reserved for wire verdicts', () => {
      // Nothing on this side judges chain bytes: a bad field name or value came
      // from our own tooling. A chain walker that treats ValidationError as
      // "reject the message and carry on" must never be handed one of these.
      // @ts-expect-error a caller in plain JavaScript can pass a field name no message defines
      expect(() => encode({ notARealField: 5 })).to.not.throw(ValidationError);
      expect(() => encode({ cpuRate: -1 })).to.not.throw(ValidationError);
      expect(() => encode({ memoryRate: 1.5 })).to.not.throw(ValidationError);
      expect(() => encode({ standardPeriodSeconds: 0 })).to.not.throw(ValidationError);
      // @ts-expect-error a caller in plain JavaScript can pass a non-object
      expect(() => encode(null)).to.not.throw(ValidationError);
    });
  });

  // standardPeriodSeconds (tag 9) is the divisor price() scales the per-period base
  // by. Every other tag may be zero — a rate of nothing means "not priced" — but a
  // zero period is not a shorter period, it is an undefined price, and it would stay
  // in force until a later message displaced it. One minimum, refused at both doors,
  // so the tool cannot publish what the network must reject.
  describe('the period is a divisor (enforced on encode and parse)', () => {
    it('refuses a zero standardPeriodSeconds on encode', () => {
      expect(() => encode({ standardPeriodSeconds: 0 })).to.throw(
        TypeError,
        /"standardPeriodSeconds".*minimum 1/,
      );
    });

    it('refuses a zero standard period', () => {
      // The bytes `policy encode-price --standard-period-seconds 0` would publish.
      const entry = entryOf(() => parse(Uint8Array.from([0x02, 0x48, 0x00])));
      expect(entry.code).to.equal(CODES.OUT_OF_RANGE);
      expect(entry.path).to.deep.equal(['fields', 'standardPeriodSeconds']);
      expect(entry.meta).to.deep.equal({ minimum: 1, actual: 0 });
      expect(entry.value).to.equal(0);
    });

    it('refuses the whole message, not the offending tag alone', () => {
      // Dropping the tag and keeping the rest would leave the rates the message did
      // carry in force against a period nobody published.
      const bytes = Uint8Array.from([0x02, 0x08, 0x03, 0x48, 0x00]); // cpuRate=3, period=0
      expect(() => parse(bytes)).to.throw(ValidationError);
    });

    it('judges the value the message ends on, not the one it opened with', () => {
      // Duplicate tags are last-write-wins, so the bound is asked once the message
      // has been read rather than as each pair arrives.
      const rescued = parse(Uint8Array.from([0x02, 0x48, 0x00, 0x48, 0x01]));
      expect(rescued.fields).to.deep.equal({ standardPeriodSeconds: 1 });
      expect(() => parse(Uint8Array.from([0x02, 0x48, 0x01, 0x48, 0x00]))).to.throw(ValidationError);
    });

    it('accepts one second — the bound is against zero, not against short periods', () => {
      expect(parse(encode({ standardPeriodSeconds: 1 })).fields)
        .to.deep.equal({ standardPeriodSeconds: 1 });
    });
  });

  describe('parse', () => {
    it('parses an empty message (version byte only) to empty fields', () => {
      const result = parse(new Uint8Array([0x02]));
      expect(result.fields).to.deep.equal({});
      expect(result.unknown.size).to.equal(0);
      expect(result.bytesConsumed).to.equal(1);
    });

    it('parses a single-field message', () => {
      const result = parse(new Uint8Array([0x02, 0x08, 0x03]));
      expect(result.fields).to.deep.equal({ cpuRate: 3 });
      expect(result.bytesConsumed).to.equal(3);
    });

    it('parses a multi-field message', () => {
      const result = parse(new Uint8Array([
        0x02,
        0x08, 0x03,       // cpuRate = 3
        0x10, 0x01,       // memoryRate = 1
        0x18, 0x01,       // storageRate = 1
      ]));
      expect(result.fields).to.deep.equal({
        cpuRate: 3,
        memoryRate: 1,
        storageRate: 1,
      });
      expect(result.bytesConsumed).to.equal(7);
    });

    it('parses a 2-byte-tag feature fee', () => {
      const result = parse(new Uint8Array([0x02, 0x80, 0x08, 0x00]));
      expect(result.fields).to.deep.equal({ httpLbFee: 0 });
    });

    it('preserves unknown tags in the unknown map', () => {
      // Forward compatibility: an older FluxOS reading a message from a
      // newer release must not crash on unrecognized tags. The tag
      // number and its value are both preserved so a future release
      // that knows the tag could still recover the data if needed.
      //
      // Tag 10 is reserved and unassigned. Field number 10, wire type 0:
      // (10 << 3) | 0 = 80 = 0x50.
      const result = parse(new Uint8Array([0x02, 0x50, 0x2a]));
      expect(result.fields).to.deep.equal({});
      expect(result.unknown.size).to.equal(1);
      expect(result.unknown.get(10)).to.equal(42);
    });

    it('applies last-write-wins for duplicate tags', () => {
      // Protobuf convention: a repeated non-repeated field takes the
      // last value. We match this so future schema changes that
      // promote a field to repeated don't silently change semantics.
      const result = parse(new Uint8Array([
        0x02,
        0x08, 0x03,  // cpuRate = 3
        0x08, 0x05,  // cpuRate = 5 (overwrites)
      ]));
      expect(result.fields).to.deep.equal({ cpuRate: 5 });
    });

    it('rejects a message with the wrong version byte', () => {
      // 0x10 is no price message version — the dispatch layer routes on
      // the first byte rather than trying every parser.
      expect(() => parse(new Uint8Array([0x10, 0x08, 0x03]))).to.throw(
        ValidationError,
        /version byte 0x02, got 0x10/,
      );
      expect(entryOf(() => parse(new Uint8Array([0x10, 0x08, 0x03])))).to.include({
        code: CODES.VERSION_MISMATCH,
      });
    });

    it('rejects a completely empty buffer', () => {
      expect(() => parse(new Uint8Array([]))).to.throw(ValidationError, /empty buffer/);
      expect(entryOf(() => parse(new Uint8Array([])))).to.include({
        code: CODES.PAYLOAD_LENGTH_MISMATCH,
      });
    });

    it('rejects a message with a tag but no value', () => {
      // A trailing tag byte with no following value is malformed —
      // either the payload was truncated mid-field or the sender
      // botched the encoding. Either way, not our problem to guess.
      expect(() => parse(new Uint8Array([0x02, 0x08]))).to.throw(
        ValidationError,
        /no value/,
      );
      const entry = entryOf(() => parse(new Uint8Array([0x02, 0x08])));
      expect(entry.code).to.equal(CODES.PAYLOAD_LENGTH_MISMATCH);
      expect(entry.meta?.['fieldNumber']).to.equal(1); // tag 0x08 = field 1, wire 0
    });

    it('rejects a message with a truncated value varint', () => {
      // 0x80 is a continuation-bit-set byte with no follow-up. The verdict
      // comes up out of the varint codec and must still arrive as a
      // ValidationError, not as whatever a low-level helper felt like.
      expect(() => parse(new Uint8Array([0x02, 0x08, 0x80]))).to.throw(
        ValidationError,
        /truncated/,
      );
      expect(entryOf(() => parse(new Uint8Array([0x02, 0x08, 0x80])))).to.include({
        code: CODES.PAYLOAD_LENGTH_MISMATCH,
      });
    });

    it('rejects an unsupported wire type as a malformed encoding', () => {
      // tag 0x09 = field 1, wire type 1 (64-bit) — no published field uses it.
      const entry = entryOf(() => parse(new Uint8Array([0x02, 0x09, 0x00])));
      expect(entry.code).to.equal(CODES.MALFORMED_ENCODING);
      expect(entry.meta).to.include({ wireType: 1, fieldNumber: 1 });
    });

    it('rejects non-Uint8Array input as a caller bug, not a wire verdict', () => {
      // @ts-expect-error a caller in plain JavaScript can pass a non-Uint8Array
      expect(() => parse([0x02])).to.throw(TypeError, /Uint8Array/);
      // @ts-expect-error a caller in plain JavaScript can pass a non-Uint8Array
      expect(() => parse('0x02')).to.throw(TypeError, /Uint8Array/);
      // @ts-expect-error a caller in plain JavaScript can pass a non-Uint8Array
      expect(() => parse([0x02])).to.not.throw(ValidationError);
    });
  });

  describe('encode/parse round trip', () => {
    it('round-trips a typical commodity update', () => {
      const original = { cpuRate: 3, memoryRate: 1, storageRate: 1 };
      const bytes = encode(original);
      const parsed = parse(bytes);
      expect(parsed.fields).to.deep.equal(original);
      expect(parsed.unknown.size).to.equal(0);
      expect(parsed.bytesConsumed).to.equal(bytes.length);
    });

    it('round-trips a full core commodity bootstrap', () => {
      const original = {
        cpuRate: 3,
        memoryRate: 1,
        storageRate: 1,
        minPrice: 100000000,
        stdPortRate: 0,
        premPortRate: 40000000,
        staticIpRate: 40000000,
      };
      const bytes = encode(original);
      const parsed = parse(bytes);
      expect(parsed.fields).to.deep.equal(original);
    });

    it('round-trips a feature-fee bootstrap with 2-byte tags', () => {
      const original = {
        httpLbFee: 20000000,
        tcpLbFee: 100000000,
        customDomainRate: 5000000,
        managedCertRate: 10000000,
        backendTlsFee: 20000000,
        stickySessionFee: 0,
        dataCenterFee: 50000000,
        geoRestrictFee: 10000000,
        encryptedSpecFee: 0,
        gracefulShutdownFee: 0,
        preStopFee: 0,
      };
      const bytes = encode(original);
      const parsed = parse(bytes);
      expect(parsed.fields).to.deep.equal(original);
      // All 11 feature fees must fit in the 80-byte OP_RETURN budget.
      expect(bytes.length).to.be.lessThan(80);
    });

    it('round-trips an update carrying both core and feature fields', () => {
      const original = { cpuRate: 3, httpLbFee: 20000000 };
      const bytes = encode(original);
      const parsed = parse(bytes);
      expect(parsed.fields).to.deep.equal(original);
    });

    it('round-trips zero-valued fields without losing them', () => {
      // Encoding a field with value 0 must be distinguishable from
      // not encoding the field at all. The parsed result should
      // include the field as 0, not omit it.
      const original = { gracefulShutdownFee: 0, preStopFee: 0 };
      const bytes = encode(original);
      const parsed = parse(bytes);
      expect(parsed.fields).to.have.property('gracefulShutdownFee', 0);
      expect(parsed.fields).to.have.property('preStopFee', 0);
    });
  });

  describe('byteLength', () => {
    it('returns the same length as encode().length', () => {
      const cases = [
        {},
        { cpuRate: 3 },
        { cpuRate: 3, memoryRate: 1, storageRate: 1 },
        { httpLbFee: 20000000 },
        { cpuRate: 3, httpLbFee: 20000000, gracefulShutdownFee: 0 },
      ];
      for (const fields of cases) {
        expect(byteLength(fields)).to.equal(encode(fields).length);
      }
    });

    it('reports 1 for an empty message (version byte only)', () => {
      expect(byteLength({})).to.equal(1);
    });

    it('reports 3 for cpuRate=3 (version + tag + value)', () => {
      expect(byteLength({ cpuRate: 3 })).to.equal(3);
    });
  });
});
