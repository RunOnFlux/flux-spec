import assert from 'node:assert';
import { expect } from 'chai';
import { AppDecision, DECISION_FIELDS } from '../../src/domain/AppDecision.js';
import { AppDecisions } from '../../src/domain/AppDecisions.js';
import { InMemoryStorageProvider } from '../../src/testing/index.js';
import { present } from './helpers/spec-test-helpers.js';

/**
 * @param {string} hash
 * @param {{name?: string, height?: number, txIndex?: number, uuid?: string, identity?: string,
 *   type?: 'registration'|'update'}} [options]
 */
function applied(hash, {
  name = 'myapp', height = 100, txIndex = 0, uuid = 'uuid-a', identity = 'identity-a', type = 'registration',
} = {}) {
  return new AppDecision({
    hash, name, height, txIndex, txid: `tx-${hash}`, valueSat: 100, blockTime: height * 10, type,
    decision: 'applied', reason: null, fee: '10', uuid, identity, termStart: height * 10, ruleVersion: 3,
  });
}

/**
 * @param {string} hash
 * @param {{name?: string, height?: number, reason?: string}} [options]
 */
function refused(hash, { name = 'myapp', height = 100, reason = 'underpaid' } = {}) {
  return new AppDecision({
    hash, name, height, txIndex: 0, txid: `tx-${hash}`, valueSat: 1, blockTime: null, type: 'registration',
    decision: 'refused', reason, fee: '10', uuid: null, identity: null, termStart: null, ruleVersion: 3,
  });
}

describe('AppDecision', () => {
  it('serializes every field in order and reads back the same decision', () => {
    const decision = applied('h1');
    expect(Object.keys(decision.serialize())).to.deep.equal(DECISION_FIELDS);
    expect(AppDecision.deserialize(decision.serialize()).serialize()).to.deep.equal(decision.serialize());
    expect(decision.isApplied).to.equal(true);
    expect(refused('h2').isApplied).to.equal(false);
  });

  it('is frozen', () => {
    const decision = applied('h1');
    // @ts-expect-error a caller in plain JavaScript can write any property
    expect(() => { decision.extra = 1; }).to.throw();
  });

  it('refuses a decision that names no app when applied, or names one when refused', () => {
    expect(() => new AppDecision({ ...applied('h').serialize(), uuid: null })).to.throw(/names its app/);
    expect(() => new AppDecision({ ...refused('h').serialize(), uuid: 'u' })).to.throw(/names no app/);
    expect(() => new AppDecision({ ...refused('h').serialize(), reason: null })).to.throw(/states its reason/);
    expect(() => new AppDecision({ ...applied('h').serialize(), reason: 'x' })).to.throw(/has no reason/);
  });

  it('decides a message whose spec states no name it can read under the empty name', () => {
    expect(refused('h', { name: '', reason: 'invalid' }).name).to.equal('');
  });

  it('refuses a name not in lower case, a position that is not one, and a fee that is not a decimal string', () => {
    expect(() => new AppDecision({ ...applied('h').serialize(), name: 'MyApp' })).to.throw(/lower-cased/);
    // @ts-expect-error a caller in plain JavaScript can pass a field of the wrong type
    expect(() => new AppDecision({ ...applied('h').serialize(), name: null })).to.throw(/lower-cased/);
    // @ts-expect-error a caller in plain JavaScript can pass a field of the wrong type
    expect(() => new AppDecision({ ...applied('h').serialize(), txIndex: null })).to.throw(/chain position/);
    // @ts-expect-error a caller in plain JavaScript can pass a field of the wrong type
    expect(() => new AppDecision({ ...applied('h').serialize(), fee: 10 })).to.throw(/decimal string/);
    // @ts-expect-error a caller in plain JavaScript can pass a field of the wrong type
    expect(() => new AppDecision({ ...applied('h').serialize(), decision: 'held' })).to.throw(/applied or refused/);
  });
});

