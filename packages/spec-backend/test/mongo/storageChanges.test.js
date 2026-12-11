import { MongoClient } from 'mongodb';
import { expect } from 'chai';
import { MongoTestProvider } from './helpers/MongoTestProvider.js';
import { storageChangesBehaviour } from '../helpers/storageChangesBehaviour.js';
import { toMongoFilter } from '../../src/provider/mongoQuery.js';

/** @import { Db } from 'mongodb' */

// inc, max, startsWith, stream and index expiry on MongoDB, through the
// package's own translations.

describe('StorageProvider changes, prefixes, streams and expiring indexes, on MongoDB', () => {
  /** @type {MongoClient} */
  let client;
  /** @type {Db} */
  let db;

  before(async () => {
    const uri = process.env['FLUX_SPEC_MONGO_URI'];
    if (!uri) throw new Error('FLUX_SPEC_MONGO_URI names the MongoDB 8.0 this tier runs on');
    client = await MongoClient.connect(uri);
    db = client.db(`flux_spec_storage_changes_${process.pid}`);
    await db.dropDatabase();
  });

  after(async () => {
    await db?.dropDatabase();
    await client?.close();
  });

  storageChangesBehaviour(async () => {
    await db.collection('s').drop().catch(() => {});
    return new MongoTestProvider(db);
  });

  describe('an expiring index', () => {
    beforeEach(async () => {
      await db.collection('expiring').drop().catch(() => {});
    });

    it('is a TTL index over its field, a null where covering only a field present and null', async () => {
      await new MongoTestProvider(db).ensureIndexes('expiring', [{ fields: ['expireAt'], expireAfterSeconds: 30, where: { signer: null } }]);
      const index = (await db.collection('expiring').indexes()).find((i) => i.key['expireAt'] === 1);
      expect(index?.expireAfterSeconds).to.equal(30);
      expect(index?.partialFilterExpression).to.deep.equal({ signer: { $type: 'null' } });
    });

    it('is the index a query holding the same null condition is answered by', async () => {
      const provider = new MongoTestProvider(db);
      await provider.ensureIndexes('expiring', [{ fields: ['expireAt'], expireAfterSeconds: 0, where: { signer: null } }]);
      await provider.insert('expiring', [{ signer: null, expireAt: new Date(8.64e15) }, { signer: 'x', expireAt: new Date(8.64e15) }]);
      const { queryPlanner } = await db.collection('expiring').find(toMongoFilter({ signer: null, expireAt: { gt: new Date(0) } })).explain('queryPlanner');
      expect(JSON.stringify(queryPlanner.winningPlan)).to.include('IXSCAN');
    });
  });
});
