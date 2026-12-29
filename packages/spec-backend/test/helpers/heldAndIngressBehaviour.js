import { expect } from 'chai';
import { IngressAttestations } from '../../src/domain/IngressAttestations.js';
import { HeldMessages } from '../../src/domain/HeldMessages.js';

/** @import { StorageProvider } from '../../src/provider/StorageProvider.js' */
/** @import { IngressAttestationFields } from '../../src/event/types.js' */

// What the ingress attestation and held message stores keep and answer, every
// row written through their writers. Declared once, run by the unit tier on
// the in-memory provider and by the store tier on MongoDB.

// Past any run, so the stores' expiring indexes reap nothing while one runs on MongoDB.
const T0 = Date.parse('2126-12-11T12:00:00Z');

/**
 * @param {string} hash
 * @param {string} node
 * @returns {IngressAttestationFields}
 */
const attestation = (hash, node) => /** @type {IngressAttestationFields} */ ({
  hash, node, observedAt: T0, sealed: /** @type {any} */ ({ v: 1, ct: `sealed-${hash}-${node}` }), signature: `sig-${hash}-${node}`,
});

/** @param {Array<{hash: string, node: string}>} rows */
const ids = (rows) => rows.map((r) => `${r.hash}|${r.node}`).sort();

/**
 * @param {() => Promise<StorageProvider>} freshProvider - a provider over empty stores, each call
 */
