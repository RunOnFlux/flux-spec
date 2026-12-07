import { assert, expect } from 'chai';
import {
  ContentManifest,
  SealedContentManifest,
  UnsignedContentManifest,
  contentManifestFrom,
  ROLLOUT_MIN_LEAD_SECONDS,
  ROLLOUT_MAX_LEAD_SECONDS,
  ROLLOUT_MAX_STAGGER_SECONDS,
  MAX_MANIFEST_SLOTS,
  MAX_CONTENT_MANIFEST_BYTES,
} from '../src/contentManifest.js';
import { ValidationError } from '../src/ValidationError.js';
import { CODES } from '../src/errorCodes.js';
import { MAX_DOCUMENT_DEPTH } from '../src/depth.js';
import { freshWebCryptoProvider } from './helpers/webCryptoProvider.js';

const HASH = `sha256:${'a'.repeat(64)}`;

/** @typedef {import('../src/types.js').ContentManifestDocument} ManifestDoc */
/** @typedef {{n?: Nest}} Nest */

/**
 * @param {Partial<ManifestDoc>} [overrides]
 * @returns {ManifestDoc}
 */
function validManifest(overrides = {}) {
  return {
    appName: 'myapp',
    identity: 'ab12cd34ef56',
    version: 3,
    ownedFrom: 1_000_000,
    slots: { 'app-config': { hash: HASH } },
    rollout: { strategy: 'immediate' },
    timestamp: 1_700_000_000_000, // unix epoch ms
    ownerSignature: 'H-base64-sig',
    ...overrides,
  };
}

/**
 * What reading a manifest in whichever form it is in refuses: every failure, or none.
 * @param {unknown} m
 * @returns {import('../src/types.js').ErrorEntry[]}
 */
function errorsOf(m) {
  try {
    contentManifestFrom(m);
    return [];
  } catch (error) {
    if (ValidationError.isValidationError(error)) return error.errors;
    throw error;
  }
}

/** @param {unknown} m */
const signedTextOf = (m) => ContentManifest.from(m).signedText;
/** @param {unknown} m */
const hashOf = (m) => ContentManifest.from(m).hash;

/** @param {unknown} m */
const fields = (m) => errorsOf(m).map((e) => e.field);
/**
 * Every entry reported at one rendered field, so a test can name the code too.
 * @param {unknown} m
 * @param {string} field
 */
const at = (m, field) => errorsOf(m).filter((e) => e.field === field);
/**
 * The (path, code) pairs — the identity of a failure, per errorCodes.js.
 * @param {unknown} m
 */
const located = (m) => errorsOf(m).map((e) => [e.path, e.code]);

/**
 * These four are CONSENSUS-FIXED: every node validates the same gossiped
 * manifest, so a node holding a different value disagrees with the network about
 * whether that manifest is valid.
 *
 * Every other test in this file reaches them through the imported constant,
 * which is right — a test should not restate a limit it is only incidentally
 * near. The cost is that a test reaching a value through the constant moves
 * with it.
 *
 * So the numbers are written out once, here, and nowhere else. There is no
 * outside authority to appeal to — they are our own choices — so this is not an
 * independent witness in the sense that `n/2` is. It is a latch: the value cannot
 * change without someone changing this line too, which is exactly the ceremony a
 * value the whole network must agree on should cost.
 *
 * `scripts/check-mutations-noticed.mjs` is what proves this file is doing that
 * job, by breaking each value and requiring the suite to notice.
 */
describe('consensus-fixed manifest limits', () => {
  it('are the values the network agreed, stated rather than derived', () => {
    expect(MAX_MANIFEST_SLOTS, 'slots per manifest').to.equal(200);
    expect(ROLLOUT_MIN_LEAD_SECONDS, 'minimum activation lead').to.equal(60);
    expect(ROLLOUT_MAX_LEAD_SECONDS, 'maximum activation lead').to.equal(604800);
    expect(ROLLOUT_MAX_STAGGER_SECONDS, 'maximum stagger window').to.equal(86400);
  });

  it('keep the ordering the rules depend on', () => {
    // A lead window that is not a window, or a stagger longer than the longest
    // lead, would make some manifests unvalidatable rather than merely odd.
    expect(ROLLOUT_MIN_LEAD_SECONDS).to.be.lessThan(ROLLOUT_MAX_LEAD_SECONDS);
    expect(ROLLOUT_MAX_STAGGER_SECONDS).to.be.at.most(ROLLOUT_MAX_LEAD_SECONDS);
  });
});

