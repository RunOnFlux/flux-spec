import assert from 'node:assert';
import { expect } from 'chai';
import crypto from 'crypto';
import { createRequire } from 'module';
import { FluxAppSpecV9, Chain } from '@runonflux/flux-spec';
import { AppMessages, MESSAGE_DERIVED_FIELDS } from '../../src/domain/AppMessages.js';
import { AppMessage, PAYMENT_FIELDS } from '../../src/domain/AppMessage.js';
import { ConfirmedAppEvent } from '../../src/event/ConfirmedAppEvent.js';
import { ConfirmedAppEventLegacy } from '../../src/event/ConfirmedAppEventLegacy.js';
import { SignedAppEvent } from '../../src/event/SignedAppEvent.js';
import { InMemoryStorageProvider } from '../../src/testing/index.js';
import { firstOf, present } from './helpers/spec-test-helpers.js';

/**
 * @typedef {import('../../src/domain/types.js').AppMessageContents} AppMessageContents
 * @typedef {import('../../src/domain/types.js').SignedContents} SignedContents
 * @typedef {import('../../src/domain/types.js').ScannedPayment} ScannedPayment
 * @typedef {import('../../src/domain/types.js').CarriedPayment} CarriedPayment
 * @typedef {import('../../src/domain/types.js').AdmissionOrigin} AdmissionOrigin
 * @typedef {import('@runonflux/flux-spec').ContentManifestDocument} ContentManifestDocument
 */

/**
 * One hash's record as a test writes it: its payment, its contents or both.
 * @typedef {{hash: string, payment?: ScannedPayment & CarriedPayment, contents?: SignedContents}} WholeCase
 */

const require = createRequire(import.meta.url);
const syntheticV9 = require('../../../spec/test/fixtures/synthetic-v9-specs.json');
const productionMessages = require('../../../spec/test/fixtures/production-messages.json');

const FAKE_SIGNATURE = Buffer.concat([Buffer.from([31]), Buffer.alloc(32, 0xfb), Buffer.alloc(32, 0x7b)]).toString('base64');

/**
 * A v2 message's contents over a synthetic v9 spec, as a route holds them.
 * @param {string} name
 * @param {{timestamp?: number, type?: AppMessageContents['type'], manifest?: ContentManifestDocument, owner?: string}} [options]
 * @returns {SignedContents & {appSpecifications: {name: string, owner: string}, contentHash: string,
 *   extend: boolean, arcaneAttestation: null}}
 */
function v2Contents(name, {
  timestamp = 1_751_628_709_048, type = 'fluxappregister', manifest, owner,
} = {}) {
  const blob = { ...syntheticV9.minimal, name, ...(owner ? { owner } : {}) };
  const spec = FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN });
  const contentHash = spec.contentHash();
  // A registration extends; an update here does not.
  const extend = type === 'fluxappregister';
  const payload = `fluxappevent-${type}:2|${contentHash}|${timestamp}|${extend ? 1 : 0}`;
  const hash = crypto.createHash('sha256').update(Buffer.from(payload, 'utf8')).update(Buffer.from(FAKE_SIGNATURE, 'base64')).digest('hex');
  return {
    type, version: 2, appSpecifications: blob, contentHash, hash, timestamp, extend, signature: FAKE_SIGNATURE, arcaneAttestation: null, ...(manifest ? { contentManifest: manifest } : {}),
  };
}

/**
 * Whether a stored message's contents are a signed message's: the fields
 * AppMessages requires of contents, each of its type.
 * @template {object} T
 * @param {T} contents
 * @returns {contents is T & SignedContents}
 */
function isSignedContents(contents) {
  /** @param {string} key @returns {unknown} */
  const field = (key) => Reflect.get(contents, key);
  const type = field('type');
  const version = field('version');
  return typeof type === 'string' && ['fluxappregister', 'fluxappupdate', 'zelappregister', 'zelappupdate'].includes(type)
    && (version === 1 || version === 2)
    && typeof field('hash') === 'string'
    && typeof field('signature') === 'string'
    && typeof field('timestamp') === 'number'
    && typeof field('appSpecifications') === 'object';
}

// A legacy message as the chain and a route hold it: its contents and its payment.
// The fixture's first version is v1.
function legacyMessage() {
  const msg = firstOf(productionMessages.v1);
  const { txid, height, valueSat, ...contents } = msg;
  if (!isSignedContents(contents)) throw new Error('a production message carries signed contents');
  return { contents, payment: { hash: msg.hash, txid, height, value: valueSat, blockTime: 1_700_000_000 } };
}

/**
 * @param {string} hash
 * @param {{height?: number, txid?: string, value?: number, blockTime?: ?number}} [options]
 * @returns {ScannedPayment & {txIndex: number}}
 */
function payment(hash, { height = 2_500_000, txid = `tx-${hash.slice(0, 6)}`, value = 1_000_000_000, blockTime = 1_751_628_800 } = {}) {
  return { hash, txid, height, txIndex: 1, value, blockTime };
}

describe('AppMessage', () => {
  it('refuses a stored record whose fields have the wrong type, naming the field', () => {
    expect(() => AppMessage.deserialize({ hash: 'h1', txid: 't', height: '10', value: 5 })).to.throw('stores height of the wrong type');
    expect(() => AppMessage.deserialize({ hash: 'h1', txid: 't', height: 10 })).to.throw('stores no value');
    expect(() => AppMessage.deserialize({ hash: 'h1', signature: 's', type: 'other', version: 2, appSpecifications: {}, timestamp: 1 })).to.throw('stores type of the wrong type');
    // @ts-expect-error a caller in plain JavaScript can pass null
    expect(() => AppMessage.deserialize(null)).to.throw('a record is an object');
  });

  it('reads each state from a stored form', () => {
    const contents = v2Contents('one');
    const paidOnly = AppMessage.deserialize({ hash: 'h1', txid: 't', height: 10, value: 5 });
    expect(paidOnly.isPaid).to.equal(true);
    expect(paidOnly.isHeld).to.equal(false);
    expect(paidOnly.isConfirmed).to.equal(false);
    const pooled = AppMessage.deserialize({ ...contents, receivedAt: new Date(1), payableUntil: new Date(2) });
    expect(pooled.isPaid).to.equal(false);
    expect(pooled.isHeld).to.equal(true);
    expect(pooled.pool).to.deep.equal({ receivedAt: new Date(1), payableUntil: new Date(2) });
    expect(pooled.name).to.equal('one');
    const confirmed = AppMessage.deserialize({ ...contents, txid: 't', height: 10, value: 5, blockTime: 99 });
    expect(confirmed.isConfirmed).to.equal(true);
    expect(confirmed.pool).to.equal(null);
  });

  it('a payment the chain does not hold is no payment', () => {
    const record = AppMessage.deserialize({ hash: 'h1', txid: 't', height: 10, value: 5, notOnChain: true });
    expect(record.isPaid).to.equal(false);
    expect(present(record.payment).notOnChain).to.equal(true);
  });

  it('refuses a record with no hash, no half, or pool facts without contents', () => {
    expect(() => AppMessage.deserialize({ txid: 't' })).to.throw(/names its hash/);
    expect(() => new AppMessage({ hash: 'h1' })).to.throw(/holds a payment or contents/);
    expect(() => new AppMessage({ hash: 'h1', payment: { txid: 't', height: 10, value: 5 }, pool: { receivedAt: new Date(1) } })).to.throw(/ride on contents/);
  });

  it('a confirmed v2 record is a ConfirmedAppEvent registered at the block time, and serves the permanent form', () => {
    const contents = v2Contents('two');
    const record = AppMessage.deserialize({ ...contents, txid: 'tx2', height: 10, txIndex: 3, value: 5, blockTime: 99 });
    const event = record.event({ chain: Chain.MAIN });
    expect(event).to.be.instanceOf(ConfirmedAppEvent);
    assert(event instanceof ConfirmedAppEvent);
    expect(event.registeredAt).to.equal(99);
    expect(event.valueSat).to.equal(5);
    expect(record.permanentForm()).to.deep.equal({
      ...contents, txid: 'tx2', height: 10, valueSat: 5, registeredAt: 99, contentManifest: null,
    });
    expect(record.signedEvent({ chain: Chain.MAIN })).to.be.instanceOf(SignedAppEvent);
  });

  it('a confirmed v2 record without a block time has no event', () => {
    const record = AppMessage.deserialize({ ...v2Contents('three'), txid: 'tx3', height: 10, value: 5, blockTime: null });
    expect(() => record.event({ chain: Chain.MAIN })).to.throw(/no confirming block time/);
  });

  it('a confirmed legacy record is an ConfirmedAppEventLegacy, and serves the permanent form as the message was stored', () => {
    const { contents, payment: paid } = legacyMessage();
    const record = AppMessage.deserialize({ ...contents, txid: paid.txid, height: paid.height, value: paid.value, blockTime: paid.blockTime });
    expect(record.event({ chain: Chain.MAIN })).to.be.instanceOf(ConfirmedAppEventLegacy);
    expect(record.permanentForm()).to.deep.equal({ ...contents, txid: paid.txid, height: paid.height, valueSat: paid.value });
    expect(() => record.signedEvent({ chain: Chain.MAIN })).to.throw();
  });

  it('an unpaid record has no event and serves the temporary form', () => {
    const contents = v2Contents('four');
    const record = AppMessage.deserialize({ ...contents, receivedAt: new Date(1), payableUntil: new Date(2) });
    expect(() => record.event({ chain: Chain.MAIN })).to.throw(/not a confirmed message/);
    expect(() => record.permanentForm()).to.throw(/not a confirmed message/);
    expect(record.temporaryForm()).to.deep.equal({ ...contents, receivedAt: new Date(1), payableUntil: new Date(2) });
  });
});

