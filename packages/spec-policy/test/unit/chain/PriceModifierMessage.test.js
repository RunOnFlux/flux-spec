import { expect } from 'chai';
import { ValidationError, CODES } from '@runonflux/flux-spec';
import { entriesOf, hasOwnKey } from '@runonflux/flux-spec/internal';
import {
  TAG_BY_NAME,
  NAME_BY_TAG,
  PRICE_MODIFIER_VERSION_BYTE,
  parse,
  encode,
  MODIFIER_TABLES,
} from '../../../src/chain/PriceModifierMessage.js';
import { encodeVarint } from '../../../src/chain/varint.js';

/** @typedef {import('../../../src/chain/types.js').ModifierFields} ModifierFields */
/** @typedef {import('../../../src/chain/types.js').ModifierFieldName} ModifierFieldName */

/** The launch duration table (config/bootstrap.json). */
const DURATION = {
  durationBucket1MinSeconds: 7776000,
  durationBucket1DiscountBp: 300,
  durationBucket2MinSeconds: 15552000,
  durationBucket2DiscountBp: 600,
  durationBucket3MinSeconds: 31536000,
  durationBucket3DiscountBp: 1200,
};

/** The launch instance table (config/bootstrap.json). */
const INSTANCE = {
  instanceTier1Breakpoint: 10,
  instanceTier1SurchargeBp: 500,
  instanceTier2Breakpoint: 25,
  instanceTier2SurchargeBp: 1000,
  instanceTier3Breakpoint: 50,
  instanceTier3SurchargeBp: 1500,
};

/**
 * A message's bytes as written, without encode's checks: what an ingest sees.
 * @param {ModifierFields} fields
 */
function rawMessage(fields) {
  return new Uint8Array([0x04, ...Object.entries(fields).flatMap(([name, value]) => {
    if (!hasOwnKey(TAG_BY_NAME, name)) throw new Error(`no tag is named ${name}`);
    return [...encodeVarint(TAG_BY_NAME[name] << 3), ...encodeVarint(value)];
  })]);
}

/**
 * The value a table sets for `name`; every name a test reads is set.
 * @param {ModifierFields} fields
 * @param {ModifierFieldName} name
 */
function valueIn(fields, name) {
  const value = fields[name];
  if (value === undefined) throw new Error(`${name} is not set`);
  return value;
}

