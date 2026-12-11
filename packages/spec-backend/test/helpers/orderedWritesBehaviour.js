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

  describe('mergeNewer', () => {
    const byTime = [{ field: 'at', absent: new Date(0) }];
    const ordinals = [{ field: 'data.generation', absent: 0 }, { field: 'rank', absent: 0 }, { field: 'data.epoch', absent: -1 }, { field: 'at', absent: new Date(0) }];

    it('answers per write whether its record was newer, and adds a record no record matches', async () => {
      expect(await provider.mergeNewer('s', byTime, [
        { query: { k: 'a' }, record: { k: 'a', at: t(2), v: 'second' } },
        { query: { k: 'a' }, record: { k: 'a', at: t(1), v: 'first' } },
        { query: { k: 'a' }, record: { k: 'a', at: t(2), v: 'equal' } },
        { query: { k: 'a' }, record: { k: 'a', at: t(3), v: 'third' } },
        { query: { k: 'b' }, record: { k: 'b', at: t(1) } },
      ])).to.deep.equal([true, false, false, true, true]);
      expect(await provider.mergeNewer('s', byTime, [])).to.deep.equal([]);
      expect(await all()).to.deep.equal([{ k: 'a', at: t(3), v: 'third' }, { k: 'b', at: t(1) }]);
    });

    it('writes a newer record field by field, keeping the held fields it does not name', async () => {
      await provider.mergeNewer('s', byTime, [{ query: { k: 'a' }, record: { k: 'a', at: t(1), v: 'old', kept: true } }]);
      await provider.mergeNewer('s', byTime, [{ query: { k: 'a' }, record: { k: 'a', at: t(2), v: 'new' } }]);
      expect(await all()).to.deep.equal([{ k: 'a', at: t(2), v: 'new', kept: true }]);
    });

    it('fills from an older record only the held fields that are absent or null', async () => {
      await provider.insert('s', [{ k: 'a', at: t(5), v: 'held', gap: null }]);
      expect(await provider.mergeNewer('s', byTime, [{ query: { k: 'a' }, record: { k: 'a', at: t(1), v: 'older', gap: 'filled', extra: 1 } }])).to.deep.equal([false]);
      expect(await all()).to.deep.equal([{ k: 'a', at: t(5), v: 'held', gap: 'filled', extra: 1 }]);
    });

    it('takes a held record without the order fields as holding their absent values', async () => {
      await provider.insert('s', [{ k: 'a', v: 'unordered' }]);
      expect(await provider.mergeNewer('s', byTime, [{ query: { k: 'a' }, record: { k: 'a', at: new Date(0), v: 'epoch' } }])).to.deep.equal([false]);
      expect(await provider.mergeNewer('s', byTime, [{ query: { k: 'a' }, record: { k: 'a', at: t(0), v: 'ordered' } }])).to.deep.equal([true]);
      expect(await all()).to.deep.equal([{ k: 'a', at: t(0), v: 'ordered' }]);
    });

    it('orders by the first field that differs, a record without one counting as its absent value', async () => {
      const lease = (/** @type {number|undefined} */ generation, /** @type {number} */ rank, /** @type {number} */ epoch, /** @type {number} */ minute) => ({
        query: { k: 'a' },
        record: {
          k: 'a', data: generation === undefined ? { epoch } : { generation, epoch }, rank, at: t(minute),
        },
      });
      expect(await provider.mergeNewer('s', ordinals, [
        lease(undefined, 0, 1, 5),
        lease(0, 0, 1, 4),
        lease(0, 0, 1, 6),
        lease(0, 1, 1, 1),
        lease(0, 0, 9, 9),
        lease(0, 1, 2, 0),
        lease(1, 0, 1, 0),
        lease(0, 1, 9, 9),
      ])).to.deep.equal([true, false, true, true, false, true, true, false]);
      expect(await all()).to.deep.equal([{
        k: 'a', data: { generation: 1, epoch: 1 }, rank: 0, at: t(0),
      }]);
    });

    it('sets `always` either way, and lowers `min` either way', async () => {
      const move = (/** @type {number} */ minute, /** @type {number} */ received) => ({
        query: { k: 'a' }, record: { k: 'a', at: t(minute) }, always: { receivedAt: t(received), expireAt: null }, min: { firstAt: t(minute) },
      });
      expect(await provider.mergeNewer('s', byTime, [move(5, 10), move(3, 11), move(7, 12)])).to.deep.equal([true, false, true]);
      expect(await all()).to.deep.equal([{
        k: 'a', at: t(7), receivedAt: t(12), expireAt: null, firstAt: t(3),
      }]);
    });

    it('writes a value as given, a string that reads as an expression included', async () => {
      await provider.mergeNewer('s', byTime, [{ query: { k: 'a' }, record: { k: 'a', at: t(1), v: '$at' } }]);
      await provider.mergeNewer('s', byTime, [{ query: { k: 'a' }, record: { k: 'a', at: t(0), w: '$k' } }]);
      expect(await all()).to.deep.equal([{
        k: 'a', at: t(1), v: '$at', w: '$k',
      }]);
    });

    it('refuses an empty order, and a write naming a path twice', async () => {
      let refused = null;
      try { await provider.mergeNewer('s', [], [{ query: { k: 'a' }, record: { k: 'a' } }]); } catch (error) { refused = error; }
      expect(refused).to.be.an('error').with.property('message').that.matches(/at least one field/);
      refused = null;
      try { await provider.mergeNewer('s', byTime, [{ query: { k: 'a' }, record: { k: 'a', at: t(1) }, always: { at: t(2) } }]); } catch (error) { refused = error; }
      expect(refused).to.be.an('error').with.property('message').that.matches(/at is written twice/);
      expect(await all()).to.deep.equal([]);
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