describe('AppMessages', () => {
  /** @type {InMemoryStorageProvider} */
  let provider;
  /** @type {AppMessages} */
  let messages;
  /** @type {Array<[unknown, string]>} */
  const unreadable = [];

  beforeEach(() => {
    provider = new InMemoryStorageProvider();
    unreadable.length = 0;
    messages = new AppMessages(provider, { onUnreadable: (stored, error) => unreadable.push(['hash' in stored ? stored.hash : undefined, error.message]) });
  });

  /** @param {string} hash */
  async function stored(hash) {
    return provider.findOne(AppMessages.STORE, { hash });
  }

  it('refuses anything but a StorageProvider', () => {
    // @ts-expect-error a caller in plain JavaScript can pass any object
    expect(() => new AppMessages({ find() {} })).to.throw(/StorageProvider/);
  });

  it('declares the indexes its queries are answered by', async () => {
    await messages.ensureIndexes();
    const declared = present(provider.indexes.get(AppMessages.STORE));
    expect(declared.map((i) => i.fields.join(','))).to.include.members(['hash', 'nameKey', 'height', 'paid,held', 'nextRetryHeight', 'contentManifest.identity', 'payableUntil', 'appSpecifications.version', 'clientTag', 'originKey', 'replaced']);
    expect(present(declared.find((i) => i.fields.join(',') === 'hash')).unique).to.equal(true);
  });

  describe('filling an empty store', () => {
    // The records the per-record writes leave for each kind of hash, so insertWhole
    // can be held to them.
    /**
     * @param {AppMessages} target
     * @param {WholeCase[]} cases
     */
    async function perRecord(target, cases) {
      for (const c of cases) {
        if (c.payment) {
          // eslint-disable-next-line no-await-in-loop
          await target.recordPayments([c.payment]);
          // eslint-disable-next-line no-await-in-loop
          if (c.payment.notOnChain) await target.markNotOnChain(c.hash);
          // eslint-disable-next-line no-await-in-loop
          if (c.payment.messageNotFound) await target.markNotFound(c.hash);
          const { syncAttempts, nextRetryHeight, retryFromHeight } = c.payment;
          if (typeof syncAttempts === 'number' && Number.isInteger(syncAttempts)) {
            // eslint-disable-next-line no-await-in-loop
            await target.markSyncAttempt(c.hash, { syncAttempts, nextRetryHeight: present(nextRetryHeight), ...(retryFromHeight === undefined ? {} : { retryFromHeight }) });
          }
        }
        // eslint-disable-next-line no-await-in-loop
        if (c.contents) await target.storeContents(c.contents);
      }
    }

    /** @returns {[WholeCase, WholeCase, WholeCase, WholeCase, WholeCase, WholeCase]} */
    function cases() {
      const legacy = legacyMessage();
      const v2 = v2Contents('whole');
      const alone = v2Contents('alone', { timestamp: 1_751_628_709_049 });
      return [
        { hash: legacy.payment.hash, payment: legacy.payment, contents: legacy.contents },
        { hash: v2.hash, payment: payment(v2.hash), contents: v2 },
        { hash: alone.hash, contents: alone },
        { hash: 'a'.repeat(64), payment: { ...payment('a'.repeat(64)), syncAttempts: 3, nextRetryHeight: 2_500_090, retryFromHeight: 2_500_010, messageNotFound: true } },
        { hash: 'b'.repeat(64), payment: { ...payment('b'.repeat(64)), notOnChain: true } },
        { hash: 'c'.repeat(64), payment: { ...payment('c'.repeat(64)), voided: true } },
      ];
    }

    it('leaves each record as the per-record writes do', async () => {
      const other = new InMemoryStorageProvider();
      await perRecord(new AppMessages(other), cases());
      await messages.insertWhole(cases());
      /** @param {import('../../src/provider/types.js').StorageRecord[]} records */
      const byHash = (records) => [...records].sort((a, b) => String(a['hash']).localeCompare(String(b['hash'])));
      expect(byHash(await provider.find(AppMessages.STORE, {}))).to.deep.equal(byHash(await other.find(AppMessages.STORE, {})));
    });

    it('answers every read of what it inserted', async () => {
      const [legacy, v2, alone, awaiting, gone] = cases();
      await messages.insertWhole(cases());
      expect(present(await messages.byHash(legacy.hash)).isConfirmed).to.equal(true);
      expect(present(await messages.byHash(v2.hash)).isConfirmed).to.equal(true);
      expect(present(await messages.signedByName('alone')).hash).to.equal(alone.hash);
      expect(await messages.payment(awaiting.hash)).to.include({ syncAttempts: 3, nextRetryHeight: 2_500_090, retryFromHeight: 2_500_010, messageNotFound: true });
      expect(await messages.payment(gone.hash), 'a payment the chain does not hold is no payment').to.equal(null);
    });

    it('is empty until a record is added', async () => {
      expect(await messages.isEmpty()).to.equal(true);
      await messages.insertWhole([cases()[2]]);
      expect(await messages.isEmpty()).to.equal(false);
    });

    it('refuses a hash named twice, a record with neither half, contents for another hash or unsigned, and a bad payment', async () => {
      const [, v2] = cases();
      const v2Contents = present(v2.contents);
      const v2Payment = present(v2.payment);
      /**
       * @param {import('../../src/domain/types.js').WholeMessage[]} entries
       * @param {RegExp} pattern
       */
      const refused = async (entries, pattern) => {
        await messages.insertWhole(entries).then(() => { throw new Error('accepted'); }, (error) => expect(error.message).to.match(pattern));
      };
      await refused([v2, v2], /named twice/);
      await refused([{ hash: v2.hash }], /a payment or contents/);
      await refused([{ hash: 'd'.repeat(64), contents: v2Contents }], /the contents name/);
      // @ts-expect-error a caller in plain JavaScript can pass unsigned contents
      await refused([{ hash: v2.hash, contents: { ...v2Contents, signature: undefined } }], /carry a signature/);
      await refused([{ hash: v2.hash, payment: { ...v2Payment, txid: '' } }], /payment/);
      expect(await messages.isEmpty(), 'nothing of a refused call is written').to.equal(true);
    });
  });

  describe('the payment half', () => {
    it('counts the payments, those without the message and those not found', async () => {
      const held = v2Contents('held');
      await messages.recordPayment(payment(held.hash));
      await messages.storeContents(held);
      await messages.recordPayment(payment('awaited'));
      await messages.recordPayment(payment('lost'));
      await messages.markNotFound('lost');
      await messages.storeContents(v2Contents('pooled'));

      expect(await messages.paymentCounts()).to.deep.equal({ paid: 3, missing: 2, notFound: 1 });
    });

    it('records a payment for a hash nothing holds, asked for at once and not yet looked for', async () => {
      expect(await messages.recordPayment(payment('h1', { height: 100 }))).to.equal('recorded');
      const doc = await stored('h1');
      expect(doc).to.include({ paid: true, held: false, txid: 'tx-h1', height: 100, syncAttempts: 0, nextRetryHeight: 100 });
      expect(doc).to.not.have.property('retryFromHeight');
      expect(doc).to.not.have.property('nameKey');
      expect(await messages.payment('h1')).to.include({ txid: 'tx-h1', height: 100, value: 1_000_000_000 });
    });

    it('refuses a payment without a transaction, an integer height or a value', async () => {
      for (const bad of [{ ...payment('h1'), txid: '' }, { ...payment('h1'), height: 1.5 }, { ...payment('h1'), value: NaN }]) {
        // eslint-disable-next-line no-await-in-loop
        await messages.recordPayment(bad).then(() => { throw new Error('accepted'); }, (error) => expect(error.message).to.match(/payment/));
      }
    });

    it('records payments in bulk: new hashes inserted, held contents confirmed, paid hashes standing, a repeated hash first', async () => {
      await messages.recordPayment(payment('paid', { txid: 'first' }));
      const contents = v2Contents('heldfirst');
      await messages.storeContents(contents, { receivedAt: new Date(1) });
      const result = await messages.recordPayments([
        payment('new1', { height: 10 }),
        payment('paid', { txid: 'second' }),
        payment(contents.hash, { height: 20, blockTime: 55 }),
        { ...payment('new2', { height: 30 }), voided: true },
        payment('new1', { height: 40, txid: 'later' }),
      ]);
      expect(result.recorded.sort()).to.deep.equal(['new1', 'new2', contents.hash].sort());
      expect(result.standing.sort()).to.deep.equal(['new1', 'paid'].sort());
      expect(present(await messages.payment('paid')).txid).to.equal('first');
      expect(present(await messages.payment('new1')).height).to.equal(10);
      expect(present(await messages.payment('new2')).voided).to.equal(true);
      const confirmed = present(await messages.byHash(contents.hash));
      expect(confirmed.isConfirmed).to.equal(true);
      expect(confirmed.pool).to.equal(null);
      expect(result.replaced).to.deep.equal([]);
      expect(await messages.recordPayments([])).to.deep.equal({ recorded: [], standing: [], replaced: [] });
    });

    it('fills in a block time on a payment recorded without one', async () => {
      await messages.recordPayment(payment('h1', { blockTime: null }));
      expect(present(await messages.payment('h1')).blockTime).to.equal(null);
      await messages.setBlockTime('h1', 123);
      expect(present(await messages.payment('h1')).blockTime).to.equal(123);
      await messages.setBlockTime('h1', 0).then(() => { throw new Error('accepted'); }, (error) => expect(error.message).to.match(/block time/));
    });

    it('resets the sync state of every payment awaiting contents from a height', async () => {
      await messages.recordPayment(payment('retried', { height: 100 }));
      await messages.markSyncAttempt('retried', { syncAttempts: 3, nextRetryHeight: 900, retryFromHeight: 100 });
      await messages.markNotFound('retried');
      await provider.insert(AppMessages.STORE, [{ hash: 'fresh', txid: 't', height: 100, value: 1, paid: true, held: false }]);
      const held = v2Contents('held');
      await messages.recordPayment(payment(held.hash, { height: 100 }));
      await messages.storeContents(held);
      await messages.markSyncAttempt(held.hash, { syncAttempts: 7, nextRetryHeight: 900 });

      expect(await messages.resetSyncState(500)).to.equal(2);
      expect(await messages.payment('retried')).to.include({ syncAttempts: 3, nextRetryHeight: 500, retryFromHeight: 100, messageNotFound: false });
      expect(await messages.payment('fresh')).to.include({ syncAttempts: 0, nextRetryHeight: 500, retryFromHeight: 500, messageNotFound: false });
      expect(present(await messages.payment(held.hash)).nextRetryHeight).to.equal(900);
    });

    it('counts the looking from the height the first failed attempt names, kept by every later attempt', async () => {
      await messages.recordPayment(payment('old', { height: 100 }));
      await messages.markSyncAttempt('old', { syncAttempts: 1, nextRetryHeight: 5_010, retryFromHeight: 5_000 });
      await messages.markSyncAttempt('old', { syncAttempts: 2, nextRetryHeight: 5_100 });
      expect(await messages.payment('old')).to.include({ syncAttempts: 2, nextRetryHeight: 5_100, retryFromHeight: 5_000 });
    });

    it('restarts the looking for a payment not held whose looking was counted from its payment, and for no other', async () => {
      await messages.recordPayment(payment('fromPayment', { height: 100 }));
      await messages.markSyncAttempt('fromPayment', { syncAttempts: 9, nextRetryHeight: 900, retryFromHeight: 100 });
      await messages.markNotFound('fromPayment');
      await messages.recordPayment(payment('looked', { height: 100 }));
      await messages.markSyncAttempt('looked', { syncAttempts: 2, nextRetryHeight: 900, retryFromHeight: 600 });
      await messages.recordPayment(payment('unlooked', { height: 100 }));
      const held = v2Contents('held');
      await messages.recordPayment(payment(held.hash, { height: 100 }));
      await messages.storeContents(held);
      await messages.markSyncAttempt(held.hash, { syncAttempts: 7, nextRetryHeight: 900, retryFromHeight: 100 });
      await messages.storeContents(v2Contents('pooled'));

      expect(await messages.restartLooking()).to.equal(1);
      const restarted = await stored('fromPayment');
      expect(restarted).to.include({ syncAttempts: 0, messageNotFound: false });
      for (const field of ['nextRetryHeight', 'retryFromHeight']) expect(restarted, field).to.not.have.property(field);
      expect((await messages.awaitingContents({ height: 101 })).map(({ hash }) => hash).sort()).to.deep.equal(['fromPayment', 'unlooked']);
      expect(await messages.payment('looked')).to.include({ syncAttempts: 2, nextRetryHeight: 900, retryFromHeight: 600 });
      expect(await messages.payment(held.hash)).to.include({ syncAttempts: 7, nextRetryHeight: 900, retryFromHeight: 100 });
      expect(await messages.restartLooking(), 'nothing is left to restart').to.equal(0);
    });

    it('a hash already paid keeps its first payment', async () => {
      await messages.recordPayment(payment('h1', { height: 100, txid: 'first' }));
      expect(await messages.recordPayment(payment('h1', { height: 200, txid: 'second' }))).to.equal('standing');
      expect(present(await messages.payment('h1')).txid).to.equal('first');
    });

    it('a payment for contents the pool holds confirms them and takes the pool facts off', async () => {
      const contents = v2Contents('pooled');
      await messages.storeContents(contents, { receivedAt: new Date(1), payableUntil: new Date(2) });
      expect(present(await messages.byHash(contents.hash)).isConfirmed).to.equal(false);
      expect(await messages.recordPayment(payment(contents.hash, { blockTime: 77 }))).to.equal('recorded');
      const record = present(await messages.byHash(contents.hash));
      expect(record.isConfirmed).to.equal(true);
      expect(record.pool).to.equal(null);
      const event = record.event({ chain: Chain.MAIN });
      assert(event instanceof ConfirmedAppEvent);
      expect(event.registeredAt).to.equal(77);
      expect(await stored(contents.hash)).to.include({ paid: true, held: true, nameKey: 'pooled' });
    });

    it('lists the payments awaiting contents: paid, not held, not voided, past their retry height', async () => {
      await messages.recordPayment(payment('late', { height: 300 }));
      await messages.recordPayment(payment('early', { height: 100 }));
      await messages.recordPayment(payment('voided', { height: 100 }));
      await messages.markVoided('voided');
      await messages.recordPayment(payment('gone', { height: 100 }));
      await messages.markNotOnChain('gone');
      await messages.recordPayment(payment('waiting', { height: 100 }));
      await messages.markSyncAttempt('waiting', { syncAttempts: 1, nextRetryHeight: 500 });
      await messages.recordPayment(payment('lost', { height: 100 }));
      await messages.markNotFound('lost');
      const held = v2Contents('held');
      await messages.recordPayment(payment(held.hash, { height: 100 }));
      await messages.storeContents(held);

      const awaiting = await messages.awaitingContents({ height: 400 });
      expect(awaiting.map((p) => p.hash)).to.deep.equal(['early', 'late']);
      expect(awaiting[0]).to.include({ txid: 'tx-early', height: 100, syncAttempts: 0 });
      const forced = await messages.awaitingContents({ height: 400, force: true });
      expect(forced.map((p) => p.hash).sort()).to.deep.equal(['early', 'late', 'lost', 'waiting']);
    });

    it('a payment the chain does not hold is no payment, and a void is lifted by its hashes', async () => {
      await messages.recordPayment(payment('h1'));
      await messages.markNotOnChain('h1');
      expect(await messages.payment('h1')).to.equal(null);
      expect((await messages.payments(['h1'])).size).to.equal(0);
      await messages.recordPayment(payment('h2'));
      await messages.markVoided('h2');
      expect(present(await messages.payment('h2')).voided).to.equal(true);
      await messages.unmarkVoided(['h2']);
      expect(await stored('h2')).to.not.have.property('voided');
    });

    // A payment the chain does not hold has no place in chain order, so the
    // chain's payment of that hash is the hash's first.
    it('records the chain\'s payment over one the chain does not hold, with nothing of the old payment kept', async () => {
      await messages.recordPayment({ ...payment('bare', { height: 100, txid: 'gone' }), txIndex: 3 });
      await messages.markSyncAttempt('bare', { syncAttempts: 4, nextRetryHeight: 900, retryFromHeight: 150 });
      await messages.markNotFound('bare');
      await messages.markVoided('bare');
      await messages.markNotOnChain('bare');

      expect(await messages.recordPayments([payment('bare', { height: 200, txid: 'mined' })]))
        .to.deep.equal({ recorded: ['bare'], standing: [], replaced: ['bare'] });
      const doc = await stored('bare');
      expect(doc).to.include({
        paid: true, held: false, txid: 'mined', height: 200, txIndex: 1, syncAttempts: 0, nextRetryHeight: 200,
      });
      for (const field of ['notOnChain', 'messageNotFound', 'voided', 'retryFromHeight']) expect(doc, field).to.not.have.property(field);
      expect(present(await messages.payment('bare')).txid).to.equal('mined');
    });

    it('confirms held contents with the chain\'s payment over one the chain does not hold', async () => {
      const contents = v2Contents('heldgone');
      await messages.recordPayment(payment(contents.hash, { height: 100, txid: 'gone' }));
      await messages.storeContents(contents);
      await messages.markNotOnChain(contents.hash);
      expect(present(await messages.byHash(contents.hash)).isConfirmed).to.equal(false);

      expect(await messages.recordPayment(payment(contents.hash, { height: 200, txid: 'mined' }))).to.equal('recorded');
      const record = present(await messages.byHash(contents.hash));
      expect(record.isConfirmed).to.equal(true);
      expect(present(record.contents).signature).to.equal(contents.signature);
      expect(await stored(contents.hash)).to.not.have.property('notOnChain');
    });

    it('keeps a payment the chain holds standing against a later one', async () => {
      await messages.recordPayment(payment('h1', { height: 100, txid: 'first' }));
      expect(await messages.recordPayment(payment('h1', { height: 200, txid: 'second' }))).to.equal('standing');
      expect(present(await messages.payment('h1')).txid).to.equal('first');
    });

    it('a rewind takes the payment off records above the height: held contents stay as the pool\'s, a bare payment goes', async () => {
      const contents = v2Contents('confirmed');
      await messages.recordPayment(payment(contents.hash, { height: 150 }));
      await messages.storeContents(contents);
      await messages.recordPayment(payment('bare', { height: 150 }));
      await messages.recordPayment(payment('below', { height: 50 }));

      expect(await messages.removePaymentsAbove(100)).to.deep.equal({ kept: 1, removed: 1 });
      const kept = present(await messages.byHash(contents.hash));
      expect(kept.isPaid).to.equal(false);
      expect(kept.isHeld).to.equal(true);
      const doc = await stored(contents.hash);
      expect(present(doc)['paid']).to.equal(false);
      for (const field of PAYMENT_FIELDS) expect(doc).to.not.have.property(field);
      expect(await messages.byHash('bare')).to.equal(null);
      expect(present(await messages.payment('below')).height).to.equal(50);
      expect(await messages.clearPayments()).to.deep.equal({ kept: 0, removed: 1 });
    });

    it('takes payments off without reading the collection', async () => {
      const contents = v2Contents('unread');
      await messages.recordPayment(payment(contents.hash, { height: 150 }));
      await messages.storeContents(contents);
      await messages.recordPayment(payment('bareunread', { height: 150 }));
      const unreadableStore = async () => { throw new Error('the collection cannot be read'); };
      provider.find = unreadableStore;
      provider.findOne = unreadableStore;

      expect(await messages.removePaymentsAbove(100)).to.deep.equal({ kept: 1, removed: 1 });
    });

    // A reorganisation replaced the blocks above its fork: their payments stand
    // until the chain pays them again or their transactions will not be mined.
    describe('a payment a reorganisation replaced', () => {
      beforeEach(async () => {
        await messages.recordPayment(payment('above', { height: 150, txid: 'tx-above' }));
        await messages.recordPayment(payment('below', { height: 50, txid: 'tx-below' }));
      });

      it('stays a payment at its position, marked with the tip it was replaced at', async () => {
        expect(await messages.replacePaymentsAbove(100, 160)).to.equal(1);

        expect(present(await messages.payment('above')).height).to.equal(150);
        expect(present(await stored('above'))['replaced']).to.equal(160);
        expect(await stored('below')).to.not.have.property('replaced');
      });

      it('keeps the tip it was first replaced at through a later reorganisation', async () => {
        await messages.replacePaymentsAbove(100, 160);
        await messages.replacePaymentsAbove(120, 170);

        expect(present(await stored('above'))['replaced']).to.equal(160);
      });

      it('is listed once the chain has moved past the tip it was replaced at', async () => {
        await messages.replacePaymentsAbove(100, 160);

        expect(await messages.replacedPayments(160)).to.deep.equal([]);
        expect(await messages.replacedPayments(161)).to.deep.equal([{ hash: 'above', txid: 'tx-above' }]);
      });

      it('takes the position the chain pays it at again, and is reported as replaced', async () => {
        await messages.replacePaymentsAbove(100, 160);

        const result = await messages.recordPayments([payment('above', { height: 158, txid: 'tx-above' })]);

        expect(result).to.deep.include({ recorded: ['above'], replaced: ['above'] });
        expect(present(await messages.payment('above')).height).to.equal(158);
        expect(await stored('above')).to.not.have.property('replaced');
        expect(await messages.replacedPayments(200)).to.deep.equal([]);
      });

      it('is no payment once its transaction will not be mined', async () => {
        await messages.replacePaymentsAbove(100, 160);

        await messages.markAllNotOnChain(['above']);

        expect(await messages.payment('above')).to.equal(null);
        expect(await stored('above')).to.not.have.property('replaced');
        expect(await messages.replacedPayments(200)).to.deep.equal([]);
      });
    });
  });

  describe('the contents half', () => {
    it('stores contents against a payment as a confirmed message', async () => {
      const contents = v2Contents('paidfirst');
      await messages.recordPayment(payment(contents.hash));
      const { record, stored: wasStored } = await messages.storeContents(contents);
      expect(wasStored).to.equal(true);
      expect(record.isConfirmed).to.equal(true);
      expect(record.event({ chain: Chain.MAIN })).to.be.instanceOf(ConfirmedAppEvent);
      expect(await stored(contents.hash)).to.include({ held: true, nameKey: 'paidfirst' });
    });

    it('stores unpaid contents in the pool with the pool\'s facts, and holds contents once', async () => {
      const contents = v2Contents('unpaid');
      const first = await messages.storeContents(contents, { receivedAt: new Date(5), payableUntil: new Date(9) });
      expect(first.stored).to.equal(true);
      expect(first.record.pool).to.deep.equal({ receivedAt: new Date(5), payableUntil: new Date(9) });
      const again = await messages.storeContents({ ...contents, timestamp: 1 }, { receivedAt: new Date(6) });
      expect(again.stored).to.equal(false);
      expect(present(again.record.contents).timestamp).to.equal(contents.timestamp);
      expect(await stored(contents.hash)).to.include({ paid: false, held: true });
    });

    it('keeps the admission an unpaid message was taken under as the pool\'s, and a payment takes it off', async () => {
      const contents = v2Contents('admitted');
      /** @type {AdmissionOrigin} */
      const origin = { version: 1, timestamp: 7, pubKey: '04aa', signature: 'sig' };
      const admission = {
        clientTag: 'c'.repeat(64), clientTagHeight: 100, clientTagCap: 12, origin, originKey: '04aa',
      };
      const { record } = await messages.storeContents(contents, { receivedAt: new Date(5), payableUntil: new Date(9), ...admission });
      expect(record.pool).to.deep.equal({ receivedAt: new Date(5), payableUntil: new Date(9), ...admission });
      expect(record.temporaryForm()).to.deep.include(admission);
      expect(record.contents, 'the contents stay as signed').to.not.have.any.keys('clientTag', 'origin', 'originKey');

      await messages.recordPayment(payment(contents.hash));
      const paid = await stored(contents.hash);
      expect(paid).to.not.have.any.keys('clientTag', 'clientTagHeight', 'clientTagCap', 'origin', 'originKey');
    });

    it('reads an admission signed in version 2 back as signed, and refuses a stored one that is neither form', async () => {
      const contents = v2Contents('admittedv2');
      /** @type {AdmissionOrigin} */
      const origin = {
        version: 2, timestamp: 7, from: `${'aa'.repeat(32)}:3`, cert: 'Y2VydA==', signature: 'sig',
      };
      await messages.storeContents(contents, { receivedAt: new Date(5), payableUntil: new Date(9), origin, originKey: 't1operator' });
      expect((await messages.byHash(contents.hash))?.pool?.origin).to.deep.equal(origin);

      for (const [i, bad] of [{ ...origin, cert: undefined }, { ...origin, from: undefined, pubKey: '04aa' }, { ...origin, version: 3 }].entries()) {
        const refused = v2Contents(`admittedbad${i}`);
        // eslint-disable-next-line no-await-in-loop
        await messages.storeContents(refused, { receivedAt: new Date(5), origin: /** @type {any} */ (bad) })
          .then(() => { throw new Error('accepted'); }, (error) => expect(error.message).to.match(/not read back/));
      }
    });

    it('answers the pooled hashes of one client tag or one admitting key, never a paid one', async () => {
      const tagA = 'a'.repeat(64);
      const tagB = 'b'.repeat(64);
      const one = v2Contents('one');
      const two = v2Contents('two');
      const three = v2Contents('three');
      const paidOne = v2Contents('paidone');
      await messages.storeContents(one, { receivedAt: new Date(1), clientTag: tagA, originKey: 'k1' });
      await messages.storeContents(two, { receivedAt: new Date(2), clientTag: tagA, originKey: 'k2' });
      await messages.storeContents(three, { receivedAt: new Date(3), clientTag: tagB, originKey: 'k1' });
      await messages.storeContents(paidOne, { receivedAt: new Date(4), clientTag: tagA, originKey: 'k1' });
      await messages.recordPayment(payment(paidOne.hash));

      expect(await messages.pooledHashesBy({ clientTag: tagA })).to.have.members([one.hash, two.hash]);
      expect(await messages.pooledHashesBy({ originKey: 'k1' })).to.have.members([one.hash, three.hash]);
      expect(await messages.pooledHashesBy({ originKey: 'k9' })).to.deep.equal([]);
    });

    it('refuses a sender that is not exactly one client tag or admitting key', async () => {
      for (const sender of [undefined, {}, { clientTag: 'a', originKey: 'k' }, { receivedAt: 1 }, { clientTag: '' }, { originKey: 5 }]) {
        // eslint-disable-next-line no-await-in-loop
        // @ts-expect-error a caller in plain JavaScript can pass any sender
        await messages.pooledHashesBy(sender).then(() => { throw new Error(`accepted ${JSON.stringify(sender)}`); }, (error) => expect(error.message).to.match(/a sender is one of clientTag, originKey/));
      }
    });

    it('refuses contents without a hash or a signature', async () => {
      // @ts-expect-error a caller in plain JavaScript can pass contents without a hash
      await messages.storeContents({ signature: 's' }).then(() => { throw new Error('accepted'); }, (error) => expect(error.message).to.match(/hash/));
      // @ts-expect-error a caller in plain JavaScript can pass unsigned contents
      await messages.storeContents({ hash: 'h1' }).then(() => { throw new Error('accepted'); }, (error) => expect(error.message).to.match(/signature/));
    });

    it('stores many contents as storeContents stores each: the same record for a paid hash and for an unpaid one', async () => {
      const paidOne = v2Contents('manypaid');
      const poolOne = v2Contents('manypool');
      const other = new AppMessages(new InMemoryStorageProvider());
      for (const target of [messages, other]) {
        // eslint-disable-next-line no-await-in-loop
        await target.recordPayment(payment(paidOne.hash));
      }
      expect(await messages.storeContentsMany([paidOne, poolOne])).to.deep.equal({ stored: [paidOne.hash, poolOne.hash], alreadyStored: [] });
      await other.storeContents(paidOne);
      await other.storeContents(poolOne);
      for (const hash of [paidOne.hash, poolOne.hash]) {
        // eslint-disable-next-line no-await-in-loop
        expect(await messages.byHash(hash), hash).to.deep.equal(await other.byHash(hash));
      }
      expect(present(await messages.byHash(paidOne.hash)).isConfirmed).to.equal(true);
      expect(await stored(paidOne.hash)).to.include({ paid: true, held: true, nameKey: 'manypaid' });
      expect(await stored(poolOne.hash)).to.include({ paid: false, held: true, nameKey: 'manypool' });
    });

    it('stores many contents in one read and one write per kind of record', async () => {
      const paid = [v2Contents('countpaida'), v2Contents('countpaidb')];
      const unpaid = [v2Contents('countpoola'), v2Contents('countpoolb')];
      for (const contents of paid) {
        // eslint-disable-next-line no-await-in-loop
        await messages.recordPayment(payment(contents.hash));
      }
      // The collection's own calls on the provider; one the provider makes inside
      // another is the provider's business.
      const calls = { find: 0, findOne: 0, update: 0, updateEach: 0, insert: 0 };
      let depth = 0;
      /**
       * @template {unknown[]} A
       * @template R
       * @param {keyof typeof calls} name
       * @param {(...args: A) => Promise<R>} real
       * @returns {(...args: A) => Promise<R>}
       */
      const counted = (name, real) => async (...args) => {
        if (depth === 0) calls[name] += 1;
        depth += 1;
        try {
          return await real(...args);
        } finally {
          depth -= 1;
        }
      };
      provider.find = counted('find', provider.find.bind(provider));
      provider.findOne = counted('findOne', provider.findOne.bind(provider));
      provider.update = counted('update', provider.update.bind(provider));
      provider.updateEach = counted('updateEach', provider.updateEach.bind(provider));
      provider.insert = counted('insert', provider.insert.bind(provider));
      await messages.storeContentsMany([...paid, ...unpaid]);
      expect(calls).to.deep.equal({ find: 1, findOne: 0, update: 0, updateEach: 1, insert: 1 });
    });

    it('keeps contents a record already holds, and holds a hash named twice by its first contents', async () => {
      const held = v2Contents('alreadyheld');
      await messages.recordPayment(payment(held.hash));
      await messages.storeContents(held);
      const twice = v2Contents('namedtwice');
      const result = await messages.storeContentsMany([{ ...held, timestamp: 1 }, twice, { ...twice, timestamp: 2 }]);
      expect(result).to.deep.equal({ stored: [twice.hash], alreadyStored: [held.hash] });
      expect(present(present(await messages.byHash(held.hash)).contents).timestamp).to.equal(held.timestamp);
      expect(present(present(await messages.byHash(twice.hash)).contents).timestamp).to.equal(twice.timestamp);
    });

    it('refuses many contents when one has no hash or no signature, and writes none of them', async () => {
      const good = v2Contents('refusedbatch');
      // @ts-expect-error a caller in plain JavaScript can pass contents without a hash
      await messages.storeContentsMany([good, { signature: 's' }]).then(() => { throw new Error('accepted'); }, (error) => expect(error.message).to.match(/hash/));
      // @ts-expect-error a caller in plain JavaScript can pass unsigned contents
      await messages.storeContentsMany([good, { hash: 'h1' }]).then(() => { throw new Error('accepted'); }, (error) => expect(error.message).to.match(/signature/));
      expect(await messages.byHash(good.hash)).to.equal(null);
    });

    it('answers the pool by name in any letter case, latest first, and the pool as a whole', async () => {
      const older = v2Contents('poolapp', { timestamp: 100 });
      const newer = v2Contents('poolapp', { timestamp: 200, type: 'fluxappupdate' });
      await messages.storeContents(older, { receivedAt: new Date(1) });
      await messages.storeContents(newer, { receivedAt: new Date(2) });
      const paid = v2Contents('poolapp', { timestamp: 300 });
      await messages.recordPayment(payment(paid.hash));
      await messages.storeContents(paid);
      expect(present(present(await messages.signedByName('POOLAPP')).contents).timestamp).to.equal(200);
      expect((await messages.pool()).map((r) => r.hash), 'in arrival order').to.deep.equal([older.hash, newer.hash]);
      expect((await messages.pool({ receivedAfter: new Date(1) })).map((r) => r.hash)).to.deep.equal([newer.hash]);
      expect(await messages.pool({ receivedAfter: new Date(2) })).to.deep.equal([]);
    });

    // A transfer waits while the pool holds an update of the app
    // naming another owner and the chain has not closed its payment window.
    it('answers the transfer waiting for an app: an update naming another owner, unpaid, its window open', async () => {
      const listed = syntheticV9.minimal.owner;
      const buyer = '0xfa14cce22dbcf645f2c9d54517578fb775eae123';
      const sale = v2Contents('saleapp', { timestamp: 100, type: 'fluxappupdate', owner: buyer });
      await messages.storeContents(sale, { receivedAt: new Date(1), payableUntil: new Date(5000) });
      expect(present(await messages.waitingTransfer('SALEAPP', listed)).hash).to.equal(sale.hash);
      expect(await messages.waitingTransfer('saleapp', buyer), 'an update naming the listed owner is no transfer').to.equal(null);
      expect(await messages.waitingTransfer('otherapp', listed)).to.equal(null);

      await messages.storeContents(v2Contents('ownapp', { timestamp: 100, type: 'fluxappupdate' }), { receivedAt: new Date(1), payableUntil: new Date(5000) });
      expect(await messages.waitingTransfer('ownapp', listed), 'the listed owner\'s own update').to.equal(null);
      await messages.storeContents(v2Contents('newapp', { timestamp: 100, owner: buyer }), { receivedAt: new Date(1), payableUntil: new Date(5000) });
      expect(await messages.waitingTransfer('newapp', listed), 'a registration').to.equal(null);

      await messages.closeWindows({ before: new Date(6000), height: 120 });
      expect(await messages.waitingTransfer('saleapp', listed), 'its window closed by the chain').to.equal(null);
      await messages.reopenWindows(120);
      expect(present(await messages.waitingTransfer('saleapp', listed)).hash).to.equal(sale.hash);
      await messages.recordPayment(payment(sale.hash));
      expect(await messages.waitingTransfer('saleapp', listed), 'paid: it is the listed row now, not a wait').to.equal(null);
    });

    it('closes the windows a block stamp has passed once, reopens those a rewind moved below, lists the closed, and drops only unpaid ones', async () => {
      const early = v2Contents('early');
      const late = v2Contents('late');
      await messages.storeContents(early, { receivedAt: new Date(1), payableUntil: new Date(1000) });
      await messages.storeContents(late, { receivedAt: new Date(1), payableUntil: new Date(5000) });
      const paid = v2Contents('kept');
      await messages.recordPayment(payment(paid.hash));
      await messages.storeContents(paid);

      await messages.closeWindows({ before: new Date(2000), height: 120 });
      expect(present(present(await messages.byHash(early.hash)).pool).windowClosedAt).to.equal(120);
      expect(present(await messages.byHash(late.hash)).pool).to.not.have.property('windowClosedAt');
      await messages.closeWindows({ before: new Date(9000), height: 130 });
      expect(present(present(await messages.byHash(early.hash)).pool).windowClosedAt, 'closed once').to.equal(120);
      expect(present(present(await messages.byHash(late.hash)).pool).windowClosedAt).to.equal(130);
      expect(await stored(paid.hash)).to.not.have.property('windowClosedAt');

      expect((await messages.windowsClosedBy(125)).map((r) => r.hash)).to.deep.equal([early.hash]);
      await messages.reopenWindows(130);
      expect(present(await messages.byHash(late.hash)).pool).to.not.have.property('windowClosedAt');
      expect(present(present(await messages.byHash(early.hash)).pool).windowClosedAt).to.equal(120);

      await messages.dropUnpaid([early.hash, paid.hash]);
      expect(await messages.byHash(early.hash)).to.equal(null);
      expect(present(await messages.byHash(paid.hash)).isConfirmed).to.equal(true);
    });

    it('lists the whole hash index, the payments without a position, and records a position', async () => {
      await messages.recordPayment({ ...payment('positioned'), txIndex: 4 });
      await provider.insert(AppMessages.STORE, [{ hash: 'unpositioned', txid: 'tu', height: 50, value: 1, paid: true, held: false }]);
      await messages.recordPayment(payment('gone'));
      await messages.markNotOnChain('gone');
      expect((await messages.paid()).map((r) => r.hash).sort()).to.deep.equal(['gone', 'positioned', 'unpositioned']);
      expect(await messages.withoutPosition()).to.deep.equal([{ hash: 'unpositioned', txid: 'tu', height: 50 }]);
      await messages.setPosition('unpositioned', { txIndex: 7, height: 51 });
      expect(await messages.payment('unpositioned')).to.include({ txIndex: 7, height: 51 });
      await messages.setPosition('unpositioned', { txIndex: -1, height: 51 }).then(() => { throw new Error('accepted'); }, (error) => expect(error.message).to.match(/position/));
    });

    it('leaves a payment the chain does not hold out of the payments without a position', async () => {
      await provider.insert(AppMessages.STORE, [
        { hash: 'unpositioned', txid: 'tu', height: 50, value: 1, paid: true, held: false },
        { hash: 'unmined', txid: 'tm', height: 60, value: 1, paid: true, held: false },
      ]);
      await messages.markNotOnChain('unmined');
      expect(await messages.withoutPosition()).to.deep.equal([{ hash: 'unpositioned', txid: 'tu', height: 50 }]);
    });

    it('records many positions at once, and marks many payments not on the chain at once', async () => {
      await provider.insert(AppMessages.STORE, [
        { hash: 'a', txid: 'ta', height: 50, value: 1, paid: true, held: false },
        { hash: 'b', txid: 'tb', height: 60, value: 1, paid: true, held: false },
        { hash: 'c', txid: 'tc', height: 70, value: 1, paid: true, held: false },
        { hash: 'd', txid: 'td', height: 80, value: 1, paid: true, held: false },
      ]);
      let bulkCalls = 0;
      const updateEach = provider.updateEach.bind(provider);
      provider.updateEach = (...args) => { bulkCalls += 1; return updateEach(...args); };

      await messages.setPositions([{ hash: 'a', txIndex: 3, height: 51 }, { hash: 'b', txIndex: 0, height: 60 }]);
      await messages.markAllNotOnChain(['c', 'd']);

      expect(bulkCalls, 'the positions were not written in one call').to.equal(1);
      expect(await messages.payment('a')).to.include({ txIndex: 3, height: 51 });
      expect(await messages.payment('b')).to.include({ txIndex: 0, height: 60 });
      expect(await messages.withoutPosition()).to.deep.equal([]);
      expect((await messages.paid()).map((r) => r.hash).sort()).to.deep.equal(['a', 'b', 'c', 'd']);
      expect((await provider.find(AppMessages.STORE, { notOnChain: true })).map((r) => r['hash']).sort()).to.deep.equal(['c', 'd']);
    });

    it('refuses a list of positions holding one that is not a position, and writes none of it', async () => {
      await provider.insert(AppMessages.STORE, [{ hash: 'a', txid: 'ta', height: 50, value: 1, paid: true, held: false }]);

      const failure = await messages.setPositions([{ hash: 'a', txIndex: 3, height: 51 }, { hash: 'b', txIndex: -1, height: 60 }]).then(() => null, (error) => error);

      expect(failure?.message).to.match(/position/);
      expect(await messages.withoutPosition()).to.deep.equal([{ hash: 'a', txid: 'ta', height: 50 }]);
    });

    it('declares an index the payments without a position are found by', () => {
      expect(AppMessages.INDEXES.map((index) => index.fields)).to.deep.include(['txIndex']);
    });

    it('answers the manifest ranks the pool carries for an identity', async () => {
      /** @type {ContentManifestDocument} */
      const manifest = {
        identity: 'id-1', appName: 'withmanifest', version: 3, ownedFrom: 10, timestamp: 1_700_000_000_000,
        ownerSignature: 'sig', slots: { config: { hash: `sha256:${'a'.repeat(64)}` } }, rollout: { strategy: 'immediate' },
      };
      await messages.storeContents(v2Contents('withmanifest', { manifest, type: 'fluxappupdate' }), { receivedAt: new Date(1) });
      await messages.storeContents(v2Contents('other', { manifest: { ...manifest, identity: 'id-2' }, type: 'fluxappupdate' }), { receivedAt: new Date(1) });
      expect(await messages.carriedManifestRanks('id-1')).to.deep.equal([{ version: 3, ownedFrom: 10 }]);
    });
  });

  describe('confirmed messages', () => {
    /** @type {ReturnType<typeof v2Contents>} */
    let v2;
    /** @type {ReturnType<typeof legacyMessage>} */
    let legacy;

    beforeEach(async () => {
      v2 = v2Contents('alpha');
      await messages.recordPayment(payment(v2.hash, { height: 100 }));
      await messages.storeContents(v2);
      legacy = legacyMessage();
      await messages.recordPayment({ ...legacy.payment, txIndex: 0 });
      await messages.storeContents(legacy.contents);
      await messages.recordPayment(payment('unheld'));
      await messages.storeContents(v2Contents('pooled'), { receivedAt: new Date(1) });
    });

    it('lists every confirmed message and their summaries', async () => {
      const all = await messages.confirmed();
      expect(all.map((r) => r.hash).sort()).to.deep.equal([v2.hash, legacy.contents.hash].sort());
      expect(all.every((r) => r.isConfirmed)).to.equal(true);
      const summaries = await messages.confirmedSummaries();
      expect(present(summaries.find((s) => s.hash === v2.hash)).name).to.equal('alpha');
      expect(await messages.confirmedHashes()).to.deep.equal(new Set([v2.hash, legacy.contents.hash]));
    });

    it('finds confirmed messages by hashes, by names in any letter case, and by the v1 query', async () => {
      expect((await messages.confirmedByHashes([v2.hash, 'unheld'])).map((r) => r.hash)).to.deep.equal([v2.hash]);
      expect((await messages.confirmedNamed(['ALPHA', 'pooled'])).map((r) => r.hash)).to.deep.equal([v2.hash]);
      expect((await messages.confirmedFind({ name: 'alpha' })).map((r) => r.hash)).to.deep.equal([v2.hash]);
      expect((await messages.confirmedFind({ owner: v2.appSpecifications.owner, hash: v2.hash })).map((r) => r.hash)).to.deep.equal([v2.hash]);
      expect(await messages.confirmedCount({})).to.equal(2);
      expect(await messages.confirmedCount({ owner: 'nobody' })).to.equal(0);
    });

    it('finds the confirmed messages of a spec version, and only those mined before a position', async () => {
      const version = legacy.contents.appSpecifications.version;
      expect((await messages.confirmedOfSpecVersion(version)).map((r) => r.hash)).to.deep.equal([legacy.contents.hash]);
      const at = present(await messages.payment(legacy.contents.hash)).height;
      expect(await messages.confirmedOfSpecVersion(version, { before: { height: at } })).to.deep.equal([]);
      expect((await messages.confirmedOfSpecVersion(version, { before: { height: at + 1 } })).length).to.equal(1);
      expect((await messages.confirmedOfSpecVersion(version, { before: { height: at, txIndex: 1 } })).length).to.equal(1);
      expect(await messages.confirmedOfSpecVersion(version, { before: { height: at, txIndex: 0 } })).to.deep.equal([]);
      expect(await messages.confirmedOfSpecVersion(99)).to.deep.equal([]);
    });

    it('finds the confirmed messages paid within a range of heights, in the order the chain paid them', async () => {
      const first = v2Contents('beta');
      await messages.recordPayment({ ...payment(first.hash, { height: 100 }), txIndex: 0 });
      await messages.storeContents(first);
      const later = v2Contents('gamma');
      await messages.recordPayment(payment(later.hash, { height: 101 }));
      await messages.storeContents(later);
      await messages.recordPayment(payment('unheldinrange', { height: 100 }));

      expect((await messages.confirmedByHeight({ fromHeight: 100, toHeight: 100 })).map((r) => r.hash)).to.deep.equal([first.hash, v2.hash]);
      expect((await messages.confirmedByHeight({ fromHeight: 100, toHeight: 101 })).map((r) => r.hash)).to.deep.equal([first.hash, v2.hash, later.hash]);
      expect(await messages.confirmedByHeight({ fromHeight: 102, toHeight: 200 })).to.deep.equal([]);
      // @ts-expect-error a caller in plain JavaScript can pass a height as text
      const refused = await messages.confirmedByHeight({ fromHeight: '100', toHeight: 101 }).catch((error) => error);
      expect(refused?.message).to.match(/two integer heights/);
    });

    it('a stored record that cannot be read is reported and left out', async () => {
      await provider.insert(AppMessages.STORE, [{ hash: '', txid: 't', paid: true, held: false }]);
      await provider.insert(AppMessages.STORE, [{ txid: 'no-hash', paid: true, held: false }]);
      expect((await messages.confirmed()).length).to.equal(2);
      expect(unreadable.length).to.equal(0);
      const awaiting = await messages.awaitingContents({ height: 1_000_000, force: true });
      expect(awaiting.map((p) => p.hash)).to.deep.equal(['unheld']);
      expect(unreadable.length).to.equal(2);
    });

    it('takes the derived fields off on read and puts them on on write', async () => {
      const record = present(await messages.byHash(v2.hash));
      for (const field of MESSAGE_DERIVED_FIELDS) expect(record.serialize()).to.not.have.property(field);
      const toStored = AppMessages.toStored(record);
      expect(toStored).to.include({ paid: true, held: true, nameKey: 'alpha' });
      expect(AppMessages.fromStored(toStored).serialize()).to.deep.equal(record.serialize());
    });
  });
});

