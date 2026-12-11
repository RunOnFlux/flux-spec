import assert from 'node:assert';
import { expect } from 'chai';
import { ContentManifest } from '@runonflux/flux-spec';
import { ContentManifests } from '../../src/domain/ContentManifests.js';
import { StoredContentManifest, MANIFEST_RECORD_FIELDS } from '../../src/domain/StoredContentManifest.js';
import { InMemoryStorageProvider } from '../../src/testing/index.js';
import { present } from './helpers/spec-test-helpers.js';

const IDENTITY = `b${'a'.repeat(52)}`;
const OTHER = `b${'c'.repeat(52)}`;
const OWNER = '1OwnerAddressXXXXXXXXXXXXXXXXXXXXX';
const T0 = new Date('2026-10-09T06:00:00Z');
const T1 = new Date('2026-10-09T06:05:00Z');
const EXPIRY = new Date('2026-10-09T08:00:00Z');

/**
 * @param {string} hash
 * @param {{identity?: string, version?: number, ownedFrom?: number, appName?: string}} [options]
 * @returns {import('../../src/domain/types.js').ManifestBody}
 */
function body(hash, { identity = IDENTITY, version = 1, ownedFrom = 0, appName = 'myapp' } = {}) {
  return {
    type: 'fluxappcontentmanifest',
    appName,
    manifest: {
      identity, appName, version, ownedFrom, timestamp: 1_700_000_000_000, ownerSignature: `sig-${hash}`,
      slots: { config: { hash: `sha256:${'a'.repeat(64)}` } }, rollout: { strategy: 'immediate' },
    },
  };
}

/** @param {number} [n] */
function envelope(n = 1) {
  return { version: 1, timestamp: 1_700_000_000 + n, pubKey: `pub${n}`, signature: `sig${n}` };
}

/**
 * @param {string} hash
 * @param {{identity?: string, version?: number, ownedFrom?: number, signer?: ?string, withEnvelope?: boolean,
 *   expireAt?: ?Date, appName?: string}} [options]
 * @returns {import('../../src/domain/types.js').StoredContentManifestFields}
 */
function manifest(hash, { identity = IDENTITY, version = 1, ownedFrom = 0, signer = OWNER, withEnvelope = false, expireAt = null, appName = 'myapp' } = {}) {
  return {
    identity, hash, version, ownedFrom, signer, data: body(hash, { identity, version, ownedFrom, appName }), envelope: withEnvelope ? envelope(version) : null, expireAt,
  };
}

/** @param {Promise<unknown>} promise */
async function rejection(promise) {
  try {
    await promise;
  } catch (error) {
    assert(error instanceof Error);
    return error.message;
  }
  throw new Error('expected a rejection');
}

