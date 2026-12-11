import { expect } from 'chai';
import { InMemoryStorageProvider } from '../../src/testing/index.js';
import { orderedWritesBehaviour } from '../helpers/orderedWritesBehaviour.js';
import { storageChangesBehaviour } from '../helpers/storageChangesBehaviour.js';

describe('InMemoryStorageProvider', () => {
  it('sets and unsets fields by dotted path, creating the path and leaving the rest', async () => {
    const store = new InMemoryStorageProvider();
    await store.insert('s', [{ k: 'a', resources: { components: { web: { image: 'x', volume: null } } } }, { k: 'b' }]);

    await store.update('s', { k: 'a' }, { set: { 'resources.components.web.volume': { file: 'f' }, 'resources.network': { name: 'n' } } });
    await store.update('s', { k: 'b' }, { set: { 'resources.components.db.image': 'y' } });
    await store.update('s', {}, { unset: ['resources.components.web.image'] });

    expect(await store.findOne('s', { k: 'a' })).to.deep.equal({
      k: 'a', resources: { components: { web: { volume: { file: 'f' } } }, network: { name: 'n' } },
    });
    expect(await store.findOne('s', { k: 'b' })).to.deep.equal({ k: 'b', resources: { components: { db: { image: 'y' } } } });
  });

  it('answers a write with how many records it matched or removed', async () => {
    const store = new InMemoryStorageProvider();
    await store.insert('s', [{ k: 'a', n: 1 }, { k: 'b', n: 1 }, { k: 'c', n: 2 }]);

    expect(await store.update('s', { n: 1 }, { set: { seen: true } })).to.equal(2);
    expect(await store.update('s', { n: 9 }, { set: { seen: true } })).to.equal(0);
    expect(await store.remove('s', { n: 2 })).to.equal(1);
    expect(await store.remove('s', { n: 2 })).to.equal(0);
  });

  it('applies a list of changes, each as update applies it, and answers how many records they matched', async () => {
    const store = new InMemoryStorageProvider();
    await store.insert('s', [{ k: 'a', n: 1 }, { k: 'b', n: 1 }, { k: 'c', n: 2 }]);

    const matched = await store.updateEach('s', [
      { query: { k: 'a' }, change: { set: { 'at.x': 1 } } },
      { query: { n: 1 }, change: { set: { seen: true } } },
      { query: { k: 'c' }, change: { unset: ['n'] } },
      { query: { k: 'z' }, change: { set: { seen: true } } },
    ]);

    expect(matched).to.equal(4);
    expect(await store.find('s', {}, { sort: { k: 1 } })).to.deep.equal([
      { k: 'a', n: 1, at: { x: 1 }, seen: true }, { k: 'b', n: 1, seen: true }, { k: 'c' },
    ]);
    expect(await store.updateEach('s', [])).to.equal(0);
  });

  it('records each index as declared, uniqueness included', async () => {
    const store = new InMemoryStorageProvider();
    await store.ensureIndexes('s', [{ fields: ['a', 'b'], unique: true }, { fields: ['c'] }]);
    expect(store.indexes.get('s')).to.deep.equal([{ fields: ['a', 'b'], unique: true }, { fields: ['c'] }]);
  });

  it('sorts as MongoDB does: by kind (absent or null, numbers, strings, booleans, Dates), then by value', async () => {
    const store = new InMemoryStorageProvider();
    await store.insert('mixed', [
      { id: 1, k: 'b' }, { id: 2, k: 10 }, { id: 3 }, { id: 4, k: 'a' }, { id: 5, k: 9 }, { id: 6, k: null },
      { id: 7, k: new Date(5) }, { id: 8, k: true }, { id: 9, k: false }, { id: 10, k: new Date(1) },
    ]);
    const ids = (await store.find('mixed', {}, { sort: { k: 1 } })).map((r) => r['id']);
    expect(ids.slice(0, 2).sort()).to.deep.equal([3, 6]);
    expect(ids.slice(2)).to.deep.equal([5, 2, 4, 1, 9, 8, 10, 7]);
  });

  it('runs no aggregation pipeline', async () => {
    let refused = null;
    try { await new InMemoryStorageProvider().aggregate('s', [{ $match: {} }]); } catch (error) { refused = error; }
    expect(refused).to.be.an('error').with.property('message').that.matches(/runs no aggregation pipeline/);
  });
});

describe('InMemoryStorageProvider ordered writes', () => {
  orderedWritesBehaviour(async () => new InMemoryStorageProvider());
});

describe('InMemoryStorageProvider changes, prefixes and streams', () => {
  storageChangesBehaviour(async () => new InMemoryStorageProvider());
});
