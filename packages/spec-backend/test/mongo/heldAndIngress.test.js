import { MongoClient } from 'mongodb';
import { MongoTestProvider } from './helpers/MongoTestProvider.js';
import { IngressAttestations } from '../../src/domain/IngressAttestations.js';
import { HeldMessages } from '../../src/domain/HeldMessages.js';
import { heldAndIngressBehaviour } from '../helpers/heldAndIngressBehaviour.js';

/** @import { Db } from 'mongodb' */

// The ingress attestation and held message stores on MongoDB, over their indexes.

describe('ingress attestation and held message stores, on MongoDB', () => {
  /** @type {MongoClient} */
  let client;
  /** @type {Db} */
  let db;

  before(async () => {
    const uri = process.env['FLUX_SPEC_MONGO_URI'];
    if (!uri) throw new Error('FLUX_SPEC_MONGO_URI names the MongoDB 8.0 this tier runs on');
    client = await MongoClient.connect(uri);
    db = client.db(`flux_spec_held_ingress_${process.pid}`);
    await db.dropDatabase();
    await new IngressAttestations(new MongoTestProvider(db)).ensureIndexes();
    await new HeldMessages(new MongoTestProvider(db)).ensureIndexes();
  });

  after(async () => {
    await db?.dropDatabase();
    await client?.close();
  });

  heldAndIngressBehaviour(async () => {
    await db.collection(IngressAttestations.STORE).deleteMany({});
    await db.collection(HeldMessages.STORE).deleteMany({});
    return new MongoTestProvider(db);
  });
});
