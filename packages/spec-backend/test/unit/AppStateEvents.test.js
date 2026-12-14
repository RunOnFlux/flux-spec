import { expect } from 'chai';
import { AppStateEvents } from '../../src/domain/AppStateEvents.js';
import { StorageProvider } from '../../src/provider/StorageProvider.js';
import { InMemoryStorageProvider } from '../../src/testing/InMemoryStorageProvider.js';
import * as backend from '../../src/index.js';

/** @import { AggregationStage, StorageRecord } from '../../src/provider/types.js' */

// What the store asks of its provider and makes of the answer. What the pipeline
// answers over stored events is test/mongo's (npm run test:mongo).

/** A provider that answers every aggregation with the rows it is given, and keeps each call. */
class AnsweringProvider extends StorageProvider {
  /** @type {Array<{store: string, pipeline: readonly AggregationStage[]}>} */
  calls = [];

  /** @param {StorageRecord[]} rows */
  constructor(rows) {
    super();
    this.rows = rows;
  }

  /**
   * @param {string} store
   * @param {readonly AggregationStage[]} pipeline
   * @returns {Promise<StorageRecord[]>}
   * @override
   */
  async aggregate(store, pipeline) {
    this.calls.push({ store, pipeline });
    return structuredClone(this.rows);
  }
}

const TIMING = {
  runningExpiryMs: 7500 * 1000, nodeDownGraceMs: 420 * 1000, installingExpiryMs: 900 * 1000, installErrorExpiryMs: 86400 * 1000,
};
const now = new Date('2026-12-11T12:00:00Z');
const at = new Date('2026-12-11T11:58:00Z');

/**
 * @param {Partial<Record<string, unknown>>} fields
 * @returns {StorageRecord}
 */
const row = (fields) => ({
  name: 'AppA',
  hash: 'h1',
  ip: '10.0.0.1:16127',
  outpoint: null,
  broadcastedAt: at,
  state: 'active',
  replica: null,
  meshCa: null,
  meshVoucher: null,
  meshPort: null,
  meshMtu: null,
  meshAnchor: null,
  expireAt: new Date(at.getTime() + TIMING.runningExpiryMs),
  ...fields,
});

/**
 * Every value under `node` whose key is `key`.
 * @param {unknown} node
 * @param {string} key
 * @returns {unknown[]}
 */
function valuesAt(node, key) {
  if (Array.isArray(node)) return node.flatMap((item) => valuesAt(item, key));
  if (node === null || typeof node !== 'object' || node instanceof Date || node instanceof RegExp) return [];
  return Object.entries(node).flatMap(([k, v]) => (k === key ? [v, ...valuesAt(v, key)] : valuesAt(v, key)));
}