describe('PriceModifierMessage', () => {
  it('has version byte 0x04', () => {
    expect(PRICE_MODIFIER_VERSION_BYTE).to.equal(0x04);
  });

  describe('tag allocation', () => {
    it('assigns discount parameters to 1-byte tag range (1-7)', () => {
      expect(TAG_BY_NAME.durationBucket1MinSeconds).to.equal(1);
      expect(TAG_BY_NAME.durationBucket1DiscountBp).to.equal(2);
      expect(TAG_BY_NAME.durationBucket2MinSeconds).to.equal(3);
      expect(TAG_BY_NAME.durationBucket2DiscountBp).to.equal(4);
      expect(TAG_BY_NAME.durationBucket3MinSeconds).to.equal(5);
      expect(TAG_BY_NAME.durationBucket3DiscountBp).to.equal(6);
    });

    it('assigns fiatMarkupBp to tag 8', () => {
      expect(TAG_BY_NAME.fiatMarkupBp).to.equal(8);
    });

    it('assigns updateDiscountBp to tag 9', () => {
      expect(TAG_BY_NAME.updateDiscountBp).to.equal(9);
    });

    it('leaves tag 7 (marketplaceMultiplierBase) unnamed', () => {
      // @ts-expect-error a caller in plain JavaScript can read a name the table does not hold
      expect(TAG_BY_NAME.marketplaceMultiplierBase).to.equal(undefined);
    });

    it('assigns surcharge parameters to 2-byte tag range (16-21)', () => {
      expect(TAG_BY_NAME.instanceTier1Breakpoint).to.equal(16);
      expect(TAG_BY_NAME.instanceTier1SurchargeBp).to.equal(17);
      expect(TAG_BY_NAME.instanceTier2Breakpoint).to.equal(18);
      expect(TAG_BY_NAME.instanceTier2SurchargeBp).to.equal(19);
      expect(TAG_BY_NAME.instanceTier3Breakpoint).to.equal(20);
      expect(TAG_BY_NAME.instanceTier3SurchargeBp).to.equal(21);
    });

    it('maintains bidirectional mapping with no collisions', () => {
      const tags = Object.values(TAG_BY_NAME);
      expect(new Set(tags).size).to.equal(tags.length);
      for (const [name, tag] of Object.entries(TAG_BY_NAME)) {
        expect(NAME_BY_TAG[tag]).to.equal(name);
      }
    });
  });

  describe('round-trip', () => {
    it('encodes and parses discount parameters', () => {
      const fields = { ...DURATION };
      const bytes = encode(fields);
      const parsed = parse(bytes);
      expect(parsed.fields).to.deep.equal(fields);
    });

    it('encodes and parses surcharge parameters', () => {
      const fields = { ...INSTANCE };
      const bytes = encode(fields);
      const parsed = parse(bytes);
      expect(parsed.fields).to.deep.equal(fields);
    });

    it('encodes and parses fiatMarkupBp', () => {
      const fields = { fiatMarkupBp: 5 };
      const bytes = encode(fields);
      const parsed = parse(bytes);
      expect(parsed.fields).to.deep.equal(fields);
    });

    it('encodes and parses mixed discount + surcharge + fiatMarkup fields', () => {
      const fields = { ...DURATION, fiatMarkupBp: 5, ...INSTANCE };
      const bytes = encode(fields);
      const parsed = parse(bytes);
      expect(parsed.fields).to.deep.equal(fields);
    });
  });

  describe('field value bounds (reject, never clamp — enforced on encode and parse)', () => {
    it('encode rejects a discount basis-points value above 100%', () => {
      expect(() => encode({ durationBucket1DiscountBp: 10001 })).to.throw(/exceeds the maximum 10000/);
    });

    it('encode rejects updateDiscountBp above 100%', () => {
      expect(() => encode({ updateDiscountBp: 10001 })).to.throw(/exceeds the maximum 10000/);
    });

    it('encode accepts a surcharge above 100% (a markup has no hard ceiling)', () => {
      expect(() => encode({ ...INSTANCE, instanceTier1SurchargeBp: 20000 })).to.not.throw();
    });

    it('encode rejects a surcharge above the generous markup bound', () => {
      expect(() => encode({ instanceTier1SurchargeBp: 100001 })).to.throw(/exceeds the maximum 100000/);
    });

    it('encode rejects a fiat markup above the generous markup bound', () => {
      expect(() => encode({ fiatMarkupBp: 100001 })).to.throw(/exceeds the maximum 100000/);
    });

    it('parse rejects an out-of-range value on ingest (a message that bypassed encode)', () => {
      // version 0x04 + tag for durationBucket1DiscountBp (field 2 -> 2<<3 = 16) + value 10001
      const tampered = new Uint8Array([0x04, 16, ...encodeVarint(10001)]);
      expect(() => parse(tampered)).to.throw(/exceeds the maximum 10000/);
    });
  });

  describe('tables (set whole, thresholds at least 1 and strictly ascending — enforced on encode and parse)', () => {
    /** @type {Record<keyof typeof MODIFIER_TABLES, ModifierFields>} */
    const TABLES = { durationBuckets: DURATION, instanceTiers: INSTANCE };

    /**
     * The verdict of both doors on one field set: encode's, and parse's on its raw bytes.
     * @param {ModifierFields} fields
     */
    function verdicts(fields) {
      /** @type {Array<import('@runonflux/flux-spec').ErrorEntry[] | null>} */
      const out = [];
      for (const fn of [() => encode(fields), () => parse(rawMessage(fields))]) {
        try {
          fn();
          out.push(null);
        } catch (err) {
          expect(err, `expected a ValidationError, got ${err}`).to.be.instanceOf(ValidationError);
          if (!(err instanceof ValidationError)) throw err;
          out.push(err.errors);
        }
      }
      return out;
    }

    it('names the duration buckets and the instance tiers as its tables', () => {
      /** @param {typeof MODIFIER_TABLES[keyof typeof MODIFIER_TABLES]} rows */
      const names = (rows) => rows.flatMap((r) => [r.threshold, r.value]);
      expect(names(MODIFIER_TABLES.durationBuckets)).to.deep.equal(Object.keys(DURATION));
      expect(names(MODIFIER_TABLES.instanceTiers)).to.deep.equal(Object.keys(INSTANCE));
    });

    it('accepts either table whole, both, or neither', () => {
      for (const fields of [DURATION, INSTANCE, { ...DURATION, ...INSTANCE }, { fiatMarkupBp: 500 }, {}]) {
        expect(verdicts(fields)).to.deep.equal([null, null]);
      }
    });

    it('accepts the independent fields beside a whole table', () => {
      expect(verdicts({ ...INSTANCE, fiatMarkupBp: 500, updateDiscountBp: 1000 })).to.deep.equal([null, null]);
    });

    for (const [table, whole] of entriesOf(TABLES)) {
      const keys = Object.keys(whole).filter((key) => hasOwnKey(TAG_BY_NAME, key));
      for (const name of keys) {
        it(`refuses ${table} without ${name}`, () => {
          const partial = { ...whole };
          delete partial[name];
          for (const errors of verdicts(partial)) {
            expect(errors).to.have.lengthOf(1);
            expect(errors?.[0]?.code).to.equal(CODES.MISSING_FIELD);
            expect(errors?.[0]?.path).to.deep.equal(['fields', name]);
            expect(errors?.[0]?.meta).to.deep.equal({ table });
          }
        });
      }

      it(`refuses one field of ${table} alone, naming every field it lacks`, () => {
        const [first, ...rest] = keys;
        if (first === undefined) throw new Error(`${table} has no fields`);
        for (const errors of verdicts({ [first]: valueIn(whole, first) })) {
          expect(errors?.map((e) => e.path[1])).to.deep.equal(rest);
          expect(errors?.every((e) => e.code === CODES.MISSING_FIELD)).to.equal(true);
        }
      });

      const [t1, t2, t3] = MODIFIER_TABLES[table].map((row) => row.threshold);
      if (t1 === undefined || t2 === undefined || t3 === undefined) throw new Error(`${table} has fewer than three rows`);

      it(`refuses a ${table} threshold of 0`, () => {
        for (const errors of verdicts({ ...whole, [t1]: 0 })) {
          expect(errors?.[0]).to.deep.include({ code: CODES.OUT_OF_RANGE, value: 0 });
          expect(errors?.[0]?.path).to.deep.equal(['fields', t1]);
          expect(errors?.[0]?.meta).to.deep.equal({ minimum: 1, actual: 0, table });
        }
      });

      it(`accepts a first ${table} threshold of 1`, () => {
        expect(verdicts({ ...whole, [t1]: 1 })).to.deep.equal([null, null]);
      });

      it(`refuses ${table} thresholds that repeat`, () => {
        for (const errors of verdicts({ ...whole, [t2]: valueIn(whole, t1) })) {
          expect(errors?.[0]?.path).to.deep.equal(['fields', t2]);
          expect(errors?.[0]?.meta).to.deep.equal({ minimum: valueIn(whole, t1) + 1, actual: valueIn(whole, t1), table });
        }
      });

      it(`accepts ${table} thresholds one apart`, () => {
        expect(verdicts({ ...whole, [t2]: valueIn(whole, t1) + 1, [t3]: valueIn(whole, t1) + 2 })).to.deep.equal([null, null]);
      });

      it(`refuses ${table} thresholds that descend`, () => {
        for (const errors of verdicts({ ...whole, [t3]: valueIn(whole, t2) - 1 })) {
          expect(errors?.[0]?.code).to.equal(CODES.OUT_OF_RANGE);
          expect(errors?.[0]?.path).to.deep.equal(['fields', t3]);
        }
      });
    }
  });

  it('rejects unknown field names on encode', () => {
    // @ts-expect-error a caller in plain JavaScript can pass a field name no message defines
    expect(() => encode({ bogusField: 42 })).to.throw(/unknown field/);
  });

  it('rejects wrong version byte on parse', () => {
    expect(() => parse(new Uint8Array([0x02]))).to.throw(/version byte/);
  });

  describe('error class, codes and paths', () => {
    /**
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

    it('codes the byte-level parse verdicts', () => {
      expect(entryOf(() => parse(new Uint8Array([]))).code)
        .to.equal(CODES.PAYLOAD_LENGTH_MISMATCH);
      expect(entryOf(() => parse(new Uint8Array([0x02]))).code)
        .to.equal(CODES.VERSION_MISMATCH);
      // tag 16 = field 2, wire 0 — present, but with no value byte after it.
      expect(entryOf(() => parse(new Uint8Array([0x04, 16]))).code)
        .to.equal(CODES.PAYLOAD_LENGTH_MISMATCH);
      // tag 17 = field 2, wire type 1 — not a wire type any field uses.
      expect(entryOf(() => parse(new Uint8Array([0x04, 17, 0x00]))).code)
        .to.equal(CODES.MALFORMED_ENCODING);
    });

    // FIELD_MAX_VALUE is one consensus bound enforced by one shared function on
    // both sides, so the identical verdict must come out of encode and parse.
    // Two flavours of it would be two bounds that can drift, which is the
    // failure the shared function exists to prevent.
    it('gives one identical OUT_OF_RANGE verdict from encode and from parse', () => {
      const fromEncode = entryOf(() => encode({ durationBucket1DiscountBp: 10001 }));
      const tampered = new Uint8Array([0x04, 16, ...encodeVarint(10001)]);
      const fromParse = entryOf(() => parse(tampered));

      for (const entry of [fromEncode, fromParse]) {
        expect(entry.code).to.equal(CODES.OUT_OF_RANGE);
        expect(entry.path).to.deep.equal(['fields', 'durationBucket1DiscountBp']);
        expect(entry.field).to.equal('fields.durationBucket1DiscountBp');
        expect(entry.meta).to.deep.equal({ maximum: 10000, actual: 10001 });
        expect(entry.value).to.equal(10001);
      }
    });

    it('leaves the encode-only failures bare', () => {
      // @ts-expect-error a caller in plain JavaScript can pass a field name no message defines
      expect(() => encode({ bogusField: 42 })).to.not.throw(ValidationError);
      // @ts-expect-error a caller in plain JavaScript can pass a non-object
      expect(() => encode(null)).to.not.throw(ValidationError);
      expect(() => encode({ fiatMarkupBp: -1 })).to.not.throw(ValidationError);
      // @ts-expect-error a caller in plain JavaScript can pass a non-Uint8Array
      expect(() => parse('0x04')).to.not.throw(ValidationError);
    });
  });
});
