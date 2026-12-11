import { expect } from 'chai';

/** @import { StorageProvider } from '../../src/provider/StorageProvider.js' */

// StorageProvider's `inc` and `max` changes, the `startsWith` query and
// `stream`, as the port states them. Declared once, run by the unit tier on the
// in-memory provider and by the store tier on MongoDB through the package's own
// translations.

const t = (/** @type {number} */ minute) => new Date(Date.UTC(2026, 11, 11, 12, minute));

/**
 * @param {() => Promise<StorageProvider>} freshProvider - a provider over an empty store `s`, each call
 */
export function storageChangesBehaviour(freshProvider) {
  /** @type {StorageProvider} */
  let provider;

  beforeEach(async () => {
    provider = await freshProvider();
  });

  const all = async () => provider.find('s', {}, { sort: { k: 1 } });

  /**
   * @param {() => Promise<unknown>} call
   * @returns {Promise<unknown>}
   */
  const refusal = async (call) => {
    try { await call(); } catch (error) { return error; }
    return null;
  };

  describe('inc', () => {
    it('adds to a field, an absent one counting as 0, by dotted path', async () => {
      await provider.insert('s', [{ k: 'a', n: 2, m: { c: 1 } }, { k: 'b' }]);
      expect(await provider.update('s', {}, { inc: { n: 3, 'm.c': -1 } })).to.equal(2);
      expect(await all()).to.deep.equal([{ k: 'a', n: 5, m: { c: 0 } }, { k: 'b', n: 3, m: { c: -1 } }]);
    });

    it('refuses a field that holds anything but a number, and leaves the record as it was', async () => {
      await provider.insert('s', [{ k: 'a', n: 'x', seen: false }]);
      expect(await refusal(() => provider.update('s', { k: 'a' }, { set: { seen: true }, inc: { n: 1 } }))).to.be.an('error');
      expect(await all()).to.deep.equal([{ k: 'a', n: 'x', seen: false }]);
    });
  });

  describe('max', () => {
    it('keeps the larger of the held value and the one given, and takes the given one where none is held', async () => {
      await provider.insert('s', [{ k: 'a', at: t(5), n: 7 }, { k: 'b', at: t(1) }, { k: 'c', n: null }]);
      await provider.update('s', {}, { max: { at: t(3), n: 4 } });
      expect(await all()).to.deep.equal([{ k: 'a', at: t(5), n: 7 }, { k: 'b', at: t(3), n: 4 }, { k: 'c', at: t(3), n: 4 }]);
    });
  });

  describe('a change', () => {
    it('refuses one naming a path twice, or a path and one it runs through', async () => {
      await provider.insert('s', [{ k: 'a' }]);
      expect(await refusal(() => provider.update('s', {}, { set: { n: 1 }, inc: { n: 1 } }))).to.be.an('error').with.property('message').that.matches(/n changed twice/);
      expect(await refusal(() => provider.update('s', {}, { max: { m: 1 }, inc: { 'm.c': 1 } }))).to.be.an('error').with.property('message').that.matches(/m and m\.c changed twice/);
      expect(await all()).to.deep.equal([{ k: 'a' }]);
    });
  });

  describe('addOrSet with inc and max', () => {
    it('adds a record with the counts and maxima given, and moves them on a record held', async () => {
      const keep = (/** @type {number} */ minute) => ({
        query: { k: 'a' }, add: { k: 'a', first: t(minute) }, set: { last: t(minute) }, inc: { count: 1 }, max: { latest: t(minute) },
      });
      expect(await provider.addOrSet('s', [keep(4)])).to.equal(1);
      expect(await provider.addOrSet('s', [keep(2), keep(6)])).to.equal(0);
      expect(await all()).to.deep.equal([{
        k: 'a', first: t(4), last: t(6), count: 3, latest: t(6),
      }]);
    });

    it('refuses a write that adds a field it also counts', async () => {
      expect(await refusal(() => provider.addOrSet('s', [{ query: { k: 'a' }, add: { k: 'a', count: 0 }, inc: { count: 1 } }])))
        .to.be.an('error').with.property('message').that.matches(/count is both added and set/);
      expect(await all()).to.deep.equal([]);
    });
  });

  describe('startsWith', () => {
    it('holds for a string that begins with the prefix, each character of it as written', async () => {
      await provider.insert('s', [
        { k: 'a', key: 'masterlease:app/role' },
        { k: 'b', key: 'masterlease:app/role2' },
        { k: 'c', key: 'masterlease:appx/role' },
        { k: 'd', key: 'masterlease:a.p/role' },
        { k: 'e', key: 'xmasterlease:app/role' },
        { k: 'f', key: 7 },
        { k: 'g', key: ['other', 'ip:1.2.3.4:16127'] },
        { k: 'h', key: 'ip:(1)+[2]' },
      ]);
      const keys = async (/** @type {string} */ prefix) => (await provider.find('s', { key: { startsWith: prefix } }, { sort: { k: 1 } })).map((r) => r['k']);
      expect(await keys('masterlease:app/')).to.deep.equal(['a', 'b']);
      expect(await keys('masterlease:a.p')).to.deep.equal(['d']);
      expect(await keys('ip:')).to.deep.equal(['g', 'h']);
      expect(await keys('ip:(1)+[2]')).to.deep.equal(['h']);
      expect(await keys('')).to.deep.equal(['a', 'b', 'c', 'd', 'e', 'g', 'h']);
    });

    it('takes a string only', async () => {
      await provider.insert('s', [{ k: 'a', key: '7' }]);
      expect(await refusal(() => provider.find('s', { key: { startsWith: /** @type {any} */ (7) } }))).to.be.an('error').with.property('message').that.matches(/startsWith takes a string/);
    });
  });

  describe('stream', () => {
    it('hands out the records find answers, in its order, with only the fields named', async () => {
      await provider.insert('s', [{ k: 'b', n: 2, x: 1 }, { k: 'a', n: 1, x: 1 }, { k: 'c', n: 3, x: 1 }, { k: 'd', n: 4, x: 0 }]);
      /** @type {Array<Record<string, unknown>>} */
      const streamed = [];
      for await (const record of provider.stream('s', { x: 1 }, { sort: { n: -1 }, fields: ['k'], limit: 2 })) streamed.push(record);
      expect(streamed).to.deep.equal([{ k: 'c' }, { k: 'b' }]);
      expect(streamed).to.deep.equal(await provider.find('s', { x: 1 }, { sort: { n: -1 }, fields: ['k'], limit: 2 }));
    });
  });

  describe('indexes', () => {
    it('take an expiry over one field, and a null where', async () => {
      await provider.ensureIndexes('s', [
        { fields: ['expireAt'], expireAfterSeconds: 0 },
        { fields: ['heldUntil'], expireAfterSeconds: 900, where: { signer: null } },
      ]);
    });

    it('refuse an expiry over two fields, or of anything but whole seconds', async () => {
      expect(await refusal(() => provider.ensureIndexes('s', [{ fields: ['a', 'b'], expireAfterSeconds: 1 }]))).to.be.an('error').with.property('message').that.matches(/over one field/);
      expect(await refusal(() => provider.ensureIndexes('s', [{ fields: ['a'], expireAfterSeconds: 1.5 }]))).to.be.an('error').with.property('message').that.matches(/whole number of seconds/);
      expect(await refusal(() => provider.ensureIndexes('s', [{ fields: ['a'], expireAfterSeconds: -1 }]))).to.be.an('error').with.property('message').that.matches(/whole number of seconds/);
    });
  });
}