describe('the text an owner signs', () => {
  it('is stable under key reordering', () => {
    const a = validManifest();
    const b = { ownerSignature: a.ownerSignature, timestamp: a.timestamp, rollout: a.rollout, slots: a.slots, ownedFrom: a.ownedFrom, version: a.version, identity: a.identity, appName: a.appName };
    expect(signedTextOf(a)).to.equal(signedTextOf(b));
  });

  it('excludes the ownerSignature (you cannot sign over the signature)', () => {
    const signed = signedTextOf(validManifest({ ownerSignature: 'SIG-A' }));
    const other = signedTextOf(validManifest({ ownerSignature: 'SIG-B' }));
    expect(signed).to.equal(other);
    expect(signed).to.not.contain('SIG-A');
  });

  it('changes when a signed field changes', () => {
    expect(signedTextOf(validManifest({ version: 3 })))
      .to.not.equal(signedTextOf(validManifest({ version: 4 })));
  });

  it('signs the identity: the same manifest for another registration of the name is another string', () => {
    expect(signedTextOf(validManifest({ identity: 'ab12cd34ef56' })))
      .to.not.equal(signedTextOf(validManifest({ identity: 'cd34ef56ab12' })));
  });
});

describe('ownedFrom and the manifest hash', () => {
  it('requires ownedFrom, an integer from 0: the height the signer took the app', () => {
    const absent = validManifest();
    // @ts-expect-error a caller in plain JavaScript can leave out a required field
    delete absent.ownedFrom;
    expect(at(absent, 'ownedFrom').map((e) => e.code)).to.deep.equal([CODES.MISSING_FIELD]);
    for (const bad of [-1, 1.5, '1', null, 2 ** 53]) {
      // @ts-expect-error a caller in plain JavaScript can pass an ownedFrom that is not a whole height
      expect(at(validManifest({ ownedFrom: bad }), 'ownedFrom').map((e) => e.code), String(bad)).to.deep.equal([CODES.OUT_OF_RANGE]);
    }
    expect(fields(validManifest({ ownedFrom: 0 }))).to.deep.equal([]);
    expect(fields(validManifest({ ownedFrom: 2 ** 53 - 1 }))).to.deep.equal([]);
  });

  it('is signed: two manifests that differ only in ownedFrom sign as different strings', () => {
    expect(signedTextOf(validManifest({ ownedFrom: 1 })))
      .to.not.equal(signedTextOf(validManifest({ ownedFrom: 2 })));
  });

  it('hashes the signed text: sha256 and 64 hex, ignoring the signature and nothing else', () => {
    const a = validManifest();
    const hash = hashOf(a);
    expect(hash).to.match(/^sha256:[a-f0-9]{64}$/);
    expect(hashOf({ ...a, ownerSignature: 'another' })).to.equal(hash);
    /** @type {[keyof ManifestDoc, string | number][]} */
    const changes = [['version', 4], ['ownedFrom', 2], ['identity', 'other'], ['timestamp', a.timestamp + 1]];
    for (const [field, value] of changes) {
      expect(hashOf({ ...a, [field]: value }), field).to.not.equal(hash);
    }
    expect(hashOf({ ...a, slots: { 'app-config': { hash: `sha256:${'b'.repeat(64)}` } } })).to.not.equal(hash);
  });
});