describe('AppMessages reading a stored record that fails its checks', () => {
  /** @type {InMemoryStorageProvider} */
  let provider;
  /** @type {AppMessages} */
  let messages;
  /** @type {Array<[unknown, string]>} */
  let unreadable;

  beforeEach(() => {
    provider = new InMemoryStorageProvider();
    unreadable = [];
    messages = new AppMessages(provider, { onUnreadable: (stored, error) => unreadable.push(['hash' in stored ? stored.hash : undefined, error.message]) });
  });

  it('tells of each and leaves it out of a read of named fields', async () => {
    await provider.insert(AppMessages.STORE, [
      { hash: 'good', txid: 'tg', height: 50, value: 1, paid: true, held: false },
      { hash: 'heightless', txid: 'th', value: 1, paid: true, held: false },
      { hash: 'textheight', txid: 'tt', height: '50', value: 1, paid: true, held: false },
    ]);
    expect(await messages.withoutPosition()).to.deep.equal([{ hash: 'good', txid: 'tg', height: 50 }]);
    expect(unreadable).to.deep.equal([
      ['heightless', 'appMessages: a record stores no height'],
      ['textheight', 'appMessages: a record stores height of the wrong type'],
    ]);
  });

  it('tells of each and leaves it out of a read of whole records, its derived fields checked too', async () => {
    await provider.insert(AppMessages.STORE, [
      { hash: 'good', txid: 'tg', height: 50, value: 1, paid: true, held: false },
      { hash: 'textheld', txid: 'tt', height: 50, value: 1, paid: true, held: 'no' },
    ]);
    await provider.insert(AppMessages.STORE, [{ hash: 'tagless', txid: 'tn', height: 50, value: 1, paid: true, held: false, nameKey: 5 }]);
    expect((await messages.paid()).map((record) => record.hash)).to.deep.equal(['good']);
    expect(unreadable.map(([hash]) => hash).sort()).to.deep.equal(['tagless', 'textheld']);
  });
});

