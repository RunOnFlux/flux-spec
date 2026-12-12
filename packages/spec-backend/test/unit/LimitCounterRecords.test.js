import { expect } from 'chai';
import { LimitCounterRecords } from '../../src/domain/LimitCounterRecords.js';
import { InMemoryStorageProvider } from '../../src/testing/InMemoryStorageProvider.js';
import * as backend from '../../src/index.js';

/** @import { LimitCounterRecord } from '../../src/domain/types.js' */

const T0 = Date.UTC(2026, 11, 12, 12);

/**
 * @param {Partial<LimitCounterRecord>} [fields]
 * @returns {LimitCounterRecord}
 */
const start = (fields = {}) => ({
  type: 'fluxlimitcounterrecord', version: 1, purpose: 'shell', key: 'k1', sessionId: 's1', startedAt: T0, endsAt: T0 + 60_000, ...fields,
});

describe('LimitCounterRecords', () => {
  it('is exported from the package', () => {
    expect(backend.LimitCounterRecords).to.equal(LimitCounterRecords);
  });

  it('requires a StorageProvider', () => {
    expect(() => new LimitCounterRecords(/** @type {any} */ ({}))).to.throw('StorageProvider');
  });

  it('declares its identity unique, its window index, and an expiry at each record\'s end', async () => {
    const provider = new InMemoryStorageProvider();
    await new LimitCounterRecords(provider).ensureIndexes();
    expect(provider.indexes.get('limitCounterRecords')).to.deep.equal([
      { fields: ['purpose', 'key', 'sessionId'], unique: true },
      { fields: ['purpose', 'key', 'startedAt'] },
      { fields: ['endsAt'], expireAfterSeconds: 0 },
    ]);
  });

  it('keeps one record per purpose, key and session, holding its own fields and its end as a Date', async () => {
    const provider = new InMemoryStorageProvider();
    const store = new LimitCounterRecords(provider);
    expect(await store.record(start())).to.equal(true);
    expect(await store.record(start({ startedAt: T0 + 5, endsAt: T0 + 120_000, ...{ caller: 'who' } }))).to.equal(false);
    expect(await store.record(start({ sessionId: 's2' }))).to.equal(true);
    expect(await provider.find('limitCounterRecords', { sessionId: 's1' })).to.deep.equal([{
      purpose: 'shell', key: 'k1', sessionId: 's1', type: 'fluxlimitcounterrecord', version: 1, startedAt: T0 + 5, endsAt: new Date(T0 + 120_000),
    }]);
  });

  it('counts the sessions of a purpose and key started at or after an instant', async () => {
    const store = new LimitCounterRecords(new InMemoryStorageProvider());
    await store.record(start({ sessionId: 's1', startedAt: T0 - 1 }));
    await store.record(start({ sessionId: 's2', startedAt: T0 }));
    await store.record(start({ sessionId: 's3', startedAt: T0 + 1 }));
    await store.record(start({ sessionId: 's4', startedAt: T0, key: 'k2' }));
    await store.record(start({ sessionId: 's5', startedAt: T0, purpose: 'deploy' }));
    expect(await store.windowUsage('shell', 'k1', T0)).to.equal(2);
    expect(await store.windowUsage('shell', 'k1', T0 - 1)).to.equal(3);
    expect(await store.windowUsage('shell', 'k2', T0)).to.equal(1);
  });

  it('refuses a record that is not a limit-counter record or lacks a field', async () => {
    const store = new LimitCounterRecords(new InMemoryStorageProvider());
    for (const bad of [
      start({ type: /** @type {any} */ ('fluxother') }), start({ version: /** @type {any} */ ('1') }), start({ purpose: '' }),
      start({ key: /** @type {any} */ (5) }), start({ sessionId: '' }), start({ startedAt: Number.NaN }), start({ endsAt: /** @type {any} */ ('later') }),
    ]) {
      let refused = null;
      try { await store.record(bad); } catch (error) { refused = error; }
      expect(refused, JSON.stringify(bad)).to.be.an('error');
    }
  });
});
