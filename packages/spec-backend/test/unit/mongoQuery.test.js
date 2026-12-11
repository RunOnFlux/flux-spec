import { expect } from 'chai';
import {
  toMongoFilter, toMongoUpdate, toMongoIndex, toMongoNewerWrite, toMongoAddOrSet,
} from '../../src/provider/mongoQuery.js';
import { StorageProvider } from '../../src/provider/StorageProvider.js';
import * as backend from '../../src/index.js';

// What each filter matches in MongoDB is held to queryMatches by the hosts that
// run one (FluxOS's provider test, over the same records under every operator);
// here, the filters each query becomes.
describe('StorageProvider queries as MongoDB reads them', () => {
  const PRESENT_AND_NULL = { $type: 'null' };

  it('is exported from the package', () => {
    expect(backend.toMongoFilter).to.equal(toMongoFilter);
    expect(backend.toMongoIndex).to.equal(toMongoIndex);
    expect(backend.toMongoUpdate).to.equal(toMongoUpdate);
    expect(backend.toMongoNewerWrite).to.equal(toMongoNewerWrite);
    expect(backend.toMongoAddOrSet).to.equal(toMongoAddOrSet);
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

describe('StorageProvider indexes as MongoDB reads them', () => {
  it('writes the fields ascending in order, unique when declared, and `where` as the partial filter', () => {
    expect(toMongoIndex({ fields: ['ip', 'type', 'dedupKey'], unique: true })).to.deep.equal({ key: { ip: 1, type: 1, dedupKey: 1 }, unique: true });
    expect(Object.keys(toMongoIndex({ fields: ['b', 'a'] }).key)).to.deep.equal(['b', 'a']);
    expect(toMongoIndex({ fields: ['appNames', 'expireAt'], where: { type: 'apprunning' } }))
      .to.deep.equal({ key: { appNames: 1, expireAt: 1 }, partialFilterExpression: { type: 'apprunning' } });
  });

  it('takes equality conditions only in `where`', () => {
    expect(() => toMongoIndex({ fields: ['a'], where: /** @type {any} */ ({ type: { $ne: 'x' } }) })).to.throw(/equality conditions only/);
  });
});

describe('StorageProvider.aggregate', () => {
  it('is an operation a provider implements', async () => {
    class Bare extends StorageProvider {}
    let refused = null;
    try { await new Bare().aggregate('s', []); } catch (error) { refused = error; }
    expect(refused).to.be.an('error').with.property('message', 'Not implemented: aggregate');
  });
});

describe('StorageProvider ordered writes as MongoDB takes them', () => {
  it('writes a newer-wins write as an upsert on its identity', () => {
    const { updateOne } = toMongoNewerWrite('at', { query: { k: 'a', r: null }, record: { k: 'a', r: null, at: 5 } });
    expect(updateOne.filter).to.deep.equal({ $and: [{ k: 'a' }, { r: { $type: 'null' } }] });
    expect(updateOne.upsert).to.equal(true);
    expect(updateOne.update).to.be.an('array').with.length(1);
  });

  it('takes the ordering field as a field path', () => {
    expect(() => toMongoNewerWrite('$at', { query: { k: 'a' }, record: { k: 'a' } })).to.throw(/field path/);
  });

  it('adds on insert and sets either way, and refuses a field both added and set', () => {
    expect(toMongoAddOrSet({ query: { k: 'a' }, add: { k: 'a', n: 1 }, set: { seen: true } }).updateOne).to.deep.equal({
      filter: { k: 'a' }, update: { $setOnInsert: { k: 'a', n: 1 }, $set: { seen: true } }, upsert: true,
    });
    expect(toMongoAddOrSet({ query: { k: 'a' }, add: { k: 'a' } }).updateOne.update).to.deep.equal({ $setOnInsert: { k: 'a' } });
    expect(() => toMongoAddOrSet({ query: { k: 'a' }, add: { k: 'a', m: { x: 1 } }, set: { 'm.y': 2 } })).to.throw(/m.y is both added and set/);
  });
});

describe('StorageProvider ordered writes', () => {
  it('are operations a provider implements', async () => {
    class Bare extends StorageProvider {}
    for (const [op, call] of /** @type {const} */ ([
      ['replaceNewer', () => new Bare().replaceNewer('s', 'at', [])],
      ['addOrSet', () => new Bare().addOrSet('s', [])],
    ])) {
      let refused = null;
      try { await call(); } catch (error) { refused = error; }
      expect(refused).to.be.an('error').with.property('message', `Not implemented: ${op}`);
    }
  });
});
