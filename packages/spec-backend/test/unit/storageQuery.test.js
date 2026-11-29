import { expect } from 'chai';
import { queryMatches, valueAt } from '../../src/provider/query.js';

describe('StorageProvider queries', () => {
  const record = {
    name: 'a', n: 5, tags: ['x', 'y'], nested: { k: 'v' }, empty: null,
  };

  it('reads a nested field by dotted path', () => {
    expect(valueAt(record, 'nested.k')).to.equal('v');
    expect(valueAt(record, 'nested.missing')).to.equal(undefined);
    expect(valueAt(record, 'name.deeper')).to.equal(undefined);
  });

  it('matches equality, on an array field by membership', () => {
    expect(queryMatches(record, { name: 'a' })).to.equal(true);
    expect(queryMatches(record, { name: 'b' })).to.equal(false);
    expect(queryMatches(record, { tags: 'y' })).to.equal(true);
    expect(queryMatches(record, { 'nested.k': 'v' })).to.equal(true);
    expect(queryMatches(record, {})).to.equal(true);
  });

  it('matches in, ne and exists', () => {
    expect(queryMatches(record, { name: { in: ['b', 'a'] } })).to.equal(true);
    expect(queryMatches(record, { tags: { in: ['z', 'x'] } })).to.equal(true);
    expect(queryMatches(record, { name: { in: [] } })).to.equal(false);
    expect(queryMatches(record, { name: { ne: 'a' } })).to.equal(false);
    expect(queryMatches(record, { tags: { ne: 'z' } })).to.equal(true);
    expect(queryMatches(record, { empty: { exists: true } })).to.equal(true);
    expect(queryMatches(record, { gone: { exists: false } })).to.equal(true);
    expect(queryMatches(record, { gone: { exists: true } })).to.equal(false);
  });

  it('matches ranges, combined, and never on an absent field', () => {
    expect(queryMatches(record, { n: { gt: 4, lte: 5 } })).to.equal(true);
    expect(queryMatches(record, { n: { gt: 5 } })).to.equal(false);
    expect(queryMatches(record, { n: { gte: 5, lt: 6 } })).to.equal(true);
    expect(queryMatches(record, { gone: { lt: 10 } })).to.equal(false);
    expect(queryMatches(record, { empty: { lt: 10 } })).to.equal(false);
  });

  it('matches or when one branch holds, with the other conditions', () => {
    expect(queryMatches(record, { or: [{ name: 'b' }, { n: 5 }] })).to.equal(true);
    expect(queryMatches(record, { or: [{ name: 'b' }, { n: 6 }] })).to.equal(false);
    expect(queryMatches(record, { name: 'b', or: [{ n: 5 }] })).to.equal(false);
  });

  it('refuses an operator it does not define', () => {
    expect(() => queryMatches(record, { n: { gt: 1, regex: 'x' } })).to.throw();
  });
});
