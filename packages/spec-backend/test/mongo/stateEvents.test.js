import { expect } from 'chai';
import { MongoClient } from 'mongodb';
import { AppStateEvents } from '../../src/domain/AppStateEvents.js';
import { MongoTestProvider } from './helpers/MongoTestProvider.js';

/** @import { Db, Collection } from 'mongodb' */

// What AppStateEvents makes of the network's app state events on MongoDB: the
// running set's rules, and each network-data write and read, every row written
// through the store.

const MIN = 60 * 1000;
// Past any run, so the stores' expiring indexes reap nothing while one runs on MongoDB.
const T0 = Date.parse('2126-12-11T12:00:00Z');
const NOW = new Date(T0 + 30 * MIN);
const TIMING = Object.freeze({
  runningExpiryMs: 125 * MIN,
  nodeDownGraceMs: 7 * MIN,
  installingExpiryMs: 15 * MIN,
  installErrorExpiryMs: 24 * 60 * MIN,
  nodeRecordLifetimeMs: 60 * MIN,
});
const A = '10.0.0.1:16127';
const B = '10.0.0.2:16127';
const RECEIVED = new Date(T0 + 29 * MIN);
const NO_RULES = { supersededIps: [], translate: new Map(), offListIps: [], offListReturned: [] };
/** @param {string} from @param {string} to */
const moved = (from, to) => ({ ...NO_RULES, translate: new Map([[from, to]]) });

/**
 * A running announcement at `ip`, broadcast `atMin` minutes after T0, naming apps.
 * @param {string} ip
 * @param {number} atMin
 * @param {Array<{name: string, hash?: string}>} apps
 * @param {{key?: string, outpoint?: string|null}} [opts]
 */
function running(ip, atMin, apps, { key = `key-of-${ip}`, outpoint = null } = {}) {
  const at = T0 + atMin * MIN;
  return {
    broadcast: {
      version: 1,
      timestamp: at + 5,
      pubKey: key,
      signature: `ran-${ip}-${at}`,
      data: {
        type: 'fluxapprunning', version: 2, ip, broadcastedAt: at, apps: apps.map((app) => ({ hash: 'h1', ...app })),
      },
    },
    outpoint,
  };
}

/** @param {string} ip @param {number} atMin @param {string} appName @param {string} [key] */
const removalV1 = (ip, atMin, appName, key = `key-of-${ip}`) => ({
  message: {
    type: 'fluxappremoved', version: 1, ip, appName, broadcastedAt: T0 + atMin * MIN,
  },
  envelope: { pubKey: key, signature: `rm-${ip}-${atMin}` },
  receivedAt: RECEIVED,
});

/** @param {string} ip @param {number} atMin @param {string[]} apps */
const removalV2 = (ip, atMin, apps) => ({
  message: {
    type: 'fluxappremoved', version: 2, ip, apps, broadcastedAt: T0 + atMin * MIN,
  },
  envelope: { pubKey: `key-of-${ip}`, signature: `rm2-${ip}-${atMin}` },
  receivedAt: RECEIVED,
});

/** @param {string} oldIP @param {string} newIP @param {number} atMin */
const move = (oldIP, newIP, atMin) => ({
  message: {
    type: 'fluxipchanged', version: 1, oldIP, newIP, broadcastedAt: T0 + atMin * MIN,
  },
  envelope: { pubKey: `key-of-${newIP}`, signature: `mv-${oldIP}-${atMin}` },
  receivedAt: RECEIVED,
});

/**
 * A node-down certificate filed at `ip`: broadcast at `atMin`, the drop it saw at `sinceMin`.
 * @param {string} ip
 * @param {number} atMin
 * @param {number} [sinceMin]
 * @param {string} [subject]
 */
