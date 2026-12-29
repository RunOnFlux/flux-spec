import { expect } from 'chai';
import { AppStateEvents } from '../../src/domain/AppStateEvents.js';

/** @import { StorageProvider } from '../../src/provider/StorageProvider.js' */
/** @import { AnnouncedObject, SignedStateBroadcast } from '../../src/domain/types.js' */

// What AppStateEvents' writers keep and what its reads and sync answers make of
// it, every row written through the writers. Declared once, run by the unit
// tier on the in-memory provider and by the store tier on MongoDB.

export const TIMING = Object.freeze({
  runningExpiryMs: 7500 * 1000,
  nodeDownGraceMs: 420 * 1000,
  installingExpiryMs: 900 * 1000,
  installErrorExpiryMs: 86_400 * 1000,
});

// Past any run, so the stores' expiring indexes reap nothing while one runs on MongoDB.
const T0 = Date.parse('2126-12-11T12:00:00Z');
const MIN = 60 * 1000;
const A = '10.0.0.1:16127';
const B = '10.0.0.2:16127';
const RECEIVED = new Date(T0 + 30 * MIN);
const NOW = new Date(T0 + 30 * MIN);
const CLAIM_NOW = new Date(T0 + 10 * MIN);

/**
 * A signed install error broadcast.
 * @param {{ip?: string, name?: string, hash?: string, error?: string, at: number}} fields
 * @returns {SignedStateBroadcast}
 */
export function installError({
  ip = A, name = 'AppA', hash = 'h1', error = 'pull failed', at,
}) {
  return {
    version: 1,
    timestamp: at + 5,
    pubKey: `key-of-${ip}`,
    signature: `signed-${ip}-${name}-${hash}-${at}`,
    data: {
      type: 'fluxappinstallingerror', version: 1, name, hash, ip, error, broadcastedAt: at,
    },
  };
}

/**
 * A signed installing claim: version 2 when it names a replica or its first
 * announce, version 1 otherwise.
 * @param {{ip?: string, name?: string, replica?: string, announcedAt?: number, at: number}} fields
 * @returns {SignedStateBroadcast}
 */
export function claim({
  ip = A, name = 'AppA', replica, announcedAt, at,
}) {
  const v2 = replica !== undefined || announcedAt !== undefined;
  return {
    version: 1,
    timestamp: at + 5,
    pubKey: `key-of-${ip}`,
    signature: `claimed-${ip}-${name}-${replica}-${at}`,
    data: {
      type: 'fluxappinstalling',
      version: v2 ? 2 : 1,
      name,
      ip,
      broadcastedAt: at,
      ...(v2 ? { announcedAt: announcedAt ?? at } : {}),
      ...(replica === undefined ? {} : { replica }),
    },
  };
}

/**
 * A signed withdrawal of a claim: of one replica's when it names one.
 * @param {{ip?: string, name?: string, replica?: string, at: number}} fields
 * @returns {SignedStateBroadcast}
 */
export function withdrawal({
  ip = A, name = 'AppA', replica, at,
}) {
  return {
    version: 1,
    timestamp: at + 5,
    pubKey: `key-of-${ip}`,
    signature: `withdrawn-${ip}-${name}-${replica}-${at}`,
    data: {
      type: 'fluxappinstalling', version: 2, name, ip, broadcastedAt: at, withdrawn: true, ...(replica === undefined ? {} : { replica }),
    },
  };
}

/**
 * A message as a node signs it in version 2: under its collateral and its
 * runtime key's certificate.
 * @param {AnnouncedObject} data
 * @param {string} from
 * @returns {SignedStateBroadcast}
 */
export function signedV2(data, from) {
  const at = Number(data['broadcastedAt']);
  return {
    version: 2, timestamp: at + 5, from, cert: `cert-of-${from}`, signature: `v2-${from}-${at}`, data,
  };
}

/**
 * A running announcement's message.
 * @param {string} ip
 * @param {number} at
 * @param {string[]} names
 * @returns {AnnouncedObject}
 */
