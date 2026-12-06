import { createHash } from 'node:crypto';
import { assert, expect } from 'chai';
import {
  GENERATION_RECORD_DOMAIN, GENERATION_ROLES, generationRecordText, generationRecordHash, generationRecordWellFormed,
} from '../src/ownerGenerationRecord.js';
import {
  compareOwnerSigned, outranks, manifestRank, generationRecordRank,
} from '../src/ownerSignedOrder.js';
import { ownerSignedIsValid, signedInOwnership } from '../src/ownerSignedValidity.js';

const IDENTITY = `b${'a'.repeat(51)}q`;
/**
 * @param {Partial<import('../src/types.js').OwnerGenerationRecord>} [overrides]
 * @returns {import('../src/types.js').OwnerGenerationRecord}
 */
function record(overrides = {}) {
  return {
    identity: IDENTITY, role: 'master', generation: 2, height: 2_900_000, at: 1_700_000_000, ownedFrom: 2_800_000, ...overrides,
  };
}

describe('the owner generation record', () => {
  it('signs identity, role, generation, height, signing time and ownership height, in that order', () => {
    expect(generationRecordText(record())).to.equal(
      `${GENERATION_RECORD_DOMAIN}:${IDENTITY}|master|2|2900000|1700000000|2800000`,
    );
    expect(GENERATION_ROLES).to.deep.equal({ MASTER: 'master', FOUNDER: 'founder' });
  });

  it('has no text when a field is missing, of another type, or would corrupt the framing', () => {
    const absent = record();
    // @ts-expect-error a caller in plain JavaScript can leave out a field
    delete absent.ownedFrom;
    expect(generationRecordText(absent)).to.equal(null);
    expect(generationRecordText({ ...record(), generation: '2' })).to.not.equal(null);
    // @ts-expect-error a caller in plain JavaScript can pass a field of another type
    expect(generationRecordText(record({ generation: null }))).to.equal(null);
    expect(generationRecordText(record({ role: 'mas|ter' }))).to.equal(null);
    // @ts-expect-error a caller in plain JavaScript can pass no record
    expect(generationRecordText(null)).to.equal(null);
  });

  it('hashes the signed text as sha256 and 64 hex, and differs when any field does', () => {
    const r = record();
    const text = generationRecordText(r);
    assert.isNotNull(text);
    const expected = `sha256:${createHash('sha256').update(text).digest('hex')}`;
    expect(generationRecordHash(r)).to.equal(expected);
    /** @type {[string, Partial<import('../src/types.js').OwnerGenerationRecord>][]} */
    const changes = [['generation', { generation: 3 }], ['ownedFrom', { ownedFrom: 1 }], ['role', { role: 'founder' }],
      ['height', { height: 1 }], ['at', { at: 1 }], ['identity', { identity: 'myapp' }]];
    for (const [field, change] of changes) {
      expect(generationRecordHash(record(change)), field).to.not.equal(expected);
    }
    expect(generationRecordHash(record({ role: 'a|b' }))).to.equal(null);
  });

  it('is well formed with a name or an identity, a role, a generation from 1, heights from 1, and an ownership height from 1', () => {
    expect(generationRecordWellFormed(record())).to.equal(true);
    expect(generationRecordWellFormed(record({ identity: 'myapp' }))).to.equal(true);
    expect(generationRecordWellFormed(record({ role: 'founder', generation: 1 }))).to.equal(true);
    /** @type {Record<string, unknown>[]} */
    const bad = [
      { identity: '' }, { identity: '-x' }, { identity: 'a'.repeat(201) }, { role: '' }, { role: 'a b' },
      { generation: 0 }, { generation: 1.5 }, { height: 0 }, { at: 'now' }, { ownedFrom: 0 }, { ownedFrom: -1 }, { ownedFrom: undefined },
    ];
    for (const b of bad) {
      expect(generationRecordWellFormed({ ...record(), ...b }), JSON.stringify(b)).to.equal(false);
    }
    expect(generationRecordWellFormed(null)).to.equal(false);
  });
});

