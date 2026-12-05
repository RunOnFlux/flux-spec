import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'chai';
import {
  FLUXDRIVE_ARCANE_DOMAINS, blobUploadDigest, manifestPutDigest, blobKeepDigest, keptLocatorsHash, arcaneSignedMessage,
} from '../src/fluxDriveWrites.js';

// The vectors other implementations read as well.
const vectors = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vectors', 'fluxdrive-write-texts.json'), 'utf8'));
const { identity } = vectors;

describe('the texts signed for FluxDrive writes', () => {
  it('an upload names the locator, the identity and the time', () => {
    const { locator, timestamp, digest } = vectors.upload;
    expect(blobUploadDigest({ locator, identity, timestamp })).to.equal(digest);
    expect(blobUploadDigest({ locator, identity: `b${'b'.repeat(51)}a`, timestamp })).to.not.equal(digest);
  });

  it('a manifest put names the identity, the ownership, the version, the time, the kept list and the update it is carried by', () => {
    /**
     * @param {{ownedFrom: number, version: number, timestamp: number, locators: string[], pendingMessageHash: string}} v
     * @param {Partial<Parameters<typeof manifestPutDigest>[0]>} [overrides]
     */
    const put = (v, overrides = {}) => manifestPutDigest({
      identity, ownedFrom: v.ownedFrom, version: v.version, timestamp: v.timestamp, keptLocators: v.locators, pendingMessageHash: v.pendingMessageHash, ...overrides,
    });
    const m = vectors.manifest;
    expect(put(m)).to.equal(m.digest);
    const c = vectors.manifestCarried;
    expect(put(c)).to.equal(c.digest);
    const t = vectors.manifestTransferred;
    expect(put(t)).to.equal(t.digest);
    expect(new Set([m.digest, c.digest, t.digest]).size).to.equal(3);
    expect(put(m, { keptLocators: ['loc-a'] }), 'another kept list').to.not.equal(m.digest);
    expect(put(m, { ownedFrom: 1 }), 'another ownership').to.not.equal(m.digest);
  });

  it('a keep list names the identity, the ownership, the time, the kept list and the update it is carried by, and may keep nothing', () => {
    /**
     * @param {{ownedFrom: number, timestamp: number, locators: string[], pendingMessageHash: string}} v
     * @param {Partial<Parameters<typeof blobKeepDigest>[0]>} [overrides]
     */
    const keep = (v, overrides = {}) => blobKeepDigest({
      identity, ownedFrom: v.ownedFrom, timestamp: v.timestamp, keptLocators: v.locators, pendingMessageHash: v.pendingMessageHash, ...overrides,
    });
    const k = vectors.keep;
    expect(keep(k)).to.equal(k.digest);
    const none = vectors.keepNothing;
    expect(keep(none)).to.equal(none.digest);
    expect(keep(k, { keptLocators: ['loc-a'] }), 'another kept list').to.not.equal(k.digest);
    expect(keep(k, { ownedFrom: 0 }), 'another ownership').to.not.equal(k.digest);
    expect(keep(k, { pendingMessageHash: 'e'.repeat(64) }), 'another update').to.not.equal(k.digest);
    expect(keep(k, { timestamp: k.timestamp + 1 }), 'another time').to.not.equal(k.digest);
    expect(keep(k), 'a manifest put over the same fields').to.not.equal(manifestPutDigest({
      identity, ownedFrom: k.ownedFrom, version: k.timestamp, timestamp: k.timestamp, keptLocators: k.locators, pendingMessageHash: k.pendingMessageHash,
    }));
  });

  it('a keep list names the update that carries it', () => {
    // @ts-expect-error a caller in plain JavaScript can leave out the update that carries it
    expect(() => blobKeepDigest({
      identity, ownedFrom: 0, timestamp: 1, keptLocators: [],
    })).to.throw(/pendingMessageHash/);
    // @ts-expect-error a caller in plain JavaScript can leave out the ownership
    expect(() => blobKeepDigest({
      identity, timestamp: 1, keptLocators: [], pendingMessageHash: 'f'.repeat(64),
    })).to.throw(/ownedFrom/);
    expect(() => blobKeepDigest({
      // @ts-expect-error a caller in plain JavaScript can pass the kept list as a string
      identity, ownedFrom: 0, timestamp: 1, keptLocators: 'loc-a', pendingMessageHash: 'f'.repeat(64),
    })).to.throw(/array/);
  });

  it('the kept locators hash sorts them, counts each once, and reads nothing else', () => {
    expect(keptLocatorsHash(vectors.keptLocators.locators)).to.equal(vectors.keptLocators.hash);
    expect(keptLocatorsHash(['loc-a', 'loc-b'])).to.equal(vectors.keptLocators.hash);
    expect(keptLocatorsHash(['loc-a'])).to.not.equal(vectors.keptLocators.hash);
  });

  it('the node signs under the kind\'s domain, and an unknown kind is refused', () => {
    expect(FLUXDRIVE_ARCANE_DOMAINS).to.deep.equal(vectors.arcane);
    expect(arcaneSignedMessage('upload', 'abc')).to.equal('FLUX_BLOB_UPLOAD_v1:abc');
    expect(arcaneSignedMessage('keep', 'abc')).to.equal('FLUX_BLOB_KEEP_v1:abc');
    // @ts-expect-error a caller in plain JavaScript can name an unknown kind
    expect(() => arcaneSignedMessage('delete', 'abc')).to.throw(/unknown write kind/);
    // @ts-expect-error a caller in plain JavaScript can name an unknown kind
    expect(() => arcaneSignedMessage('reconcile', 'abc')).to.throw(/unknown write kind/);
    for (const kind of ['constructor', 'toString', '__proto__']) {
      // @ts-expect-error a caller in plain JavaScript can name a kind every object carries
      expect(() => arcaneSignedMessage(kind, 'abc'), kind).to.throw(/unknown write kind/);
    }
  });

  it('refuses a field that is empty or would corrupt the framing', () => {
    expect(() => blobUploadDigest({ locator: 'a:b', identity, timestamp: 1 })).to.throw(/locator/);
    expect(() => blobUploadDigest({ locator: '', identity, timestamp: 1 })).to.throw(/locator/);
    expect(() => manifestPutDigest({
      identity, ownedFrom: 0, version: 1, timestamp: 1, keptLocators: ['loc-a'], pendingMessageHash: 'x\ny',
    })).to.throw(/pendingMessageHash/);
    expect(() => manifestPutDigest({
      // @ts-expect-error a caller in plain JavaScript can pass the kept list as a string
      identity, ownedFrom: 0, version: 1, timestamp: 1, keptLocators: 'loc-a',
    })).to.throw(/array/);
    // @ts-expect-error a caller in plain JavaScript can leave out the ownership
    expect(() => manifestPutDigest({
      identity, version: 1, timestamp: 1, keptLocators: ['loc-a'],
    })).to.throw(/ownedFrom/);
    // @ts-expect-error a caller in plain JavaScript can leave out the time
    expect(() => blobUploadDigest({ locator: 'a', identity, timestamp: undefined })).to.throw(/timestamp/);
  });
});