describe('ContentManifest', () => {
  it('reads a stored form: the key, the rank, the signer, the body, the envelope and the node\'s facts', () => {
    const record = StoredContentManifest.deserialize({
      identity: IDENTITY, hash: 'h1', version: 3, ownedFrom: 100, signer: OWNER, data: body('h1', { version: 3, ownedFrom: 100 }), envelope: envelope(), applied: true, receivedAt: T0,
    });
    expect(record.identity).to.equal(IDENTITY);
    expect(record.hash).to.equal('h1');
    expect(record.rank()).to.deep.equal({ ownedFrom: 100, version: 3 });
    expect(record.signer).to.equal(OWNER);
    expect(record.isResolved).to.equal(true);
    expect(record.isServable).to.equal(true);
    expect(record.applied).to.equal(true);
    expect(record.receivedAt).to.equal(T0);
    expect(record.expireAt).to.equal(null);
    expect(record.appName).to.equal('myapp');
    expect(record.manifest.serialize()).to.deep.equal(body('h1', { version: 3, ownedFrom: 100 }).manifest);
    expect(record.broadcast()).to.deep.equal({ ...envelope(), data: body('h1', { version: 3, ownedFrom: 100 }) });
  });

  it('a held record has no signer, no envelope and an expiry, is not resolved, not servable, and serves no broadcast', () => {
    const record = StoredContentManifest.deserialize({
      identity: IDENTITY, hash: 'h1', version: 1, ownedFrom: 0, signer: null, data: body('h1'), applied: false, expireAt: EXPIRY,
    });
    expect(record.isResolved).to.equal(false);
    expect(record.isServable).to.equal(false);
    expect(record.envelope).to.equal(null);
    expect(record.broadcast()).to.equal(null);
    expect(record.expireAt).to.equal(EXPIRY);
    expect(record.applied).to.equal(false);
  });

  it('refuses a record without its key, its rank, or a body carrying the manifest', () => {
    const good = {
      identity: IDENTITY, hash: 'h1', version: 1, ownedFrom: 0, signer: OWNER, data: body('h1'), applied: false,
    };
    expect(() => StoredContentManifest.deserialize({ ...good, identity: '' })).to.throw('identity');
    expect(() => StoredContentManifest.deserialize({ ...good, hash: undefined })).to.throw('hash');
    expect(() => StoredContentManifest.deserialize({ ...good, version: 1.5 })).to.throw('version');
    expect(() => StoredContentManifest.deserialize({ ...good, ownedFrom: -1 })).to.throw('ownedFrom');
    expect(() => StoredContentManifest.deserialize({ ...good, data: { appName: 'x' } })).to.throw('data');
    expect(() => StoredContentManifest.deserialize({ ...good, data: { ...body('h1'), manifest: { identity: IDENTITY } } })).to.throw('data');
    expect(() => StoredContentManifest.deserialize({ ...good, signer: '' })).to.throw('signer');
    expect(() => StoredContentManifest.deserialize(null)).to.throw('object');
  });

  it('serializes its own fields only, the signer always, the envelope and the node\'s times only when present', () => {
    const held = new StoredContentManifest({ identity: IDENTITY, hash: 'h1', version: 1, ownedFrom: 0, data: body('h1') });
    expect(held.serialize()).to.deep.equal({
      identity: IDENTITY, hash: 'h1', version: 1, ownedFrom: 0, signer: null, data: body('h1'), applied: false,
    });
    const served = new StoredContentManifest({ identity: IDENTITY, hash: 'h1', version: 1, ownedFrom: 0, signer: OWNER, data: body('h1'), envelope: envelope(), receivedAt: T0, expireAt: EXPIRY });
    const stored = served.serialize();
    /** @type {readonly string[]} */
    const recordFields = MANIFEST_RECORD_FIELDS;
    expect(Object.keys(stored).every((field) => recordFields.includes(field))).to.equal(true);
    expect(stored).to.include({ signer: OWNER, receivedAt: T0, expireAt: EXPIRY });
    expect(stored.envelope).to.deep.equal(envelope());
  });

  it('hands out copies of its body and envelope, and its manifest read and immutable', () => {
    const record = new StoredContentManifest({ identity: IDENTITY, hash: 'h1', version: 1, ownedFrom: 0, data: body('h1'), envelope: envelope() });
    record.data.manifest.version = 9;
    present(record.envelope)['signature'] = 'x';
    expect(record.manifest).to.be.instanceOf(ContentManifest);
    expect(Object.isFrozen(record.manifest)).to.equal(true);
    expect(record.manifest.version).to.equal(1);
    expect(present(record.envelope)['signature']).to.equal('sig1');
  });
});

