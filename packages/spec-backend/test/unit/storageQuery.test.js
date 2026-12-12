import { expect } from 'chai';
import {
  compareValues, isNewerThan, mergeNewerAnswers, queryMatches, valueAt,
} from '../../src/provider/query.js';
import { InMemoryStorageProvider } from '../../src/testing/InMemoryStorageProvider.js';
import * as backend from '../../src/index.js';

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

  it('compares a range as MongoDB does: a number with a number, a string with a string', () => {
    expect(queryMatches(record, { n: { gt: 4 } })).to.equal(true);
    expect(queryMatches(record, { name: { gte: 'a', lt: 'b' } })).to.equal(true);
    expect(queryMatches(record, { n: { gt: '4' } })).to.equal(false);
    expect(queryMatches(record, { name: { lt: 1 } })).to.equal(false);
    expect(queryMatches({ n: Infinity }, { n: { gte: Infinity } })).to.equal(true);
    expect(queryMatches({ n: Number.NaN }, { n: { gte: 0 } })).to.equal(false);
    expect(queryMatches({ at: new Date(2) }, { at: { gt: new Date(1) } })).to.equal(true);
    expect(queryMatches({ at: new Date(2) }, { at: { gt: 1 } })).to.equal(false);
  });

  it('refuses an in or an or that is not a list', () => {
    expect(() => queryMatches(record, { n: { in: 5 } })).to.throw('in takes a list');
    expect(() => queryMatches(record, { or: { n: 5 } })).to.throw('or takes a list of queries');
  });

  it('refuses an operator it does not define', () => {
    expect(() => queryMatches(record, { n: { gt: 1, regex: 'x' } })).to.throw();
  });

  it('matches startsWith on a string, or on a string an array holds, and on nothing else', () => {
    expect(queryMatches(record, { name: { startsWith: '' } })).to.equal(true);
    expect(queryMatches({ k: 'ip:1.2.3.4' }, { k: { startsWith: 'ip:' } })).to.equal(true);
    expect(queryMatches({ k: 'ip:1.2.3.4' }, { k: { startsWith: 'ip:1.2.3.45' } })).to.equal(false);
    expect(queryMatches({ k: 'xip:' }, { k: { startsWith: 'ip:' } })).to.equal(false);
    expect(queryMatches(record, { tags: { startsWith: 'y' } })).to.equal(true);
    expect(queryMatches(record, { n: { startsWith: '5' } })).to.equal(false);
    expect(queryMatches(record, { gone: { startsWith: '' } })).to.equal(false);
    expect(() => queryMatches(record, { name: { startsWith: 5 } })).to.throw('startsWith takes a string');
  });
});

describe('StorageProvider value order', () => {
  it('orders by kind, then by value: absent and null, numbers, strings, objects, booleans, Dates', () => {
    const ordered = [undefined, -1, 2, 'a', 'b', { x: 1 }, false, true, new Date(1), new Date(2)];
    ordered.forEach((value, i) => ordered.slice(i + 1).forEach((later) => {
      expect(compareValues(value, later)).to.be.below(0);
      expect(compareValues(later, value)).to.be.above(0);
    }));
    expect(compareValues(null, undefined)).to.equal(0);
    expect(compareValues(new Date(3), new Date(3))).to.equal(0);
  });
});