describe('AppMessages reading named fields', () => {
  /** @type {InMemoryStorageProvider} */
  let provider;
  /** @type {AppMessages} */
  let messages;
  /** @type {Array<[unknown, string]>} */
  let unreadable;
  /** @type {Array<string[]|undefined>} */
  let asked;
  /** @type {ReturnType<typeof v2Contents>} */
  let v2;
  /** @type {ReturnType<typeof legacyMessage>} */
  let legacy;

  beforeEach(async () => {
    provider = new InMemoryStorageProvider();
    unreadable = [];
    asked = [];
    const find = provider.find.bind(provider);
    provider.find = async (store, query, options) => {
      asked.push(options?.fields);
      return find(store, query, options);
    };
    messages = new AppMessages(provider, { onUnreadable: (stored, error) => unreadable.push(['hash' in stored ? stored.hash : undefined, error.message]) });
    v2 = v2Contents('alpha');
    await messages.recordPayment(payment(v2.hash, { height: 100 }));
    await messages.storeContents(v2);
    legacy = legacyMessage();
    await messages.recordPayment({ ...legacy.payment, txIndex: 0 });
    await messages.storeContents(legacy.contents);
    await messages.recordPayment(payment('unheld'));
    await messages.storeContents(v2Contents('pooled'), { receivedAt: new Date(1) });
    asked.length = 0;
  });

  it('reads the confirmed messages as the named fields alone, the provider asked for those fields', async () => {
    const read = await messages.confirmedFields(['hash', 'nameKey']);
    expect(asked).to.deep.equal([['hash', 'nameKey']]);
    expect(read.sort((a, b) => a.hash.localeCompare(b.hash))).to.deep.equal([
      { hash: v2.hash, nameKey: 'alpha' },
      { hash: legacy.contents.hash, nameKey: legacy.contents.appSpecifications.name.toLowerCase() },
    ].sort((a, b) => a.hash.localeCompare(b.hash)));
  });

  it('reads the confirmed messages of a spec version as the named fields, before a position too', async () => {
    const version = legacy.contents.appSpecifications.version;
    const fields = /** @type {const} */ (['hash', 'height', 'txIndex', 'appSpecifications']);
    expect(await messages.confirmedFieldsOfSpecVersion(version, [...fields])).to.deep.equal([{
      hash: legacy.contents.hash, height: legacy.payment.height, txIndex: 0, appSpecifications: legacy.contents.appSpecifications,
    }]);
    expect(asked).to.deep.equal([[...fields]]);
    expect(await messages.confirmedFieldsOfSpecVersion(version, [...fields], { before: { height: legacy.payment.height } })).to.deep.equal([]);
  });

  it('reads the payments of hashes as the named payment fields, each as a whole read hands it out', async () => {
    const hashes = [v2.hash, legacy.contents.hash, 'unheld', 'nothing'];
    const whole = await messages.payments(hashes);
    const named = await messages.payments(hashes, { fields: [...PAYMENT_FIELDS] });
    expect(asked[1]).to.deep.equal(['hash', ...PAYMENT_FIELDS]);
    expect([...named.keys()]).to.have.members([...whole.keys()]);
    for (const [hash, payment] of whole) {
      expect(Object.entries(present(named.get(hash)))).to.deep.equal(Object.entries(payment));
    }
    expect([...(await messages.payments([v2.hash], { fields: ['height'] })).values()]).to.deep.equal([{ height: 100 }]);
  });

  it('checks a record on the fields read: a bad field left unread keeps it, one read leaves it out', async () => {
    await provider.insert(AppMessages.STORE, [
      { ...v2Contents('beta'), hash: 'badsignature', signature: 5, txid: 'tb', height: 7, value: 1, paid: true, held: true, nameKey: 'beta' },
    ]);
    expect((await messages.confirmed()).map((r) => r.hash)).to.not.include('badsignature');
    unreadable.length = 0;
    expect((await messages.confirmedFields(['hash', 'nameKey'])).map((r) => r.hash)).to.include('badsignature');
    expect(unreadable).to.deep.equal([]);
    expect((await messages.confirmedFields(['hash', 'signature'])).map((r) => r.hash)).to.not.include('badsignature');
    expect(unreadable).to.deep.equal([['badsignature', 'appMessages: a record stores signature of the wrong type']]);
  });

  it('leaves out a record without a field a whole read requires of it, when that field is read', async () => {
    await provider.insert(AppMessages.STORE, [
      { ...v2Contents('gamma'), hash: 'heightless', txid: 'tg', value: 1, paid: true, held: true, nameKey: 'gamma' },
    ]);
    expect((await messages.confirmedFields(['hash', 'nameKey'])).map((r) => r.hash)).to.include('heightless');
    expect((await messages.confirmedFields(['hash', 'height'])).map((r) => r.hash)).to.not.include('heightless');
    expect((await messages.payments(['heightless'], { fields: ['height'] })).size).to.equal(0);
    expect(unreadable).to.deep.equal([
      ['heightless', 'appMessages: a record stores no height'],
      ['heightless', 'appMessages: a record stores no height'],
    ]);
  });
});