export function heldAndIngressBehaviour(freshProvider) {
  describe('IngressAttestations', () => {
    /** @type {IngressAttestations} */
    let store;

    beforeEach(async () => {
      store = new IngressAttestations(await freshProvider());
    });

    it('stores an attestation once per message and node, the first copy standing', async () => {
      expect(await store.add(attestation('h1', 'n1'), { bucket: 3, expireAt: new Date(T0) })).to.equal(true);
      expect(await store.add({ ...attestation('h1', 'n1'), signature: 'another' }, { bucket: 3 })).to.equal(false);
      expect(await store.add(attestation('h1', 'n2'), { bucket: 5 })).to.equal(true);
      expect(await store.byHash('h1')).to.deep.equal([attestation('h1', 'n1'), attestation('h1', 'n2')]);
    });

    it('serves a syncing peer the confirmed attestations of the buckets it asks for', async () => {
      await store.add(attestation('h1', 'n1'), { bucket: 1, expireAt: new Date(T0) });
      await store.add(attestation('h2', 'n1'), { bucket: 1, expireAt: new Date(T0) });
      await store.add(attestation('h3', 'n1'), { bucket: 2 });
      await store.add(attestation('h4', 'n1'), { bucket: 4 });
      expect(ids(await store.confirmedIn([1, 2]))).to.deep.equal(['h3|n1']);
      expect(await store.confirm('h1')).to.equal(1);
      expect(ids(await store.confirmedIn([1, 2]))).to.deep.equal(['h1|n1', 'h3|n1']);
      expect(await store.confirmedIn([1, 2])).to.deep.include(attestation('h1', 'n1'));
    });

    it('answers the identities held, confirmed or not, of one bucket or every bucket', async () => {
      await store.add(attestation('h1', 'n1'), { bucket: 1, expireAt: new Date(T0) });
      await store.add(attestation('h2', 'n2'), { bucket: 1 });
      await store.add(attestation('h3', 'n3'), { bucket: 2 });
      expect(ids(await store.identities(1))).to.deep.equal(['h1|n1', 'h2|n2']);
      expect(await store.identities(1)).to.deep.include({ hash: 'h1', node: 'n1' });
      expect(ids(await store.identities())).to.deep.equal(['h1|n1', 'h2|n2', 'h3|n3']);
    });

    it('refuses an attestation that does not name its message and node, or its bucket', async () => {
      for (const [record, placement] of /** @type {Array<[any, any]>} */ ([
        [{ ...attestation('h1', 'n1'), hash: '' }, { bucket: 1 }],
        [{ ...attestation('h1', 'n1'), node: undefined }, { bucket: 1 }],
        [attestation('h1', 'n1'), { bucket: 1.5 }],
        [attestation('h1', 'n1'), { bucket: 1, expireAt: T0 }],
      ])) {
        let refused = null;
        try { await store.add(record, placement); } catch (error) { refused = error; }
        expect(refused, JSON.stringify([record, placement])).to.be.an('error');
      }
      expect(await store.identities()).to.deep.equal([]);
    });
  });

  describe('HeldMessages', () => {
    /** @type {HeldMessages} */
    let store;

    beforeEach(async () => {
      store = new HeldMessages(await freshProvider());
    });

    const message = (/** @type {string} */ hash, extra = {}) => ({ hash, type: 'fluxappregister', ...extra });
    const arrival = (/** @type {string} */ from) => ({ envelope: { version: 1, timestamp: T0, pubKey: 'pk', signature: 's' }, networkPath: [from], from });
    const at = (/** @type {number} */ seconds) => ({ heldAt: new Date(T0 + seconds * 1000), expireAt: new Date(T0 + 3600_000) });

    it('keys a row on the whole message', () => {
      expect(HeldMessages.keyOf(message('h1'))).to.equal(HeldMessages.keyOf(message('h1')));
      expect(HeldMessages.keyOf(message('h1'))).to.not.equal(HeldMessages.keyOf(message('h1', { forged: true })));
      expect(HeldMessages.keyOf({ a: 1 })).to.equal('015abd7f5cc57a2dd94b7590f04ad8084273905ee33ec5cebeae62276a97f862');
    });

    it('holds a message once: a forged copy of its hash beside it, a second copy adding nothing', async () => {
      expect(await store.hold([
        {
          message: message('h1'), authenticated: false, arrival: arrival('p1'), admission: { clientTag: 'c1' }, ...at(0),
        },
        {
          message: message('h1', { forged: true }), authenticated: false, arrival: null, admission: null, ...at(1),
        },
      ])).to.equal(2);
      expect(await store.hold([{
        message: message('h1'), authenticated: false, arrival: arrival('p2'), admission: null, ...at(2),
      }])).to.equal(0);
      const rows = await store.oldest(10);
      expect(rows.map((r) => [r.message['hash'], r.from, r.authenticated, r.admission ?? null, r.heldAt.getTime() - T0])).to.deep.equal([
        ['h1', 'p1', false, { clientTag: 'c1' }, 0],
        ['h1', null, false, null, 1000],
      ]);
    });

    it('marks a row authenticated by a later copy over an authenticated link, with the broadcast it carries', async () => {
      await store.hold([{
        message: message('h1'), authenticated: false, arrival: arrival('p1'), admission: null, ...at(0),
      }]);
      await store.hold([{
        message: message('h1'), authenticated: true, arrival: arrival('p2'), admission: null, ...at(5),
      }]);
      const [row] = await store.oldest(1);
      expect([row?.from, row?.networkPath, row?.authenticated, row?.heldAt.getTime()]).to.deep.equal(['p2', ['p2'], true, T0]);
    });

    it('marks a row authenticated by an authenticated synced copy, keeping the broadcast it was held with', async () => {
      await store.hold([{
        message: message('h1'), authenticated: false, arrival: arrival('p1'), admission: null, ...at(0),
      }]);
      await store.hold([{
        message: message('h1'), authenticated: true, arrival: null, admission: null, ...at(5),
      }]);
      const [row] = await store.oldest(1);
      expect([row?.from, row?.authenticated]).to.deep.equal(['p1', true]);
      await store.hold([{
        message: message('h2'), authenticated: true, arrival: null, admission: null, ...at(6),
      }]);
      const [, synced] = await store.oldest(2);
      expect([synced?.envelope, synced?.networkPath, synced?.from, synced?.authenticated]).to.deep.equal([null, null, null, true]);
    });

    it('answers the rows oldest first, when the oldest was held, how many, and removes one by its key', async () => {
      expect(await store.oldestHeldAt()).to.equal(null);
      await store.hold(['h3', 'h1', 'h2'].map((hash, i) => ({
        message: message(hash), authenticated: false, arrival: null, admission: null, ...at([30, 10, 20][i] ?? 0),
      })));
      expect((await store.oldest(2)).map((r) => r.message['hash'])).to.deep.equal(['h1', 'h2']);
      expect(await store.oldestHeldAt()).to.deep.equal(new Date(T0 + 10_000));
      expect(await store.count()).to.equal(3);
      expect(await store.remove(HeldMessages.keyOf(message('h1')))).to.equal(1);
      expect(await store.count()).to.equal(2);
      expect(await store.oldestHeldAt()).to.deep.equal(new Date(T0 + 20_000));
    });

    it('answers the hashes held under one sender\'s admission, by client tag or admitting operator', async () => {
      await store.hold([
        {
          message: message('h1'), authenticated: false, arrival: null, admission: { clientTag: 'c1', originKey: 'o1' }, ...at(0),
        },
        {
          message: message('h2'), authenticated: false, arrival: null, admission: { clientTag: 'c2', originKey: 'o1' }, ...at(1),
        },
        {
          message: message('h3'), authenticated: false, arrival: null, admission: null, ...at(2),
        },
      ]);
      expect(await store.hashesAdmittedFor({ clientTag: 'c1' })).to.deep.equal(['h1']);
      expect((await store.hashesAdmittedFor({ originKey: 'o1' })).sort()).to.deep.equal(['h1', 'h2']);
      let refused = null;
      try { await store.hashesAdmittedFor(/** @type {any} */ ({ clientTag: 'c1', originKey: 'o1' })); } catch (error) { refused = error; }
      expect(refused).to.be.an('error');
    });

    it('answers many senders\' held hashes in one read, each held until its last row\'s expiry', async () => {
      const until = (/** @type {number} */ seconds) => new Date(T0 + 3600_000 + seconds * 1000);
      const held = (/** @type {Record<string, unknown>} */ msg, /** @type {?Record<string, unknown>} */ admission, /** @type {number} */ when) => ({
        message: /** @type {any} */ (msg), authenticated: false, arrival: null, admission, heldAt: new Date(T0), expireAt: until(when),
      });
      await store.hold([
        held(message('h1'), { clientTag: 'c1', originKey: 'o1' }, 0),
        held(message('h1', { forged: 1 }), { clientTag: 'c1', originKey: 'o2' }, 5),
        held(message('h1', { forged: 2 }), { clientTag: 'c1', originKey: 'o3' }, 4),
        held(message('h2'), { clientTag: 'c2', originKey: 'o1' }, 1),
        held(message('h3'), { clientTag: 'c3', originKey: 'o1' }, 2),
        held(message('h4'), null, 3),
      ]);

      expect(await store.admittedFor('clientTag', ['c1', 'c2', 'none'])).to.deep.equal(new Map([
        ['c1', new Map([['h1', until(5)]])],
        ['c2', new Map([['h2', until(1)]])],
        ['none', new Map()],
      ]));
      expect(await store.admittedFor('originKey', [])).to.deep.equal(new Map());

      let refused = null;
      try { await store.admittedFor(/** @type {any} */ ('from'), ['x']); } catch (error) { refused = error; }
      expect(refused).to.be.an('error');
    });
  });
}