describe('reading a manifest', () => {
  it('echoes an offending scalar, and withholds an offending container', () => {
    // @ts-expect-error a caller in plain JavaScript can pass a container where a string belongs
    const [appName] = at(validManifest({ appName: { nested: 'secret' } }), 'appName');
    expect(appName).to.include({ code: 'INVALID_VALUE', redacted: true });
    expect(appName).to.not.have.property('value');
    expect(at(validManifest({ appName: '' }), 'appName')[0]).to.include({ value: '' });
  });

  it('accepts a valid immediate manifest', () => {
    expect(errorsOf(validManifest())).to.deep.equal([]);
  });

  it('accepts a valid scheduled manifest with sufficient lead', () => {
    const m = validManifest({ rollout: { strategy: 'scheduled', activateAt: 1_700_000_000_000 + ROLLOUT_MIN_LEAD_SECONDS * 1000 } });
    expect(errorsOf(m)).to.deep.equal([]);
  });

  it('accepts a valid staggered manifest', () => {
    const m = validManifest({ rollout: { strategy: 'staggered', activateAt: 1_700_000_000_000 + 120_000, staggerSeconds: 300 } });
    expect(errorsOf(m)).to.deep.equal([]);
  });

  it('requires appName, a version >= 1, a positive timestamp, and an ownerSignature', () => {
    expect(at(validManifest({ appName: '' }), 'appName').map((e) => e.code))
      .to.deep.equal([CODES.INVALID_VALUE]);
    expect(at(validManifest({ version: 0 }), 'version').map((e) => e.code))
      .to.deep.equal([CODES.OUT_OF_RANGE]);
    expect(at(validManifest({ version: 1.5 }), 'version').map((e) => e.code))
      .to.deep.equal([CODES.OUT_OF_RANGE]);
    expect(at(validManifest({ timestamp: 0 }), 'timestamp').map((e) => e.code))
      .to.deep.equal([CODES.OUT_OF_RANGE]);
    expect(at(validManifest({ ownerSignature: '' }), 'ownerSignature').map((e) => e.code))
      .to.deep.equal([CODES.INVALID_VALUE]);
  });

  // Absent and present-but-empty are different things to fix, and only the
  // code distinguishes them — both render the same field and near-identical
  // prose, which is exactly the ambiguity the code exists to remove.
  it('separates an absent field from a present-but-empty one', () => {
    const absent = validManifest();
    // @ts-expect-error a caller in plain JavaScript can leave out a required field
    delete absent.appName;
    // @ts-expect-error a caller in plain JavaScript can leave out a required field
    delete absent.identity;
    // @ts-expect-error a caller in plain JavaScript can leave out a required field
    delete absent.ownerSignature;
    expect(located(absent)).to.deep.include.members([
      [['appName'], CODES.MISSING_FIELD],
      [['identity'], CODES.MISSING_FIELD],
      [['ownerSignature'], CODES.MISSING_FIELD],
    ]);

    const empty = validManifest({ appName: '', identity: '', ownerSignature: '' });
    expect(located(empty)).to.deep.include.members([
      [['appName'], CODES.INVALID_VALUE],
      [['identity'], CODES.INVALID_VALUE],
      [['ownerSignature'], CODES.INVALID_VALUE],
    ]);
    // @ts-expect-error a caller in plain JavaScript can pass an identity that is not a string
    expect(at(validManifest({ identity: 12 }), 'identity').map((e) => e.code)).to.deep.equal([CODES.INVALID_VALUE]);
  });

  it('reports a non-object manifest, slots or rollout as the wrong type', () => {
    expect(located(null)).to.deep.equal([[[], CODES.WRONG_TYPE]]);
    expect(located([])).to.deep.equal([[[], CODES.WRONG_TYPE]]);
    expect(located('a string')).to.deep.equal([[[], CODES.WRONG_TYPE]]);
    // @ts-expect-error a caller in plain JavaScript can pass slots as an array
    expect(located(validManifest({ slots: [] }))).to.deep.include([['slots'], CODES.WRONG_TYPE]);
    // @ts-expect-error a caller in plain JavaScript can pass a rollout that is not an object
    expect(located(validManifest({ rollout: 7 }))).to.deep.include([['rollout'], CODES.WRONG_TYPE]);
  });

  it('reports a manifest nested past the bound, and stops there', () => {
    /** @type {Nest} */
    let deep = {};
    const root = deep;
    for (let i = 0; i < MAX_DOCUMENT_DEPTH + 5; i += 1) { const next = {}; deep.n = next; deep = next; }
    // Everything below the depth guard walks the manifest recursively, so the
    // guard must be the only thing that reports — not one finding among many.
    // @ts-expect-error a caller in plain JavaScript can add an undeclared field
    expect(located(validManifest({ padding: root })))
      .to.deep.equal([[[], CODES.DOCUMENT_TOO_DEEP]]);
    // @ts-expect-error a caller in plain JavaScript can add an undeclared field
    expect(at(validManifest({ padding: root }), '')[0]?.meta)
      .to.deep.equal({ maxDepth: MAX_DOCUMENT_DEPTH });
  });

  it('accepts the sealed form of the slots, the one reserved key holding the envelope', () => {
    const envelope = { algorithm: 'aes-256-gcm', ciphertext: 'c', nonce: 'n', tag: 't' };
    expect(contentManifestFrom(validManifest({ slots: { sealed: envelope } }))).to.be.instanceOf(SealedContentManifest);
    expect(errorsOf(validManifest({ slots: { sealed: envelope } }))).to.deep.equal([]);
  });

  it('refuses a sealed form with anything beside the envelope, or an envelope that is not an object', () => {
    const envelope = { algorithm: 'aes-256-gcm', ciphertext: 'c', nonce: 'n', tag: 't' };
    expect(located(validManifest({ slots: { sealed: envelope, 'app-config': { hash: HASH } } })))
      .to.deep.include([['slots', 'sealed'], CODES.RESERVED_PROPERTY_NAME]);
    // @ts-expect-error a caller in plain JavaScript can pass a sealed form that is not an envelope
    expect(located(validManifest({ slots: { sealed: 'ciphertext' } })))
      .to.deep.include([['slots', 'sealed', 'hash'], CODES.INVALID_VALUE]);
  });

  it('refuses a slot named by the sealed key: alone it is the sealed form, beside another slot it is reserved', () => {
    expect(errorsOf(validManifest({ slots: { sealed: { hash: HASH } } }))).to.deep.equal([]);
    expect(located(validManifest({ slots: { sealed: { hash: HASH }, 'app-config': { hash: HASH } } })))
      .to.deep.include([['slots', 'sealed'], CODES.RESERVED_PROPERTY_NAME]);
  });

  it('requires at least one slot with a sha256 hash', () => {
    expect(located(validManifest({ slots: {} })))
      .to.deep.include([['slots'], CODES.OUT_OF_RANGE]);
    expect(located(validManifest({ slots: { x: { hash: 'notahash' } } })))
      .to.deep.include([['slots', 'x', 'hash'], CODES.INVALID_VALUE]);
    expect(fields(validManifest({ slots: { x: { hash: 'notahash' } } })))
      .to.include('slots.x.hash');
  });

  it('bounds the slot count, naming the count and the ceiling in meta', () => {
    /** @type {Record<string, {hash: string}>} */
    const slots = {};
    for (let i = 0; i <= MAX_MANIFEST_SLOTS; i += 1) slots[`s${i}`] = { hash: HASH };
    const [entry] = at(validManifest({ slots }), 'slots');
    expect(entry?.code).to.equal(CODES.OUT_OF_RANGE);
    // A consumer must never have to read the limit back out of the prose.
    expect(entry?.meta).to.deep.equal({
      count: MAX_MANIFEST_SLOTS + 1, maximum: MAX_MANIFEST_SLOTS,
    });
  });

  it('rejects an invalid slot name', () => {
    expect(located(validManifest({ slots: { 'Bad Name': { hash: HASH } } })))
      .to.deep.include([['slots', 'Bad Name'], CODES.INVALID_VALUE]);
    expect(fields(validManifest({ slots: { 'Bad Name': { hash: HASH } } })))
      .to.include('slots["Bad Name"]');
  });

  // Slot names are attacker-chosen and the pattern admits dots, so the name is
  // ONE path segment. A dotted string would address `slots.a.b.conf`, which is
  // a place no manifest has, and no consumer could resolve it back.
  it('carries a dotted slot name as one path segment', () => {
    const dotted = validManifest({ slots: { 'a.b.conf': { hash: 'notahash' } } });
    const [entry] = errorsOf(dotted);
    expect(entry?.path).to.deep.equal(['slots', 'a.b.conf', 'hash']);
    expect(entry?.field).to.equal('slots["a.b.conf"].hash');

    // ... and the same holds for the name check itself.
    const badDotted = validManifest({ slots: { 'A.b.conf': { hash: HASH } } });
    expect(located(badDotted)).to.deep.include([['slots', 'A.b.conf'], CODES.INVALID_VALUE]);
  });

  it('reports a reserved slot name in segments, under the reserved code', () => {
    // JSON.parse, not a literal: `{__proto__: x}` routes through the prototype
    // setter and creates no key at all — the trap the rule exists for.
    const slots = JSON.parse(`{"__proto__":{"hash":"${HASH}"}}`);
    expect(located(validManifest({ slots })))
      .to.deep.include([['slots', '__proto__'], CODES.RESERVED_PROPERTY_NAME]);
  });

  it('rejects an unknown rollout strategy', () => {
    // @ts-expect-error a caller in plain JavaScript can name an unknown strategy
    const m = validManifest({ rollout: { strategy: 'whenever' } });
    expect(located(m)).to.deep.include([['rollout', 'strategy'], CODES.INVALID_VALUE]);
    expect(at(m, 'rollout.strategy')[0]?.meta?.['allowed'])
      .to.deep.equal(['immediate', 'scheduled', 'staggered']);
  });

  it('rejects activateAt/staggerSeconds on an immediate rollout', () => {
    // @ts-expect-error a caller in plain JavaScript can give an immediate rollout an activation time
    const withActivateAt = validManifest({ rollout: { strategy: 'immediate', activateAt: 1_700_000_100 } });
    expect(located(withActivateAt))
      .to.deep.include([['rollout', 'activateAt'], CODES.UNSUPPORTED_COMBINATION]);
    expect(at(withActivateAt, 'rollout.activateAt')[0]?.meta).to.deep.equal({ strategy: 'immediate' });

    // @ts-expect-error a caller in plain JavaScript can give an immediate rollout a stagger
    const withStagger = validManifest({ rollout: { strategy: 'immediate', staggerSeconds: 300 } });
    expect(located(withStagger))
      .to.deep.include([['rollout', 'staggerSeconds'], CODES.UNSUPPORTED_COMBINATION]);
  });

  it('enforces the activateAt lead floor and the 7-day ceiling', () => {
    const tooClose = validManifest({ rollout: { strategy: 'scheduled', activateAt: 1_700_000_000_000 + (ROLLOUT_MIN_LEAD_SECONDS - 1) * 1000 } });
    expect(located(tooClose)).to.deep.include([['rollout', 'activateAt'], CODES.OUT_OF_RANGE]);
    expect(at(tooClose, 'rollout.activateAt')[0]?.meta).to.deep.equal({
      leadMs: (ROLLOUT_MIN_LEAD_SECONDS - 1) * 1000,
      minimumLeadSeconds: ROLLOUT_MIN_LEAD_SECONDS,
    });

    const tooFar = validManifest({ rollout: { strategy: 'scheduled', activateAt: 1_700_000_000_000 + (ROLLOUT_MAX_LEAD_SECONDS + 1) * 1000 } });
    expect(located(tooFar)).to.deep.include([['rollout', 'activateAt'], CODES.OUT_OF_RANGE]);
    expect(at(tooFar, 'rollout.activateAt')[0]?.meta?.['maximumLeadSeconds'])
      .to.equal(ROLLOUT_MAX_LEAD_SECONDS);

    const atCeiling = validManifest({ rollout: { strategy: 'scheduled', activateAt: 1_700_000_000_000 + ROLLOUT_MAX_LEAD_SECONDS * 1000 } });
    expect(errorsOf(atCeiling)).to.deep.equal([]);
  });

  it('enforces the staggerSeconds floor and 24h cap', () => {
    const tooNarrow = validManifest({ rollout: { strategy: 'staggered', activateAt: 1_700_000_000_000 + 120_000, staggerSeconds: ROLLOUT_MIN_LEAD_SECONDS - 1 } });
    expect(located(tooNarrow)).to.deep.include([['rollout', 'staggerSeconds'], CODES.OUT_OF_RANGE]);
    expect(at(tooNarrow, 'rollout.staggerSeconds')[0]?.meta)
      .to.deep.equal({ minimum: ROLLOUT_MIN_LEAD_SECONDS });

    const tooWide = validManifest({ rollout: { strategy: 'staggered', activateAt: 1_700_000_000_000 + 120_000, staggerSeconds: ROLLOUT_MAX_STAGGER_SECONDS + 1 } });
    expect(located(tooWide)).to.deep.include([['rollout', 'staggerSeconds'], CODES.OUT_OF_RANGE]);
    expect(at(tooWide, 'rollout.staggerSeconds')[0]?.meta)
      .to.deep.equal({ maximum: ROLLOUT_MAX_STAGGER_SECONDS });
  });

  it('rejects staggerSeconds on a scheduled rollout', () => {
    // @ts-expect-error a caller in plain JavaScript can give a scheduled rollout a stagger
    const m = validManifest({ rollout: { strategy: 'scheduled', activateAt: 1_700_000_000_000 + 120_000, staggerSeconds: 300 } });
    expect(located(m)).to.deep.include([['rollout', 'staggerSeconds'], CODES.UNSUPPORTED_COMBINATION]);
    expect(at(m, 'rollout.staggerSeconds')[0]?.meta).to.deep.equal({ strategy: 'scheduled' });
  });

  // The blanket contract: no entry may reach a consumer without a segment path
  // and a code from the frozen table, whichever branch produced it.
  it('every entry carries a segment path and a code from the vocabulary', () => {
    const broken = [
      validManifest({ appName: '', version: 0, timestamp: -1, ownerSignature: '' }),
      validManifest({ slots: { 'Bad Name': { hash: 'nope' } } }),
      // @ts-expect-error a caller in plain JavaScript can pass slots that are not an object
      validManifest({ slots: 'not an object' }),
      // @ts-expect-error a caller in plain JavaScript can give an immediate rollout an activation time
      validManifest({ rollout: { strategy: 'immediate', activateAt: 1, staggerSeconds: 1 } }),
      // @ts-expect-error a caller in plain JavaScript can leave out a staggered rollout's timing
      validManifest({ rollout: { strategy: 'staggered' } }),
      // @ts-expect-error a caller in plain JavaScript can give a scheduled rollout a stagger
      validManifest({ rollout: { strategy: 'scheduled', activateAt: 1_700_000_000_000 + 1000, staggerSeconds: 5 } }),
      null,
    ];
    for (const manifest of broken) {
      const entries = errorsOf(manifest);
      expect(entries.length, JSON.stringify(manifest)).to.be.greaterThan(0);
      for (const e of entries) {
        expect(e.path, `path of ${e.field}`).to.be.an('array');
        expect(CODES, `code of ${e.field}`).to.have.property(e.code);
        expect(e.message, `message of ${e.field}`).to.be.a('string').and.not.empty;
      }
      // Every one of them survives the normaliser the error classes share.
      expect(() => new ValidationError(entries)).to.not.throw();
    }
  });
});