describe('AppStateEvents', () => {
  it('is exported from the package', () => {
    expect(backend.AppStateEvents).to.equal(AppStateEvents);
  });

  it('takes a StorageProvider and the timing of its events', () => {
    expect(() => new AppStateEvents(/** @type {any} */ ({ aggregate() {} }), TIMING)).to.throw(/StorageProvider/);
    expect(() => new AppStateEvents(new AnsweringProvider([]), /** @type {any} */ ({ runningExpiryMs: 1 }))).to.throw(/nodeDownGraceMs/);
    expect(() => new AppStateEvents(new AnsweringProvider([]), /** @type {any} */ ({ nodeDownGraceMs: 1 }))).to.throw(/runningExpiryMs/);
    expect(() => new AppStateEvents(new AnsweringProvider([]), /** @type {any} */ ({ runningExpiryMs: 1, nodeDownGraceMs: 1, installErrorExpiryMs: 1 }))).to.throw(/installingExpiryMs/);
    expect(() => new AppStateEvents(new AnsweringProvider([]), /** @type {any} */ ({ runningExpiryMs: 1, nodeDownGraceMs: 1, installingExpiryMs: 1 }))).to.throw(/installErrorExpiryMs/);
  });

  it('declares its indexes: the event key unique, and the name indexes partial on their type', async () => {
    const provider = new InMemoryStorageProvider();
    await new AppStateEvents(provider, TIMING).ensureIndexes();
    expect(provider.indexes.get('appStateEvents')).to.deep.equal([
      { fields: ['ip', 'type', 'dedupKey'], unique: true },
      { fields: ['type', 'expireAt'] },
      { fields: ['type', 'ip', 'expireAt'] },
      { fields: ['appNames', 'expireAt'], where: { type: 'apprunning' } },
      { fields: ['removedNames', 'expireAt'], where: { type: 'appremoved' } },
      { fields: ['type', 'broadcastedAt'] },
      { fields: ['nameKey', 'hash', 'expireAt'], where: { type: 'appinstallingerror' } },
      { fields: ['hash', 'expireAt'], where: { type: 'appinstallingerror' } },
      { fields: ['nameKey', 'expireAt'], where: { type: 'appinstalling' } },
      { fields: ['expireAt'], expireAfterSeconds: 0 },
      { fields: ['broadcastedAt'] },
      { fields: ['createdAt'] },
      { fields: ['data.newIP'], where: { type: 'ipchanged' } },
      { fields: ['envelope.pubKey', 'type'] },
      { fields: ['subject'], where: { type: 'nodedown' } },
      { fields: ['outpoint', 'broadcastedAt'] },
      { fields: ['type', 'dedupKey'] },
    ]);
  });

  it('records node-down certificates and alive records only when it is told how long they hold', async () => {
    const receivedAt = new Date();
    const alive = { message: { ip: '10.0.0.1:16127', broadcastedAt: Date.now() }, outpoint: 'tx:0', receivedAt };
    const without = new AppStateEvents(new InMemoryStorageProvider(), TIMING);
    let refused = null;
    try { await without.recordNodeAlive(alive); } catch (error) { refused = error; }
    expect(refused).to.be.an('error').with.property('message').that.includes('nodeRecordLifetimeMs');
    const provider = new InMemoryStorageProvider();
    expect(await new AppStateEvents(provider, { ...TIMING, nodeRecordLifetimeMs: 1000 }).recordNodeAlive(alive)).to.equal(true);
    const [row] = await provider.find('appStateEvents', {});
    expect(row?.['expireAt']).to.deep.equal(new Date(alive.message.broadcastedAt + 1000));
    expect(() => new AppStateEvents(provider, { ...TIMING, nodeRecordLifetimeMs: -1 })).to.throw('nodeRecordLifetimeMs');
  });

  it('names a grant record\'s row by app role and world', () => {
    expect(AppStateEvents.masterleaseKey('app', 'master', { generation: 2, height: null })).to.equal('masterlease:app/master@2:registration');
    expect(AppStateEvents.masterleaseKey('app', 'master', { generation: 1, height: 100 })).to.equal('masterlease:app/master@1:100');
  });

  it('refuses a network write missing what names its row', async () => {
    const store = new AppStateEvents(new InMemoryStorageProvider(), { ...TIMING, nodeRecordLifetimeMs: 1000 });
    const receivedAt = new Date();
    const writes = [
      () => store.recordRunning([{ broadcast: /** @type {any} */ ({ data: { ip: 'a', broadcastedAt: 1 } }), outpoint: null }]),
      () => store.recordRemoved({ message: { ip: 'a', broadcastedAt: 1, version: 2, apps: [] }, receivedAt }),
      () => store.recordMove({ message: { oldIP: 'a', broadcastedAt: 1 }, receivedAt }),
      () => store.recordAddressReleased({ message: { broadcastedAt: 1 }, released: '', receivedAt }),
      () => store.recordMasterlease({
        message: { ip: 'a', identity: 'x', broadcastedAt: 1 }, outpoint: null, proofRank: 1, verified: null, receivedAt,
      }),
      () => store.recordNodeDown(/** @type {any} */ ({
        dedupKey: 'k', certificate: {}, ip: null, broadcastedAt: 1, since: 1, reason: 'r', death: null, receivedAt,
      })),
      () => store.recordGrantGeneration({
        message: { identity: 'x', role: 'master', broadcastedAt: 1 }, hash: 'h', signer: '', receivedAt,
      }),
      () => store.recordGrantGeneration({
        message: { identity: 'x', role: 'master', broadcastedAt: 1 }, hash: 'h', signer: null, receivedAt,
      }),
      () => store.recordMove({ message: { oldIP: 'a', newIP: 'b', broadcastedAt: 1 }, receivedAt: /** @type {any} */ (1) }),
    ];
    for (const [i, write] of writes.entries()) {
      let refused = null;
      try { await write(); } catch (error) { refused = error; }
      expect(refused, String(i)).to.be.an('error');
    }
  });

  it('refuses a read that states no instant', async () => {
    const store = new AppStateEvents(new AnsweringProvider([]), TIMING);
    for (const bad of [undefined, Date.now(), new Date(Number.NaN)]) {
      let refused = null;
      try { await store.running(/** @type {any} */ ({ now: bad, rules: {} })); } catch (error) { refused = error; }
      expect(refused, String(bad)).to.be.an('error');
    }
  });

  it('runs one pipeline over its store and answers its rows', async () => {
    const provider = new AnsweringProvider([row({}), row({ name: 'AppB', ip: '10.0.0.2:16127' })]);
    const store = new AppStateEvents(provider, TIMING);
    const rows = await store.running({ now, rules: {} });
    expect(rows.map((r) => `${r.name}@${r.ip}`)).to.deep.equal(['AppA@10.0.0.1:16127', 'AppB@10.0.0.2:16127']);
    expect(provider.calls).to.have.length(1);
    expect(provider.calls[0]?.store).to.equal('appStateEvents');
    expect(Object.keys(provider.calls[0]?.pipeline[0] ?? {})).to.deep.equal(['$match']);
  });

  it('reports and leaves out a row that fails its checks', async () => {
    /** @type {Array<[object, string]>} */
    const unreadable = [];
    const provider = new AnsweringProvider([row({}), row({ name: 7 }), row({ expireAt: 'soon' })]);
    const store = new AppStateEvents(provider, { ...TIMING, onUnreadable: (stored, error) => unreadable.push([stored, error.message]) });
    expect((await store.running({ now, rules: {} })).map((r) => r.name)).to.deep.equal(['AppA']);
    expect(unreadable.map(([, message]) => message)).to.deep.equal([
      'appStateEvents: an answer row stores name of the wrong type',
      'appStateEvents: an answer row stores expireAt of the wrong type',
    ]);
  });

  it('reads the rows standing at an address with those carried to it, and answers only those standing there', async () => {
    const provider = new AnsweringProvider([row({ ip: '10.0.0.2:16127' }), row({ name: 'AppB', ip: '10.0.0.3:16127' })]);
    const store = new AppStateEvents(provider, TIMING);
    const translate = new Map([['10.0.0.1:16127', '10.0.0.2:16127'], ['10.0.0.2:16127', '10.0.0.3:16127']]);
    const rows = await store.running({ now, rules: { translate }, ip: '10.0.0.2:16127' });
    expect(rows.map((r) => `${r.name}@${r.ip}`)).to.deep.equal(['AppA@10.0.0.2:16127']);
    expect(valuesAt(provider.calls[0]?.pipeline[0], 'ip')[0]).to.deep.equal({ $in: ['10.0.0.2:16127', '10.0.0.1:16127'] });
  });

  it('compares an off-list return given in milliseconds as a Date, in every form of read', async () => {
    const before = Date.parse('2026-12-11T11:59:00Z');
    for (const read of [{}, { appname: 'AppA' }]) {
      const provider = new AnsweringProvider([]);
      await new AppStateEvents(provider, TIMING).running({
        now, rules: { offListReturned: [{ keys: ['10.0.0.1:16127'], before }] }, ...read,
      });
      const compared = [
        ...valuesAt(provider.calls[0]?.pipeline[0], '$lt').filter((v) => !Array.isArray(v)),
        ...valuesAt(provider.calls[0]?.pipeline[0], '$lt').filter(Array.isArray).map((pair) => pair[1]),
      ];
      expect(compared, JSON.stringify(read)).to.deep.equal([new Date(before)]);
    }
  });

  it('refuses an off-list return that is not an instant', async () => {
    const store = new AppStateEvents(new AnsweringProvider([]), TIMING);
    let refused = null;
    try {
      await store.running({ now, rules: { offListReturned: [{ keys: ['10.0.0.1:16127'], before: /** @type {any} */ ('later') }] } });
    } catch (error) { refused = error; }
    expect(refused).to.be.an('error').with.property('message').that.matches(/not an instant/);
  });

  it('counts every spelling of a name together, by the name lowercased', async () => {
    const provider = new AnsweringProvider([{ _id: 'AppA', count: 2 }, { _id: 'appa', count: 3 }, { _id: 'APPA', count: 1 }, { _id: 'web', count: 4 }]);
    const counts = await new AppStateEvents(provider, TIMING).runningCounts({ now, rules: {} });
    expect([...counts]).to.deep.equal([['appa', 6], ['web', 4]]);
    expect(provider.calls[0]?.pipeline.at(-1)).to.deep.equal({ $group: { _id: '$ann.apps.name', count: { $sum: 1 } } });
  });

  it('takes the translate map as a Map', async () => {
    const store = new AppStateEvents(new AnsweringProvider([]), TIMING);
    let refused = null;
    try { await store.running({ now, rules: { translate: /** @type {any} */ ({ a: 'b' }) } }); } catch (error) { refused = error; }
    expect(refused).to.be.an('error').with.property('message').that.matches(/translate is a Map/);
  });
});
