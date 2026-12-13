import { MongoClient } from 'mongodb';
import { MongoTestProvider } from './helpers/MongoTestProvider.js';
import { orderedWritesBehaviour } from '../helpers/orderedWritesBehaviour.js';

/** @import { Db } from 'mongodb' */

// replaceNewer and addOrSet on MongoDB, through toMongoNewerWrite and
// toMongoAddOrSet, over a unique index on the identity.

describe('StorageProvider ordered writes, on MongoDB', () => {
  /** @type {MongoClient} */
  let client;
  /** @type {Db} */
  let db;

  before(async () => {
    const uri = process.env['FLUX_SPEC_MONGO_URI'];
    if (!uri) throw new Error('FLUX_SPEC_MONGO_URI names the MongoDB 8.0 this tier runs on');
    client = await MongoClient.connect(uri);
    db = client.db(`flux_spec_ordered_writes_${process.pid}`);
    await db.dropDatabase();
    await new MongoTestProvider(db).ensureIndexes('s', [{ fields: ['k'], unique: true }]);
  });

  after(async () => {
    await db?.dropDatabase();
    await client?.close();
  });

  orderedWritesBehaviour(async () => {
    await db.collection('s').deleteMany({});
    return new MongoTestProvider(db);
  });
});
