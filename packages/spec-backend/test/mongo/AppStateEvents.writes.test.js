import { expect } from 'chai';
import { MongoClient } from 'mongodb';
import { toMongoFilter } from '../../src/provider/mongoQuery.js';
import { AppStateEvents } from '../../src/domain/AppStateEvents.js';
import { MongoTestProvider } from './helpers/MongoTestProvider.js';
import {
  stateWritesBehaviour, TIMING, claim, installError,
} from '../helpers/stateWritesBehaviour.js';

/** @import { Db } from 'mongodb' */
/** @import { FindOptions, StorageQuery, StorageRecord } from '../../src/provider/types.js' */

/** A provider that keeps the query of each find and count it answers. */
class AskedProvider extends MongoTestProvider {
  /** @type {StorageQuery[]} */
  asked = [];

  /**
   * @param {string} store
   * @param {StorageQuery} [query]
   * @param {FindOptions} [options]
   * @returns {Promise<StorageRecord[]>}
   * @override
   */
  async find(store, query, options) {
    this.asked.push(query ?? {});
    return super.find(store, query, options);
  }

  /**
   * @param {string} store
   * @param {StorageQuery} [query]
   * @returns {Promise<number>}
   * @override
   */
  async count(store, query) {
    this.asked.push(query ?? {});
    return super.count(store, query);
  }
}

// The store's writes, reads and sync answers on MongoDB, through the package's
// own write translations, over the store's indexes.

describe('AppStateEvents writes, on MongoDB', () => {
  /** @type {MongoClient} */
  let client;
  /** @type {Db} */
  let db;

  before(async () => {
    const uri = process.env['FLUX_SPEC_MONGO_URI'];
    if (!uri) throw new Error('FLUX_SPEC_MONGO_URI names the MongoDB 8.0 this tier runs on');
    client = await MongoClient.connect(uri);
    db = client.db(`flux_spec_state_writes_${process.pid}`);
    await db.dropDatabase();
    await new AppStateEvents(new MongoTestProvider(db), TIMING).ensureIndexes();
  });

  after(async () => {
    await db?.dropDatabase();
    await client?.close();
  });

  it('counts the claims on each app and the reports about a spec from their partial indexes, reading no record', async () => {
    await db.collection(AppStateEvents.STORE).deleteMany({});
    const provider = new AskedProvider(db);
    const store = new AppStateEvents(provider, TIMING);
    const at = Date.now() - 60_000;
    await store.recordInstallingBatch(Array.from({ length: 50 }, (_, i) => claim({ ip: `10.0.0.${i}:16127`, name: `App${i % 7}`, at })), new Date());
    await store.recordInstallErrors(Array.from({ length: 50 }, (_, i) => installError({ ip: `10.0.1.${i}:16127`, hash: `h${i % 7}`, at })), new Date());
    provider.asked = [];
    await store.installingCounts({ now: new Date() });
    await store.installErrorCount({ now: new Date(), hash: 'h1' });
    const [counts, errors] = provider.asked;
    const explained = await db.collection(AppStateEvents.STORE)
      .find(toMongoFilter(counts), { projection: { _id: 0, nameKey: 1 } }).explain('executionStats');
    expect(JSON.stringify(explained['queryPlanner'].winningPlan)).to.include('"indexName":"nameKey_1_expireAt_1"');
    expect(explained['executionStats'].totalDocsExamined).to.equal(0);
    const counted = await db.collection(AppStateEvents.STORE)
      .find(toMongoFilter(errors), { projection: { _id: 0, hash: 1 } }).explain('queryPlanner');
    expect(JSON.stringify(counted['queryPlanner'].winningPlan)).to.include('"indexName":"hash_1_expireAt_1"');
  });

  stateWritesBehaviour(async () => {
    await db.collection(AppStateEvents.STORE).deleteMany({});
    return new MongoTestProvider(db);
  });
});
