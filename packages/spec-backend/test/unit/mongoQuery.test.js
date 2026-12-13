import { expect } from 'chai';
import {
  toMongoFilter, toMongoUpdate, toMongoIndex, toMongoNewerWrite, toMongoAddOrSet, toMongoMergeWrite, toMongoMergeBatch,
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
    expect(backend.toMongoMergeWrite).to.equal(toMongoMergeWrite);
    expect(backend.toMongoMergeBatch).to.equal(toMongoMergeBatch);
  });

  it('writes startsWith as an anchored regular expression of the prefix, each special character escaped', () => {
    expect(toMongoFilter({ k: { startsWith: 'ip:' } })).to.deep.equal({ k: { $regex: '^ip:' } });
    expect(toMongoFilter({ k: { startsWith: 'a.b*c+d?e^f$g{h}i(j)k|l[m]n\\o' } }))
      .to.deep.equal({ k: { $regex: '^a\\.b\\*c\\+d\\?e\\^f\\$g\\{h\\}i\\(j\\)k\\|l\\[m\\]n\\\\o' } });
    expect(() => toMongoFilter({ k: { startsWith: 1 } })).to.throw('startsWith takes a string');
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

  it('adds with $inc and raises with $max', () => {
    expect(toMongoUpdate({ inc: { n: 1 }, max: { at: 5 } })).to.deep.equal({ $inc: { n: 1 }, $max: { at: 5 } });
    expect(toMongoUpdate({ set: { a: 1 }, inc: { 'b.c': -2 } })).to.deep.equal({ $set: { a: 1 }, $inc: { 'b.c': -2 } });
  });

  it('refuses a change naming a path twice, or an inc that is not a number', () => {
    expect(() => toMongoUpdate({ set: { a: 1 }, max: { a: 2 } })).to.throw('a changed twice');
    expect(() => toMongoUpdate({ unset: ['a'], inc: { 'a.b': 1 } })).to.throw('a and a.b changed twice');
    expect(() => toMongoUpdate({ inc: { n: /** @type {any} */ ('1') } })).to.throw('inc of n is not a number');
  });
});

describe('StorageProvider indexes as MongoDB reads them', () => {
  it('writes the fields ascending in order, unique when declared, and `where` as the partial filter', () => {
    expect(toMongoIndex({ fields: ['ip', 'type', 'dedupKey'], unique: true })).to.deep.equal({ key: { ip: 1, type: 1, dedupKey: 1 }, unique: true });
    expect(Object.keys(toMongoIndex({ fields: ['b', 'a'] }).key)).to.deep.equal(['b', 'a']);
    expect(toMongoIndex({ fields: ['appNames', 'expireAt'], where: { type: 'apprunning' } }))
      .to.deep.equal({ key: { appNames: 1, expireAt: 1 }, partialFilterExpression: { type: 'apprunning' } });
  });

  it('writes a null `where` as a field present and null, and an expiry as the TTL', () => {
    expect(toMongoIndex({ fields: ['expireAt'], where: { signer: null, kind: 'm' }, expireAfterSeconds: 0 })).to.deep.equal({
      key: { expireAt: 1 }, partialFilterExpression: { signer: { $type: 'null' }, kind: 'm' }, expireAfterSeconds: 0,
    });
    expect(toMongoIndex({ fields: ['createdAt'], expireAfterSeconds: 900 })).to.deep.equal({ key: { createdAt: 1 }, expireAfterSeconds: 900 });
  });

  it('refuses an expiry over more than one field, or of anything but whole seconds', () => {
    expect(() => toMongoIndex({ fields: ['a', 'b'], expireAfterSeconds: 1 })).to.throw('over one field');
    expect(() => toMongoIndex({ fields: ['a'], expireAfterSeconds: 0.5 })).to.throw('whole number of seconds');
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

  it('counts and raises with $inc and $max beside the fields set', () => {
    expect(toMongoAddOrSet({
      query: { k: 'a' }, add: { k: 'a' }, set: { seen: true }, inc: { n: 1 }, max: { at: 5 },
    }).updateOne.update).to.deep.equal({
      $setOnInsert: { k: 'a' }, $set: { seen: true }, $inc: { n: 1 }, $max: { at: 5 },
    });
    expect(() => toMongoAddOrSet({ query: { k: 'a' }, add: { k: 'a', n: 0 }, inc: { n: 1 } })).to.throw(/n is both added and set/);
  });

  it('writes a merge as an upserting pipeline over its identity, projecting the order fields', () => {
    const { filter, update, projection } = toMongoMergeWrite([{ field: 'data.g', absent: 0 }, { field: 'at', absent: 0 }], {
      query: { k: 'a' }, record: { k: 'a', at: 5, data: { g: 1 } }, always: { seen: 1 }, min: { first: 5 },
    });
    expect(filter).to.deep.equal({ k: 'a' });
    expect(projection).to.deep.equal({ _id: 0, 'data.g': 1, at: 1 });
    expect(update).to.be.an('array').with.length(1);
    expect(Object.keys(/** @type {Record<string, unknown>} */ (update[0]?.['$set']))).to.deep.equal(['k', 'at', 'data', 'seen', 'first']);
  });

  it('writes a list of merges as one read of their identities and one write each, reading the order and query fields', () => {
    const order = [{ field: 'data.g', absent: 0 }, { field: 'at', absent: 0 }];
    const writes = [
      { query: { k: 'a', 'id.n': 1 }, record: { k: 'a', at: 5 } },
      { query: { k: 'b', or: [{ alt: 1 }] }, record: { k: 'b', at: 6 } },
    ];
    const { filter, projection, operations } = toMongoMergeBatch(order, writes);
    expect(filter).to.deep.equal({ $or: writes.map((write) => toMongoMergeWrite(order, write).filter) });
    expect(projection).to.deep.equal({
      _id: 0, data: 1, at: 1, k: 1, id: 1, alt: 1,
    });
    expect(operations).to.deep.equal(writes.map((write) => {
      const { filter: one, update } = toMongoMergeWrite(order, write);
      return { updateOne: { filter: one, update, upsert: true } };
    }));
    expect(toMongoMergeBatch(order, []).filter).to.deep.equal({ _id: { $exists: false } });
  });

  it('refuses a merge with no order, a field that is not a path, or a path written twice', () => {
    expect(() => toMongoMergeWrite([], { query: {}, record: {} })).to.throw('at least one field');
    expect(() => toMongoMergeWrite([{ field: '$at', absent: 0 }], { query: {}, record: {} })).to.throw('$at is not a field path');
    expect(() => toMongoMergeWrite([{ field: 'at', absent: 0 }], { query: {}, record: { x: 1 }, min: { x: 1 } })).to.throw('x is written twice');
  });
});

describe('StorageProvider ordered writes', () => {
  it('are operations a provider implements', async () => {
    class Bare extends StorageProvider {}
    for (const [op, call] of /** @type {const} */ ([
      ['replaceNewer', () => new Bare().replaceNewer('s', 'at', [])],
      ['addOrSet', () => new Bare().addOrSet('s', [])],
      ['mergeNewer', () => new Bare().mergeNewer('s', [], [])],
      ['stream', async () => new Bare().stream('s', {})],
    ])) {
      let refused = null;
      try { await call(); } catch (error) { refused = error; }
      expect(refused).to.be.an('error').with.property('message', `Not implemented: ${op}`);
    }
  });
});
