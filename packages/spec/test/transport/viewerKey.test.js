import { assert, expect } from 'chai';
import {
  VIEWER_KEY_DOMAIN, VIEWER_KEY_MAX_AGE_MS, buildViewerKeyMessage, authorizeViewerKey, OwnerAuthorizedViewerKey,
} from '../../src/index.js';

const KEY = new Uint8Array(32).fill(7);
const T = 1_750_000_000;
/** @typedef {Parameters<typeof authorizeViewerKey>[0]} ViewerKeyFields */

/** @param {Partial<ViewerKeyFields>} [extra] */
const fields = (extra = {}) => ({
  appName: 'myapp', owner: '1Owner', publicKey: KEY, timestamp: T, signature: 'sig', maxAgeMs: null, ...extra,
});

/**
 * The Error `fn` rejects with, or null when it resolves.
 * @param {() => Promise<unknown>} fn
 */
async function refusal(fn) {
  try { await fn(); } catch (e) { assert.instanceOf(e, Error); return e; }
  return null;
}

describe('viewer key', () => {
  it('builds the text the owner signs', () => {
    expect(buildViewerKeyMessage({ appName: 'myapp', publicKey: KEY, timestamp: T }))
      .to.equal(`${VIEWER_KEY_DOMAIN}|myapp|${Buffer.from(KEY).toString('base64')}|${T}`);
    expect(VIEWER_KEY_MAX_AGE_MS).to.equal(24 * 60 * 60 * 1000);
  });

  it('refuses fields that would make the message ambiguous or meaningless', () => {
    for (const bad of [{ appName: 'a|b' }, { appName: '' }, { publicKey: new Uint8Array(31) }, { timestamp: 1.5 }, { timestamp: 0 }]) {
      expect(() => buildViewerKeyMessage({ appName: 'myapp', publicKey: KEY, timestamp: T, ...bad }), JSON.stringify(bad)).to.throw(/viewer key/);
    }
  });

  it('authorizes the key when the owner\'s signature verifies over that message', async () => {
    /** @type {unknown[][]} */
    const seen = [];
    const key = await authorizeViewerKey(fields(), async (...args) => { seen.push(args); return true; });
    assert.instanceOf(key, OwnerAuthorizedViewerKey);
    expect([key.appName, key.owner, key.timestamp]).to.deep.equal(['myapp', '1Owner', T]);
    expect(key?.publicKey).to.deep.equal(KEY);
    expect(seen).to.deep.equal([[buildViewerKeyMessage({ appName: 'myapp', publicKey: KEY, timestamp: T }), '1Owner', 'sig']]);
  });

  it('answers null when the signature does not verify, or verifies as anything but true', async () => {
    for (const answer of [false, 'yes', 1, undefined]) {
      // @ts-expect-error a verifier in plain JavaScript can answer something other than a boolean
      expect(await authorizeViewerKey(fields(), () => answer), String(answer)).to.equal(null);
    }
    expect(await authorizeViewerKey(fields({ signature: '' }), () => true)).to.equal(null);
  });

  it('holds the window it is given, on both sides, before asking the verifier', async () => {
    let asked = false;
    const verify = () => { asked = true; return true; };
    expect(await authorizeViewerKey(fields({ maxAgeMs: 60_000, now: T * 1000 + 30_000 }), verify)).to.be.instanceOf(OwnerAuthorizedViewerKey);
    asked = false;
    expect(await authorizeViewerKey(fields({ maxAgeMs: 60_000, now: T * 1000 + 61_000 }), verify)).to.equal(null);
    expect(await authorizeViewerKey(fields({ maxAgeMs: 60_000, now: T * 1000 - 61_000 }), verify)).to.equal(null);
    expect(asked, 'a stale key is refused without a signature check').to.equal(false);
  });

  it('requires a stated window, a verifier and an owner', async () => {
    const { maxAgeMs, ...noWindow } = fields();
    // @ts-expect-error a caller in plain JavaScript can leave out the window
    expect((await refusal(() => authorizeViewerKey(noWindow, () => true)))?.message).to.match(/explicit maxAgeMs/);
    for (const bad of [0, -1, NaN, '1h']) {
      // @ts-expect-error a caller in plain JavaScript can pass a window that is not a positive number
      expect((await refusal(() => authorizeViewerKey(fields({ maxAgeMs: bad }), () => true)))?.message).to.match(/maxAgeMs/);
    }
    // @ts-expect-error a caller in plain JavaScript can pass a verifier that is not a function
    expect((await refusal(() => authorizeViewerKey(fields(), 'nope')))?.message).to.match(/must be a function/);
    expect((await refusal(() => authorizeViewerKey(fields({ owner: '' }), () => true)))?.message).to.match(/owner/);
  });
});
