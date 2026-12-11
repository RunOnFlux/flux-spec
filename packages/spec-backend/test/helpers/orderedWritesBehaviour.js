import { expect } from 'chai';

/** @import { StorageProvider } from '../../src/provider/StorageProvider.js' */

// StorageProvider.replaceNewer and addOrSet as the port states them. Declared
// once, run by the unit tier on the in-memory provider and by the store tier on
// MongoDB through the package's own translations.

const t = (/** @type {number} */ minute) => new Date(Date.UTC(2026, 11, 11, 12, minute));

/**
 * @param {() => Promise<StorageProvider>} freshProvider - a provider over an empty store `s`, each call
 */
export function orderedWritesBehaviour(freshProvider) {
  /** @type {StorageProvider} */
  let provider;

  beforeEach(async () => {
    provider = await freshProvider();
  });

  const all = async () => (await provider.find('s', {}, { sort: { k: 1 } })).map(({ _id, ...rest }) => rest);

  describe('replaceNewer', () => {
    it('adds a record no record matches, and replaces one only with a record ordered after it', async () => {
      expect(await provider.replaceNewer('s', 'at', [{ query: { k: 'a' }, record: { k: 'a', at: t(1), v: 'first' } }])).to.equal(1);
      expect(await provider.replaceNewer('s', 'at', [{ query: { k: 'a' }, record: { k: 'a', at: t(2), v: 'second' } }])).to.equal(1);
      expect(await provider.replaceNewer('s', 'at', [{ query: { k: 'a' }, record: { k: 'a', at: t(1), v: 'older' } }])).to.equal(0);
      expect(await provider.replaceNewer('s', 'at', [{ query: { k: 'a' }, record: { k: 'a', at: t(2), v: 'equal' } }])).to.equal(0);
      expect(await all()).to.deep.equal([{ k: 'a', at: t(2), v: 'second' }]);
    });

    it('replaces the whole record: a field the newer record lacks is gone', async () => {
      await provider.replaceNewer('s', 'at', [{ query: { k: 'a' }, record: { k: 'a', at: t(1), extra: true } }]);
      await provider.replaceNewer('s', 'at', [{ query: { k: 'a' }, record: { k: 'a', at: t(2) } }]);
      expect(await all()).to.deep.equal([{ k: 'a', at: t(2) }]);
    });

    it('takes a held record without the field as older than any write', async () => {
      await provider.insert('s', [{ k: 'a', v: 'unordered' }]);
      expect(await provider.replaceNewer('s', 'at', [{ query: { k: 'a' }, record: { k: 'a', at: t(0) } }])).to.equal(1);
      expect(await all()).to.deep.equal([{ k: 'a', at: t(0) }]);
    });

    it('keeps the newest of a list, whichever order the list holds them in', async () => {
      const written = await provider.replaceNewer('s', 'at', [
        { query: { k: 'a' }, record: { k: 'a', at: t(3), v: 'newest' } },
        { query: { k: 'b' }, record: { k: 'b', at: t(1), v: 'b' } },
        { query: { k: 'a' }, record: { k: 'a', at: t(1), v: 'oldest' } },
        { query: { k: 'a' }, record: { k: 'a', at: t(2), v: 'middle' } },
      ]);
      expect(written).to.equal(2);
      expect(await all()).to.deep.equal([{ k: 'a', at: t(3), v: 'newest' }, { k: 'b', at: t(1), v: 'b' }]);
      expect(await provider.replaceNewer('s', 'at', [])).to.equal(0);
    });
  });

  describe('addOrSet', () => {
    it('refuses a write that both adds a field and sets a path through it', async () => {
      let refused = null;
      try { await provider.addOrSet('s', [{ query: { k: 'a' }, add: { k: 'a', m: { x: 1 } }, set: { 'm.y': 2 } }]); } catch (error) { refused = error; }
      expect(refused).to.be.an('error').with.property('message').that.matches(/m\.y is both added and set/);
      expect(await all()).to.deep.equal([]);
    });

    it('adds a record with the fields set when none matches, and sets only those fields after', async () => {
      expect(await provider.addOrSet('s', [{ query: { k: 'a' }, add: { k: 'a', at: t(1), held: { by: 'x' } }, set: { seen: false, 'meta.first': 1 } }])).to.equal(1);
      expect(await provider.addOrSet('s', [{ query: { k: 'a' }, add: { k: 'a', at: t(9), held: { by: 'y' } }, set: { seen: true, 'meta.again': 2 } }])).to.equal(0);
      expect(await all()).to.deep.equal([{ k: 'a', at: t(1), held: { by: 'x' }, seen: true, meta: { first: 1, again: 2 } }]);
    });

    it('adds a record once, however many writes of it a list holds', async () => {
      expect(await provider.addOrSet('s', [
        { query: { k: 'a' }, add: { k: 'a', n: 1 } },
        { query: { k: 'a' }, add: { k: 'a', n: 2 } },
        { query: { k: 'b' }, add: { k: 'b', n: 3 } },
      ])).to.equal(2);
      expect(await all()).to.deep.equal([{ k: 'a', n: 1 }, { k: 'b', n: 3 }]);
      expect(await provider.addOrSet('s', [])).to.equal(0);
    });
  });
}