describe('StorageProvider.mergeNewer order', () => {
  const order = [{ field: 'g', absent: 0 }, { field: 'at', absent: new Date(0) }];

  it('is decided by the first field that differs, and a record equal on every field is not newer', () => {
    expect(isNewerThan(order, { g: 1, at: new Date(1) }, { g: 0, at: new Date(9) })).to.equal(true);
    expect(isNewerThan(order, { g: 0, at: new Date(9) }, { g: 1, at: new Date(1) })).to.equal(false);
    expect(isNewerThan(order, { g: 1, at: new Date(2) }, { g: 1, at: new Date(1) })).to.equal(true);
    expect(isNewerThan(order, { g: 1, at: new Date(1) }, { g: 1, at: new Date(1) })).to.equal(false);
  });

  it('counts a field absent or null, in either record or with no record held, as its absent value', () => {
    expect(isNewerThan(order, { at: new Date(1) }, { g: null, at: new Date(0) })).to.equal(true);
    expect(isNewerThan(order, { g: 0, at: new Date(0) }, null)).to.equal(false);
    expect(isNewerThan(order, { g: 0, at: new Date(1) }, null)).to.equal(true);
    expect(isNewerThan(order, { g: null, at: new Date(1) }, { at: new Date(1) })).to.equal(false);
  });

  it('is exported from the package, with the record store and its field checks', () => {
    expect(backend.isNewerThan).to.equal(isNewerThan);
    expect(backend.mergeNewerAnswers).to.equal(mergeNewerAnswers);
    for (const name of ['RecordStore', 'required', 'optional', 'isString', 'isText', 'isNumber', 'isInteger', 'isBoolean', 'isDate', 'isObject', 'orNull', 'listOf', 'tableOf', 'shapeOf']) {
      expect(Reflect.get(backend, name), name).to.be.a('function');
    }
  });
});

describe('mergeNewerAnswers', () => {
  /** @param {number} initialSeed */
  const generator = (initialSeed) => {
    let seed = initialSeed;
    const rand = () => {
      seed = (seed + 0x6D2B79F5) | 0;
      let t = seed;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    /** @template T @param {readonly T[]} list @returns {T} */
    const pick = (list) => /** @type {T} */ (list[Math.floor(rand() * list.length)]);
    return { pick, chance: (/** @type {number} */ p) => rand() < p };
  };

  it('answers each write of a list as mergeNewer applying them one at a time does, from the records held before it', async () => {
    const { pick, chance } = generator(7);
    const orders = [
      [{ field: 'at', absent: new Date(0) }],
      [{ field: 'data.g', absent: 0 }, { field: 'rank', absent: 0 }, { field: 'at', absent: new Date(0) }],
      [{ field: 'first', absent: new Date(0) }],
    ];
    let newerSeen = 0;
    let olderSeen = 0;
    for (let sequence = 0; sequence < 300; sequence += 1) {
      const order = pick(orders);
      const provider = new InMemoryStorageProvider();
      const lists = Array.from({ length: 3 }, () => Array.from({ length: pick([1, 2, 4, 9]) }, (_, n) => {
        const id = pick(['a', 'b', 'c']);
        /** @type {Record<string, unknown>} */
        const record = { id, kind: 'e' };
        if (chance(0.9)) record['at'] = pick([null, new Date(1), new Date(2), new Date(3)]);
        if (chance(0.7)) record['data'] = chance(0.8) ? { g: pick([0, 1, 2, null]), n } : { n };
        if (chance(0.6)) record['rank'] = pick([0, 1, null]);
        return {
          query: chance(0.1) ? { id: { in: [id] }, kind: 'e' } : { id, kind: 'e' },
          record,
          always: { seen: n },
          ...(chance(0.5) ? { min: { first: pick([new Date(1), new Date(2), new Date(3)]) } } : {}),
        };
      }));
      for (const writes of lists) {
        // eslint-disable-next-line no-await-in-loop
        const held = await provider.find('s', {});
        const answered = mergeNewerAnswers(order, writes, held);
        // eslint-disable-next-line no-await-in-loop
        const applied = await provider.mergeNewer('s', order, writes);
        expect(answered, `sequence ${sequence}`).to.deep.equal(applied);
        answered.forEach((newer) => { if (newer) newerSeen += 1; else olderSeen += 1; });
      }
    }
    expect(newerSeen).to.be.above(300);
    expect(olderSeen).to.be.above(300);
  });

  it('leaves the records it is given as they were', () => {
    const held = [{ id: 'a', at: new Date(1) }];
    mergeNewerAnswers([{ field: 'at', absent: new Date(0) }], [{ query: { id: 'a' }, record: { id: 'a', at: new Date(2) } }], held);
    expect(held).to.deep.equal([{ id: 'a', at: new Date(1) }]);
  });
});
