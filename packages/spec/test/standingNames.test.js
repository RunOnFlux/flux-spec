import { expect } from 'chai';
import { FluxAppSpecV9 } from '../src/spec/FluxAppSpecV9.js';
import { standingNames, standingNamesRefusal } from '../src/standingNames.js';
import { CODES } from '../src/errorCodes.js';
import { ValidationPurpose } from '../src/ValidationPurpose.js';
import { Chain } from '../src/Chain.js';

const alice = '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm';
const bob = '196GJWyLxzAw3MirTT7Bqs2iGpUQio29GH';
const MANIFEST = `sha256:${'c'.repeat(64)}`;
const OTHER = `sha256:${'e'.repeat(64)}`;
const MASTER = `sha256:${'d'.repeat(64)}`;
const FOUNDER = `sha256:${'f'.repeat(64)}`;
const SLOT_MOUNTS = {
  '/etc/app.conf': {
    source: 'app.conf', destination: '/etc/app.conf', type: 'file', contentSlot: 'app-config', onUpdate: { action: 'signal', signal: 'SIGHUP' },
  },
  '/etc/keys.pem': {
    source: 'keys.pem', destination: '/etc/keys.pem', type: 'file', contentSlot: 'keys', onUpdate: { action: 'signal', signal: 'SIGHUP' },
  },
};

/** @param {Partial<import('../src/v9Types.js').V9Submission> & {slots?: boolean}} [options] */
function document({ owner = alice, slots = true, ...overrides } = {}) {
  return {
    version: 9,
    name: 'my-app',
    description: 'Test app',
    owner,
    instances: 3,
    ttl: 2592000,
    contacts: { email: ['admin@example.com'] },
    components: {
      web: {
        name: 'web',
        description: 'Web server',
        image: 'nginx:latest',
        cpu: 0.5,
        memory: 300,
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 1,
          mounts: slots ? SLOT_MOUNTS : { '/data': { source: 'data', destination: '/data' } },
        },
        ports: { http: { containerPort: 80, hostPort: 31000 } },
      },
    },
    ...overrides,
  };
}
/** @param {Parameters<typeof document>[0]} [options] */
const spec = (options) => FluxAppSpecV9.fromSubmission(document(options), { chain: Chain.MAIN, purpose: ValidationPurpose.INSPECTION });

// alice took the app at height 500, its original ownership
const LISTED = { owner: alice, from: 500, original: true };
const signedByAlice = { specOwnerSigned: true, ownedFrom: 500 };
const manifest = (overrides = {}) => ({
  hash: MANIFEST, slots: ['app-config', 'keys'], ...signedByAlice, ...overrides,
});
/**
 * @param {string} hash
 * @param {Record<string, unknown>} [overrides]
 */
const record = (hash, overrides = {}) => ({ hash, ...signedByAlice, ...overrides });

/** @param {{meta: Record<string, unknown>} | null} refusal */
const reasonOf = (refusal) => refusal?.meta?.['reason'] ?? null;

