import { expect } from 'chai';
import { MongoClient } from 'mongodb';
import { AppStateEvents } from '../../src/domain/AppStateEvents.js';
import { LimitCounterRecords } from '../../src/domain/LimitCounterRecords.js';
import { MongoTestProvider } from './helpers/MongoTestProvider.js';

/** @import { Db } from 'mongodb' */

// The indexes each store declares, as MongoDB builds them.
describe('the stores\' indexes on MongoDB', () => {
  /** @type {MongoClient} */
  let client;
  /** @type {Db} */
  let db;

  before(async () => {
    const uri = process.env['FLUX_SPEC_MONGO_URI'];
    if (!uri) throw new Error('FLUX_SPEC_MONGO_URI names the MongoDB 8.0 this tier runs on');
    client = await MongoClient.connect(uri);
    db = client.db(`flux_spec_store_indexes_${process.pid}`);
    await db.dropDatabase();
    const provider = new MongoTestProvider(db);
    await new AppStateEvents(provider, {
      runningExpiryMs: 7_500_000, nodeDownGraceMs: 900_000, installingExpiryMs: 900_000, installErrorExpiryMs: 86_400_000,
    }).ensureIndexes();
    await new LimitCounterRecords(provider).ensureIndexes();
  });

  after(async () => {
    await db?.dropDatabase();
    await client?.close();
  });

  it('declares its indexes, each partial one covering only its type', async () => {
    const indexes = await db.collection(AppStateEvents.STORE).listIndexes().toArray();
    const byName = new Map(indexes.map((index) => [index.name, index]));
    expect(byName.get('ip_1_type_1_dedupKey_1')?.['unique']).to.equal(true);
    expect(byName.get('appNames_1_expireAt_1')?.['partialFilterExpression']).to.deep.equal({ type: 'apprunning' });
    expect(byName.get('removedNames_1_expireAt_1')?.['partialFilterExpression']).to.deep.equal({ type: 'appremoved' });
    expect(byName.get('nameKey_1_expireAt_1')?.['partialFilterExpression']).to.deep.equal({ type: 'appinstalling' });
    expect(byName.get('nameKey_1_hash_1_expireAt_1')?.['partialFilterExpression']).to.deep.equal({ type: 'appinstallingerror' });
    expect(byName.get('hash_1_expireAt_1')?.['partialFilterExpression']).to.deep.equal({ type: 'appinstallingerror' });
    expect(byName.get('data.newIP_1')?.['partialFilterExpression']).to.deep.equal({ type: 'ipchanged' });
    expect(byName.get('subject_1')?.['partialFilterExpression']).to.deep.equal({ type: 'nodedown' });
    expect(byName.get('expireAt_1')?.['expireAfterSeconds']).to.equal(0);
    expect([...byName.keys()].sort()).to.deep.equal([
      '_id_', 'appNames_1_expireAt_1', 'broadcastedAt_1', 'createdAt_1', 'data.newIP_1', 'envelope.pubKey_1_type_1', 'expireAt_1',
      'hash_1_expireAt_1', 'ip_1_type_1_dedupKey_1', 'nameKey_1_expireAt_1', 'nameKey_1_hash_1_expireAt_1', 'outpoint_1_broadcastedAt_1',
      'removedNames_1_expireAt_1', 'subject_1', 'type_1_broadcastedAt_1', 'type_1_dedupKey_1', 'type_1_expireAt_1', 'type_1_ip_1_expireAt_1',
    ]);
  });

  it('declares its identity unique, its window index, and the expiry at each record\'s end', async () => {
    const indexes = await db.collection(LimitCounterRecords.STORE).indexes();
    const byKey = new Map(indexes.map((index) => [JSON.stringify(index.key), index]));
    expect(byKey.get(JSON.stringify({ purpose: 1, key: 1, sessionId: 1 }))?.unique).to.equal(true);
    expect(byKey.get(JSON.stringify({ purpose: 1, key: 1, startedAt: 1 }))?.unique).to.equal(undefined);
    expect(byKey.get(JSON.stringify({ endsAt: 1 }))?.expireAfterSeconds).to.equal(0);
  });
});