describe('ContentManifest.from', () => {
  it('reads a valid plain manifest, and answers it as it travels', () => {
    const m = validManifest();
    const read = ContentManifest.from(m);
    expect(read.serialize()).to.deep.equal(m);
    expect(read.slots).to.deep.equal(m.slots);
    expect(read.version).to.equal(m.version);
  });

  it('refuses the sealed form, which SealedContentManifest reads; and the other way round', () => {
    const envelope = { algorithm: 'aes-256-gcm', ciphertext: 'c', nonce: 'n', tag: 't' };
    const sealed = validManifest({ slots: { sealed: envelope } });
    expect(() => ContentManifest.from(sealed)).to.throw(ValidationError, /plain manifest lists its slots/);
    expect(SealedContentManifest.from(sealed).serialize()).to.deep.equal(sealed);
    expect(() => SealedContentManifest.from(validManifest())).to.throw(ValidationError, /sealed manifest carries its slots sealed/);
  });

  it('throws a ValidationError carrying every issue when invalid', () => {
    let thrown;
    try {
      ContentManifest.from(validManifest({ appName: '', version: 0 }));
    } catch (e) {
      thrown = e;
    }
    assert.instanceOf(thrown, ValidationError);
    expect(thrown.errors.map((x) => x.field)).to.include.members(['appName', 'version']);
    expect(thrown.errors.map((x) => [x.path, x.code])).to.deep.include.members([
      [['appName'], CODES.INVALID_VALUE],
      [['version'], CODES.OUT_OF_RANGE],
    ]);
  });

  it('materialises field from path, so the two cannot disagree', () => {
    let thrown;
    try {
      ContentManifest.from(validManifest({ slots: { 'a.b.conf': { hash: 'nope' } } }));
    } catch (e) {
      thrown = e;
    }
    assert.instanceOf(thrown, ValidationError);
    const [entry] = thrown.errors;
    expect(entry?.path).to.deep.equal(['slots', 'a.b.conf', 'hash']);
    expect(entry?.field).to.equal('slots["a.b.conf"].hash');
  });
});