describe('standingNamesRefusal', () => {
  describe('content: the manifest an update stands on', () => {
    it('an update whose owner signed the manifest in this ownership names nothing', () => {
      expect(standingNamesRefusal(spec(), { listed: LISTED, manifest: manifest(), records: {} })).to.equal(null);
    });

    it('naming a manifest the owner signed is refused: the block names exactly what needs naming', () => {
      const refusal = standingNamesRefusal(spec({ content: { manifest: MANIFEST } }), { listed: LISTED, manifest: manifest(), records: {} });
      expect(refusal?.code).to.equal(CODES.INVALID_VALUE);
      expect(reasonOf(refusal)).to.equal('content-unneeded');
    });

    it('a registration\'s first manifest, signed at ownership height 0, counts as the original owner\'s', () => {
      expect(standingNamesRefusal(spec(), { listed: LISTED, manifest: manifest({ ownedFrom: 0 }), records: {} })).to.equal(null);
    });

    it('a manifest the owner signed in an earlier ownership must be named', () => {
      const listed = { owner: alice, from: 900, original: false };
      const earlier = manifest({ ownedFrom: 500 });
      expect(reasonOf(standingNamesRefusal(spec(), { listed, manifest: earlier, records: {} }))).to.equal('content-unnamed');
      expect(standingNamesRefusal(spec({ content: { manifest: MANIFEST } }), { listed, manifest: earlier, records: {} })).to.equal(null);
    });

    it('a manifest whose signature does not verify against the owner the spec names must be named', () => {
      const unsigned = manifest({ specOwnerSigned: false });
      expect(reasonOf(standingNamesRefusal(spec(), { listed: LISTED, manifest: unsigned, records: {} }))).to.equal('content-unnamed');
    });

    it('a sale names the manifest it stands on, whoever signed it: the buyer\'s ownership has not begun', () => {
      const sale = { listed: LISTED, manifest: manifest(), records: {} };
      const refusal = standingNamesRefusal(spec({ owner: bob }), sale);
      expect(reasonOf(refusal)).to.equal('content-unnamed');
      expect(refusal?.meta['expected']).to.equal(MANIFEST);
      expect(standingNamesRefusal(spec({ owner: bob, content: { manifest: MANIFEST } }), sale)).to.equal(null);
      const buyerSigned = { ...sale, manifest: manifest({ specOwnerSigned: true }) };
      expect(reasonOf(standingNamesRefusal(spec({ owner: bob }), buyerSigned))).to.equal('content-unnamed');
    });

    it('naming another manifest than the one the update stands on is refused', () => {
      const refusal = standingNamesRefusal(spec({ owner: bob, content: { manifest: OTHER } }), { listed: LISTED, manifest: manifest(), records: {} });
      expect(reasonOf(refusal)).to.equal('content-wrong');
      expect(refusal?.meta).to.include({ expected: MANIFEST, named: OTHER });
    });

    it('an app declaring slots with no manifest to stand on is refused', () => {
      expect(reasonOf(standingNamesRefusal(spec(), { listed: LISTED, manifest: null, records: {} }))).to.equal('manifest-missing');
    });

    it('a manifest one slot short of the spec\'s declared slots is refused, naming the slot', () => {
      const short = manifest({ slots: ['app-config'] });
      const refusal = standingNamesRefusal(spec(), { listed: LISTED, manifest: short, records: {} });
      expect(reasonOf(refusal)).to.equal('manifest-uncovered');
      expect(refusal?.meta['slots']).to.deep.equal(['keys']);
    });

    it('an app declaring no slots stands on no manifest', () => {
      expect(standingNamesRefusal(spec({ slots: false }), { listed: LISTED, manifest: null, records: {} })).to.equal(null);
    });
  });

  describe('grants: the standing generation records', () => {
    const noContent = { slots: false };

    it('a record the owner signed in this ownership is not named; naming it is refused', () => {
      const standing = { listed: LISTED, manifest: null, records: { master: record(MASTER) } };
      expect(standingNamesRefusal(spec(noContent), standing)).to.equal(null);
      const refusal = standingNamesRefusal(spec({ ...noContent, grants: { master: MASTER } }), standing);
      expect(reasonOf(refusal)).to.equal('grant-unneeded');
      expect(refusal?.meta['role']).to.equal('master');
    });

    it('a sale names each standing record by its role', () => {
      const standing = { listed: LISTED, manifest: null, records: { master: record(MASTER), founder: record(FOUNDER) } };
      const unnamed = standingNamesRefusal(spec({ ...noContent, owner: bob }), standing);
      expect(reasonOf(unnamed)).to.equal('grant-unnamed');
      expect(unnamed?.meta).to.include({ role: 'master', expected: MASTER });
      const founderUnnamed = standingNamesRefusal(spec({ ...noContent, owner: bob, grants: { master: MASTER } }), standing);
      expect(reasonOf(founderUnnamed)).to.equal('grant-unnamed');
      expect(founderUnnamed?.meta).to.include({ role: 'founder', expected: FOUNDER });
      expect(standingNamesRefusal(spec({ ...noContent, owner: bob, grants: { master: MASTER, founder: FOUNDER } }), standing)).to.equal(null);
    });

    it('naming another record than the one that stands is refused', () => {
      const standing = { listed: LISTED, manifest: null, records: { master: record(MASTER) } };
      const refusal = standingNamesRefusal(spec({ ...noContent, owner: bob, grants: { master: OTHER } }), standing);
      expect(reasonOf(refusal)).to.equal('grant-wrong');
      expect(refusal?.meta).to.include({ role: 'master', expected: MASTER, named: OTHER });
    });

    it('naming a role with no standing record is refused', () => {
      const refusal = standingNamesRefusal(spec({ ...noContent, owner: bob, grants: { founder: FOUNDER } }), { listed: LISTED, manifest: null, records: {} });
      expect(reasonOf(refusal)).to.equal('grant-unneeded');
      expect(refusal?.meta['role']).to.equal('founder');
    });

    it('a record signed in an earlier ownership of the same owner must be named', () => {
      const listed = { owner: alice, from: 900, original: false };
      const standing = { listed, manifest: null, records: { master: record(MASTER, { ownedFrom: 500 }) } };
      expect(reasonOf(standingNamesRefusal(spec(noContent), standing))).to.equal('grant-unnamed');
    });

    it('a v1-v8 update names no record: its sale resets the app\'s records', () => {
      const v8 = { version: 8, owner: bob };
      expect(standingNamesRefusal(v8, { listed: LISTED, manifest: null, records: { master: record(MASTER) } })).to.equal(null);
    });
  });

  it('judges content before grants, and names the first rule broken', () => {
    const standing = { listed: LISTED, manifest: manifest(), records: { master: record(MASTER) } };
    expect(reasonOf(standingNamesRefusal(spec({ owner: bob }), standing))).to.equal('content-unnamed');
  });
});

describe('standingNames', () => {
  it('what a sale must name: the manifest and every standing record', () => {
    const standing = { listed: LISTED, manifest: manifest(), records: { master: record(MASTER), founder: record(FOUNDER) } };
    expect(standingNames(spec({ owner: bob }), standing)).to.deep.equal({
      content: { manifest: MANIFEST },
      grants: { master: MASTER, founder: FOUNDER },
    });
  });

  it('what an update by the owner who signed everything must name: nothing', () => {
    const standing = { listed: LISTED, manifest: manifest(), records: { master: record(MASTER) } };
    expect(standingNames(spec(), standing)).to.deep.equal({ content: null, grants: null });
  });

  it('an app declaring no slots names no manifest, even one that stands', () => {
    const standing = { listed: LISTED, manifest: manifest(), records: {} };
    expect(standingNames(spec({ owner: bob, slots: false }), standing)).to.deep.equal({ content: null, grants: null });
  });

  it('only the records that need naming are listed', () => {
    const listed = { owner: alice, from: 900, original: false };
    const standing = { listed, manifest: null, records: { master: record(MASTER, { ownedFrom: 500 }), founder: record(FOUNDER, { ownedFrom: 900 }) } };
    expect(standingNames(spec({ slots: false }), standing)).to.deep.equal({ content: null, grants: { master: MASTER } });
  });
});