const runningData = (ip, at, names) => ({
  type: 'fluxapprunning', version: 2, ip, broadcastedAt: at, apps: names.map((name) => ({ name, hash: 'h1' })),
});

/**
 * @param {string} ip
 * @param {number} at
 * @param {string[]} names
 * @param {string} [key]
 * @returns {SignedStateBroadcast}
 */
const runningV1 = (ip, at, names, key = 'k1') => ({
  version: 1, timestamp: at + 5, pubKey: key, signature: `ran-${ip}-${at}`, data: runningData(ip, at, names),
});

/**
 * @param {() => Promise<StorageProvider>} freshProvider - a provider over an empty store, each call
 */
export function stateWritesBehaviour(freshProvider) {
  /** @type {AppStateEvents} */
  let store;

  beforeEach(async () => {
    store = new AppStateEvents(await freshProvider(), TIMING);
  });

  /** @param {Array<{ip: string, name: string, hash: string, error: string, broadcastedAt: Date}>} rows */
  const subjects = (rows) => rows
    .map((r) => `${r.name}/${r.hash}@${r.ip}: ${r.error} ${r.broadcastedAt.toISOString()}`)
    .sort();

  /** @param {Array<{ip: string, name: string, replica: ?string, broadcastedAt: Date}>} rows */
  const claims = (rows) => rows
    .map((r) => `${r.name}${r.replica === null ? '' : `#${r.replica}`}@${r.ip} ${(r.broadcastedAt.getTime() - T0) / MIN}`)
    .sort();

  describe('installing claims', () => {
    it('a newer claim of a subject replaces the held one, and keeps the first announce it carries', async () => {
      expect(await store.recordInstalling(claim({ at: T0, announcedAt: T0 }), RECEIVED)).to.equal(true);
      expect(await store.recordInstalling(claim({ at: T0 + 5 * MIN, announcedAt: T0 }), RECEIVED)).to.equal(true);
      const rows = await store.installingClaims({ now: CLAIM_NOW });
      expect(claims(rows)).to.deep.equal([`AppA@${A} 5`]);
      expect(rows[0]?.announcedAt).to.deep.equal(new Date(T0));
      expect(rows[0]?.expireAt).to.deep.equal(new Date(T0 + 5 * MIN + TIMING.installingExpiryMs));
    });

    it('an older or equal claim never replaces a newer one', async () => {
      await store.recordInstalling(claim({ at: T0 + MIN }), RECEIVED);
      expect(await store.recordInstalling(claim({ at: T0 }), RECEIVED)).to.equal(false);
      expect(await store.recordInstalling(claim({ at: T0 + MIN, announcedAt: T0 }), RECEIVED)).to.equal(false);
      const rows = await store.installingClaims({ now: CLAIM_NOW });
      expect(claims(rows)).to.deep.equal([`AppA@${A} 1`]);
      expect(rows[0]).to.not.have.property('announcedAt');
    });

    it('serves the newer of two claims of a subject when the older arrives last, on either path', async () => {
      const newer = claim({ at: T0 + MIN });
      await store.recordInstalling(newer, RECEIVED);
      await store.recordInstalling(claim({ at: T0 }), RECEIVED);
      const newerB = claim({ ip: B, at: T0 + MIN });
      await store.recordInstallingBatch([newerB], RECEIVED);
      await store.recordInstallingBatch([claim({ ip: B, at: T0 })], RECEIVED);
      expect((await store.installingSince(new Date(0))).map((b) => b.data)).to.deep.equal([newer.data, newerB.data]);
    });

    it('holds one claim per node, app and replica, the untagged claim beside the replicas\'', async () => {
      await store.recordInstallingBatch([
        claim({ at: T0 }),
        claim({ at: T0, replica: 'r1' }),
        claim({ at: T0, replica: 'r2' }),
        claim({ at: T0, ip: B, replica: 'r1' }),
      ], RECEIVED);
      expect(claims(await store.installingClaims({ now: CLAIM_NOW }))).to.deep.equal([
        `AppA#r1@${A} 0`, `AppA#r1@${B} 0`, `AppA#r2@${A} 0`, `AppA@${A} 0`,
      ]);
    });

    it('counts the claims standing on each app, every spelling of its name together', async () => {
      await store.recordInstallingBatch([
        claim({ at: T0, replica: 'r1' }),
        claim({ at: T0, replica: 'r2' }),
        claim({ at: T0, ip: B, name: 'appa' }),
        claim({ at: T0, name: 'Web' }),
        claim({ at: T0 - TIMING.installingExpiryMs, ip: B, name: 'Web' }),
      ], RECEIVED);
      expect([...(await store.installingCounts({ now: CLAIM_NOW }))].sort()).to.deep.equal([['appa', 3], ['web', 1]]);
    });

    it('answers one app by its name without case, and leaves out a claim past its expiry', async () => {
      await store.recordInstallingBatch([
        claim({ at: T0 }),
        claim({ at: T0, name: 'AppB' }),
        claim({ at: T0 - TIMING.installingExpiryMs, ip: B }),
      ], RECEIVED);
      expect(claims(await store.installingClaims({ now: CLAIM_NOW, appname: 'APPA' }))).to.deep.equal([`AppA@${A} 0`]);
    });

    it('serves a syncing peer each claim broadcast after an instant, oldest first, as its node signed it', async () => {
      const early = claim({ at: T0 });
      const later = claim({ at: T0 + 2 * MIN, ip: B, replica: 'r1' });
      await store.recordInstallingBatch([later, early], RECEIVED);
      expect(await store.installingSince(new Date(T0 - 1))).to.deep.equal([early, later].map((b) => ({
        ...b, broadcastedAt: new Date(Number(b.data['broadcastedAt'])), receivedAt: RECEIVED,
      })));
    });

    describe('settled by a withdrawal', () => {
      it('an untagged withdrawal removes the sender\'s claims on the app sent at or before it, every replica\'s', async () => {
        await store.recordInstallingBatch([
          claim({ at: T0 }), claim({ at: T0, replica: 'r1' }), claim({ at: T0 + MIN, replica: 'r2' }),
          claim({ at: T0, ip: B }), claim({ at: T0, name: 'AppB' }),
        ], RECEIVED);
        expect(await store.recordInstalling(withdrawal({ at: T0 + MIN }), RECEIVED)).to.equal(true);
        expect(claims(await store.installingClaims({ now: CLAIM_NOW }))).to.deep.equal([`AppA@${B} 0`, `AppB@${A} 0`]);
      });

      it('a tagged withdrawal removes its replica\'s claim alone', async () => {
        await store.recordInstallingBatch([claim({ at: T0 }), claim({ at: T0, replica: 'r1' }), claim({ at: T0, replica: 'r2' })], RECEIVED);
        await store.recordInstalling(withdrawal({ at: T0 + MIN, replica: 'r1' }), RECEIVED);
        expect(claims(await store.installingClaims({ now: CLAIM_NOW }))).to.deep.equal([`AppA#r2@${A} 0`, `AppA@${A} 0`]);
      });

      it('a claim sent after the withdrawal stands, and the withdrawal says so', async () => {
        await store.recordInstalling(claim({ at: T0 + 2 * MIN }), RECEIVED);
        expect(await store.recordInstalling(withdrawal({ at: T0 + MIN }), RECEIVED)).to.equal(false);
        expect(claims(await store.installingClaims({ now: CLAIM_NOW }))).to.deep.equal([`AppA@${A} 2`]);
      });

      it('a withdrawal at the instant of a claim removes it', async () => {
        await store.recordInstalling(claim({ at: T0 + MIN }), RECEIVED);
        expect(await store.recordInstalling(withdrawal({ at: T0 + MIN }), RECEIVED)).to.equal(true);
        expect(await store.installingClaims({ now: CLAIM_NOW })).to.deep.equal([]);
      });

      it('a batch settles a claim and a withdrawal by when they were sent, and holds no withdrawal', async () => {
        expect(await store.recordInstallingBatch([
          withdrawal({ at: T0 + MIN }), claim({ at: T0 }),
          withdrawal({ ip: B, at: T0 }), claim({ ip: B, at: T0 + MIN }),
        ], RECEIVED)).to.equal(4);
        expect(claims(await store.installingClaims({ now: CLAIM_NOW }))).to.deep.equal([`AppA@${B} 1`]);
        expect((await store.installingSince(new Date(0))).map((b) => b.data['ip'])).to.deep.equal([B]);
      });
    });

    describe('settled by what a node says after it', () => {
      it('a running announcement naming the app removes the node\'s claims on it sent at or before it', async () => {
        await store.recordInstallingBatch([
          claim({ at: T0 }), claim({ at: T0 + MIN, replica: 'r1' }), claim({ at: T0 + 3 * MIN, replica: 'r2' }),
          claim({ at: T0, name: 'AppB' }), claim({ at: T0, ip: B }),
        ], RECEIVED);
        expect(await store.releaseClaims({ ip: A, at: new Date(T0 + MIN), apps: [{ name: 'AppA' }] })).to.equal(2);
        expect(claims(await store.installingClaims({ now: CLAIM_NOW }))).to.deep.equal([`AppA#r2@${A} 3`, `AppA@${B} 0`, `AppB@${A} 0`]);
      });

      it('an entry naming a replica releases that replica\'s claim alone', async () => {
        await store.recordInstallingBatch([claim({ at: T0, replica: 'r1' }), claim({ at: T0, replica: 'r2' })], RECEIVED);
        await store.releaseClaims({ ip: A, at: new Date(T0 + MIN), apps: [{ name: 'AppA', replica: 'r1' }] });
        expect(claims(await store.installingClaims({ now: CLAIM_NOW }))).to.deep.equal([`AppA#r2@${A} 0`]);
      });

      it('an announcement naming no app releases every claim of the node sent at or before it', async () => {
        await store.recordInstallingBatch([
          claim({ at: T0 }), claim({ at: T0, name: 'AppB', replica: 'r1' }), claim({ at: T0 + 2 * MIN, name: 'AppC' }), claim({ at: T0, ip: B }),
        ], RECEIVED);
        expect(await store.releaseClaims({ ip: A, at: new Date(T0 + MIN), apps: [] })).to.equal(2);
        expect(claims(await store.installingClaims({ now: CLAIM_NOW }))).to.deep.equal([`AppA@${B} 0`, `AppC@${A} 2`]);
      });

      it('an install error removes the node\'s claims on the app sent at or before it, on either path', async () => {
        await store.recordInstallingBatch([
          claim({ at: T0, replica: 'r1' }), claim({ at: T0 + 2 * MIN }),
          claim({ ip: B, at: T0 }), claim({ ip: B, at: T0, name: 'AppB' }),
        ], RECEIVED);
        await store.recordInstallError(installError({ at: T0 + MIN }), RECEIVED);
        await store.recordInstallErrors([installError({ ip: B, at: T0 })], RECEIVED);
        expect(claims(await store.installingClaims({ now: CLAIM_NOW }))).to.deep.equal([`AppA@${A} 2`, `AppB@${B} 0`]);
      });

      it('this node removes its own claim of one replica whenever it was sent', async () => {
        await store.recordInstallingBatch([claim({ at: T0 + 9 * MIN, replica: 'r1' }), claim({ at: T0 })], RECEIVED);
        expect(await store.removeClaim('AppA', A, 'r1')).to.equal(1);
        expect(claims(await store.installingClaims({ now: CLAIM_NOW }))).to.deep.equal([`AppA@${A} 0`]);
        expect(await store.removeClaim('AppA', A)).to.equal(1);
        expect(await store.installingClaims({ now: CLAIM_NOW })).to.deep.equal([]);
      });

      it('refuses a release that does not say whose claims, when, or on which apps', async () => {
        for (const bad of [
          { ip: '', at: new Date(T0), apps: [] },
          { ip: A, at: T0, apps: [] },
          { ip: A, at: new Date(T0), apps: [{ name: '' }] },
          { ip: A, at: new Date(T0) },
        ]) {
          let refused = null;
          try { await store.releaseClaims(/** @type {any} */ (bad)); } catch (error) { refused = error; }
          expect(refused, JSON.stringify(bad)).to.be.an('error');
        }
      });
    });
  });

  describe('install errors', () => {
    it('a newer report of a subject replaces the held one', async () => {
      expect(await store.recordInstallError(installError({ at: T0, error: 'first' }), RECEIVED)).to.equal(true);
      expect(await store.recordInstallError(installError({ at: T0 + MIN, error: 'second' }), RECEIVED)).to.equal(true);
      expect(subjects(await store.installErrors({ now: NOW }))).to.deep.equal([
        `AppA/h1@${A}: second ${new Date(T0 + MIN).toISOString()}`,
      ]);
    });

    it('an older or equal report never replaces a newer one', async () => {
      await store.recordInstallError(installError({ at: T0 + MIN, error: 'newer' }), RECEIVED);
      expect(await store.recordInstallError(installError({ at: T0, error: 'older' }), RECEIVED)).to.equal(false);
      expect(await store.recordInstallError(installError({ at: T0 + MIN, error: 'same instant' }), RECEIVED)).to.equal(false);
      expect(subjects(await store.installErrors({ now: NOW }))).to.deep.equal([
        `AppA/h1@${A}: newer ${new Date(T0 + MIN).toISOString()}`,
      ]);
    });

    it('the batch path keeps the newer report of a subject, whichever order a batch holds them in', async () => {
      expect(await store.recordInstallErrors([
        installError({ at: T0 + 2 * MIN, error: 'newest' }),
        installError({ at: T0, error: 'oldest' }),
        installError({ ip: B, at: T0, error: 'other node' }),
      ], RECEIVED)).to.equal(2);
      expect(await store.recordInstallErrors([installError({ at: T0 + MIN, error: 'late' })], RECEIVED)).to.equal(0);
      expect(subjects(await store.installErrors({ now: NOW }))).to.deep.equal([
        `AppA/h1@${A}: newest ${new Date(T0 + 2 * MIN).toISOString()}`,
        `AppA/h1@${B}: other node ${new Date(T0).toISOString()}`,
      ]);
    });

    it('holds one report per node, app and spec', async () => {
      await store.recordInstallErrors([
        installError({ at: T0 }),
        installError({ at: T0, hash: 'h2' }),
        installError({ at: T0, name: 'AppB' }),
        installError({ at: T0, ip: B }),
      ], RECEIVED);
      expect(await store.installErrors({ now: NOW })).to.have.length(4);
    });

    it('answers one app by its name without case, and leaves out a report past its expiry', async () => {
      await store.recordInstallErrors([
        installError({ at: T0, name: 'AppA' }),
        installError({ at: T0, name: 'AppB' }),
        installError({ at: T0 - TIMING.installErrorExpiryMs, ip: B, name: 'AppA' }),
      ], RECEIVED);
      expect(subjects(await store.installErrors({ now: NOW, appname: 'appa' }))).to.deep.equal([
        `AppA/h1@${A}: pull failed ${new Date(T0).toISOString()}`,
      ]);
      const [row] = await store.installErrors({ now: NOW, appname: 'APPB' });
      expect(row?.expireAt).to.deep.equal(new Date(T0 + TIMING.installErrorExpiryMs));
    });

    it('counts the nodes reporting a spec, while their reports stand', async () => {
      await store.recordInstallErrors([
        installError({ at: T0 }),
        installError({ at: T0, ip: B }),
        installError({ at: T0, hash: 'h2' }),
      ], RECEIVED);
      expect(await store.installErrorCount({ now: NOW, hash: 'h1' })).to.equal(2);
      expect(await store.installErrorCount({ now: new Date(T0 + TIMING.installErrorExpiryMs), hash: 'h1' })).to.equal(0);
    });

    it('removes the reports about an app as spelled: every one, or those about its other specs', async () => {
      await store.recordInstallErrors([
        installError({ at: T0, hash: 'h1' }),
        installError({ at: T0, hash: 'h2' }),
        installError({ at: T0, ip: B, hash: 'h2' }),
        installError({ at: T0, name: 'APPA', ip: B }),
      ], RECEIVED);
      expect(await store.removeInstallErrors('AppA', { keepHash: 'h2' })).to.equal(1);
      expect(subjects(await store.installErrors({ now: NOW, appname: 'AppA' })).map((s) => s.split(': ')[0])).to.deep.equal([
        `AppA/h2@${A}`, `AppA/h2@${B}`, `APPA/h1@${B}`,
      ].sort());
      expect(await store.removeInstallErrors('AppA')).to.equal(2);
      expect((await store.installErrors({ now: NOW })).map((r) => r.name)).to.deep.equal(['APPA']);
    });

    it('serves a syncing peer each report broadcast after an instant, oldest first, as its node signed it', async () => {
      const early = installError({ at: T0 });
      const later = installError({ at: T0 + 2 * MIN, ip: B });
      const middle = installError({ at: T0 + MIN, hash: 'h2' });
      await store.recordInstallErrors([later, early, middle], RECEIVED);
      const served = await store.installErrorsSince(new Date(T0));
      expect(served).to.deep.equal([middle, later].map((b) => ({
        ...b,
        broadcastedAt: new Date(Number(b.data['broadcastedAt'])),
        receivedAt: RECEIVED,
        expireAt: new Date(Number(b.data['broadcastedAt']) + TIMING.installErrorExpiryMs),
      })));
    });

    it('serves the newer of two reports of a subject when the older arrives last', async () => {
      const newer = installError({ at: T0 + MIN, error: 'newer' });
      await store.recordInstallError(newer, RECEIVED);
      await store.recordInstallError(installError({ at: T0, error: 'older' }), RECEIVED);
      expect((await store.installErrorsSince(new Date(0))).map((b) => b.data)).to.deep.equal([newer.data]);
    });

    it('refuses a broadcast that does not name its subject', async () => {
      for (const bad of [
        { ...installError({ at: T0 }), data: { ...installError({ at: T0 }).data, hash: '' } },
        { ...installError({ at: T0 }), data: { ...installError({ at: T0 }).data, broadcastedAt: '1' } },
        { ...installError({ at: T0 }), signature: undefined },
      ]) {
        let refused = null;
        try { await store.recordInstallError(/** @type {any} */ (bad), RECEIVED); } catch (error) { refused = error; }
        expect(refused, JSON.stringify(bad)).to.be.an('error');
      }
      expect(await store.installErrors({ now: NOW })).to.deep.equal([]);
    });
  });

  describe('broadcasts signed in version 2', () => {
    const NODE = 'tx-a:3';

    it('serves a claim and an install error as signed, by collateral and certificate', async () => {
      const claimed = signedV2(claim({ at: T0 }).data, NODE);
      const failed = signedV2(installError({ at: T0, name: 'AppB' }).data, NODE);
      await store.recordInstalling(claimed, RECEIVED);
      await store.recordInstallError(failed, RECEIVED);

      const arrival = { broadcastedAt: new Date(T0), receivedAt: RECEIVED };
      expect(await store.installingSince(new Date(0))).to.deep.equal([{ ...claimed, ...arrival }]);
      expect(await store.installErrorsSince(new Date(0))).to.deep.equal([
        { ...failed, ...arrival, expireAt: new Date(T0 + TIMING.installErrorExpiryMs) },
      ]);
    });

    it('answers a running announcement as signed', async () => {
      const announced = signedV2(runningData(A, T0, ['AppA']), NODE);
      await store.recordRunning([{ broadcast: announced, outpoint: NODE }]);
      expect(await store.runningBroadcastOf(A)).to.deep.equal(announced);
    });

    it('replaces a version 1 signature whole, leaving no key beside the collateral', async () => {
      const announced = signedV2(runningData(A, T0 + MIN, ['AppA']), NODE);
      await store.recordRunning([{ broadcast: runningV1(A, T0, ['AppA']), outpoint: NODE }]);
      await store.recordRunning([{ broadcast: announced, outpoint: NODE }]);
      expect(await store.runningBroadcastOf(A)).to.deep.equal(announced);

      const claimed = signedV2(claim({ at: T0 + MIN }).data, NODE);
      await store.recordInstalling(claim({ at: T0 }), RECEIVED);
      await store.recordInstalling(claimed, RECEIVED);
      expect((await store.installingSince(new Date(0))).map(({ broadcastedAt, receivedAt, ...signed }) => signed)).to.deep.equal([claimed]);
    });

    it('keeps of a broadcast only what its version signs under', async () => {
      const one = claim({ at: T0 });
      const two = signedV2(claim({ at: T0, ip: B }).data, NODE);
      await store.recordInstallingBatch([
        /** @type {any} */ ({ ...one, from: NODE, cert: 'c' }), /** @type {any} */ ({ ...two, pubKey: 'k' }),
      ], RECEIVED);
      const served = await store.installingSince(new Date(0));
      expect(served.map(({ broadcastedAt, receivedAt, ...signed }) => signed)).to.have.deep.members([one, two]);
    });

    it('refuses a broadcast no known version signs', async () => {
      const claimed = claim({ at: T0 });
      const announced = runningV1(A, T0, ['AppA']);
      for (const unsigned of [{ version: 3 }, { pubKey: undefined }, { signature: undefined }]) {
        for (const write of [
          () => store.recordInstalling(/** @type {any} */ ({ ...claimed, ...unsigned }), RECEIVED),
          () => store.recordRunning([{ broadcast: /** @type {any} */ ({ ...announced, ...unsigned }), outpoint: NODE }]),
        ]) {
          let refused = null;
          try { await write(); } catch (error) { refused = error; }
          expect(refused, JSON.stringify(unsigned)).to.be.an('error');
        }
      }
      expect(await store.hasRunningRow(A)).to.equal(false);
    });

    it('refuses one that names no collateral or carries no certificate', async () => {
      for (const missing of ['from', 'cert']) {
        const unsigned = /** @type {any} */ ({ ...signedV2(claim({ at: T0 }).data, NODE), pubKey: 'k', [missing]: undefined });
        const announced = /** @type {any} */ ({ ...signedV2(runningData(A, T0, ['AppA']), NODE), pubKey: 'k', [missing]: undefined });
        for (const write of [() => store.recordInstalling(unsigned, RECEIVED), () => store.recordRunning([{ broadcast: announced, outpoint: NODE }])]) {
          let refused = null;
          try { await write(); } catch (error) { refused = error; }
          expect(refused, missing).to.be.an('error');
        }
      }
      expect(await store.hasRunningRow(A)).to.equal(false);
    });
  });

  describe('the signed holders of an app', () => {
    const C = '10.0.0.3:16127';
    const AT = NOW.getTime();

    /** @param {SignedStateBroadcast} broadcast @param {?string} [outpoint] */
    const ran = (broadcast, outpoint = null) => store.recordRunning([{ broadcast, outpoint }]);
    /**
     * @param {string} ip
     * @param {number} at
     * @param {{outpoint?: string, from?: string}} signer - a version 1 removal's node when known, or a version 2 one's collateral
     */
    const removed = (ip, at, { outpoint, from }) => store.recordRemoved({
      message: {
        type: 'fluxappremoved', version: 1, ip, appName: 'AppA', broadcastedAt: at,
      },
      envelope: from === undefined
        ? {
          version: 1, timestamp: at, pubKey: 'k1', signature: 's',
        }
        : {
          version: 2, timestamp: at, from, cert: 'c', signature: 's',
        },
      ...(outpoint === undefined ? {} : { outpoint }),
      receivedAt: RECEIVED,
    });
    const nodes = async () => (await store.signedHolders('AppA', AT)).map((holder) => holder.collateral).sort();

    it('names each by its collateral, with the key of a version 1 announcement and its newest announcement\'s address and times', async () => {
      await ran(runningV1(A, T0, ['appa']), 'tx-a:0');
      await ran(signedV2(runningData(B, T0 + MIN, ['AppA']), 'tx-b:0'));

      expect(await store.signedHolders('AppA', AT)).to.have.deep.members([
        {
          collateral: 'tx-a:0', key: 'k1', ip: A, broadcastedAt: new Date(T0), expireAt: new Date(T0 + TIMING.runningExpiryMs),
        },
        {
          collateral: 'tx-b:0', key: null, ip: B, broadcastedAt: new Date(T0 + MIN), expireAt: new Date(T0 + MIN + TIMING.runningExpiryMs),
        },
      ]);
    });

    it('counts each node of one signing key', async () => {
      await ran(runningV1(A, T0, ['AppA'], 'k1'), 'tx-a:0');
      await ran(runningV1(B, T0, ['AppA'], 'k1'), 'tx-b:0');
      expect(await nodes()).to.deep.equal(['tx-a:0', 'tx-b:0']);
    });

    it('counts a node once across an address move and a change of version, by its newest announcement', async () => {
      await ran(runningV1(A, T0, ['AppA']), 'tx-a:0');
      await ran(signedV2(runningData(B, T0 + MIN, ['AppA']), 'tx-a:0'));
      expect((await store.signedHolders('AppA', AT)).map(({ collateral, ip }) => [collateral, ip])).to.deep.equal([['tx-a:0', B]]);

      await ran(signedV2(runningData(C, T0 + 2 * MIN, ['AppB']), 'tx-a:0'));
      expect(await nodes()).to.deep.equal([]);
    });

    it('ends a holding with the node\'s own newer removal from any address, in either version', async () => {
      await ran(runningV1(A, T0, ['AppA'], 'k1'), 'tx-a:0');
      await ran(signedV2(runningData(B, T0, ['AppA']), 'tx-b:0'));
      await ran(runningV1('10.0.0.4:16127', T0, ['AppA'], 'k1'), 'tx-d:0');
      await removed(C, T0 + MIN, { outpoint: 'tx-a:0' });
      await removed('10.0.0.5:16127', T0 + MIN, { from: 'tx-b:0' });
      await removed('10.0.0.6:16127', T0 - MIN, { outpoint: 'tx-d:0' });
      expect(await nodes()).to.deep.equal(['tx-d:0']);
    });

    it('takes the newest of a node\'s removals', async () => {
      await ran(runningV1(A, T0, ['AppA']), 'tx-a:0');
      await removed(B, T0 + MIN, { outpoint: 'tx-a:0' });
      await removed(C, T0 - MIN, { outpoint: 'tx-a:0' });
      expect(await nodes()).to.deep.equal([]);
    });

    it('takes a removal whose node is not known at the address it was made from', async () => {
      await ran(runningV1(A, T0, ['AppA'], 'k1'), 'tx-a:0');
      await ran(runningV1(B, T0, ['AppA'], 'k1'), 'tx-b:0');
      await removed(A, T0 + MIN, {});
      expect(await nodes()).to.deep.equal(['tx-b:0']);
    });

    it('counts no announcement whose node is not known', async () => {
      await ran(runningV1(A, T0, ['AppA']));
      expect(await nodes()).to.deep.equal([]);
    });
  });
}
