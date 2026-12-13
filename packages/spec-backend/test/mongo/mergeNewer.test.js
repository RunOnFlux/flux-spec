import { MongoClient } from 'mongodb';
import { expect } from 'chai';
import { MongoTestProvider } from './helpers/MongoTestProvider.js';

/** @import { Db } from 'mongodb' */
/** @import { MergeOrderField, StorageRecord } from '../../src/provider/types.js' */

// mergeNewer on MongoDB: a list of writes run as one read and one bulkWrite leaves
// the same documents, and gives the same newer-wins answers, as the same writes
// run one at a time.

const SEED = Number(process.env['FLUX_SPEC_EQUALITY_SEED'] ?? 1);
const SEQUENCES = 150;

/** @param {number} initialSeed */
function generator(initialSeed) {
  let seed = initialSeed;
  const rand = () => {
    // mulberry32
    seed = (seed + 0x6D2B79F5) | 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  /** @template T @param {readonly T[]} list @returns {T} */
  const pick = (list) => /** @type {T} */ (list[Math.floor(rand() * list.length)]);
  return { pick, chance: (/** @type {number} */ p) => rand() < p };
}

const T0 = Date.UTC(2026, 11, 11, 12);

describe('StorageProvider.mergeNewer on MongoDB', () => {
  /** @type {MongoClient} */
  let client;
  /** @type {Db} */
  let db;
  /** @type {MongoTestProvider} */
  let provider;

  before(async () => {
    const uri = process.env['FLUX_SPEC_MONGO_URI'];
    if (!uri) throw new Error('FLUX_SPEC_MONGO_URI names the MongoDB 8.0 this tier runs on');
    client = await MongoClient.connect(uri);
    db = client.db(`flux_spec_merge_newer_${process.pid}`);
    await db.dropDatabase();
    provider = new MongoTestProvider(db);
    await provider.ensureIndexes('merged', [{ fields: ['ip', 'type', 'dedupKey'], unique: true }]);
  });

  after(async () => {
    await db?.dropDatabase();
    await client?.close();
  });

  beforeEach(async () => {
    await db.collection('merged').deleteMany({});
  });

  it(`writes and answers a list of writes in one read and one bulkWrite as it does one write at a time, over ${SEQUENCES} lists from seed ${SEED}`, async () => {
    const { pick, chance } = generator(SEED + 2);
    /** @type {MergeOrderField[][]} */
    const orders = [
      [{ field: 'broadcastedAt', absent: new Date(0) }],
      [{ field: 'data.generation', absent: 0 }, { field: 'proofRank', absent: 0 }, { field: 'broadcastedAt', absent: new Date(0) }],
    ];
    const each = db.collection('each');
    await each.createIndex({ ip: 1, type: 1, dedupKey: 1 }, { unique: true });
    let newerSeen = 0;
    let olderSeen = 0;
    let repeatsSeen = 0;
    for (let sequence = 0; sequence < SEQUENCES; sequence += 1) {
      const order = pick(orders);
      for (let list = 0; list < 3; list += 1) {
        const writes = Array.from({ length: pick([2, 3, 5, 12]) }, (_, write) => {
          const ip = pick(['1.1.1.1:16127', '2.2.2.2:16127', '3.3.3.3:16127']);
          const dedupKey = pick(['v2', 'k']);
          /** @type {StorageRecord} */
          const record = { ip, type: 'e', dedupKey };
          if (chance(0.9)) record['broadcastedAt'] = pick([null, new Date(T0), new Date(T0 + 1000), new Date(T0 + 2000)]);
          if (chance(0.7)) record['data'] = chance(0.8) ? { generation: pick([0, 1, 2, null]), n: write } : { n: write };
          if (chance(0.6)) record['proofRank'] = pick([0, 1, null]);
          if (chance(0.5)) record['outpoint'] = pick([null, 'tx:0']);
          const at = new Date(T0 + pick([0, 1, 2]) * 1000);
          return {
            query: { ip, type: 'e', dedupKey },
            record,
            always: { receivedAt: new Date(T0 + sequence * 100 + write) },
            ...(chance(0.5) ? { min: { firstMovedAt: at } } : {}),
          };
        });
        const seen = new Set(writes.map(({ query }) => `${query.ip}/${query.dedupKey}`));
        if (seen.size < writes.length) repeatsSeen += 1;
        // eslint-disable-next-line no-await-in-loop
        const batched = await provider.mergeNewer('merged', order, writes);
        // eslint-disable-next-line no-await-in-loop
        const single = await provider.mergeNewerEach('each', order, writes);
        expect(batched, `sequence ${sequence} list ${list}`).to.deep.equal(single);
        batched.forEach((newer) => { if (newer) newerSeen += 1; else olderSeen += 1; });
        // eslint-disable-next-line no-await-in-loop
        const [merged, kept] = await Promise.all([
          db.collection('merged').find({}, { projection: { _id: 0 } }).sort({ ip: 1, dedupKey: 1 }).toArray(),
          each.find({}, { projection: { _id: 0 } }).sort({ ip: 1, dedupKey: 1 }).toArray(),
        ]);
        expect(merged, `sequence ${sequence} list ${list}`).to.deep.equal(kept);
      }
      // eslint-disable-next-line no-await-in-loop
      await Promise.all([db.collection('merged').deleteMany({}), each.deleteMany({})]);
    }
    expect(newerSeen).to.be.above(SEQUENCES);
    expect(olderSeen).to.be.above(SEQUENCES);
    expect(repeatsSeen).to.be.above(SEQUENCES / 2);
  });
});
