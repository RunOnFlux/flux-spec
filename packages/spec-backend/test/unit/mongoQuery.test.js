import { expect } from 'chai';
import { toMongoFilter, toMongoUpdate } from '../../src/provider/mongoQuery.js';
import * as backend from '../../src/index.js';

// What each filter matches in MongoDB is held to queryMatches by the hosts that
// run one (FluxOS's provider test, over the same records under every operator);
// here, the filters each query becomes.
describe('StorageProvider queries as MongoDB reads them', () => {
  const PRESENT_AND_NULL = { $type: 'null' };

  it('is exported from the package', () => {
    expect(backend.toMongoFilter).to.equal(toMongoFilter);
    expect(backend.toMongoUpdate).to.equal(toMongoUpdate);
  });

  it('matches everything for an empty query', () => {
    expect(toMongoFilter({})).to.deep.equal({});
    expect(toMongoFilter()).to.deep.equal({});
  });

  it('compares a value as it is, and null only with a field present and null', () => {
    expect(toMongoFilter({ k: 'a' })).to.deep.equal({ k: 'a' });
    expect(toMongoFilter({ 'nested.k': 2 })).to.deep.equal({ 'nested.k': 2 });
    expect(toMongoFilter({ k: null })).to.deep.equal({ k: PRESENT_AND_NULL });
  });

  it('lists values with in, and a listed null only for a field present and null', () => {
    expect(toMongoFilter({ k: { in: ['a', 'b'] } })).to.deep.equal({ k: { $in: ['a', 'b'] } });
    expect(toMongoFilter({ k: { in: ['a', null] } })).to.deep.equal({ $or: [{ k: { $in: ['a'] } }, { k: PRESENT_AND_NULL }] });
  });

  it('holds ne null for a field absent or not null', () => {
    expect(toMongoFilter({ k: { ne: 'a' } })).to.deep.equal({ k: { $ne: 'a' } });
    expect(toMongoFilter({ k: { ne: null } })).to.deep.equal({ k: { $not: PRESENT_AND_NULL } });
  });

  it('asks for a field present or absent with exists', () => {
    expect(toMongoFilter({ k: { exists: false } })).to.deep.equal({ k: { $exists: false } });
    expect(toMongoFilter({ k: { exists: true } })).to.deep.equal({ k: { $exists: true } });
  });

  it('holds every condition of a query, and every operator of a condition', () => {
    expect(toMongoFilter({ paid: true, txIndex: { exists: false } })).to.deep.equal({ $and: [{ paid: true }, { txIndex: { $exists: false } }] });
    expect(toMongoFilter({ n: { gte: 1, lt: 5 } })).to.deep.equal({ $and: [{ n: { $gte: 1 } }, { n: { $lt: 5 } }] });
  });

  it('holds one of the queries of an or, and none of an empty one', () => {
    expect(toMongoFilter({ or: [{ k: 'a' }, { n: { gt: 1 } }] })).to.deep.equal({ $or: [{ k: 'a' }, { n: { $gt: 1 } }] });
    expect(toMongoFilter({ or: [] })).to.deep.equal({ _id: { $exists: false } });
  });

  it('refuses a condition that mixes an operator with another key', () => {
    expect(() => toMongoFilter({ n: { gt: 1, regex: 'x' } })).to.throw(/mixes operators with regex/);
  });

  it('sets and unsets fields, and makes no update of a change that does neither', () => {
    expect(toMongoUpdate({ set: { 'a.b': 1 }, unset: ['c'] })).to.deep.equal({ $set: { 'a.b': 1 }, $unset: { c: '' } });
    expect(toMongoUpdate({ set: { a: 1 } })).to.deep.equal({ $set: { a: 1 } });
    expect(toMongoUpdate({ unset: ['c'] })).to.deep.equal({ $unset: { c: '' } });
    expect(toMongoUpdate({})).to.equal(null);
    expect(toMongoUpdate()).to.equal(null);
  });
});