describe('a manifest before its owner signs it', () => {
  /** @returns {Record<string, unknown>} */
  const unsigned = () => {
    const { ownerSignature, ...rest } = validManifest();
    return rest;
  };

  it('answers the text to sign and the hash the signed manifest will have', () => {
    const signed = ContentManifest.from(validManifest());
    const before = UnsignedContentManifest.from(unsigned());
    expect(before.signedText).to.equal(signed.signedText);
    expect(before.hash).to.equal(signed.hash);
  });

  it('becomes the signed manifest once signed', () => {
    const signed = UnsignedContentManifest.from(unsigned()).signed(validManifest().ownerSignature);
    expect(signed).to.be.instanceOf(ContentManifest);
    expect(signed.equals(ContentManifest.from(validManifest()))).to.equal(true);
    expect(() => UnsignedContentManifest.from(unsigned()).signed('')).to.throw(ValidationError, /ownerSignature/);
  });

  it('refuses a manifest already signed, one with sealed slots, and one breaking any other rule', () => {
    expect(() => UnsignedContentManifest.from(validManifest())).to.throw(ValidationError, /carries no ownerSignature/);
    const envelope = { algorithm: 'aes-256-gcm', ciphertext: 'c', nonce: 'n', tag: 't' };
    expect(() => UnsignedContentManifest.from({ ...unsigned(), slots: { sealed: envelope } })).to.throw(ValidationError, /lists its slots/);
    expect(() => UnsignedContentManifest.from({ ...unsigned(), version: 0 })).to.throw(ValidationError, /version/);
  });
});