describe('ContentManifests', () => {
  /** @type {InMemoryStorageProvider} */
  let provider;
  /** @type {ContentManifests} */
  let manifests;
  /** @type {Array<{stored: object, error: Error}>} */
  let unreadable;

  beforeEach(() => {
    provider = new InMemoryStorageProvider();
    unreadable = [];
    manifests = new ContentManifests(provider, { onUnreadable: (stored, error) => unreadable.push({ stored, error }) });
  });

  it('refuses anything but a StorageProvider', () => {
    // @ts-expect-error a caller in plain JavaScript can pass any object
    expect(() => new ContentManifests({})).to.throw('StorageProvider');
  });

  it('declares the indexes its queries are answered by', async () => {
    await manifests.ensureIndexes();
    expect(provider.indexes.get(ContentManifests.STORE)).to.deep.equal([
      { fields: ['identity', 'hash'], unique: true },
      { fields: ['identity'] },
      { fields: ['expireAt'], where: { signer: null }, expireAfterSeconds: 0 },
    ]);
  });

  describe('put', () => {
    it('inserts a manifest once per identity and hash, resolved, with its receipt time and no expiry', async () => {
      expect(await manifests.put(manifest('h1', { expireAt: EXPIRY }), { now: T0 })).to.deep.equal({ inserted: true });
      expect(await manifests.put(manifest('h1'), { now: T1 })).to.deep.equal({ inserted: false });
      const record = present(await manifests.byHash(IDENTITY, 'h1'));
      expect(record.signer).to.equal(OWNER);
      expect(record.expireAt).to.equal(null);
      expect(record.receivedAt).to.deep.equal(T1);
      expect(record.applied).to.equal(false);
      expect(await provider.count(ContentManifests.STORE, {})).to.equal(1);
    });

    it('holds a manifest put with no signer under its expiry', async () => {
      await manifests.put(manifest('h1', { signer: null, expireAt: EXPIRY }), { now: T0 });
      const record = present(await manifests.byHash(IDENTITY, 'h1'));
      expect(record.isResolved).to.equal(false);
      expect(record.expireAt).to.deep.equal(EXPIRY);
    });

    it('a second arrival without an envelope or a signer touches the receipt time only', async () => {
      await manifests.put(manifest('h1', { signer: null, withEnvelope: true, expireAt: EXPIRY }), { now: T0 });
      await manifests.put({ ...manifest('h1', { signer: null, expireAt: new Date('2027-01-01T00:00:00Z') }), data: body('h1', { appName: 'renamed' }) }, { now: T1 });
      const record = present(await manifests.byHash(IDENTITY, 'h1'));
      expect(record.receivedAt).to.deep.equal(T1);
      expect(record.appName).to.equal('myapp');
      expect(record.isServable).to.equal(true);
      expect(record.isResolved).to.equal(false);
      expect(record.expireAt).to.deep.equal(EXPIRY);
    });

    it('a second arrival that brings an envelope sets the body and the envelope, so the manifest becomes servable', async () => {
      await manifests.put(manifest('h1', { signer: null, expireAt: EXPIRY }), { now: T0 });
      await manifests.put({ ...manifest('h1', { signer: null, withEnvelope: true }), data: body('h1', { appName: 'served' }) }, { now: T1 });
      const record = present(await manifests.byHash(IDENTITY, 'h1'));
      expect(record.isServable).to.equal(true);
      expect(record.appName).to.equal('served');
      expect(record.broadcast()).to.deep.equal({ ...envelope(1), data: body('h1', { appName: 'served' }) });
    });

    it('a second arrival with a signer resolves a held record and clears its expiry', async () => {
      await manifests.put(manifest('h1', { signer: null, expireAt: EXPIRY }), { now: T0 });
      await manifests.put(manifest('h1'), { now: T1 });
      const record = present(await manifests.byHash(IDENTITY, 'h1'));
      expect(record.signer).to.equal(OWNER);
      expect(record.expireAt).to.equal(null);
    });

    it('refuses a manifest the record class cannot hold', async () => {
      // @ts-expect-error a caller in plain JavaScript can pass a body without its manifest
    expect(await rejection(manifests.put({ ...manifest('h1'), data: {} }))).to.include('manifest');
      expect(await provider.count(ContentManifests.STORE, {})).to.equal(0);
    });
  });

  describe('reads', () => {
    it('byIdentity reads every record of an app; byHash one by the manifest\'s hash', async () => {
      await manifests.put(manifest('h1'));
      await manifests.put(manifest('h2', { version: 2 }));
      await manifests.put(manifest('o1', { identity: OTHER }));
      expect((await manifests.byIdentity(IDENTITY)).map((r) => r.hash).sort()).to.deep.equal(['h1', 'h2']);
      expect(present(await manifests.byHash(IDENTITY, 'h2')).version).to.equal(2);
      expect(await manifests.byHash(IDENTITY, 'o1')).to.equal(null);
      expect(await manifests.byIdentity(OTHER)).to.have.length(1);
    });

    it('leaves out a stored record it cannot read, and says which', async () => {
      await provider.insert(ContentManifests.STORE, [{ identity: IDENTITY, hash: 'bad', version: 1, ownedFrom: 0, signer: null, data: {}, applied: false }]);
      await manifests.put(manifest('h1'));
      expect((await manifests.byIdentity(IDENTITY)).map((r) => r.hash)).to.deep.equal(['h1']);
      expect(await manifests.byHash(IDENTITY, 'bad')).to.equal(null);
      expect(unreadable.map((u) => ('hash' in u.stored ? u.stored.hash : undefined))).to.deep.equal(['bad', 'bad']);
    });

    it('resolved lists the resolved records with whether each carries a broadcast to serve', async () => {
      await manifests.put(manifest('h1', { withEnvelope: true }));
      await manifests.put(manifest('h2', { version: 2 }));
      await manifests.put(manifest('held', { version: 3, signer: null, withEnvelope: true, expireAt: EXPIRY }));
      const resolved = await manifests.resolved();
      expect(resolved.map((r) => [r.hash, r.servable]).sort()).to.deep.equal([['h1', true], ['h2', false]]);
      expect(resolved[0]).to.deep.equal({ identity: IDENTITY, hash: 'h1', version: 1, ownedFrom: 0, signer: OWNER, servable: true });
    });

    it('ranks lists the rank of every record held, unresolved included', async () => {
      await manifests.put(manifest('h1', { ownedFrom: 100 }));
      await manifests.put(manifest('held', { version: 2, signer: null, expireAt: EXPIRY }));
      expect((await manifests.ranks()).sort((a, b) => a.version - b.version)).to.deep.equal([
        { identity: IDENTITY, version: 1, ownedFrom: 100 },
        { identity: IDENTITY, version: 2, ownedFrom: 0 },
      ]);
    });

    it('broadcasts rebuilds the node broadcast of every resolved, servable record of the identities asked', async () => {
      await manifests.put(manifest('h1', { withEnvelope: true }));
      await manifests.put(manifest('h2', { version: 2 }));
      await manifests.put(manifest('held', { version: 3, signer: null, withEnvelope: true, expireAt: EXPIRY }));
      await manifests.put(manifest('o1', { identity: OTHER, withEnvelope: true }));
      expect(await manifests.broadcasts([IDENTITY])).to.deep.equal([{ ...envelope(1), data: body('h1') }]);
      expect(await manifests.broadcasts([IDENTITY, OTHER])).to.have.length(2);
      expect(await manifests.broadcasts([])).to.deep.equal([]);
    });

    it('resolvedIdentities answers each identity with a resolved record once, with the app name its records name', async () => {
      await manifests.put(manifest('h1', { appName: 'myapp' }));
      await manifests.put(manifest('h2', { version: 2, appName: 'myapp' }));
      await manifests.put(manifest('o1', { identity: OTHER, signer: null, expireAt: EXPIRY, appName: 'other' }));
      expect(await manifests.resolvedIdentities()).to.deep.equal([{ identity: IDENTITY, appName: 'myapp' }]);
    });
  });

  describe('writes', () => {
    it('resolve sets the signer and clears the expiry of one record', async () => {
      await manifests.put(manifest('h1', { signer: null, expireAt: EXPIRY }));
      await manifests.put(manifest('h2', { version: 2, signer: null, expireAt: EXPIRY }));
      await manifests.resolve(IDENTITY, 'h1', OWNER);
      expect(await manifests.byHash(IDENTITY, 'h1')).to.include({ signer: OWNER, expireAt: null });
      expect(present(await manifests.byHash(IDENTITY, 'h2')).isResolved).to.equal(false);
      expect(await rejection(manifests.resolve(IDENTITY, 'h2', ''))).to.include('signer');
    });

    it('remove takes one record and says whether one was there; removeAll every record of an identity, counted', async () => {
      await manifests.put(manifest('h1'));
      await manifests.put(manifest('h2', { version: 2 }));
      await manifests.put(manifest('o1', { identity: OTHER }));
      expect(await manifests.remove(IDENTITY, 'h1')).to.equal(true);
      expect(await manifests.remove(IDENTITY, 'h1')).to.equal(false);
      expect(await manifests.removeAll(OTHER)).to.equal(1);
      expect((await manifests.byIdentity(IDENTITY)).map((r) => r.hash)).to.deep.equal(['h2']);
      expect(await manifests.byIdentity(OTHER)).to.deep.equal([]);
    });

    it('markApplied marks one record and clears the mark on the identity\'s others, never inserting', async () => {
      await manifests.put(manifest('h1'));
      await manifests.put(manifest('h2', { version: 2 }));
      await manifests.put(manifest('o1', { identity: OTHER }));
      await manifests.markApplied(OTHER, 'o1');
      await manifests.markApplied(IDENTITY, 'h1');
      await manifests.markApplied(IDENTITY, 'h2');
      expect(present(await manifests.byHash(IDENTITY, 'h1')).applied).to.equal(false);
      expect(present(await manifests.byHash(IDENTITY, 'h2')).applied).to.equal(true);
      expect(present(await manifests.byHash(OTHER, 'o1')).applied).to.equal(true);
      await manifests.markApplied(IDENTITY, 'absent');
      expect(await provider.count(ContentManifests.STORE, {})).to.equal(3);
    });

    it('dropHashless removes the records written before a manifest carried its hash, and no other', async () => {
      await provider.insert(ContentManifests.STORE, [{ identity: IDENTITY, version: 1, ownedFrom: 0, signer: OWNER, data: body('x'), applied: false }]);
      await manifests.put(manifest('h1'));
      expect(await manifests.dropHashless()).to.equal(1);
      expect(await provider.count(ContentManifests.STORE, {})).to.equal(1);
    });
  });
});

describe('ContentManifests reading a stored record that fails its checks', () => {
  it('tells of it and leaves it out of a read of named fields', async () => {
    const provider = new InMemoryStorageProvider();
    /** @type {string[]} */
    const unreadable = [];
    const manifests = new ContentManifests(provider, { onUnreadable: (stored, error) => unreadable.push(error.message) });
    await manifests.put(manifest('h1'));
    await provider.insert(ContentManifests.STORE, [{ ...ContentManifests.toStored(new StoredContentManifest(manifest('h2'))), version: '2' }]);
    expect((await manifests.ranks()).map((rank) => rank.version)).to.deep.equal([1]);
    expect(unreadable).to.deep.equal(['contentManifests: a record stores version of the wrong type']);
  });
});