describe('the order of what an owner signed', () => {
  it('ranks by ownership height first, and by number within one ownership', () => {
    expect(compareOwnerSigned({ ownedFrom: 10, number: 1 }, { ownedFrom: 5, number: 2 ** 53 - 1 })).to.be.greaterThan(0);
    expect(compareOwnerSigned({ ownedFrom: 5, number: 3 }, { ownedFrom: 5, number: 2 })).to.be.greaterThan(0);
    expect(compareOwnerSigned({ ownedFrom: 5, number: 2 }, { ownedFrom: 5, number: 3 })).to.be.lessThan(0);
    expect(compareOwnerSigned({ ownedFrom: 5, number: 2 }, { ownedFrom: 5, number: 2 })).to.equal(0);
    expect(outranks({ ownedFrom: 10, number: 1 }, { ownedFrom: 5, number: 9 })).to.equal(true);
    expect(outranks({ ownedFrom: 5, number: 9 }, { ownedFrom: 10, number: 1 })).to.equal(false);
    expect(outranks({ ownedFrom: 5, number: 2 }, { ownedFrom: 5, number: 2 })).to.equal(false);
  });

  it('reads a manifest by its version and a record by its generation', () => {
    expect(manifestRank({ ownedFrom: 7, version: 4 })).to.deep.equal({ ownedFrom: 7, number: 4 });
    expect(generationRecordRank(record({ ownedFrom: 7, generation: 3 }))).to.deep.equal({ ownedFrom: 7, number: 3 });
  });

  it('an owner holding the app a second time outranks their first-ownership records', () => {
    expect(outranks({ ownedFrom: 20, number: 1 }, { ownedFrom: 10, number: 50 })).to.equal(true);
  });
});

describe('when a record an owner signed is valid for a listed app', () => {
  const hash = `sha256:${'c'.repeat(64)}`;
  const signed = { identity: IDENTITY, hash, ownedFrom: 500 };
  /** @param {Partial<Parameters<typeof ownerSignedIsValid>[1]>} fields */
  const listed = (fields) => ({
    appIdentity: IDENTITY, listedOwnerSigned: false, ownedFrom: 500, original: false, namedHash: null, ...fields,
  });
  it('is valid when the listed owner signed it in the listed ownership', () => {
    expect(ownerSignedIsValid(signed, listed({ listedOwnerSigned: true }))).to.equal(true);
  });
  // An owner who sells the app and buys it back holds a new ownership; what
  // they signed in the earlier one is not theirs to stand on again.
  it('is invalid when the listed owner signed it in an earlier ownership', () => {
    expect(ownerSignedIsValid(signed, listed({ listedOwnerSigned: true, ownedFrom: 900 }))).to.equal(false);
    // @ts-expect-error a caller in plain JavaScript can pass a record without its ownership height
    expect(ownerSignedIsValid({ identity: IDENTITY, hash }, listed({ listedOwnerSigned: true }))).to.equal(false);
  });
  // A registration's manifest is signed before its height exists, at 0; it
  // belongs to the app's original ownership and to no later one.
  it('counts a record signed at 0 in the app\'s original ownership, and in no later one', () => {
    const registered = { identity: IDENTITY, hash, ownedFrom: 0 };
    expect(ownerSignedIsValid(registered, listed({ listedOwnerSigned: true, original: true }))).to.equal(true);
    expect(ownerSignedIsValid(registered, listed({ listedOwnerSigned: true, original: false }))).to.equal(false);
    expect(signedInOwnership(500, { from: 500, original: false })).to.equal(true);
    expect(signedInOwnership(0, { from: 500, original: true })).to.equal(true);
    expect(signedInOwnership(0, { from: 500, original: false })).to.equal(false);
    expect(signedInOwnership(400, { from: 500, original: true })).to.equal(false);
    // @ts-expect-error a caller in plain JavaScript can pass no ownership height
    expect(signedInOwnership(undefined, { from: 500, original: true })).to.equal(false);
    expect(signedInOwnership(500, null)).to.equal(false);
  });

  it('is valid when the listed spec names its hash, whoever signed it and in whichever ownership', () => {
    expect(ownerSignedIsValid(signed, listed({ namedHash: hash, ownedFrom: 900 }))).to.equal(true);
  });
  it('is invalid when neither holds', () => {
    expect(ownerSignedIsValid(signed, listed({}))).to.equal(false);
    expect(ownerSignedIsValid(signed, listed({ namedHash: `sha256:${'d'.repeat(64)}` }))).to.equal(false);
  });
  it('is invalid for another identity, even signed by the listed owner or named', () => {
    const other = { identity: `b${'b'.repeat(51)}a`, hash, ownedFrom: 500 };
    expect(ownerSignedIsValid(other, listed({ listedOwnerSigned: true, namedHash: hash }))).to.equal(false);
  });
  it('is invalid without a hash to match, and without inputs', () => {
    expect(ownerSignedIsValid({ identity: IDENTITY, hash: '', ownedFrom: 500 }, listed({ namedHash: '' }))).to.equal(false);
    // @ts-expect-error a caller in plain JavaScript can pass no record
    expect(ownerSignedIsValid(null, listed({ listedOwnerSigned: true }))).to.equal(false);
    // @ts-expect-error a caller in plain JavaScript can pass no listing
    expect(ownerSignedIsValid(signed, null)).to.equal(false);
  });
});