describe('a private app\'s manifest, sealed and opened', () => {
  it('seals its slots under the app\'s secret and opens to the same manifest, its hash unchanged', async () => {
    const provider = await freshWebCryptoProvider();
    const plain = ContentManifest.from(validManifest());
    const sealed = await plain.seal(provider);
    expect(sealed).to.be.instanceOf(SealedContentManifest);
    expect(JSON.stringify(sealed.serialize())).to.not.contain(HASH);
    expect(sealed.version).to.equal(plain.version);
    const opened = await sealed.open(provider);
    expect(opened.equals(plain)).to.equal(true);
    expect(opened.hash).to.equal(plain.hash);
  });

  it('does not open when a cleartext field was changed after sealing', async () => {
    const provider = await freshWebCryptoProvider();
    const sealed = await ContentManifest.from(validManifest()).seal(provider);
    const moved = SealedContentManifest.from({ ...sealed.serialize(), version: 4 });
    let thrown;
    try {
      await moved.open(provider);
    } catch (error) {
      thrown = error;
    }
    assert.exists(thrown, 'the sealed slots are bound to the cleartext beside them');
  });
});

describe('the content manifest size bound', () => {
  // The bound sits above the largest manifest its other limits allow, so it
  // refuses only what they do not already.
  it('admits the largest manifest the slot limits allow', () => {
    /** @type {Record<string, {hash: string}>} */
    const slots = {};
    for (let i = 0; i < MAX_MANIFEST_SLOTS; i += 1) slots[`${String(i).padStart(3, '0')}${'x'.repeat(61)}`] = { hash: HASH };
    const manifest = validManifest({ slots });
    expect(JSON.stringify(manifest).length).to.be.below(MAX_CONTENT_MANIFEST_BYTES);
    expect(errorsOf(manifest)).to.deep.equal([]);
  });

  it('refuses a manifest above it, naming the manifest', () => {
    const manifest = validManifest({ ownerSignature: 'x'.repeat(MAX_CONTENT_MANIFEST_BYTES) });
    const [error] = errorsOf(manifest);
    expect(error?.code).to.equal(CODES.DOCUMENT_TOO_LARGE);
    expect(error?.meta?.['subject']).to.equal('content manifest');
  });
});