describe('AppDecisions', () => {
  /** @type {InMemoryStorageProvider} */
  let provider;
  /** @type {AppDecisions} */
  let decisions;
  /** @type {unknown[]} */
  let unreadable;

  beforeEach(() => {
    unreadable = [];
    provider = new InMemoryStorageProvider();
    decisions = new AppDecisions(provider, { onUnreadable: (stored) => unreadable.push('hash' in stored ? stored.hash : undefined) });
  });

  it('requires a StorageProvider', () => {
    // @ts-expect-error a caller in plain JavaScript can pass any object
    expect(() => new AppDecisions({})).to.throw(/StorageProvider/);
  });

  it('finds decisions by hash, and replaces a message\'s earlier decision when written again', async () => {
    await decisions.write([refused('h1'), applied('h2')]);
    await decisions.write([applied('h1')]);
    const found = await decisions.byHashes(['h1', 'h2', 'absent']);
    expect([...found.keys()].sort()).to.deep.equal(['h1', 'h2']);
    expect(present(found.get('h1')).isApplied).to.equal(true);
    expect(found.get('h1')).to.be.instanceOf(AppDecision);
    expect(await provider.count(AppDecisions.STORE, { hash: 'h1' }), 'one decision per message').to.equal(1);
    expect(await decisions.byHashes([])).to.deep.equal(new Map());
  });

  it('writes only AppDecision instances', async () => {
    /** @type {Error|null} */
    let thrown = null;
    // @ts-expect-error a caller in plain JavaScript can pass decisions as plain records
    try { await decisions.write([applied('h1').serialize()]); } catch (error) { assert(error instanceof Error); thrown = error; }
    expect(thrown?.message).to.match(/AppDecision instances/);
  });

  it('lists the hashes decided under a rule version', async () => {
    await decisions.write([applied('h1'), new AppDecision({ ...applied('h2').serialize(), ruleVersion: 2 })]);
    expect(await decisions.decidedHashes(3)).to.deep.equal(new Set(['h1']));
  });

  it('answers each name\'s latest applied decision in chain order', async () => {
    await decisions.write([
      applied('a1', { height: 100 }),
      applied('a3', { height: 200, txIndex: 0 }),
      applied('a2', { height: 200, txIndex: 1 }),
      refused('a4', { height: 300 }),
      applied('b1', { name: 'other', height: 50 }),
    ]);
    const latest = await decisions.latestApplied();
    expect(present(latest.get('myapp')).hash).to.equal('a2');
    expect(present(latest.get('other')).hash).to.equal('b1');
    expect([...(await decisions.latestApplied(['other'])).keys()]).to.deep.equal(['other']);
  });

  it('lists a name\'s applied decisions', async () => {
    await decisions.write([applied('a1'), refused('a2'), applied('b1', { name: 'other' })]);
    expect((await decisions.appliedFor('myapp')).map((d) => d.hash)).to.deep.equal(['a1']);
  });

  it('answers the app with an identity from its latest applied message, and null for none', async () => {
    await decisions.write([
      applied('r1', { height: 100, uuid: 'first', identity: 'myapp' }),
      applied('r2', { height: 9000, uuid: 'second', identity: 'myapp' }),
    ]);
    expect(await decisions.appOf('myapp')).to.deep.equal({ name: 'myapp', uuid: 'second' });
    expect(await decisions.appOf('nobody')).to.equal(null);
  });

  it('separates the applied messages of a name\'s earlier apps from its latest app\'s', async () => {
    await decisions.write([
      applied('r1', { height: 100, uuid: 'first' }),
      applied('u1', { height: 150, uuid: 'first', type: 'update' }),
      applied('r2', { height: 9000, uuid: 'second' }),
      applied('b1', { name: 'other', height: 100, uuid: 'only' }),
    ]);
    expect((await decisions.otherAppsHashes('myapp', 'second')).sort()).to.deep.equal(['r1', 'u1']);
    expect((await decisions.earlierAppsHashes()).sort()).to.deep.equal(['r1', 'u1']);
    expect(await decisions.earlierAppsHashes(['other'])).to.deep.equal([]);
  });

  it('undecides messages by hash, and every message mined above a height', async () => {
    await decisions.write([applied('a', { height: 100 }), applied('b', { height: 200 }), applied('c', { height: 300 })]);
    await decisions.undecide(['a']);
    await decisions.undecideAbove(200);
    expect([...(await decisions.byHashes(['a', 'b', 'c'])).keys()]).to.deep.equal(['b']);
  });

  it('undecides every message of the names it is given, and no other', async () => {
    await decisions.write([
      applied('a1', { height: 100 }), applied('a2', { height: 200 }), applied('b1', { name: 'other', height: 100 }),
    ]);
    await decisions.undecideNames(['myapp']);
    await decisions.undecideNames([]);
    expect([...(await decisions.byHashes(['a1', 'a2', 'b1'])).keys()]).to.deep.equal(['b1']);
  });

  it('leaves out a stored decision it cannot read, and says so', async () => {
    const provider = new InMemoryStorageProvider();
    await provider.insert(AppDecisions.STORE, [{ ...applied('good').serialize() }, { hash: 'bad', decision: 'held' }]);
    const store = new AppDecisions(provider, { onUnreadable: (stored) => unreadable.push('hash' in stored ? stored.hash : undefined) });
    expect([...(await store.byHashes(['good', 'bad'])).keys()]).to.deep.equal(['good']);
    expect(unreadable).to.deep.equal(['bad']);
  });
});

describe('AppDecisions reading a stored decision that fails its checks', () => {
  it('tells of it and leaves it out of a read of named fields', async () => {
    const provider = new InMemoryStorageProvider();
    /** @type {string[]} */
    const unreadable = [];
    const decisions = new AppDecisions(provider, { onUnreadable: (stored, error) => unreadable.push(error.message) });
    await decisions.write([applied('h1')]);
    await provider.insert(AppDecisions.STORE, [{ ...applied('h2').serialize(), hash: 5 }]);
    expect([...await decisions.decidedHashes(3)]).to.deep.equal(['h1']);
    expect(unreadable).to.deep.equal(['appDecisions: a record stores hash of the wrong type']);
  });

  it('refuses a stored form that leaves a field out', () => {
    const { termStart, ...stored } = applied('h1').serialize();
    expect(() => AppDecision.deserialize(stored)).to.throw('AppDecision h1 stores no termStart');
  });
});