const nodeDown = (ip, atMin, sinceMin = atMin, subject = `tx-${ip}:0`) => ({
  dedupKey: `nodedown:${subject}:${atMin}`,
  certificate: { subject, issuedAt: T0 + atMin * MIN },
  ip,
  broadcastedAt: T0 + atMin * MIN,
  since: T0 + sinceMin * MIN,
  reason: 'unreachable',
  death: null,
  envelope: null,
  receivedAt: RECEIVED,
});

/** @param {Array<{name: string, ip: string}>} rows */
const where = (rows) => rows.map((row) => `${row.name}@${row.ip}`).sort();

describe('AppStateEvents on MongoDB', () => {
  /** @type {MongoClient} */
  let client;
  /** @type {Db} */
  let db;
  /** @type {Collection} */
  let collection;
  /** @type {AppStateEvents} */
  let store;

  before(async () => {
    const uri = process.env['FLUX_SPEC_MONGO_URI'];
    if (!uri) throw new Error('FLUX_SPEC_MONGO_URI names the MongoDB 8.0 this tier runs on');
    client = await MongoClient.connect(uri);
    db = client.db(`flux_spec_state_events_${process.pid}`);
    await db.dropDatabase();
    collection = db.collection(AppStateEvents.STORE);
    store = new AppStateEvents(new MongoTestProvider(db), TIMING);
    await store.ensureIndexes();
  });

  after(async () => {
    await db?.dropDatabase();
    await client?.close();
  });

  beforeEach(async () => {
    await collection.deleteMany({});
  });

  /** @param {object} [rules] @param {object} [read] */
  const runningRows = async (rules = NO_RULES, read = {}) => store.running({ now: NOW, rules, ...read });

  describe('the running set', () => {
    it('an announcement carried by a move stands at the address it was carried to', async () => {
      await store.recordRunning([running(A, 10, [{ name: 'AppA' }])]);

      expect(where(await runningRows(moved(A, B)))).to.deep.equal([`AppA@${B}`]);
      expect(where(await runningRows(moved(A, B), { ip: B }))).to.deep.equal([`AppA@${B}`]);
      expect(await runningRows(moved(A, B), { ip: A })).to.deep.equal([]);
    });

    it('a removal where a row was announced applies to it when newer, and not when older', async () => {
      await store.recordRunning([running(A, 10, [{ name: 'AppA' }, { name: 'AppB' }])]);
      await store.recordRemoved(removalV1(A, 12, 'AppA'));
      await store.recordRemoved(removalV1(A, 8, 'AppB'));

      expect(where(await runningRows())).to.deep.equal([`AppB@${A}`]);
    });

    it('a removal at the address a move left reaches the rows carried from it', async () => {
      await store.recordRunning([running(A, 10, [{ name: 'AppA' }])]);
      await store.recordRemoved(removalV1(A, 12, 'AppA'));

      expect(await runningRows(moved(A, B))).to.deep.equal([]);
    });

    it('the newest removal at either address decides a carried row', async () => {
      await store.recordRunning([running(A, 10, [{ name: 'AppA' }, { name: 'AppB' }, { name: 'AppC' }])]);
      // AppA: older where it was announced, newer where it stands
      await store.recordRemoved(removalV1(A, 5, 'AppA'));
      await store.recordRemoved(removalV1(B, 12, 'AppA'));
      // AppB: newer where it was announced, older where it stands
      await store.recordRemoved(removalV1(A, 12, 'AppB'));
      await store.recordRemoved(removalV1(B, 5, 'AppB'));
      // AppC: older at both
      await store.recordRemoved(removalV1(A, 5, 'AppC'));
      await store.recordRemoved(removalV1(B, 6, 'AppC'));

      expect(where(await runningRows(moved(A, B)))).to.deep.equal([`AppC@${B}`]);
    });

    it('the newest of two removals of an app at one address decides', async () => {
      await store.recordRunning([running(A, 10, [{ name: 'AppA' }])]);
      await store.recordRemoved(removalV1(A, 5, 'AppA'));
      await store.recordRemoved(removalV2(A, 12, ['AppA']));

      expect(await runningRows()).to.deep.equal([]);
    });

    it('the newest node-down certificate at an address decides', async () => {
      await store.recordRunning([running(A, 10, [{ name: 'AppA' }])]);
      await store.recordNodeDown(nodeDown(A, 5));
      await store.recordNodeDown(nodeDown(A, 20));

      expect(await runningRows(), 'the newest certificate, past its grace, removes the older announcement').to.deep.equal([]);

      await collection.deleteMany({});
      await store.recordRunning([running(A, 10, [{ name: 'AppA' }])]);
      await store.recordNodeDown(nodeDown(A, 20));
      await store.recordNodeDown(nodeDown(A, 5));
      expect(await runningRows(), 'whichever arrived last').to.deep.equal([]);

      await collection.deleteMany({});
      await store.recordRunning([running(A, 10, [{ name: 'AppA' }])]);
      await store.recordNodeDown(nodeDown(A, 20, 26));
      await store.recordNodeDown(nodeDown(A, 5));
      expect(where(await runningRows()), 'the newest certificate is still in its grace').to.deep.equal([`AppA@${A}`]);
    });

    it('an announcement at the instant of a certificate stands', async () => {
      await store.recordRunning([running(A, 10, [{ name: 'AppA' }])]);
      await store.recordNodeDown(nodeDown(A, 10));

      expect(where(await runningRows())).to.deep.equal([`AppA@${A}`]);
    });

    it('a certified node keeps its rows until the grace has run from the drop it saw', async () => {
      await store.recordRunning([running(A, 10, [{ name: 'AppA' }])]);
      // broadcast past the grace, but the drop it saw is not
      await store.recordNodeDown(nodeDown(A, 15, 25));

      expect(where(await runningRows())).to.deep.equal([`AppA@${A}`]);

      await collection.deleteMany({});
      await store.recordRunning([running(A, 10, [{ name: 'AppA' }])]);
      await store.recordNodeDown(nodeDown(A, 15, 22));
      expect(await runningRows()).to.deep.equal([]);
    });

    it('a row\'s expiry follows a certificate newer than its announcement, and only then', async () => {
      await store.recordRunning([running(A, 10, [{ name: 'AppA' }]), running(B, 20, [{ name: 'AppA' }])]);
      await store.recordNodeDown(nodeDown(A, 15, 26));
      await store.recordNodeDown(nodeDown(B, 15, 26));

      const rows = await runningRows();
      const at = (/** @type {string} */ ip) => rows.find((row) => row.ip === ip)?.expireAt?.getTime();
      expect(at(A), 'certified after the announcement').to.equal(T0 + 26 * MIN + TIMING.nodeDownGraceMs);
      expect(at(B), 'announced after the certificate').to.equal(T0 + 20 * MIN + TIMING.runningExpiryMs);
    });

    it('a row announced at the instant of a certificate holds for the running expiry', async () => {
      await store.recordRunning([running(A, 10, [{ name: 'AppA' }])]);
      await store.recordNodeDown(nodeDown(A, 10, 26));

      const [row] = await runningRows();
      expect(row?.expireAt?.getTime()).to.equal(T0 + 10 * MIN + TIMING.runningExpiryMs);
    });

    it('a read for one app answers only that app\'s rows, by its name without case', async () => {
      await store.recordRunning([running(A, 10, [{ name: 'AppA' }, { name: 'AppB' }])]);

      expect(where(await runningRows(NO_RULES, { appname: 'appa' }))).to.deep.equal([`AppA@${A}`]);
    });

    it('leaves out the rows of another app of the same name', async () => {
      await store.recordRunning([
        running(A, 10, [{ name: 'AppA', hash: 'mine' }]),
        running(B, 10, [{ name: 'AppA', hash: 'theirs' }]),
      ]);

      expect(where(await runningRows(NO_RULES, { excludeHashes: ['theirs'] }))).to.deep.equal([`AppA@${A}`]);
    });
  });

  describe('the writes', () => {
    it('a running row holds the names it announces lowercased, and the instant it was taken', async () => {
      await store.recordRunning([running(A, 10, [{ name: 'AppA' }])], { receivedAt: RECEIVED });

      const row = await collection.findOne({ ip: A, type: 'apprunning' });
      expect(row?.['appNames']).to.deep.equal(['appa']);
      expect(row?.['receivedAt']).to.deep.equal(RECEIVED);
    });

    it('a version 2 removal is one row per message, holding the names it removes lowercased', async () => {
      await store.recordRemoved(removalV2(A, 10, ['AppA', 'AppB']));
      await store.recordRemoved(removalV2(A, 11, ['AppC']));

      const rows = await collection.find({ ip: A, type: 'appremoved' }).sort({ broadcastedAt: 1 }).toArray();
      expect(rows.map((row) => row['removedNames'])).to.deep.equal([['appa', 'appb'], ['appc']]);
    });

    it('a move row keeps the earliest move from its address', async () => {
      await store.recordMove(move(A, B, 12));
      await store.recordMove(move(A, B, 10));
      await store.recordMove(move(A, B, 14));

      const row = await collection.findOne({ ip: A, type: 'ipchanged' });
      expect(row?.['firstMovedAt']).to.deep.equal(new Date(T0 + 10 * MIN));
      expect(row?.['broadcastedAt']).to.deep.equal(new Date(T0 + 14 * MIN));
    });

    it('a release row sits at the address released, and is read with the releasing node\'s', async () => {
      await store.recordAddressReleased({
        message: { ip: B, broadcastedAt: T0 + 10 * MIN }, envelope: null, released: A, receivedAt: RECEIVED,
      });

      expect(await store.releasesOf([A])).to.deep.equal([{ ip: A, data: { ip: B }, broadcastedAt: new Date(T0 + 10 * MIN) }]);
      expect(await store.releasesOf([B])).to.deep.equal([]);
    });

    it('an alive record holds for the node record lifetime', async () => {
      await store.recordNodeAlive({
        message: { ip: A, broadcastedAt: T0 + 10 * MIN }, envelope: null, outpoint: 'tx:0', receivedAt: RECEIVED,
      });

      const row = await collection.findOne({ type: 'nodealive' });
      expect(row?.['expireAt']).to.deep.equal(new Date(T0 + 10 * MIN + TIMING.nodeRecordLifetimeMs));
    });

    it('a node-down row holds its certificate whole, under data', async () => {
      const write = nodeDown(A, 10);
      await store.recordNodeDown(write);

      const [row] = await store.nodeDownRows(write.certificate.subject);
      expect(row?.['data']).to.deep.equal({ certificate: write.certificate });
    });

    describe('grant records', () => {
      /**
       * @param {{generation?: number, epoch?: number, atMin: number, mode?: string, generationHeight?: number|null, grantee?: string}} fields
       * @param {number} [proofRank]
       */
      const grant = ({
        generation, epoch, atMin, mode = 'founding', generationHeight, grantee = 'tx-g:0',
      }, proofRank = 1) => ({
        message: {
          ip: A,
          identity: 'app1',
          role: 'founder',
          mode,
          grantee,
          broadcastedAt: T0 + atMin * MIN,
          ...(generation === undefined ? {} : { generation }),
          ...(epoch === undefined ? {} : { epoch }),
          ...(generationHeight === undefined ? {} : { generationHeight }),
        },
        envelope: null,
        outpoint: null,
        proofRank,
        verified: null,
        receivedAt: RECEIVED,
      });

      it('is ordered within its world by proof rank, then epoch, then broadcast time', async () => {
        await store.recordMasterlease(grant({ generation: 2, epoch: 1, atMin: 1 }, 0));
        expect(await store.recordMasterlease(grant({ generation: 2, epoch: 0, atMin: 9 }, 1)), 'a higher proof rank').to.equal(true);
        expect(await store.recordMasterlease(grant({ generation: 2, epoch: 0, atMin: 10 }, 0)), 'a lower proof rank').to.equal(false);
        expect(await store.recordMasterlease(grant({ generation: 2, epoch: 1, atMin: 2 }, 1)), 'a higher epoch').to.equal(true);
        expect(await store.recordMasterlease(grant({ generation: 2, epoch: 1, atMin: 3 }, 1)), 'a later broadcast').to.equal(true);
        expect(await store.recordMasterlease(grant({ generation: 2, epoch: 1, atMin: 3 }, 1)), 'the same').to.equal(false);
      });

      for (const mode of ['held', 'founding']) {
        it(`of a ${mode} grant has one row per world, its generation and the height that began it`, async () => {
          await store.recordMasterlease(grant({
            mode, generation: 1, generationHeight: 500, grantee: 'tx-a:0', atMin: 1,
          }));
          await store.recordMasterlease(grant({
            mode, generation: 1, generationHeight: 900, grantee: 'tx-b:0', atMin: 2,
          }));
          await store.recordMasterlease(grant({ mode, grantee: 'tx-c:0', atMin: 3 }));

          /** @param {{generation: number, height: ?number}} world */
          const granteeIn = async (world) => {
            const row = await store.masterlease('app1', 'founder', world);
            return /** @type {{grantee: string}} */ (row?.['data']).grantee;
          };
          expect(await granteeIn({ generation: 1, height: 500 })).to.equal('tx-a:0');
          expect(await granteeIn({ generation: 1, height: 900 })).to.equal('tx-b:0');
          expect(await granteeIn({ generation: 0, height: null })).to.equal('tx-c:0');
        });
      }

      it('never expires, whatever expiry its row held', async () => {
        await store.recordMasterlease(grant({ atMin: 1 }));
        await collection.updateMany({ type: 'masterlease' }, { $set: { expireAt: new Date(T0) } });
        await store.recordMasterlease(grant({ atMin: 0 }));

        expect((await collection.findOne({ type: 'masterlease' }))?.['expireAt']).to.equal(null);
      });

      it('is read by grantee where its role, after the identity, starts with the prefix', async () => {
        await store.recordMasterlease({ ...grant({ atMin: 1 }), message: { ...grant({ atMin: 1 }).message, identity: 'founderapp', role: 'ordinal-0' } });
        await store.recordMasterlease(grant({ atMin: 1 }));

        const roles = (await store.masterleasesByGrantee('founder', 'tx-g:0')).map((row) => row['dedupKey']);
        expect(roles).to.deep.equal(['masterlease:app1/founder@0:registration']);
      });

      it('is read by role prefix within one app', async () => {
        await store.recordMasterlease(grant({ atMin: 1 }));
        await store.recordMasterlease({ ...grant({ atMin: 1 }), message: { ...grant({ atMin: 1 }).message, role: 'ordinal-0' } });
        await store.recordMasterlease({ ...grant({ atMin: 1 }), message: { ...grant({ atMin: 1 }).message, identity: 'app2' } });

        const keys = (await store.masterleasesByRolePrefix('app1', 'found')).map((row) => row['dedupKey']);
        expect(keys).to.deep.equal(['masterlease:app1/founder@0:registration']);
      });
    });

    describe('generation records', () => {
      /** @param {string} role @param {string} hash */
      const generation = (role, hash) => ({
        message: { identity: 'app1', role, broadcastedAt: T0 + MIN },
        envelope: null,
        hash,
        signer: 'owner1',
        receivedAt: RECEIVED,
      });

      it('never expire, whatever expiry the row held', async () => {
        await store.recordGrantGeneration(generation('founder', 'g1'));
        await collection.updateMany({ type: 'grantgeneration' }, { $set: { expireAt: new Date(T0) } });
        await store.recordGrantGeneration(generation('founder', 'g1'));

        expect((await collection.findOne({ type: 'grantgeneration' }))?.['expireAt']).to.equal(null);
      });

      it('are read by the role they are held for', async () => {
        await store.recordGrantGeneration(generation('founder', 'g1'));
        await store.recordGrantGeneration(generation('ordinal-0', 'g2'));

        expect((await store.grantGenerations('app1', 'founder')).map((row) => row['hash'])).to.deep.equal(['g1']);
      });

      describe('whose signer is not known yet', () => {
        const holdUntil = new Date(T0 + 120 * MIN);
        /** @param {string} role @param {string} hash */
        const unverified = (role, hash) => ({ ...generation(role, hash), signer: null, holdUntil });

        it('are held until their instant, apart from the app\'s records', async () => {
          expect(await store.recordGrantGeneration(unverified('founder', 'g1'))).to.equal(true);
          await store.recordGrantGeneration(generation('master', 'g2'));
          await store.recordGrantGeneration({ ...unverified('founder', 'g3'), message: { ...unverified('founder', 'g3').message, identity: 'app10' } });

          expect((await collection.findOne({ hash: 'g1' }))?.['expireAt']).to.deep.equal(holdUntil);
          expect(await store.grantGenerations('app1', 'founder')).to.deep.equal([]);
          expect((await store.unverifiedGenerations('app1')).map((row) => row['hash'])).to.deep.equal(['g1']);
        });

        it('stand once their signer is recorded, and stay so when they arrive unverified again', async () => {
          await store.recordGrantGeneration(unverified('founder', 'g1'));
          await store.recordGrantGeneration(generation('founder', 'g1'));
          expect(await store.recordGrantGeneration(unverified('founder', 'g1'))).to.equal(false);

          const [row] = await store.grantGenerations('app1', 'founder');
          expect(row).to.include({ signer: 'owner1', expireAt: null });
          expect(await store.unverifiedGenerations('app1')).to.deep.equal([]);
        });

        it('are removed only while unverified', async () => {
          await store.recordGrantGeneration(unverified('founder', 'g1'));
          await store.recordGrantGeneration(generation('founder', 'g2'));

          expect(await store.removeUnverifiedGeneration({ identity: 'app1', role: 'founder', hash: 'g1' })).to.equal(true);
          expect(await store.removeUnverifiedGeneration({ identity: 'app1', role: 'founder', hash: 'g2' })).to.equal(false);
          expect((await collection.find({ type: 'grantgeneration' }).toArray()).map((row) => row['hash'])).to.deep.equal(['g2']);
        });
      });
    });
  });

  describe('the reads', () => {
    it('a node has a running row only of an announcement', async () => {
      await store.recordRemoved(removalV1(A, 10, 'AppA'));
      expect(await store.hasRunningRow(A)).to.equal(false);

      await store.recordRunning([running(A, 10, [{ name: 'AppA' }])]);
      expect(await store.hasRunningRow(A)).to.equal(true);
    });

    it('answers a running broadcast only with its envelope', async () => {
      const announced = running(A, 10, [{ name: 'AppA' }]);
      await store.recordRunning([announced]);
      expect(await store.runningBroadcastOf(A)).to.deep.equal({
        version: 1, timestamp: announced.broadcast.timestamp, pubKey: announced.broadcast.pubKey, signature: announced.broadcast.signature, data: announced.broadcast.data,
      });

      await collection.updateOne({ ip: A }, { $set: { envelope: null } });
      expect(await store.runningBroadcastOf(A)).to.equal(null);
    });

    it('reads a move with the key that signed it, and only the moves standing', async () => {
      await store.recordMove(move(A, B, 10));
      await store.recordMove(move('10.0.0.3:16127', B, -200));

      expect(await store.movesFrom([A, '10.0.0.3:16127'], NOW)).to.deep.equal([{
        ip: A, broadcastedAt: new Date(T0 + 10 * MIN), data: { newIP: B, version: 1 }, envelope: { pubKey: `key-of-${B}` },
      }]);
    });

    it('reads the moves to an address by where they lead', async () => {
      await store.recordMove(move(A, B, 10));
      await store.recordMove(move(B, '10.0.0.3:16127', 11));

      expect((await store.movesTo([B], NOW)).map((row) => row['ip'])).to.deep.equal([A]);
    });

    it('reads the moves at a host from addresses at that IP exactly', async () => {
      await store.recordMove(move('10.0.0.1:16127', B, 10));
      await store.recordMove(move('10.0.0.10:16127', B, 10));

      expect(await store.movesAtHost('10.0.0.1', NOW)).to.deep.equal([{ ip: '10.0.0.1:16127' }]);
    });

    it('resolves only the moves standing', async () => {
      await store.recordMove(move(A, B, 10));
      await store.recordMove(move('10.0.0.3:16127', B, -200));

      expect((await store.standingMoves(NOW)).map((row) => row['ip'])).to.deep.equal([A]);
    });

    it('stamps an address with its newest standing announcement, and an off-list address with its newest of any age', async () => {
      await store.recordRunning([running(A, 10, [{ name: 'AppA' }])]);
      await collection.insertOne({
        ip: A, type: 'apprunning', dedupKey: 'v1', broadcastedAt: new Date(T0 + 20 * MIN), expireAt: new Date(T0 + 200 * MIN),
      });
      await collection.insertOne({
        ip: A, type: 'apprunning', dedupKey: 'v0', broadcastedAt: new Date(T0 + 25 * MIN), expireAt: new Date(T0),
      });

      expect(await store.runningStamps([A], NOW)).to.deep.equal([{ _id: A, latest: new Date(T0 + 20 * MIN) }]);
      expect(await store.runningStampsOfAnyAge([A])).to.deep.equal([{ _id: { ip: A, type: 'apprunning' }, at: new Date(T0 + 25 * MIN) }]);
    });

    it('reads a certificate at an address with the drop it saw', async () => {
      await store.recordNodeDown(nodeDown(A, 15, 12));

      expect(await store.nodeDownAt([A])).to.deep.equal([{ ip: A, broadcastedAt: new Date(T0 + 15 * MIN), since: new Date(T0 + 12 * MIN) }]);
      expect((await store.rowsAt(A))[0]?.['since']).to.deep.equal(new Date(T0 + 12 * MIN));
    });

    it('seeds the boot sweep with the addresses of standing running rows only', async () => {
      await store.recordRunning([running(A, 10, [{ name: 'AppA' }]), running(B, -200, [{ name: 'AppA' }])]);
      await store.recordRemoved(removalV1('10.0.0.3:16127', 10, 'AppA'));

      expect(await store.runningIps(NOW)).to.deep.equal([A]);
    });

    it('takes a node\'s own announcements at the addresses it moved from', async () => {
      await store.recordRunning([running(A, 10, [{ name: 'AppA' }])]);
      await store.recordMove(move(A, B, 12));

      expect((await store.ownAnnounced(B)).map((row) => row['broadcastedAt'])).to.deep.equal([new Date(T0 + 10 * MIN)]);
    });

    it('ends a signed holding only with a removal newer than the holder\'s announcement', async () => {
      await store.recordRunning([running(A, 10, [{ name: 'AppA' }], { key: 'k1' }), running(B, 10, [{ name: 'AppA' }], { key: 'k2' })]);
      await store.recordRemoved(removalV1('10.0.0.3:16127', 12, 'AppA', 'k1'));
      await store.recordRemoved(removalV1('10.0.0.4:16127', 8, 'AppA', 'k2'));

      expect((await store.signedHolders('AppA', NOW.getTime())).map((holder) => holder.key)).to.deep.equal(['k2']);
    });

    it('reads a subject\'s node-down rows only', async () => {
      await store.recordNodeDown(nodeDown(A, 10, 10, 'tx-s:0'));
      await collection.insertOne({
        type: 'nodealive', dedupKey: 'other', subject: 'tx-s:0', ip: A, broadcastedAt: new Date(T0), expireAt: new Date(T0 + 99 * MIN),
      });

      expect((await store.nodeDownRows('tx-s:0')).map((row) => row['type'])).to.deep.equal(['nodedown']);
    });

    it('reads an outpoint\'s newest announcement', async () => {
      await store.recordNodeAlive({
        message: { ip: A, broadcastedAt: T0 + 10 * MIN }, envelope: null, outpoint: 'tx-o:0', receivedAt: RECEIVED,
      });
      await store.recordRunning([running(B, 20, [{ name: 'AppA' }], { outpoint: 'tx-o:0' })]);
      await store.recordNodeAlive({
        message: { ip: A, broadcastedAt: T0 + 5 * MIN }, envelope: null, outpoint: 'tx-o:1', receivedAt: RECEIVED,
      });

      expect((await store.latestAnnouncement('tx-o:0'))?.['broadcastedAt']).to.deep.equal(new Date(T0 + 20 * MIN));
    });

    it('projects through an array as MongoDB does, keeping only its object elements', async () => {
      await store.recordRunning([running(A, 10, [{ name: 'AppA' }])]);
      await collection.updateOne({ ip: A }, { $set: { 'data.apps': [{ name: 'AppA', hash: 'h1' }, 'not-an-app'] } });

      const [row] = await store.rowsAt(A);
      expect(row?.['data']).to.deep.equal({ apps: [{ name: 'AppA' }] });
    });
  });

  describe('the running sync', () => {
    /** @param {Date} after */
    const served = async (after) => {
      const rows = [];
      for await (const row of store.runningSyncSince(after)) rows.push(row);
      return rows;
    };

    it('serves alive records, grant and generation records and certificates whatever their age, and the rest after the instant', async () => {
      await store.recordNodeAlive({
        message: { ip: A, broadcastedAt: T0 - 100 * MIN }, envelope: null, outpoint: 'tx:0', receivedAt: RECEIVED,
      });
      await store.recordRunning([running(A, -100, [{ name: 'AppA' }]), running(B, 10, [{ name: 'AppA' }])]);

      expect((await served(new Date(T0))).map((row) => `${row['type']}@${row['ip']}`).sort()).to.deep.equal([
        `apprunning@${B}`, `nodealive@${A}`,
      ]);
    });

    it('serves a generation record only once its signer is verified', async () => {
      /** @param {string} hash @param {?string} signer */
      const record = (hash, signer) => store.recordGrantGeneration({
        message: { identity: 'app1', role: 'founder', broadcastedAt: T0 + 10 * MIN },
        envelope: null,
        hash,
        signer,
        ...(signer === null ? { holdUntil: new Date(T0 + 120 * MIN) } : {}),
        receivedAt: RECEIVED,
      });
      await record('g1', null);
      await record('g2', 'owner1');

      expect((await served(new Date(T0))).map((row) => row['hash'])).to.deep.equal(['g2']);
    });

    it('serves no installing claim, and no row with its expiry', async () => {
      await store.recordInstalling({
        version: 1,
        timestamp: T0 + 10 * MIN,
        pubKey: 'k',
        signature: 's',
        data: {
          type: 'fluxappinstalling', version: 1, name: 'AppA', ip: A, broadcastedAt: T0 + 10 * MIN,
        },
      }, RECEIVED);
      await store.recordRunning([running(B, 10, [{ name: 'AppA' }])]);

      const rows = await served(new Date(T0));
      expect(rows.map((row) => row['type'])).to.deep.equal(['apprunning']);
      expect(rows[0]).to.not.have.property('expireAt');
    });
  });
});
