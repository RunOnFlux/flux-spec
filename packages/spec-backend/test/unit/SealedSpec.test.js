import assert from 'node:assert';
import { expect } from 'chai';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import {
  CODES, FluxAppSpecV9, ValidationError, SpecConstraintsV9, Placement, canonicalJson, PricingModel,
  Chain,
} from '@runonflux/flux-spec';
import { SealedSpecBase, SealedSpecV9, VIEW_MECHANISM, termEndTime } from '@runonflux/flux-spec';
import { SealedSpecV8 } from '../../src/domain/SealedSpecV8.js';
import { FluxAppSpecV8 } from '../../src/spec/FluxAppSpecV8.js';
import { METADATA_KEYS, PAYLOAD_KEYS, AAD_DIGEST_KEY } from '@runonflux/flux-spec/internal';
import { expiresAtHeightFor, subscriptionSeconds } from '@runonflux/flux-spec';
import { RegisteredSpec, REGISTERED_FIELDS } from '../../src/domain/RegisteredSpec.js';
import { deserializeSpec } from '../../src/domain/deserializeSpec.js';
import { sealForStorage } from '../../src/domain/sealForStorage.js';
import { CryptoProvider, OpenedSpec, ValidationPurpose } from '@runonflux/flux-spec';
import { InsecureTestCryptoProvider } from '@runonflux/flux-spec-crypto/testing';
import { firstOf, isRecord, present } from './helpers/spec-test-helpers.js';

/**
 * @typedef {import('@runonflux/flux-spec').EncryptedPayload} EncryptedPayload
 * @typedef {import('@runonflux/flux-spec').StoredResourceTotals} StoredResourceTotals
 * @typedef {import('@runonflux/flux-spec').FeatureSummary} FeatureSummary
 * @typedef {import('@runonflux/flux-spec').SealedV9Metadata} SealedV9Metadata
 */

// Mock crypto provider — extends CryptoProvider, simple base64 encoding
// Binds the AAD, as AES-GCM does. A mock that accepted any AAD would make
// every binding test vacuous: tampering with an authenticated cleartext field
// would decrypt cleanly here and fail only in production.
class MockCryptoProvider extends CryptoProvider {
  // What each ciphertext this provider produced was sealed under. A side table
  // rather than an extra field on the envelope: the envelope is a wire shape that
  // the deserialize door checks, and a mock emitting a field or a cipher name the
  // door refuses would be exercising a document production can never see.
  /** @type {Map<string, ?string>} */
  #sealedUnder = new Map();

  // v8 seals with no AAD at all — its shape predates the binding — so an
  // absent AAD is a real case, not a test artefact.
  /** @param {Uint8Array|null|undefined} aad */
  static #tag(aad) {
    return aad === undefined || aad === null ? null : Buffer.from(aad).toString('base64');
  }

  /**
   * @override
   * @param {Uint8Array<ArrayBuffer>} plaintext
   * @param {Uint8Array} [aad]
   * @returns {Promise<EncryptedPayload>}
   */
  async encrypt(plaintext, aad) {
    const ciphertext = Buffer.from(plaintext).toString('base64');
    this.#sealedUnder.set(ciphertext, MockCryptoProvider.#tag(aad));
    return {
      algorithm: 'AES-256-GCM',
      ciphertext,
      nonce: 'mock-nonce',
      tag: 'mock-tag',
    };
  }

  /**
   * @override
   * @param {EncryptedPayload} encrypted
   * @param {Uint8Array} [aad]
   * @returns {Promise<Uint8Array>}
   */
  async decrypt(encrypted, aad) {
    // A container built by hand in a test was never sealed here; only enforce the
    // binding for ciphertext this provider actually produced.
    if (this.#sealedUnder.has(encrypted.ciphertext)
      && MockCryptoProvider.#tag(aad) !== this.#sealedUnder.get(encrypted.ciphertext)) {
      throw new Error('AEAD tag mismatch: authenticated data was modified');
    }
    return Buffer.from(encrypted.ciphertext, 'base64');
  }
}
const mockCryptoProvider = new MockCryptoProvider();

// ── V8 helpers ──────────────────────────────────────────────────────────

/**
 * The JSON a v8 container seals: a test may rewrite any field before sealing it.
 * @returns {{compose: Array<Record<string, unknown>>, contacts: unknown}}
 */
function makeV8DecryptedPayload() {
  return {
    compose: [{
      name: 'web', description: 'web', repotag: 'nginx:latest',
      ports: [31000], domains: [''], environmentParameters: [],
      commands: [], containerPorts: [80], containerData: '/data',
      cpu: 0.5, ram: 500, hdd: 5, repoauth: '',
    }],
    contacts: ['admin@example.com'],
  };
}

function makeSealedSpecV8(chain = Chain.MAIN) {
  const payload = makeV8DecryptedPayload();
  return new SealedSpecV8({ chain, metadata: {
      version: 8,
      name: 'encrypted-test',
      description: 'An encrypted app',
      owner: '1abc123def456ghi789jkl012mno345p',
      instances: 3,
      geolocation: [],
      staticip: false,
      expire: 88000,
      nodes: [],
    },
    encrypted: {
      algorithm: 'AES-256-GCM',
      ciphertext: Buffer.from(JSON.stringify(payload)).toString('base64'),
    },
  });
}

// ── V9 helpers ──────────────────────────────────────────────────────────

const VALID_OWNER = '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm';

function makeV9DecryptedPayload() {
  return {
    components: {
      web: {
        name: 'web', description: null, image: 'nginx:latest', imageAuth: null,
        cpu: 0.5, memory: 500, swapGb: 0,
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 5,
          mounts: { '/data': { source: 'data', destination: '/data', type: 'directory' } },
          crossComponentMounts: {},
          sync: null,
        },
        ports: {}, loadBalancing: null, env: {}, cmd: [], entrypoint: [],
        init: true, autoUpdate: true, shutdown: null, livenessProbe: null, dependsOn: null,
      },
    },
    contacts: { email: ['admin@example.com'], storageRef: null },
    marketplace: null,
  };
}

const V9_METADATA = Object.freeze({
  version: 9,
  name: 'encrypted-v9-test',
  description: 'An encrypted v9 app',
  owner: VALID_OWNER,
  instances: 3,
  ttl: 2592000,
  placement: { staticIp: false, dataCenter: false, geoAllow: null, geoDeny: null },
});

const V9_RESOURCES = Object.freeze({
  cpu: 0.5, memoryMb: 500, storageGb: 5, rootFsGb: 2, swapGb: 0, componentCount: 1,
});

// The payload binds no port and uses no feature.
const V9_FEATURES = Object.freeze({
  stdPortCount: 0, premPortCount: 0, customDomainCount: 0, managedCertCount: 0, flags: [],
});

/**
 * The AAD a container's cleartext half produces, written out rather than
 * imported: a fixture that asked the module under test what to seal would agree
 * with it however wrong it was.
 */
const aadFor = (/** @type {object} */ metadata, /** @type {?object|undefined} */ resources, /** @type {?object|undefined} */ features) => Buffer.from(
  canonicalJson({
    algorithm: 'AES-256-GCM', metadata, resources: resources ?? null, features: features ?? null,
  }),
  'utf8',
);

/**
 * A container sealed the way a real one is — payload plus its binding to the
 * cleartext half it was sealed beside.
 *
 * `resources` is a parameter because a summary that disagrees with the sealed
 * components is a real document: the owner seals it themselves, so the binding
 * holds and only re-deriving the totals catches it. That is a different failure
 * from a relayer editing the summary afterwards, which the binding catches, and
 * the two are only distinguishable because the fixture can produce both.
 */
/**
 * @param {?StoredResourceTotals} [resources]
 * @param {?FeatureSummary} [features]
 */
function makeSealedSpecV9(resources = V9_RESOURCES, features = V9_FEATURES) {
  const payload = {
    ...makeV9DecryptedPayload(),
    [AAD_DIGEST_KEY]: bytesToHex(sha256(aadFor(V9_METADATA, resources, features))),
  };
  return new SealedSpecV9({
    chain: Chain.MAIN,
    metadata: V9_METADATA,
    encrypted: {
      algorithm: 'AES-256-GCM',
      ciphertext: Buffer.from(JSON.stringify(payload)).toString('base64'),
      nonce: 'test-nonce',
      tag: 'test-tag',
    },
    resources,
    features,
  });
}

// ── Tests ───────────────────────────────────────────────────────────────

describe('termEndTime from cleartext metadata', () => {
  // A node that cannot open a sealed spec still judges when its term ended: the
  // name hold reads it from the app that last held the name.
  it('ends a sealed v1-v8 term at its end height: that block\'s time once mined, a projection from the tip before', () => {
    const sealed = makeSealedSpecV8();
    const height = 2_000_000;
    const endHeight = expiresAtHeightFor({ height, expire: 88000, chain: Chain.MAIN });
    /** @type {number[]} */
    const asked = [];
    const ended = termEndTime(sealed.expiresAt({ registeredAt: null, height }), {
      tipBlockTime: 1_800_000_000, currentHeight: endHeight + 5, blockTimeAt: (h) => { asked.push(h); return 1_750_000_000; },
    }, Chain.MAIN);
    expect(ended).to.equal(1_750_000_000);
    expect(asked).to.deep.equal([endHeight]);
    const running = termEndTime(sealed.expiresAt({ registeredAt: null, height }), { tipBlockTime: 1_800_000_000, currentHeight: endHeight - 10 }, Chain.MAIN);
    expect(running).to.equal(1_800_000_000 + Chain.MAIN.secondsBetween(endHeight - 10, endHeight));
    expect(() => termEndTime(sealed.expiresAt({ registeredAt: null, height }), { tipBlockTime: 1, currentHeight: endHeight }, Chain.MAIN)).to.throw(/blockTimeAt/);
  });

  it('ends a sealed v9 term ttl seconds after registeredAt, whatever the chain says', () => {
    const sealed = makeSealedSpecV9();
    expect(termEndTime(sealed.expiresAt({ registeredAt: 1_700_000_000, height: 1 }), { tipBlockTime: 1, currentHeight: 1 }, Chain.MAIN)).to.equal(1_700_000_000 + sealed.ttl);
    expect(() => sealed.expiresAt({ registeredAt: null, height: 1 })).to.throw(/registeredAt/);
  });
});

describe('SealedSpecBase', () => {
  it('is abstract — cannot be constructed directly', () => {
    // @ts-expect-error a caller in plain JavaScript can construct the abstract base with any metadata
    expect(() => new SealedSpecBase({ name: 'test' })).to.throw('abstract');
  });
});

describe('SealedSpecV8', () => {
  describe('constructor', () => {
    it('stores metadata and encrypted payload', () => {
      const enc = makeSealedSpecV8();
      expect(enc.name).to.equal('encrypted-test');
      expect(enc.version).to.equal(8);
      expect(enc.owner).to.equal('1abc123def456ghi789jkl012mno345p');
      expect(enc.instances).to.equal(3);
    });

    it('has no hash or height', () => {
      const enc = makeSealedSpecV8();
      expect(Reflect.get(enc, 'hash')).to.be.undefined;
      expect(Reflect.get(enc, 'height')).to.be.undefined;
    });

    it('isEncrypted is always true', () => {
      expect(makeSealedSpecV8().isEncrypted).to.be.true;
    });

    it('is an instance of SealedSpecBase', () => {
      expect(makeSealedSpecV8()).to.be.an.instanceOf(SealedSpecBase);
    });

    it('metadata stores raw v8 fields, not v9 placement shape', () => {
      const enc = makeSealedSpecV8();
      expect(enc.metadata.staticip).to.equal(false);
      expect(enc.metadata.geolocation).to.deep.equal([]);
      expect(Reflect.get(enc.metadata, 'placement')).to.be.undefined;
    });

    it('encrypted payload is structured object', () => {
      const enc = makeSealedSpecV8();
      expect(enc.encrypted.algorithm).to.equal('AES-256-GCM');
    });
  });

  // The submission path guards the three things that make an encrypted v8
  // doc encrypted: the blob is there, and neither of the two fields whose
  // contents moved into it still carries anything in the clear.
  describe('fromSubmission', () => {
    const submission = (over = {}) => ({
      version: 8,
      name: 'encrypted-test',
      description: 'An encrypted app',
      owner: VALID_OWNER,
      compose: [],
      instances: 3,
      contacts: [],
      geolocation: [],
      expire: 88000,
      nodes: [],
      staticip: false,
      enterprise: Buffer.from('sealed').toString('base64'),
      ...over,
    });

    /**
     * @param {Record<string, unknown>} over
     * @param {Array<string|number>} path
     * @param {string} code
     */
    const expectRejection = (over, path, code) => {
      let error;
      try { SealedSpecV8.fromSubmission(submission(over), { chain: Chain.MAIN }); } catch (e) { error = e; }
      expect(error, 'fromSubmission should have refused the blob').to.exist;
      assert(error instanceof Error);
      expect(error, error.message).to.be.an.instanceOf(ValidationError);
      assert(ValidationError.isValidationError(error));
      expect(error.errors).to.have.lengthOf(1);
      expect(firstOf(error.errors).path).to.deep.equal(path);
      expect(firstOf(error.errors).code).to.equal(code);
      return error;
    };

    it('accepts a well-formed encrypted submission', () => {
      const enc = SealedSpecV8.fromSubmission(submission(), { chain: Chain.MAIN });
      expect(enc).to.be.an.instanceOf(SealedSpecV8);
      expect(enc.encrypted.ciphertext).to.equal(Buffer.from('sealed').toString('base64'));
    });

    it('refuses a cleartext list holding an entry that is not a string, as the cleartext door does', () => {
      expectRejection({ geolocation: [5] }, ['geolocation', 0], CODES.WRONG_TYPE);
      expectRejection({ nodes: [7] }, ['nodes', 0], CODES.WRONG_TYPE);
      expectRejection({ contacts: [{}] }, ['contacts', 0], CODES.WRONG_TYPE);
    });

    it('refuses an owner no signature can ever be made for', () => {
      // The owner is the key to the app. Registration hides an unsignable one,
      // because there it doubles as the verification key and simply fails to
      // verify; an update checks the owner on record and never the incoming
      // one, so it writes this field without ever using it and the app becomes
      // unmanageable by anyone — no update, no renewal, no transfer back.
      expectRejection(
        { owner: 't1gjUUxBpBeVC1sWwAFrtSsVCbSaFdZx8UY' }, ['owner'],
        CODES.UNSIGNABLE_IDENTITY,
      );
      // Shape alone does not settle it: this is a Flux ID in every respect but
      // its base58 checksum, which only decoding reads.
      expectRejection(
        { owner: `${VALID_OWNER.slice(0, -1)}2` }, ['owner'], CODES.UNSIGNABLE_IDENTITY,
      );
    });

    it('leaves the read door able to parse the app that already reached one', () => {
      // Submission-only, and it has to be: that message is on chain, and a node
      // refusing to parse it on resync forks off the network.
      const stranded = {
        version: 8,
        name: 'encrypted-test',
        description: 'An encrypted app',
        owner: 't1gjUUxBpBeVC1sWwAFrtSsVCbSaFdZx8UY',
        compose: [],
        instances: 3,
        contacts: [],
        geolocation: [],
        expire: 88000,
        nodes: [],
        staticip: false,
        enterprise: Buffer.from('sealed').toString('base64'),
      };
      expect(SealedSpecV8.deserialize(stranded, { chain: Chain.MAIN }).owner)
        .to.equal('t1gjUUxBpBeVC1sWwAFrtSsVCbSaFdZx8UY');
    });

    it('refuses a missing enterprise blob', () => {
      expectRejection({ enterprise: undefined }, ['enterprise'], CODES.ENTERPRISE_BLOB_REQUIRED);
    });

    it('refuses an empty-string enterprise blob — the cleartext sentinel', () => {
      expectRejection({ enterprise: '' }, ['enterprise'], CODES.ENTERPRISE_BLOB_REQUIRED);
    });

    // Compose and contacts are sentinels here: their real contents are inside
    // the ciphertext, so anything left in the clear is a leak, not a spec.
    it('refuses a compose array carrying components in the clear', () => {
      expectRejection(
        { compose: [{ name: 'web' }] }, ['compose'], CODES.ENCRYPTED_SENTINEL_NOT_EMPTY,
      );
    });

    it('refuses contacts carrying an address in the clear', () => {
      expectRejection(
        { contacts: ['admin@example.com'] }, ['contacts'], CODES.ENCRYPTED_SENTINEL_NOT_EMPTY,
      );
    });
  });

  describe('both doors ask the same questions', () => {
    // Both doors hold a wire document to one battery of checks. Split one per
    // door, a 20 MB submission is accepted and then refused by every node
    // reading it back, and `expire: "never"` reaches a container where the
    // expiry arithmetic yields NaN and the app never expires at any height.
    //
    // Every case runs against BOTH doors and asserts they agree: a case proved
    // against one door cannot see the two disagreeing.
    const wire = (over = {}) => ({
      version: 8,
      name: 'encrypted-test',
      description: 'An encrypted app',
      owner: VALID_OWNER,
      compose: [],
      instances: 3,
      contacts: [],
      geolocation: [],
      expire: 88000,
      nodes: [],
      staticip: false,
      enterprise: Buffer.from('sealed').toString('base64'),
      ...over,
    });

    /** @type {Array<'fromSubmission'|'deserialize'>} */
    const DOORS = ['fromSubmission', 'deserialize'];

    /**
     * @param {'fromSubmission'|'deserialize'} door
     * @param {unknown} doc
     */
    const refusalFrom = (door, doc) => {
      // @ts-expect-error a caller in plain JavaScript can hand a door any value
      try { SealedSpecV8[door](doc, { chain: Chain.MAIN }); return null; } catch (e) { return e; }
    };

    /**
     * Every door refuses `doc`, as a ValidationError carrying `code`.
     * @param {unknown} doc
     * @param {string} code
     */
    const bothDoorsRefuse = (doc, code) => {
      for (const door of DOORS) {
        const error = refusalFrom(door, doc);
        expect(error, `${door} accepted it`).to.be.an.instanceOf(ValidationError);
        assert(ValidationError.isValidationError(error));
        expect(firstOf(error.errors).code, `${door} refused for the wrong reason`).to.equal(code);
      }
    };

    it('accepts a well-formed document at both doors', () => {
      // The control: without it every assertion below is satisfied by a pair
      // of doors that refuse everything.
      for (const door of DOORS) {
        expect(SealedSpecV8[door](wire(), { chain: Chain.MAIN }), door).to.be.an.instanceOf(SealedSpecV8);
      }
    });

    it('refuses an expire that is not a number, which would make the app immortal', () => {
      bothDoorsRefuse(wire({ expire: 'never' }), CODES.WRONG_TYPE);
    });

    it('refuses a non-integer instances count', () => {
      bothDoorsRefuse(wire({ instances: 'lots' }), CODES.WRONG_TYPE);
      bothDoorsRefuse(wire({ instances: 2.5 }), CODES.WRONG_TYPE);
    });

    it('refuses a nodes list that is not a list, and a non-boolean staticip', () => {
      bothDoorsRefuse(wire({ nodes: 'n' }), CODES.WRONG_TYPE);
      bothDoorsRefuse(wire({ staticip: 'yes' }), CODES.WRONG_TYPE);
    });

    it('refuses a missing name, owner or wrong version', () => {
      bothDoorsRefuse(wire({ name: '' }), CODES.INVALID_VALUE);
      bothDoorsRefuse(wire({ owner: undefined }), CODES.MISSING_FIELD);
      bothDoorsRefuse(wire({ version: 7 }), CODES.VERSION_MISMATCH);
    });

    it('refuses a document over the byte cap at BOTH doors, not just the read one', () => {
      // Bounded at one door only, this document is accepted at submission and
      // refused by every node reading it back — signed and paid for, never
      // honoured.
      const over = wire({ enterprise: 'A'.repeat(SealedSpecV8.maxWireBytes + 1) });
      bothDoorsRefuse(over, CODES.DOCUMENT_TOO_LARGE);
    });

    it('answers a non-document with a ValidationError rather than a TypeError', () => {
      // The door's contract is that a bad input comes back as a
      // ValidationError. `Object.keys(null)` raises a TypeError, which
      // isValidationError() answers no to, so the submitter reads it as the
      // library faulting rather than their document being invalid.
      for (const notADocument of [null, undefined, 'x', 42, []]) {
        bothDoorsRefuse(notADocument, CODES.WRONG_TYPE);
      }
    });

    it('still lets the read door take the state metadata a stored row carries', () => {
      // The one difference between the doors, and it concerns fields this class
      // does not own: a RegisteredSpec co-stores them, so the read door drops
      // them and the submission door refuses them as unknown.
      const row = wire({
        hash: 'abc', height: 123, _id: 'x', registeredAt: 99,
      });
      expect(SealedSpecV8.deserialize(row, { chain: Chain.MAIN })).to.be.an.instanceOf(SealedSpecV8);
      const refusal = refusalFrom('fromSubmission', row);
      assert(ValidationError.isValidationError(refusal));
      expect(firstOf(refusal.errors).code).to.equal(CODES.UNKNOWN_FIELD);
    });

    it('holds an immortal container to the expiry it would have had', () => {
      // What the refusal is worth, as behaviour rather than rejection:
      // `height + "never"` is not a number and `currentHeight >= NaN` is false
      // at every height, so nothing expires this app. The control is the same
      // container with a real expire, which does.
      const alive = SealedSpecV8.deserialize(wire({ expire: 5000 }), { chain: Chain.MAIN });
      const state = { height: 100, registeredAt: 0 };
      expect(alive.isExpired(state, { currentHeight: 1000100, tipBlockTime: 9e9 })).to.equal(true);
      expect(alive.isExpired(state, { currentHeight: 200, tipBlockTime: 9e9 })).to.equal(false);
      // And the shape cannot be built.
      expect(() => SealedSpecV8.deserialize(wire({ expire: 'never' }), { chain: Chain.MAIN }))
        .to.throw(ValidationError);
    });
  });

  describe('placement', () => {
    it('derives Placement from raw v8 fields', () => {
      const p = makeSealedSpecV8().placement;
      expect(p.staticIp).to.equal(false);
      expect(p.dataCenter).to.equal(false);
    });

    it('converts the geolocation DSL to geoAllow/geoDeny', () => {
      const payload = makeV8DecryptedPayload();
      const enc = new SealedSpecV8({ chain: Chain.MAIN, metadata: {
          version: 8,
          name: 'geo-test',
          description: 'An encrypted app with geolocation',
          owner: '1abc123def456ghi789jkl012mno345p',
          instances: 3,
          geolocation: ['acAF', 'a!cEU_GB'],
          staticip: false,
          expire: 88000,
          nodes: [],
        },
        encrypted: {
          algorithm: 'AES-256-GCM',
          ciphertext: Buffer.from(JSON.stringify(payload)).toString('base64'),
        },
      });
      const p = enc.placement;
      expect(p.geoAllow).to.deep.equal([{ continent: 'AF' }]);
      expect(p.geoDeny).to.deep.equal([{ continent: 'EU', country: 'GB' }]);
      expect(p.matches({ hasStaticIp: true, isDataCenter: true, location: { continent: 'AF', country: 'ZA' } })).to.equal(true);
      expect(p.matches({ hasStaticIp: true, isDataCenter: true, location: { continent: 'EU', country: 'GB' } })).to.equal(false);
      expect(p.matches({ hasStaticIp: true, isDataCenter: true, location: { continent: 'NA', country: 'US' } })).to.equal(false);
    });

    // The pin list is the whole point of `nodes`: it converts to typed identity
    // ARRAYS, which Placement's predicates read.
    it('a legacy nodes list is a real pin list, not an empty one', () => {
      const payload = makeV8DecryptedPayload();
      const enc = new SealedSpecV8({ chain: Chain.MAIN, metadata: {
          version: 8,
          name: 'pinned',
          description: 'a legacy app pinned to two nodes',
          owner: '1abc123def456ghi789jkl012mno345p',
          instances: 3,
          geolocation: [],
          staticip: false,
          expire: 88000,
          nodes: ['192.168.1.1:16127', `${'a'.repeat(64)}:0`, 'some-operator-pubkey'],
        },
        encrypted: {
          algorithm: 'AES-256-GCM',
          ciphertext: Buffer.from(JSON.stringify(payload)).toString('base64'),
        },
      });
      const p = enc.placement;

      expect(p.targetIps, 'the placement shape is a flat array').to.deep.equal(['192.168.1.1:16127']);
      expect(p.targetOutpoints).to.deep.equal([`${'a'.repeat(64)}:0`]);
      expect(p.targetOperators).to.deep.equal(['some-operator-pubkey']);

      expect(p.hasTargets(), 'a pinned app has targets').to.equal(true);
      expect(p.isPinnedTo({ ip: '192.168.1.1:16127' }), 'the node it names').to.equal(true);
      expect(p.matchesTarget({ ip: '5.5.5.5' }), 'a node it does not name').to.equal(false);
      // Legacy targeting is loose candidacy — v9's named-replica pinning has no
      // v8 equivalent — and a Placement holding identities but no mode is the
      // same half-built object by another route.
      expect(p.mode()).to.equal('candidate');
    });

    // OUTPOINT_RE is lowercase-only, so an uppercase txid is folded before
    // classification and stays an outpoint.
    it('classifies an uppercase outpoint as an outpoint, folded', () => {
      const payload = makeV8DecryptedPayload();
      const enc = new SealedSpecV8({ chain: Chain.MAIN, metadata: {
          version: 8,
          name: 'shouty',
          description: 'a legacy app pinned with an uppercase txid',
          owner: '1abc123def456ghi789jkl012mno345p',
          instances: 3,
          geolocation: [],
          staticip: false,
          expire: 88000,
          nodes: [`${'A'.repeat(64)}:0`],
        },
        encrypted: {
          algorithm: 'AES-256-GCM',
          ciphertext: Buffer.from(JSON.stringify(payload)).toString('base64'),
        },
      });
      const p = enc.placement;
      expect(p.targetOutpoints).to.deep.equal([`${'a'.repeat(64)}:0`]);
      expect(p.targetOperators, 'not a pubkey').to.deep.equal([]);
      expect(p.isPinnedTo({ outpoint: `${'a'.repeat(64)}:0` })).to.equal(true);
    });

    it('no nodes means no targeting, and mode says so', () => {
      const p = makeSealedSpecV8().placement;
      expect(p.targetIps).to.deep.equal([]);
      expect(p.hasTargets()).to.equal(false);
      expect(p.mode()).to.equal('none');
    });

    // Placement refuses a non-array from any producer.
    it('Placement refuses the assignment shape outright', () => {
      expect(() => new Placement({
        ...Placement.DEFAULTS,
        // @ts-expect-error a caller in plain JavaScript can pass the assignment shape
        targetIps: { '192.168.1.1:16127': null },
      })).to.throw(TypeError, /must be an array/);
    });

    it('empty geolocation yields no geo restrictions', () => {
      const p = makeSealedSpecV8().placement;
      expect(p.geoAllow).to.equal(null);
      expect(p.geoDeny).to.equal(null);
      expect(p.hasGeoRestrictions()).to.equal(false);
    });
  });

  describe('decrypt', () => {
    it('decrypts to OpenedSpec holding a real FluxAppSpecV8', async () => {
      const dec = await makeSealedSpecV8().decrypt(mockCryptoProvider);
      expect(dec).to.be.an.instanceOf(OpenedSpec);
      expect(dec.version).to.equal(8);
      expect(present(dec.getComponent('web')).image).to.equal('nginx:latest');
    });


    // Production reads contacts through serviceHelper.ensureObject, a JSON.parse,
    // before it requires an array — so a client that stringified the list still
    // registers. Refusing them here would
    // make this library the only reader on the network that cannot open an app
    // the network runs.
    it('reads a contacts list that was sealed as text', async () => {
      const payload = makeV8DecryptedPayload();
      payload.contacts = JSON.stringify(payload.contacts);
      const enc = new SealedSpecV8({ chain: Chain.MAIN, metadata: {
          version: 8,
          name: 'encrypted-test',
          description: 'An encrypted app',
          owner: '1abc123def456ghi789jkl012mno345p',
          instances: 3,
          geolocation: [],
          staticip: false,
          expire: 88000,
          nodes: [],
        },
        encrypted: {
          algorithm: 'AES-256-GCM',
          ciphertext: Buffer.from(JSON.stringify(payload)).toString('base64'),
        },
      });
      const dec = await enc.decrypt(mockCryptoProvider);
      expect(dec.contacts).to.deep.equal(['admin@example.com']);
    });

    // The same client left every array and number field as text. Production
    // coerces all of them — ensureObject on the five arrays, ensureNumber on
    // cpu/ram/hdd — so the reading has to match, not just the fields that
    // happen to block. Asserted against the same payload written properly:
    // the two must canonicalise identically, whatever shape the getters take.
    it('reads compose fields that were sealed as text', async () => {
      const sealWith = (/** @type {object} */ payload) => new SealedSpecV8({ chain: Chain.MAIN, metadata: {
          version: 8,
          name: 'encrypted-test',
          description: 'An encrypted app',
          owner: '1abc123def456ghi789jkl012mno345p',
          instances: 3,
          geolocation: [],
          staticip: false,
          expire: 88000,
          nodes: [],
        },
        encrypted: {
          algorithm: 'AES-256-GCM',
          ciphertext: Buffer.from(JSON.stringify(payload)).toString('base64'),
        },
      });

      const wellFormed = makeV8DecryptedPayload();
      const asText = makeV8DecryptedPayload();
      const c = firstOf(asText.compose);
      for (const field of ['ports', 'domains', 'environmentParameters', 'commands', 'containerPorts']) {
        c[field] = JSON.stringify(c[field]);
      }
      for (const field of ['cpu', 'ram', 'hdd']) {
        c[field] = String(c[field]);
      }
      asText.contacts = JSON.stringify(asText.contacts);

      const fromText = await sealWith(asText).decrypt(mockCryptoProvider);
      const fromWellFormed = await sealWith(wellFormed).decrypt(mockCryptoProvider);
      expect(fromText.toCanonical()).to.deep.equal(fromWellFormed.toCanonical());
      expect(present(fromText.components['web']).cpu).to.equal(0.5);
    });

    // Coercion, not repair: text that does not spell the declared type is left
    // alone for the validation that follows to refuse.
    it('leaves text that does not spell the declared type to be refused', async () => {
      const payload = makeV8DecryptedPayload();
      firstOf(payload.compose)['cpu'] = 'abc';
      const enc = new SealedSpecV8({ chain: Chain.MAIN, metadata: {
          version: 8,
          name: 'encrypted-test',
          description: 'An encrypted app',
          owner: '1abc123def456ghi789jkl012mno345p',
          instances: 3,
          geolocation: [],
          staticip: false,
          expire: 88000,
          nodes: [],
        },
        encrypted: {
          algorithm: 'AES-256-GCM',
          ciphertext: Buffer.from(JSON.stringify(payload)).toString('base64'),
        },
      });
      let error = null;
      try { await enc.decrypt(mockCryptoProvider); } catch (e) { error = e; }
      expect(error, 'unparseable text must not be repaired into something').to.exist;
      assert(ValidationError.isValidationError(error));
      expect(firstOf(error.errors).code).to.equal(CODES.WRONG_TYPE);
    });

    // The 53 of 58 that spell an empty list.
    it('reads an empty contacts list that was sealed as the text "[]"', async () => {
      const payload = makeV8DecryptedPayload();
      payload.contacts = '[]';
      const enc = new SealedSpecV8({ chain: Chain.MAIN, metadata: {
          version: 8,
          name: 'encrypted-test',
          description: 'An encrypted app',
          owner: '1abc123def456ghi789jkl012mno345p',
          instances: 3,
          geolocation: [],
          staticip: false,
          expire: 88000,
          nodes: [],
        },
        encrypted: {
          algorithm: 'AES-256-GCM',
          ciphertext: Buffer.from(JSON.stringify(payload)).toString('base64'),
        },
      });
      const dec = await enc.decrypt(mockCryptoProvider);
      expect(dec.contacts).to.deep.equal([]);
    });

    // The tolerance is a reader's, not a door's: a submission carrying the same
    // shape is still refused, so nothing new arrives in it.
    it('still refuses a text contacts at the submission door', () => {
      const doc = {
        version: 8,
        name: 'encrypted-test',
        description: 'An encrypted app',
        owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
        compose: makeV8DecryptedPayload().compose,
        instances: 3,
        contacts: '[]',
        geolocation: [],
        expire: 88000,
        nodes: [],
        staticip: false,
      };
      let error = null;
      try { FluxAppSpecV8.fromSubmission(doc, { chain: Chain.MAIN }); } catch (e) { error = e; }
      expect(error, 'a stringified contacts must not be registrable').to.exist;
      assert(ValidationError.isValidationError(error));
      expect(firstOf(error.errors).code).to.equal(CODES.WRONG_TYPE);
      expect(firstOf(error.errors).path).to.deep.equal(['contacts']);
    });
    // Real v8 enterprise apps on-chain carry vestigial v7-era fields inside
    // the encrypted compose (frontend-template leakage). decrypt() must not
    // throw on them; the resulting spec drops them.
    it('tolerates vestigial fields (secrets/tiered/envFluxStorage) in decrypted compose', async () => {
      const payload = makeV8DecryptedPayload();
      payload.compose[0] = {
        ...payload.compose[0], secrets: '', tiered: false, envFluxStorage: 'something',
      };
      const enc = new SealedSpecV8({ chain: Chain.MAIN, metadata: {
          version: 8, name: 'vestigial-test', description: 'd',
          owner: '1abc123def456ghi789jkl012mno345p', instances: 3,
          geolocation: [], staticip: false, expire: 88000, nodes: [],
        },
        encrypted: {
          algorithm: 'AES-256-GCM',
          ciphertext: Buffer.from(JSON.stringify(payload)).toString('base64'),
        },
      });
      const dec = await enc.decrypt(mockCryptoProvider);
      expect(dec.version).to.equal(8);
      // toCanonical, not serialize: a decrypted spec has no wire form. This
      // asserts the same thing — the vestigial keys do not survive into the
      // spec's own representation.
      const { compose } = dec.toCanonical();
      assert(Array.isArray(compose));
      expect(compose[0]).to.not.have.property('secrets');
      expect(compose[0]).to.not.have.property('tiered');
      expect(compose[0]).to.not.have.property('envFluxStorage');
    });
  });

  describe('immutability', () => {
    it('is frozen', () => {
      // @ts-expect-error a caller in plain JavaScript can write any property
      expect(() => { makeSealedSpecV8().extra = 'nope'; }).to.throw();
    });

    it('encrypted payload is frozen', () => {
      // @ts-expect-error a caller in plain JavaScript can write any property
      expect(() => { makeSealedSpecV8().encrypted.tampered = true; }).to.throw();
    });
  });
});

describe('SealedSpecV9', () => {
  describe('field coverage', () => {
    // A v9 field in neither set is dropped at encryption and comes back null:
    // the content hash moves and the app fails verification on every node, so
    // it cannot be registered at all.
    it('cleartext and sealed sets together cover every top-level v9 field', () => {
      const spec = FluxAppSpecV9.fromSubmission({
        version: 9, name: 'coverage-test', description: 'Field coverage',
        owner: VALID_OWNER, instances: 1, ttl: 86400,
        contacts: { email: ['admin@example.com'] },
        components: {
          web: {
            name: 'web', image: 'nginx:latest', cpu: 0.5, memory: 500, rootFsGb: 2,
          },
        },
      }, { chain: Chain.MAIN });

      /** @type {Set<string>} */
      const covered = new Set([...METADATA_KEYS, ...PAYLOAD_KEYS]);
      const uncovered = Object.keys(spec.toCanonical()).filter((f) => !covered.has(f));
      expect(uncovered).to.deep.equal([]);
    });

    it('the two sets are disjoint — no field is both cleartext and sealed', () => {
      /** @type {readonly string[]} */
      const metadataKeys = METADATA_KEYS;
      expect(PAYLOAD_KEYS.filter((k) => metadataKeys.includes(k))).to.deep.equal([]);
    });

    it('round-trips a spec that sets the sparse optional fields', async () => {
      // The sparse fields are the ones a default spec omits from the wire form,
      // so they are exactly where a coverage gap can hide.
      const original = FluxAppSpecV9.fromSubmission({
        version: 9, name: 'sparse-roundtrip', description: 'Optional fields set',
        owner: VALID_OWNER, instances: 1, ttl: 86400,
        contacts: { email: ['admin@example.com'] },
        dependencies: { 'collector-app': { network: true, onRemove: 'detach' } },
        activation: { standalone: false, stopWhenUnneeded: true },
        components: {
          web: {
            name: 'web', image: 'nginx:latest', cpu: 0.5, memory: 500, rootFsGb: 2,
          },
        },
      }, { chain: Chain.MAIN });

      const enc = await SealedSpecV9.fromSpec(original, mockCryptoProvider);
      const dec = await enc.decrypt(mockCryptoProvider);

      expect(dec.activation).to.deep.equal({ standalone: false, stopWhenUnneeded: true });
      expect(dec.activation).to.deep.equal({ standalone: false, stopWhenUnneeded: true });
      expect(dec.linkedAppNames()).to.deep.equal(['collector-app']);
      expect(dec.contentHash()).to.equal(original.contentHash());
    });

    it('seals a session spec with the one copy it runs as its instance count', async () => {
      const session = FluxAppSpecV9.fromSubmission({
        version: 9, name: 'session-spec', description: 'No count',
        owner: VALID_OWNER, ttl: 86400,
        contacts: { email: ['admin@example.com'] },
        components: {
          web: {
            name: 'web', image: 'nginx:latest', cpu: 0.5, memory: 500, rootFsGb: 2,
          },
        },
      }, { chain: Chain.MAIN, purpose: ValidationPurpose.SESSION });

      const sealed = await SealedSpecV9.fromSpec(session, mockCryptoProvider);
      expect(sealed.instances).to.equal(1);
    });

    it('refuses a stored document whose cleartext metadata is outside its rule', async () => {
      const spec = FluxAppSpecV9.fromSubmission({
        version: 9, name: 'metadata-check', description: 'Cleartext metadata',
        owner: VALID_OWNER, instances: 1, ttl: 86400,
        contacts: { email: ['admin@example.com'] },
        components: {
          web: {
            name: 'web', image: 'nginx:latest', cpu: 0.5, memory: 500, rootFsGb: 2,
          },
        },
      }, { chain: Chain.MAIN });
      const doc = (await SealedSpecV9.fromSpec(spec, mockCryptoProvider)).serialize();
      expect(SealedSpecV9.deserialize(structuredClone(doc), { chain: Chain.MAIN }).ttl).to.equal(86400);
      /** @type {Array<[string, unknown]>} */
      const wrongValues = [['name', 5], ['instances', 'three'], ['ttl', 'forever'], ['owner', null]];
      for (const [field, wrong] of wrongValues) {
        expect(() => SealedSpecV9.deserialize({ ...structuredClone(doc), [field]: wrong }, { chain: Chain.MAIN }), `${field} = ${JSON.stringify(wrong)}`)
          .to.throw(ValidationError);
      }
      for (const field of ['instances', 'ttl']) {
        const { [field]: held, ...without } = structuredClone(doc);
        expect(held, field).to.be.a('number');
        expect(() => SealedSpecV9.deserialize(without, { chain: Chain.MAIN }), `no ${field}`).to.throw(ValidationError);
      }
    });
  });

  /** @param {SealedSpecV9} container */
  const expectAeadRejection = async (container) => {
    let error;
    try { await container.decrypt(mockCryptoProvider); } catch (e) { error = e; }
    expect(error, 'decrypt should have refused the tampered container').to.exist;
    assert(error instanceof Error);
    expect(error.message).to.match(/AEAD tag mismatch/);
  };

  describe('AAD binds every cleartext field', () => {
    // The cleartext half of an encrypted spec is not secret, but it must not be
    // rewritable: GCM binds it as authenticated data, so tampering fails the
    // tag rather than riding along. `resources` matters most — it exists to let
    // a node judge fitness WITHOUT decrypting, so its readers are exactly the
    // ones who cannot cross-check it. Understated, it wins scheduling slots the
    // app cannot honour and nobody can tell.
    const buildEncrypted = async () => {
      const spec = FluxAppSpecV9.fromSubmission({
        version: 9, name: 'aad-test', description: 'AAD binding', owner: VALID_OWNER,
        instances: 3, ttl: 86400, contacts: { email: ['a@example.com'] },
        components: {
          web: { name: 'web', image: 'nginx:latest', cpu: 0.5, memory: 500, rootFsGb: 2 },
        },
      }, { chain: Chain.MAIN });
      return SealedSpecV9.fromSpec(spec, mockCryptoProvider);
    };

    it('decrypts cleanly when nothing was touched', async () => {
      const enc = await buildEncrypted();
      const dec = await enc.decrypt(mockCryptoProvider);
      expect(dec.name).to.equal('aad-test');
    });

    it('refuses a rewritten resources summary', async () => {
      const enc = await buildEncrypted();
      const doc = enc.serialize();
      const resources = doc['resources'];
      assert(isRecord(resources));
      doc['resources'] = { ...resources, cpu: 0.1, memoryMb: 1 };

      await expectAeadRejection(SealedSpecV9.deserialize(doc, { chain: Chain.MAIN }));
    });

    it('refuses a removed resources summary', async () => {
      const enc = await buildEncrypted();
      const doc = enc.serialize();
      delete doc['resources'];

      await expectAeadRejection(SealedSpecV9.deserialize(doc, { chain: Chain.MAIN }));
    });

    it('refuses a rewritten metadata field', async () => {
      const enc = await buildEncrypted();
      const doc = enc.serialize();
      doc.instances = 99;

      await expectAeadRejection(SealedSpecV9.deserialize(doc, { chain: Chain.MAIN }));
    });

    it('refuses a field the stored record adds beside it', async () => {
      // Taking the record's own fields off is RegisteredSpec's job; one that
      // reaches the spec class would otherwise enter the AAD and fail the tag at
      // unseal time, naming none of them.
      const enc = await buildEncrypted();
      for (const field of REGISTERED_FIELDS) {
        const doc = enc.serialize();
        doc[field] = field === 'height' || field === 'registeredAt' ? 9 : 'x';
        expect(() => SealedSpecV9.deserialize(doc, { chain: Chain.MAIN }), field).to.throw(new RegExp(`unexpected fields on doc: ${field}`));
      }
    });

    it('reads back from a stored record carrying every field the record adds', async () => {
      const enc = await buildEncrypted();
      const stored = new RegisteredSpec({
        spec: enc,
        hash: 'h-1',
        height: 2452599,
        registeredAt: 1750000000,
        contentHash: 'abc123def456',
        identity: 'pg-a1b2c3d4',
        uuid: 'f00dcafe',
      }).serialize();
      expect(Object.keys(stored)).to.include.members(REGISTERED_FIELDS);

      const record = RegisteredSpec.deserialize(stored, { chain: Chain.MAIN });
      expect(record.identity).to.equal('pg-a1b2c3d4');
      assert(record.spec instanceof SealedSpecV9);
      const dec = await record.spec.decrypt(mockCryptoProvider);
      expect(dec.name).to.equal('aad-test');
    });

    it('re-encryption produces a container that still decrypts', async () => {
      // reencryptFrom computes the AAD through the same helper; if it did not,
      // the re-encrypted container would be undecryptable.
      const enc = await buildEncrypted();
      const dec = await enc.decrypt(mockCryptoProvider);
      // Through the wrapper, which is the only sanctioned route back to bytes.
      const reencrypted = await dec.seal(mockCryptoProvider);
      const again = await reencrypted.decrypt(mockCryptoProvider);
      expect(again.contentHash()).to.equal(dec.contentHash());
    });
  });

  describe('constructor', () => {
    it('stores metadata, encrypted payload, and resources', () => {
      const enc = makeSealedSpecV9();
      expect(enc.name).to.equal('encrypted-v9-test');
      expect(enc.version).to.equal(9);
      expect(present(enc.resources).cpu).to.equal(0.5);
      expect(present(enc.resources).componentCount).to.equal(1);
    });

    it('is an instance of SealedSpecBase', () => {
      expect(makeSealedSpecV9()).to.be.an.instanceOf(SealedSpecBase);
    });

    it('reads every cleartext metadata key back through a getter', () => {
      // METADATA_KEYS is the closed cleartext set; a key held but not exposed reads
      // undefined at every call site while serialize() still round-trips it, so the
      // doc looks correct and the object does not.
      const enc = makeSealedSpecV9();
      expect(enc.version).to.equal(9);
      expect(enc.name).to.equal('encrypted-v9-test');
      expect(enc.description).to.equal('An encrypted v9 app');
      expect(enc.owner).to.equal(VALID_OWNER);
      expect(enc.instances).to.equal(3);
      expect(enc.ttl).to.equal(2592000);
      expect(enc.placement).to.not.be.undefined;
    });

    it('answers expiry from cleartext metadata, cancellation included', () => {
      // Sealed specs must answer this WITHOUT the key: a node that cannot decrypt an
      // app is still responsible for expiring its registration.
      const live = makeSealedSpecV9();
      const now = 1_000_000;
      expect(live.isExpired({ registeredAt: now - 10, height: 1 }, { tipBlockTime: now, currentHeight: 1 })).to.be.false;

      const cancelled = SealedSpecV9.deserialize({ ...live.serialize(), ttl: 0 }, { chain: Chain.MAIN });
      expect(cancelled.isExpired({ registeredAt: now - 10, height: 1 }, { tipBlockTime: now, currentHeight: 1 })).to.be.true;
    });

    it('RAISES rather than reporting alive when ttl cannot be read', () => {
      // `registeredAt + undefined < tipBlockTime` is `NaN < n` → false, so an
      // unevaluable app would read as alive: it throws instead.
      const sealed = makeSealedSpecV9();
      const { ttl, ...noTtl } = sealed.metadata;
      // @ts-expect-error a caller in plain JavaScript can leave the ttl out
      const enc = new SealedSpecV9({ chain: Chain.MAIN, metadata: noTtl, encrypted: sealed.encrypted, resources: null, features: null });
      expect(() => enc.isExpired(
        { registeredAt: 1, height: 1 }, { tipBlockTime: 2, currentHeight: 1 },
      )).to.throw(/ttl must be a number/);
    });

    it('exposes ttl 0 — the cancellation sentinel — rather than dropping it', () => {
      // 0 is the one ttl that means something other than a duration, and expiry has to
      // be readable without the key: a node that cannot decrypt the app still has to
      // expire its registration.
      const enc = SealedSpecV9.deserialize({
        ...makeSealedSpecV9().serialize(), ttl: 0,
      }, { chain: Chain.MAIN });
      expect(enc.ttl).to.equal(0);
    });

    it('encrypted payload has GCM fields', () => {
      const enc = makeSealedSpecV9();
      expect(enc.encrypted.algorithm).to.equal('AES-256-GCM');
      expect(enc.encrypted.nonce).to.equal('test-nonce');
      expect(enc.encrypted.tag).to.equal('test-tag');
    });
  });

  describe('resourceTotals — the sealed vantage', () => {
    it('answers from the cleartext summary without decrypting', () => {
      expect(makeSealedSpecV9().resourceTotals()).to.deep.equal({
        cpu: 0.5,
        memoryMb: 500,
        storageGb: 5,
        rootFsGb: 2,
        swapGb: 0,
        hostDiskGb: 7,
        componentCount: 1,
      });
    });

    // The whole point of the shared shape: a node screening candidates gets the
    // same answer from the sealed container it would get after decrypting.
    it('agrees with what the decrypted spec computes for itself', async () => {
      const enc = makeSealedSpecV9();
      const dec = await enc.decrypt(mockCryptoProvider);
      expect(enc.resourceTotals()).to.deep.equal(dec.resourceTotals());
    });

    it('is null when the container carries no summary', () => {
      const enc = new SealedSpecV9({
        chain: Chain.MAIN,
        metadata: makeSealedSpecV9().metadata,
        encrypted: makeSealedSpecV9().encrypted,
      });
      expect(enc.resourceTotals()).to.equal(null);
    });

    // v8's format has no summary field, so the sealed vantage cannot answer at
    // all — "cannot tell", which a caller must not read as "needs nothing".
    it('a sealed v8 spec cannot answer', () => {
      expect(makeSealedSpecV8().resourceTotals()).to.equal(null);
    });
  });

  // The ports are inside the sealed payload of either version: the sealed
  // vantage cannot tell, and the opened one answers what its components bind.
  describe('hostPorts — the sealed vantage', () => {
    it('a sealed v8 spec cannot answer', () => {
      expect(makeSealedSpecV8().hostPorts()).to.equal(null);
    });

    it('a sealed v9 spec cannot answer', () => {
      expect(makeSealedSpecV9().hostPorts()).to.equal(null);
    });

    it('the opened spec answers what its components bind', async () => {
      const dec = await makeSealedSpecV8().decrypt(mockCryptoProvider);
      const ports = dec.hostPorts();
      expect(ports).to.deep.equal(dec.componentEntries().flatMap(([, c]) => c.hostPorts()));
      expect(ports).to.have.length.greaterThan(0);
    });
  });

  describe('clearContentErrors', () => {
    const contentSpec = () => FluxAppSpecV9.fromSubmission({
      version: 9, name: 'content-test', description: 'An app delivering content',
      owner: VALID_OWNER, instances: 3, ttl: 2592000,
      contacts: { email: ['admin@example.com'] },
      content: { manifest: `sha256:${'ab'.repeat(32)}` },
      components: {
        web: {
          name: 'web', image: 'nginx:latest', cpu: 0.5, memory: 500,
          rootFsGb: 2,
          persistentStorage: {
            sizeGb: 1,
            mounts: {
              '/etc/app.conf': {
                source: 'app.conf', destination: '/etc/app.conf', type: 'file', contentSlot: 'app-config', onUpdate: { action: 'signal', signal: 'SIGHUP' },
              },
            },
          },
        },
      },
    }, { chain: Chain.MAIN, purpose: ValidationPurpose.INSPECTION });

    it('shows none for a sealed spec whose contents carry content, nor for the spec opened from it', async () => {
      const clear = contentSpec();
      expect(clear.clearContentErrors()).to.have.length(2);
      const enc = await SealedSpecV9.fromSpec(clear, mockCryptoProvider);
      expect(enc.clearContentErrors()).to.deep.equal([]);
      const dec = await enc.decrypt(mockCryptoProvider);
      expect(present(present(dec.getComponent('web')).persistentStorage.mounts['/etc/app.conf']).contentSlot).to.equal('app-config');
      expect(dec.clearContentErrors()).to.deep.equal([]);
    });

    it('shows none for a sealed v8 spec', () => {
      expect(makeSealedSpecV8().clearContentErrors()).to.deep.equal([]);
    });
  });

  describe('decrypt', () => {
    it('decrypts to OpenedSpec holding a real FluxAppSpecV9', async () => {
      const dec = await makeSealedSpecV9().decrypt(mockCryptoProvider);
      expect(dec).to.be.an.instanceOf(OpenedSpec);
      // isEncrypted is the one member deliberately NOT delegated: it answers for
      // the wrapper's source, not for the contents. True here because this view
      // came out of an encrypted spec, where the cleartext spec inside it would
      // say false.
      expect(dec.isEncrypted).to.equal(true);
      expect(dec.version).to.equal(9);
      expect(present(dec.getComponent('web')).image).to.equal('nginx:latest');
      const { contacts } = dec;
      assert(contacts !== undefined && !Array.isArray(contacts));
      expect(contacts.email).to.deep.equal(['admin@example.com']);
    });

    // What the AAD is supposed to guarantee, guaranteed without the AAD.
    //
    // GCM binds the cleartext half only if the provider passes it through, and
    // `CryptoProvider.encrypt` takes it as an argument a provider is free to
    // ignore. So the
    // binding is sealed as well, and these run against a provider that drops the
    // AAD entirely: everything below is refused with no help from the cipher.
    describe('the cleartext half is bound inside the seal, not only beside it', () => {
      class AadIgnoringProvider extends CryptoProvider {
        /**
         * @override
         * @param {Uint8Array<ArrayBuffer>} plaintext
         * @returns {Promise<EncryptedPayload>}
         */
        async encrypt(plaintext) {
          return {
            algorithm: 'AES-256-GCM',
            ciphertext: Buffer.from(plaintext).toString('base64'),
            nonce: 'bm9uY2U=',
            tag: 'dGFn',
          };
        }

        /**
         * @override
         * @param {EncryptedPayload} encrypted
         * @returns {Promise<Uint8Array>}
         */
        async decrypt(encrypted) {
          return Buffer.from(encrypted.ciphertext, 'base64');
        }
      }

      const blind = new AadIgnoringProvider();

      /**
       * @param {SealedSpecV9} container
       * @param {{metadata?: Partial<SealedV9Metadata>, resources?: StoredResourceTotals, features?: FeatureSummary}} changes
       */
      const rewritten = (container, changes) => new SealedSpecV9({
        chain: Chain.MAIN,
        metadata: { ...container.metadata, ...(changes.metadata ?? {}) },
        encrypted: container.encrypted,
        resources: changes.resources ?? container.resources,
        features: changes.features ?? container.features,
      });

      it('a provider that ignores the AAD still produces an openable container', async () => {
        // The control. Without it the rejections below could be anything.
        const dec = await makeSealedSpecV9().decrypt(blind);
        expect(present(dec.getComponent('web')).image).to.equal('nginx:latest');
      });

      it('refuses a rewritten resource summary — the slot-winning edit', async () => {
        const tampered = rewritten(makeSealedSpecV9(), {
          resources: { ...V9_RESOURCES, cpu: 0.1, memoryMb: 100 },
        });
        let error;
        try { await tampered.decrypt(blind); } catch (e) { error = e; }
        expect(error, 'a rewritten summary must not open').to.exist;
        assert(error instanceof Error);
        expect(error.message).to.match(/not the one this payload was sealed against/);
      });

      it('refuses a rewritten feature summary — the underpaying edit', async () => {
        for (const features of [
          { ...V9_FEATURES, premPortCount: 4 },
          { ...V9_FEATURES, flags: ['mesh'] },
        ]) {
          const tampered = rewritten(makeSealedSpecV9(), { features });
          let error;
          try { await tampered.decrypt(blind); } catch (e) { error = e; }
          expect(error, `${JSON.stringify(features)} must not open`).to.exist;
          assert(error instanceof Error);
          expect(error.message).to.match(/not the one this payload was sealed against/);
        }
      });

      it('refuses rewritten metadata, and every field of it', async () => {
        for (const change of [
          { name: 'someone-elses-app' },
          { owner: '1KcJXkE3JC16dNCFf7nR3nx5iwn2RQMBw6' },
          { ttl: 31536000 },
          { instances: 100 },
          { description: 'not what was signed' },
          { placement: { staticIp: true, dataCenter: false, geoAllow: null, geoDeny: null } },
        ]) {
          const tampered = rewritten(makeSealedSpecV9(), { metadata: change });
          let error;
          try { await tampered.decrypt(blind); } catch (e) { error = e; }
          expect(error, `rewriting ${Object.keys(change)[0]} must not open`).to.exist;
          assert(error instanceof Error);
          expect(error.message).to.match(/not the one this payload was sealed against/);
        }
      });

      it('refuses a container sealed by something that never bound anything', async () => {
        // No binding in the payload at all — what a non-binding sealer produces.
        const unbound = new SealedSpecV9({
          chain: Chain.MAIN,
          metadata: V9_METADATA,
          encrypted: {
            algorithm: 'AES-256-GCM',
            ciphertext: Buffer.from(JSON.stringify(makeV9DecryptedPayload())).toString('base64'),
            nonce: 'test-nonce',
            tag: 'test-tag',
          },
          resources: V9_RESOURCES,
        });
        let error;
        try { await unbound.decrypt(blind); } catch (e) { error = e; }
        expect(error).to.exist;
        assert(error instanceof Error);
        expect(error.message).to.match(/carries no \$aad/);
      });

      it('carries the binding inside the ciphertext, where an editor cannot reach it', () => {
        const container = makeSealedSpecV9();
        expect(Object.keys(container.serialize())).to.not.include(AAD_DIGEST_KEY);
        const sealed = JSON.parse(
          Buffer.from(container.encrypted.ciphertext, 'base64').toString('utf8'),
        );
        expect(sealed[AAD_DIGEST_KEY]).to.be.a('string').with.lengthOf(64);
      });

      it('the sealed binding never reaches the spec', async () => {
        // PAYLOAD_KEYS is what the open path takes, so the extra key cannot be
        // mistaken for a field — and a v9 field could never be named this.
        // A decrypted spec refuses serialize() by design, so the canonical view
        // is what a reader sees — and the binding is not in it.
        const dec = await makeSealedSpecV9().decrypt(blind);
        expect(Object.keys(dec.toCanonical())).to.not.include(AAD_DIGEST_KEY);
        expect(AAD_DIGEST_KEY.startsWith('$')).to.equal(true);
      });
    });

    // The node that decrypts is the only party that can ever compare the
    // cleartext summary against what it summarises. Every other node schedules
    // on the summary alone, so if this node does not check, nobody does.
    describe('auditing the cleartext summary', () => {
      // Sealed WITH this summary, so the binding holds and the only thing that
      // can catch it is re-deriving the totals from the components.
      const withResources = (/** @type {StoredResourceTotals|undefined} */ resources) => makeSealedSpecV9(resources);

      // The class is asserted as hard as the prose: an `instanceof
      // ValidationError` handler must catch it.
      /**
       * @param {StoredResourceTotals} resources
       * @param {RegExp} pattern
       */
      const expectSummaryRejection = async (resources, pattern) => {
        let error;
        try { await withResources(resources).decrypt(mockCryptoProvider); } catch (e) { error = e; }
        expect(error, 'decrypt should have refused the dishonest summary').to.exist;
        assert(error instanceof Error);
        expect(error, error.message).to.be.an.instanceOf(ValidationError);
        assert(ValidationError.isValidationError(error));
        expect(error.errors).to.not.be.empty;
        for (const e of error.errors) {
          expect(e.code).to.equal(CODES.RESOURCE_SUMMARY_MISMATCH);
        }
        expect(error.message).to.match(pattern);
        return error;
      };

      // The two numbers read structurally, per field — what `meta` exists for.
      // A consumer must never have to parse them back out of the English.
      const declaredVsActual = (/** @type {ValidationError} */ error) => Object.fromEntries(
        error.errors.map((e) => [e.field, e.meta]),
      );

      it('accepts a summary that matches the sealed components', async () => {
        const dec = await makeSealedSpecV9().decrypt(mockCryptoProvider);
        expect(dec.name).to.equal('encrypted-v9-test');
      });

      it('rejects an understated summary — the slot-winning direction', async () => {
        const error = await expectSummaryRejection(
          {
            cpu: 0.1, memoryMb: 10, storageGb: 1, rootFsGb: 1, swapGb: 0, componentCount: 1,
          },
          /^the cleartext resource summary disagrees with the sealed components — resources\.cpu: declared 0\.1, actual 0\.5/,
        );
        expect(declaredVsActual(error)['resources.cpu'])
          .to.deep.equal({ declared: 0.1, actual: 0.5 });
      });

      it('rejects an overstated summary too', async () => {
        const error = await expectSummaryRejection(
          {
            cpu: 0.5, memoryMb: 500, storageGb: 9999, rootFsGb: 2, swapGb: 0, componentCount: 1,
          },
          /^resources\.storageGb: declared 9999, actual 5$/,
        );
        expect(declaredVsActual(error))
          .to.deep.equal({ 'resources.storageGb': { declared: 9999, actual: 5 } });
      });

      it('names every field that disagrees, not just the first', async () => {
        const error = await expectSummaryRejection(
          {
            cpu: 0.1, memoryMb: 1, storageGb: 1, rootFsGb: 2, swapGb: 0, componentCount: 1,
          },
          /resources\.cpu:/,
        );
        // Every disagreement, structurally — one entry per field, each
        // carrying both numbers, and nothing that agreed reported.
        expect(declaredVsActual(error)).to.deep.equal({
          'resources.cpu': { declared: 0.1, actual: 0.5 },
          'resources.memoryMb': { declared: 1, actual: 500 },
          'resources.storageGb': { declared: 1, actual: 5 },
        });
        expect(error.errors.map((e) => e.path)).to.deep.equal([
          ['resources', 'cpu'],
          ['resources', 'memoryMb'],
          ['resources', 'storageGb'],
        ]);
      });

      // A container with no summary makes no claim, so there is nothing to
      // contradict — it is unhelpful, not dishonest.
      it('accepts a container that carries no summary at all', async () => {
        const dec = await withResources(undefined).decrypt(mockCryptoProvider);
        expect(dec.version).to.equal(9);
      });

      describe('the feature summary', () => {
        // Sealed WITH this summary, so the binding holds and only re-deriving
        // the summary from the contents can catch it.
        const withFeatures = (/** @type {?FeatureSummary} */ features) => makeSealedSpecV9(V9_RESOURCES, features);
        const rejection = async (/** @type {FeatureSummary} */ features) => {
          let error;
          try { await withFeatures(features).decrypt(mockCryptoProvider); } catch (e) { error = e; }
          expect(error, 'decrypt should have refused the dishonest summary').to.exist;
          assert(error instanceof Error);
          expect(error, error.message).to.be.an.instanceOf(ValidationError);
          assert(ValidationError.isValidationError(error));
          for (const e of error.errors) expect(e.code).to.equal(CODES.FEATURE_SUMMARY_MISMATCH);
          return error;
        };

        it('rejects a count the contents do not have', async () => {
          const error = await rejection({ ...V9_FEATURES, managedCertCount: 1 });
          expect(error.errors.map((e) => [e.path, e.meta])).to.deep.equal([
            [['features', 'managedCertCount'], { declared: 1, actual: 0 }],
          ]);
        });

        it('rejects a feature the contents do not use', async () => {
          const error = await rejection({ ...V9_FEATURES, flags: ['mesh'] });
          expect(error.errors.map((e) => [e.path, e.meta])).to.deep.equal([
            [['features', 'flags'], { declared: ['mesh'], actual: [] }],
          ]);
        });

        it('reports a resource and a feature disagreement together', async () => {
          let error;
          try {
            await makeSealedSpecV9({ ...V9_RESOURCES, cpu: 0.1 }, { ...V9_FEATURES, stdPortCount: 1 })
              .decrypt(mockCryptoProvider);
          } catch (e) { error = e; }
          assert(ValidationError.isValidationError(error));
          expect(error.errors.map((e) => e.path)).to.deep.equal([
            ['resources', 'cpu'], ['features', 'stdPortCount'],
          ]);
        });

        it('accepts a container that carries no feature summary', async () => {
          const dec = await withFeatures(null).decrypt(mockCryptoProvider);
          expect(dec.version).to.equal(9);
        });
      });
    });
  });

  describe('fromSpec — initial encryption', () => {
    it('encrypts a FluxAppSpecV9 into a SealedSpecV9', async () => {
      const spec = FluxAppSpecV9.fromSubmission({
        version: 9, name: 'from-spec-test', description: 'Testing fromSpec',
        owner: VALID_OWNER, instances: 3, ttl: 2592000,
        contacts: { email: ['admin@example.com'] },
        components: {
          web: {
            name: 'web', image: 'nginx:latest', cpu: 0.5, memory: 500,
            rootFsGb: 2,
            persistentStorage: { sizeGb: 5, mounts: { '/data': { source: 'data', destination: '/data' } } },
          },
        },
      }, { chain: Chain.MAIN });
      const enc = await SealedSpecV9.fromSpec(spec, mockCryptoProvider);
      expect(enc).to.be.an.instanceOf(SealedSpecV9);
      expect(enc.name).to.equal('from-spec-test');
      expect(present(enc.resources).cpu).to.equal(0.5);
      expect(present(enc.resources).componentCount).to.equal(1);
    });

    it('seals the feature summary the spec computes for itself', async () => {
      const spec = FluxAppSpecV9.fromSubmission({
        version: 9, name: 'features-test', description: 'Testing the feature summary',
        owner: VALID_OWNER, instances: 3, ttl: 2592000,
        contacts: { email: ['admin@example.com'] },
        components: {
          web: {
            name: 'web', image: 'nginx:latest', cpu: 0.5, memory: 500,
            rootFsGb: 2,
            ports: { http: { containerPort: 80, hostPort: 31500 } },
            persistentStorage: { sizeGb: 5, mounts: { '/data': { source: 'data', destination: '/data' } } },
            loadBalancing: {
              http: {
                provider: 'haproxy', mode: 'http', customDomains: ['a.example.com'], managedCertificates: true,
              },
            },
          },
        },
      }, { chain: Chain.MAIN });
      const enc = await SealedSpecV9.fromSpec(spec, mockCryptoProvider);
      expect(enc.featureSummary()).to.deep.equal({
        stdPortCount: 3, premPortCount: 0, customDomainCount: 1, managedCertCount: 1, flags: ['httpLb'],
      });
      expect(enc.featureSummary()).to.deep.equal(spec.featureSummary());
    });

    it('re-encryption recomputes the feature summary from the spec it is given', async () => {
      // A different spec from the one the container holds, so a summary carried
      // over instead of recomputed would show.
      const withPort = FluxAppSpecV9.fromSubmission({
        version: 9, name: 'encrypted-v9-test', description: 'An encrypted v9 app',
        owner: VALID_OWNER, instances: 3, ttl: 2592000,
        contacts: { email: ['admin@example.com'] },
        components: {
          web: {
            name: 'web', image: 'nginx:latest', cpu: 0.5, memory: 500, rootFsGb: 2,
            ports: { http: { containerPort: 80, hostPort: 31500 } },
            persistentStorage: { sizeGb: 5, mounts: { '/data': { source: 'data', destination: '/data' } } },
          },
        },
      }, { chain: Chain.MAIN });
      const resealed = await makeSealedSpecV9().reencryptFrom(withPort, mockCryptoProvider);
      expect(resealed.featureSummary()).to.deep.equal({ ...V9_FEATURES, stdPortCount: 3 });
    });

    it('round-trips fromSpec → decrypt → contentHash matches original', async () => {
      const original = FluxAppSpecV9.fromSubmission({
        version: 9, name: 'roundtrip-test', description: 'Testing roundtrip',
        owner: VALID_OWNER, instances: 2, ttl: 86400,
        contacts: { email: ['test@example.com'] },
        components: {
          api: {
            name: 'api', image: 'node:20', cpu: 1, memory: 1000,
            rootFsGb: 3,
            persistentStorage: { sizeGb: 10, mounts: { '/app': { source: 'app', destination: '/app' } } },
          },
        },
      }, { chain: Chain.MAIN });
      const enc = await SealedSpecV9.fromSpec(original, mockCryptoProvider);
      const dec = await enc.decrypt(mockCryptoProvider);
      expect(dec.contentHash()).to.equal(original.contentHash());
    });
  });

  describe('immutability', () => {
    it('is frozen', () => {
      // @ts-expect-error a caller in plain JavaScript can write any property
    expect(() => { makeSealedSpecV9().extra = 'nope'; }).to.throw();
    });
  });
});

describe('OpenedSpec', () => {
  it('is frozen, like every sibling domain class', async () => {
    const dec = await makeSealedSpecV9().decrypt(mockCryptoProvider);
    expect(Object.isFrozen(dec)).to.equal(true);
  });

  it('refuses a stray property rather than carrying it', async () => {
    // Consumers cache this object — FDM holds one for 24-48h — so a property
    // written onto it outlives the call that wrote it and is shared by every
    // later reader. The write is refused where it happens instead.
    const dec = await makeSealedSpecV9().decrypt(mockCryptoProvider);
    expect(() => {
      'use strict';

      // @ts-expect-error a caller in plain JavaScript can write any property
      dec.syncFirst = true;
    }).to.throw(TypeError);
    expect(Reflect.get(dec, 'syncFirst')).to.equal(undefined);
  });

  it('answers for the spec itself, rather than handing it over', async () => {
    // The wrapper answers, and validateSemantics is deliberately not among the
    // answers: validateContents
    // runs the same rules without building a blob to run them on.
    const dec = await makeSealedSpecV9().decrypt(mockCryptoProvider);
    expect(typeof dec.contentHash).to.equal('function');
    expect(typeof dec.validateContents).to.equal('function');
    expect(Reflect.get(dec, 'validateSemantics'), 'superseded by validateContents').to.equal(undefined);
  });

  it('seal delegates to the spec it was opened from — v8 produces v8', async () => {
    const dec = await makeSealedSpecV8().decrypt(mockCryptoProvider);
    const reenc = await dec.seal(mockCryptoProvider);
    expect(reenc).to.be.an.instanceOf(SealedSpecV8);
    expect(reenc.name).to.equal('encrypted-test');
  });

  it('seal delegates to the spec it was opened from — v9 produces v9', async () => {
    const dec = await makeSealedSpecV9().decrypt(mockCryptoProvider);
    const reenc = await dec.seal(mockCryptoProvider);
    expect(reenc).to.be.an.instanceOf(SealedSpecV9);
    expect(reenc.name).to.equal('encrypted-v9-test');
    expect(reenc.resourceTotals()?.cpu).to.equal(0.5);
  });

  it('proxies the pricing-read fields through to the underlying spec', async () => {
    const dec = await makeSealedSpecV9().decrypt(mockCryptoProvider);
    // delegation holds regardless of value — fixture leaves most at default null
    expect(dec.referral).to.equal(dec.referral);
    expect(dec.telemetry).to.equal(dec.telemetry);
    expect(dec.network).to.equal(dec.network);
    expect(dec.marketplace).to.equal(dec.marketplace);
    expect(dec.ttl).to.equal(dec.ttl);
    expect(dec.referral).to.equal(null);
    expect(dec.telemetry).to.equal(null);
    // ttl is cleartext metadata carried through decryption
    expect(dec.ttl).to.equal(2592000);
  });

  // Which members are withheld, and the enumeration that keeps that honest,
  // live in openedSpecIsComplete.test.js — against V7, V8 and V9, in both
  // directions, and checked for staleness. This file asserts the behaviour.
  it('hands out no route to the spec it wraps', async () => {
    const dec = await makeSealedSpecV9().decrypt(mockCryptoProvider);
    expect(Reflect.get(dec, 'spec'), 'an opened spec has no raw spec accessor').to.equal(undefined);
    expect(Reflect.get(dec, 'serialize')).to.equal(undefined);
    expect(Reflect.get(dec, 'allSerializations')).to.equal(undefined);
    // The companion: withholding those must not have cost the wrapper the
    // surface it exists to provide.
    expect(dec.toCanonical()).to.be.an('object');
    expect(dec.contentHash()).to.be.a('string');
    expect(typeof dec.validateContents).to.equal('function');
  });

  // Every one of these exists so a caller does not write `spec.spec || spec` and
  // then have to be right about which half applies. Delegation is only useful if
  // it is complete, so the gaps are what this pins.
  it('answers the signing and gating questions without being unwrapped', async () => {
    const dec = await makeSealedSpecV9().decrypt(mockCryptoProvider);

    expect(dec.contentHash()).to.equal(dec.contentHash());
    expect(dec.toCanonical()).to.deep.equal(dec.toCanonical());
    // A marketplace template is a public v9 spec; this one holds the same contents.
    const template = FluxAppSpecV9.fromCanonical(dec.toCanonical(), { chain: dec.chain });
    expect(dec.matchesTemplate(template).matches, 'a spec matches a template of its own contents')
      .to.equal(true);
  });

  // toCanonical is the signing and hashing form and is deliberately open;
  // serialize is the wire/storage form and stays blocked. Emitting a decrypted
  // spec's wire form is the mistake this class was built to prevent, so the two
  // must not drift into each other.
  it('opens toCanonical without opening serialize', async () => {
    const dec = await makeSealedSpecV9().decrypt(mockCryptoProvider);
    expect(dec.toCanonical()).to.be.an('object');
    // @ts-expect-error a caller in plain JavaScript can ask an opened spec for its wire form
    expect(() => dec.serialize()).to.throw();
  });

  it('round-trips referral, telemetry, and dependencies through encrypt/decrypt', async () => {
    // telemetry forces encryption, and this spec is encrypted two lines below.
    const original = FluxAppSpecV9.fromSubmission({
      version: 9, name: 'payload-roundtrip', description: 'Testing payload fields',
      owner: VALID_OWNER, instances: 1, ttl: 86400,
      referral: 'partner01',
      telemetry: { provider: 'datadog', apiKey: 'dd-test-key' },
      dependencies: { 'other-app': { network: true, onRemove: 'detach' } },
      contacts: { email: ['admin@example.com'] },
      components: {
        web: {
          name: 'web', image: 'nginx:latest', cpu: 0.5, memory: 500,
          rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: { '/data': { source: 'data', destination: '/data' } } },
        },
      },
    }, { chain: Chain.MAIN, purpose: ValidationPurpose.INSPECTION });
    const dec = await (await SealedSpecV9.fromSpec(original, mockCryptoProvider)).decrypt(mockCryptoProvider);
    expect(dec.referral).to.equal('partner01');
    expect(present(dec.telemetry).provider).to.equal('datadog');
    // read via the delegate, not dec.spec — the pricer reads dec.dependencies directly
    expect(dec.dependencies).to.deep.equal({
      'other-app': {
        strength: 'requires', after: false, condition: 'started', network: true, onRemove: 'detach',
      },
    });
    // contentHash parity proves no payload field is dropped on the round-trip
    expect(dec.contentHash()).to.equal(original.contentHash());
  });
});

describe('SealedSpecV8 — serialize / deserialize', () => {
  it('serialize produces v8 storage shape', () => {
    const enc = makeSealedSpecV8();
    const doc = enc.serialize();
    expect(doc.version).to.equal(8);
    expect(doc.name).to.equal('encrypted-test');
    expect(doc.compose).to.deep.equal([]);
    expect(doc.contacts).to.deep.equal([]);
    expect(doc.enterprise).to.be.a('string');
    assert(typeof doc.enterprise === 'string');
    expect(doc.enterprise.length).to.be.greaterThan(0);
  });

  it('deserialize reconstructs from storage shape', () => {
    const original = makeSealedSpecV8();
    const doc = original.serialize();
    const restored = SealedSpecV8.deserialize(doc, { chain: Chain.MAIN });
    expect(restored).to.be.an.instanceOf(SealedSpecV8);
    expect(restored.name).to.equal('encrypted-test');
    expect(restored.encrypted.algorithm).to.equal('AES-256-GCM');
    expect(restored.encrypted.ciphertext).to.equal(original.encrypted.ciphertext);
  });

  it('deserialize strips storage-level fields (hash, height, _id)', () => {
    const doc = { ...makeSealedSpecV8().serialize(), hash: 'abc', height: 123, _id: 'mongo-id' };
    const restored = SealedSpecV8.deserialize(doc, { chain: Chain.MAIN });
    expect(Reflect.get(restored.metadata, 'hash')).to.be.undefined;
    expect(Reflect.get(restored.metadata, 'height')).to.be.undefined;
    expect(Reflect.get(restored.metadata, '_id')).to.be.undefined;
  });
});

// `deserializeSpec` asks each encrypted class whether a document is its own, in order:
// v8 claims version 8 exactly and v9 version 9 exactly, so a version no class registers
// is not read under another version's rules, and a new version's class is reached
// wherever its line is added.
describe('SealedSpecV9 — a version this class does not know is not its own', () => {
  const withVersion = (/** @type {unknown} */ version) => ({
    version,
    name: 'dispatch',
    description: 'd',
    owner: VALID_OWNER,
    instances: 3,
    ttl: 86400,
    placement: { mode: 'any', identities: [] },
    encrypted: {
      algorithm: 'AES-256-GCM', ciphertext: 'Y2lwaGVy', nonce: 'bm9uY2U=', tag: 'dGFn',
    },
  });

  it('claims a v9 document', () => {
    expect(SealedSpecV9.matchesWire(withVersion(9))).to.equal(true);
  });

  it('leaves a version it has never heard of to whoever owns it', () => {
    for (const version of [10, 11, 99]) {
      expect(SealedSpecV9.matchesWire(withVersion(version)), `version ${version}`)
        .to.equal(false);
    }
  });

  it('does not take a version that is text, the way v8 does not', () => {
    // '9' >= 9 is true — the comparison converts the string. '9' === 9 is not.
    expect(SealedSpecV9.matchesWire(withVersion('9'))).to.equal(false);
    expect(SealedSpecV8.matchesWire({ version: '8', enterprise: 'blob' })).to.equal(false);
  });

  // A detector that answers "no" does not refuse anything — it routes the document to
  // the next candidate, and after the encrypted classes that is the cleartext
  // registry. So every condition beyond identity would turn a precise refusal into
  // a misleading cleartext complaint about a document that plainly carries a sealed
  // envelope.
  //
  // Identity for v9 is the version plus the presence of `encrypted`. Nothing else can
  // carry that key: the cleartext class refuses it as an unknown property.
  it('claims a malformed envelope, so the door can say what is wrong with it', () => {
    for (const encrypted of [{}, 'sealed', null, { algorithm: 'AES-256-GCM', ciphertext: '' }]) {
      const doc = { ...withVersion(9), encrypted };
      expect(SealedSpecV9.matchesWire(doc), JSON.stringify(encrypted)).to.equal(true);
      expect(() => deserializeSpec(doc, { chain: Chain.MAIN }), JSON.stringify(encrypted)).to.throw(/encrypted/);
    }
  });

  it('leaves a cleartext v9 alone — it carries no envelope to claim', () => {
    const { encrypted, ...cleartext } = withVersion(9);
    expect(SealedSpecV9.matchesWire(cleartext)).to.equal(false);
  });

  it('sends an unknown encrypted version to the version table, which names it', () => {
    // Falling through is the point: the caller gets told which version nothing
    // handles, instead of holding a v9 that was never one.
    expect(() => deserializeSpec(withVersion(10), { chain: Chain.MAIN }))
      .to.throw(/there is no spec version 10/);
  });
});

describe('SealedSpecV9 — the sealed half is checked at the wire door', () => {
  const sealed = async () => {
    const spec = FluxAppSpecV9.fromSubmission({
      version: 9, name: 'wire-door', description: 'sealed half', owner: VALID_OWNER,
      instances: 3, ttl: 86400, contacts: { email: ['a@example.com'] },
      components: {
        web: { name: 'web', image: 'nginx:latest', cpu: 0.5, memory: 500, rootFsGb: 2 },
      },
    }, { chain: Chain.MAIN });
    const enc = await SealedSpecV9.fromSpec(spec, new InsecureTestCryptoProvider());
    return enc.serialize();
  };

  /** @param {Record<string, unknown>} doc */
  const encryptedOf = (doc) => {
    const encrypted = doc['encrypted'];
    assert(isRecord(encrypted));
    return encrypted;
  };

  it('accepts the shape a provider actually produces', async () => {
    const doc = await sealed();
    expect(() => SealedSpecV9.deserialize(doc, { chain: Chain.MAIN })).to.not.throw();
  });

  it('refuses a sealed half that is not an object', async () => {
    const doc = await sealed();
    for (const bad of ['ciphertext', 42, null, [], undefined]) {
      expect(
        () => SealedSpecV9.deserialize({ ...doc, encrypted: bad }, { chain: Chain.MAIN }),
        JSON.stringify(bad),
      ).to.throw(/encrypted/);
    }
  });

  it('refuses a sealed half missing any of its fields', async () => {
    const doc = await sealed();
    for (const field of ['algorithm', 'ciphertext', 'nonce', 'tag']) {
      const encrypted = { ...encryptedOf(doc) };
      delete encrypted[field];
      expect(
        () => SealedSpecV9.deserialize({ ...doc, encrypted }, { chain: Chain.MAIN }),
        `missing ${field}`,
      ).to.throw(new RegExp(field));
    }
  });

  it('refuses a field nobody put there', async () => {
    const doc = await sealed();
    const encrypted = { ...encryptedOf(doc), aadTag: 'smuggled' };
    expect(() => SealedSpecV9.deserialize({ ...doc, encrypted }, { chain: Chain.MAIN })).to.throw(/aadTag/);
  });

  it('refuses a cipher it does not support, rather than storing the label', async () => {
    const doc = await sealed();
    for (const alg of ['AES-128-GCM', 'rot13', 'aes-256-gcm', '']) {
      const encrypted = { ...encryptedOf(doc), algorithm: alg };
      expect(
        () => SealedSpecV9.deserialize({ ...doc, encrypted }, { chain: Chain.MAIN }),
        `algorithm ${JSON.stringify(alg)}`,
      ).to.throw(/algorithm/);
    }
  });
});

// The label rides in the open beside the ciphertext, so what stops it being rewritten
// is the authentication tag, so the tag covers it. With one supported cipher a rewrite
// is refused at the door above; the binding keeps the selector unforgeable when a second
// cipher is legitimate, and it cannot be added once anything is sealed, because changing
// what the tag covers changes what decrypts.
describe('SealedSpecV9 — the algorithm rides under the tag', () => {
  class AadCapturingProvider extends CryptoProvider {
    /** @type {Array<Uint8Array|undefined>} */
    seen = [];

    /**
     * @override
     * @param {Uint8Array<ArrayBuffer>} plaintext
     * @param {Uint8Array} [aad]
     * @returns {Promise<EncryptedPayload>}
     */
    async encrypt(plaintext, aad) {
      this.seen.push(aad);
      return {
        algorithm: 'AES-256-GCM',
        ciphertext: Buffer.from(plaintext).toString('base64'),
        nonce: 'bm9uY2U=',
        tag: 'dGFn',
      };
    }

    /**
     * @override
     * @param {EncryptedPayload} encrypted
     * @param {Uint8Array} [aad]
     * @returns {Promise<Uint8Array>}
     */
    async decrypt(encrypted, aad) {
      this.seen.push(aad);
      return Buffer.from(encrypted.ciphertext, 'base64');
    }
  }

  /** @param {string} algorithm */
  const container = (algorithm) => {
    const base = {
      metadata: {
        version: 9, name: 'aad-alg', description: 'd', owner: VALID_OWNER,
        instances: 3, ttl: 86400, placement: { mode: 'any', identities: [] },
      },
      encrypted: {
        algorithm, ciphertext: 'Y2lwaGVy', nonce: 'bm9uY2U=', tag: 'dGFn',
      },
      resources: null,
    };
    // @ts-expect-error a caller in plain JavaScript can construct with any cipher label and placement mode
    return new SealedSpecV9({ ...base, chain: Chain.MAIN });
  };

  it('puts the algorithm in the authenticated data', async () => {
    const provider = new AadCapturingProvider();
    await container('AES-256-GCM').decrypt(provider).catch(() => {});
    expect(Buffer.from(present(provider.seen[0])).toString('utf8')).to.contain('AES-256-GCM');
  });

  it('gives two ciphers two different authenticated datas', async () => {
    // Constructed rather than deserialized: the door above refuses the second cipher,
    // which is exactly why this has to be asked one level down. If the binding were
    // dropped the two would be identical and this goes red.
    const a = new AadCapturingProvider();
    const b = new AadCapturingProvider();
    await container('AES-256-GCM').decrypt(a).catch(() => {});
    await container('AES-128-GCM').decrypt(b).catch(() => {});
    expect(Buffer.from(present(a.seen[0])).toString('utf8')).to.not.equal(Buffer.from(present(b.seen[0])).toString('utf8'));
  });
});

describe('SealedSpecV9 — serialize / deserialize', () => {
  it('serialize produces v9 storage shape', () => {
    const enc = makeSealedSpecV9();
    const doc = enc.serialize();
    expect(doc.version).to.equal(9);
    expect(doc.name).to.equal('encrypted-v9-test');
    const { encrypted, resources } = doc;
    expect(encrypted).to.be.an('object');
    assert(isRecord(encrypted) && isRecord(resources));
    expect(encrypted['algorithm']).to.equal('AES-256-GCM');
    expect(resources['cpu']).to.equal(0.5);
    expect(doc['features']).to.deep.equal(V9_FEATURES);
  });

  it('serialize omits a feature summary the container does not carry', () => {
    expect(makeSealedSpecV9(V9_RESOURCES, null).serialize()).to.not.have.property('features');
  });

  it('states the pricing model of its cleartext form, v8 and v9 alike', async () => {
    const opened = await makeSealedSpecV9().decrypt(mockCryptoProvider);
    expect(makeSealedSpecV9().pricingModel).to.equal(opened.pricingModel);
    expect(makeSealedSpecV9().pricingModel).to.equal(PricingModel.UNIFIED);
    expect(makeSealedSpecV8().pricingModel).to.equal(PricingModel.CHAIN_FLOOR);
    expect(makeSealedSpecV8().pricesFlatPerApp).to.equal(false);
    expect(makeSealedSpecV8().expire).to.equal(makeSealedSpecV8().metadata.expire);
  });

  it('featureSummary answers the stored summary, which cannot be changed, or null', () => {
    const enc = makeSealedSpecV9(V9_RESOURCES, { ...V9_FEATURES, flags: ['mesh'] });
    const answer = present(enc.featureSummary());
    expect(Object.isFrozen(answer) && Object.isFrozen(answer.flags), 'frozen').to.equal(true);
    expect(answer).to.deep.equal({ ...V9_FEATURES, flags: ['mesh'] });
    expect(makeSealedSpecV9(V9_RESOURCES, null).featureSummary()).to.equal(null);
    expect(makeSealedSpecV8().featureSummary()).to.equal(null);
  });

  it('deserialize restores the feature summary, and refuses a malformed one', () => {
    const doc = makeSealedSpecV9(V9_RESOURCES, { ...V9_FEATURES, stdPortCount: 2, flags: ['httpLb'] }).serialize();
    expect(SealedSpecV9.deserialize(doc, { chain: Chain.MAIN }).featureSummary())
      .to.deep.equal({ ...V9_FEATURES, stdPortCount: 2, flags: ['httpLb'] });
    const stored = doc['features'];
    assert(isRecord(stored));
    /** @type {Array<[unknown, RegExp]>} */
    const malformed = [
      [{ ...stored, stdPortCount: -1 }, /features stdPortCount must be a non-negative integer/],
      [{ ...stored, extra: 1 }, /features has unexpected fields: extra/],
      [{ ...stored, flags: ['mesh', 'httpLb'] }, /features flags must be listed once each/],
      [{ ...stored, flags: ['warp'] }, /features flags names unknown features: warp/],
      ['mesh', /features must be an object/],
    ];
    for (const [features, pattern] of malformed) {
      expect(() => SealedSpecV9.deserialize({ ...doc, features }, { chain: Chain.MAIN }), JSON.stringify(features)).to.throw(pattern);
    }
    const { features, ...withoutFeatures } = doc;
    expect(SealedSpecV9.deserialize(withoutFeatures, { chain: Chain.MAIN }).featureSummary()).to.equal(null);
  });

  it('deserialize reconstructs from storage shape', () => {
    const original = makeSealedSpecV9();
    const doc = original.serialize();
    const restored = SealedSpecV9.deserialize(doc, { chain: Chain.MAIN });
    expect(restored).to.be.an.instanceOf(SealedSpecV9);
    expect(restored.name).to.equal('encrypted-v9-test');
    expect(restored.encrypted.algorithm).to.equal('AES-256-GCM');
    expect(present(restored.resources).cpu).to.equal(0.5);
  });

  it('reads back from a stored record carrying every field RegisteredSpec adds', () => {
    // The record is built from REGISTERED_FIELDS itself, so a field added to the
    // record is populated here without anyone remembering to: a record field that
    // reached the spec class would be refused as unknown and fail this.
    const sealed = makeSealedSpecV9();
    /** @type {import('../../src/domain/RegisteredSpec.js').RegisteredOwnFields} */
    const values = {
      hash: 'abc', height: 123, registeredAt: 1700000000, contentHash: 'sha256hex',
      identity: 'pg-a1b2c3d4', uuid: 'f00dcafe',
    };
    for (const field of REGISTERED_FIELDS) {
      expect(values, `a value for ${field}`).to.have.property(field);
    }
    const stored = new RegisteredSpec({ spec: sealed, ...values }).serialize();

    const record = RegisteredSpec.deserialize(stored, { chain: Chain.MAIN });

    for (const field of REGISTERED_FIELDS) expect(record[field], field).to.deep.equal(values[field]);
    expect(record.spec.serialize()).to.deep.equal(sealed.serialize());
  });

  it('deserialize rejects a decorated doc loudly, naming the foreign fields', () => {
    // Anything beyond the closed metadata set would leak into the AAD and
    // surface as an undiagnosable GCM failure at unseal time.
    const doc = { ...makeSealedSpecV9().serialize(), _actual: 0, _required: 1 };
    expect(() => SealedSpecV9.deserialize(doc, { chain: Chain.MAIN }))
      .to.throw(/unexpected fields on doc: _actual, _required/);
  });

  it('deserialize keeps the AAD surface identical to fromSpec', async () => {
    // Round-trip through storage must reproduce the sealed metadata exactly,
    // or GCM verification fails; this pins the closed-set symmetry.
    const original = makeSealedSpecV9();
    const restored = SealedSpecV9.deserialize(original.serialize(), { chain: Chain.MAIN });
    expect(restored.metadata).to.deep.equal(original.metadata);
    const dec = await restored.decrypt(mockCryptoProvider);
    expect(dec.name).to.equal('encrypted-v9-test');
  });

  it('serialize → deserialize → decrypt round-trips', async () => {
    const original = makeSealedSpecV9();
    const doc = original.serialize();
    const restored = SealedSpecV9.deserialize(doc, { chain: Chain.MAIN });
    const dec = await restored.decrypt(mockCryptoProvider);
    expect(dec.name).to.equal('encrypted-v9-test');
    expect(dec.version).to.equal(9);
  });

  it('placement getter derives from metadata', () => {
    const enc = makeSealedSpecV9();
    const p = enc.placement;
    expect(p.staticIp).to.equal(false);
    expect(p.dataCenter).to.equal(false);
  });

  // `resources` is the one field a node acts on without decrypting, so it is
  // also the one field its readers cannot cross-check. The AAD proves the owner
  // wrote it; only this door proves it is a number.
  describe('deserialize validates the resource summary', () => {
    const withWireResources = (/** @type {unknown} */ resources) => ({ ...makeSealedSpecV9().serialize(), resources });

    it('accepts a well-formed summary', () => {
      const doc = withWireResources({
        cpu: 1, memoryMb: 100, storageGb: 10, rootFsGb: 2, swapGb: 1, componentCount: 1,
      });
      expect(present(SealedSpecV9.deserialize(doc, { chain: Chain.MAIN }).resources).cpu).to.equal(1);
    });

    it('accepts a doc with no summary at all', () => {
      const doc = makeSealedSpecV9().serialize();
      delete doc['resources'];
      expect(SealedSpecV9.deserialize(doc, { chain: Chain.MAIN }).resources).to.equal(null);
    });

    // Unchecked, this reaches a scheduling comparison as a string and
    // hostDiskGb becomes concatenation rather than addition.
    it('rejects a numeric-looking string', () => {
      const doc = withWireResources({
        cpu: '0.5', memoryMb: 100, storageGb: 10, rootFsGb: 2, swapGb: 1, componentCount: 1,
      });
      expect(() => SealedSpecV9.deserialize(doc, { chain: Chain.MAIN }))
        .to.throw(/resources\.cpu must be a non-negative finite number, got "0\.5"/);
    });

    // A negative total would make an app look like it frees capacity.
    it('rejects a negative total', () => {
      const doc = withWireResources({
        cpu: 1, memoryMb: -5000, storageGb: 10, rootFsGb: 2, swapGb: 1, componentCount: 1,
      });
      expect(() => SealedSpecV9.deserialize(doc, { chain: Chain.MAIN })).to.throw(/resources\.memoryMb/);
    });

    it('rejects NaN and Infinity, which survive a bare typeof check', () => {
      for (const bad of [NaN, Infinity, -Infinity]) {
        const doc = withWireResources({
          cpu: bad, memoryMb: 100, storageGb: 10, rootFsGb: 2, swapGb: 1, componentCount: 1,
        });
        expect(() => SealedSpecV9.deserialize(doc, { chain: Chain.MAIN }), String(bad)).to.throw(/resources\.cpu/);
      }
    });

    it('rejects a missing field rather than reading it as zero', () => {
      const doc = withWireResources({
        cpu: 1, memoryMb: 100, storageGb: 10, rootFsGb: 2, componentCount: 1,
      });
      expect(() => SealedSpecV9.deserialize(doc, { chain: Chain.MAIN })).to.throw(/resources\.swapGb/);
    });

    it('rejects an unknown field, naming it', () => {
      const doc = withWireResources({
        cpu: 1, memoryMb: 100, storageGb: 10, rootFsGb: 2, swapGb: 1, componentCount: 1,
        totalCpu: 1,
      });
      expect(() => SealedSpecV9.deserialize(doc, { chain: Chain.MAIN }))
        .to.throw(/unexpected fields on resources: totalCpu/);
    });

    // hostDiskGb is derived on read; storing it would let a summary disagree
    // with itself, so the wire form must not carry it.
    it('rejects the derived field', () => {
      const doc = withWireResources({
        cpu: 1, memoryMb: 100, storageGb: 10, rootFsGb: 2, swapGb: 1, componentCount: 1,
        hostDiskGb: 99,
      });
      expect(() => SealedSpecV9.deserialize(doc, { chain: Chain.MAIN }))
        .to.throw(/unexpected fields on resources: hostDiskGb/);
    });

    it('rejects a non-object in the summary slot', () => {
      for (const bad of ['big', 42, [1, 2]]) {
        expect(() => SealedSpecV9.deserialize(withWireResources(bad), { chain: Chain.MAIN }), JSON.stringify(bad))
          .to.throw(/resources must be an object/);
      }
    });
  });
});

describe('CryptoProvider enforcement', () => {
  it('SealedSpecV8.decrypt rejects plain object', async () => {
    const enc = makeSealedSpecV8();
    try {
      // @ts-expect-error a caller in plain JavaScript can pass any object as the provider
    await enc.decrypt({ async decrypt() { return Buffer.from('{}'); } });
      expect.fail('should have thrown');
    } catch (e) {
      assert(e instanceof Error);
      expect(e.message).to.include('CryptoProvider');
    }
  });

  it('SealedSpecV9.decrypt rejects plain object', async () => {
    const enc = makeSealedSpecV9();
    try {
      // @ts-expect-error a caller in plain JavaScript can pass any object as the provider
    await enc.decrypt({ async decrypt() { return Buffer.from('{}'); } });
      expect.fail('should have thrown');
    } catch (e) {
      assert(e instanceof Error);
      expect(e.message).to.include('CryptoProvider');
    }
  });

  it('SealedSpecV9.fromSpec rejects plain object', async () => {
    const spec = FluxAppSpecV9.fromSubmission({
      version: 9, name: 'test', description: 'test', owner: VALID_OWNER,
      instances: 1, ttl: 86400, contacts: { email: ['a@b.com'] },
      components: { w: { name: 'w', image: 'x', cpu: 0.1, memory: 100, rootFsGb: 1, persistentStorage: { sizeGb: 1, mounts: { '/d': { source: 'd', destination: '/d' } } } } },
    }, { chain: Chain.MAIN });
    try {
      // @ts-expect-error a caller in plain JavaScript can pass any object as the provider
    await SealedSpecV9.fromSpec(spec, { async encrypt() { return {}; } });
      expect.fail('should have thrown');
    } catch (e) {
      assert(e instanceof Error);
      expect(e.message).to.include('CryptoProvider');
    }
  });
});

describe('createProviderFor + sealForStorage', () => {
  /** @type {typeof SealedSpecV9._providerFactory} */
  let originalFactory;
  beforeEach(() => { originalFactory = SealedSpecV9._providerFactory; });
  afterEach(() => { SealedSpecV9._providerFactory = originalFactory; });

  const v9Document = (name = 'seal-test') => ({
    version: 9, name, description: 'Testing sealForStorage',
    owner: VALID_OWNER, instances: 3, ttl: 2592000,
    contacts: { email: ['admin@example.com'] },
    components: {
      web: {
        name: 'web', image: 'nginx:latest', cpu: 0.5, memory: 500, rootFsGb: 2,
        persistentStorage: { sizeGb: 5, mounts: { '/data': { source: 'data', destination: '/data' } } },
      },
    },
  });
  const makeV9Spec = () => FluxAppSpecV9.fromSubmission(v9Document(), { chain: Chain.MAIN });
  const makePrivateV9Spec = () => FluxAppSpecV9.fromPrivateSubmission(v9Document(), { chain: Chain.MAIN });

  describe('createProviderFor', () => {
    it('builds a provider from the registered factory with the given name and owner', () => {
      /** @type {Array<[string, string]>} */
      const calls = [];
      SealedSpecV9.registerProvider((name, owner) => { calls.push([name, owner]); return mockCryptoProvider; });
      const provider = SealedSpecV9.createProviderFor('app1', 'owner1');
      expect(provider).to.equal(mockCryptoProvider);
      expect(calls).to.deep.equal([['app1', 'owner1']]);
    });

    it('throws when no provider is registered', () => {
      SealedSpecV9._providerFactory = null;
      expect(() => SealedSpecV9.createProviderFor('app1', 'owner1')).to.throw('No CryptoProvider registered');
    });
  });

  describe('sealForStorage', () => {
    it('seals a private v9 spec via the registered provider', async () => {
      SealedSpecV9.registerProvider(() => mockCryptoProvider);
      const enc = await sealForStorage(makePrivateV9Spec());
      expect(enc).to.be.an.instanceOf(SealedSpecV9);
      assert(enc instanceof SealedSpecV9);
      expect(enc.name).to.equal('seal-test');
      expect(present(enc.resources).componentCount).to.equal(1);
    });

    it('rejects a sub-v9 spec because legacy enterprise specs arrive pre-encrypted', async () => {
      SealedSpecV9.registerProvider(() => mockCryptoProvider);
      const v8 = await makeSealedSpecV8().decrypt(mockCryptoProvider);
      try {
        await sealForStorage(v8);
        expect.fail('should have thrown');
      } catch (e) {
        assert(e instanceof Error);
        expect(e.message).to.match(/v9\+ only/);
      }
    });

    it('refuses a plain spec: a private spec is sealed from its OpenedSpec', async () => {
      SealedSpecV9.registerProvider(() => mockCryptoProvider);
      try {
        // @ts-expect-error a caller in plain JavaScript can pass a plain spec
        await sealForStorage(makeV9Spec());
        expect.fail('should have thrown');
      } catch (e) {
        assert(e instanceof Error);
        expect(e.message).to.match(/sealed from its OpenedSpec/);
      }
    });
  });
});

describe('a decrypted spec has no wire form', () => {
  // The inner spec is private, no member hands it out, and the two members that
  // would emit a wire form are not delegated. The caller's instance is never
  // touched, since the caller may still be holding it.
  it('exposes no way to reach the inner spec', async () => {
    const dec = await makeSealedSpecV8().decrypt(mockCryptoProvider);
    expect(Reflect.get(dec, 'spec'), 'an opened spec has no raw spec accessor').to.equal(undefined);
    expect(Object.keys(dec)).to.deep.equal([]);
  });

  it('emits no wire form under any of its names', async () => {
    const dec = await makeSealedSpecV8().decrypt(mockCryptoProvider);
    // Both, not just the one with the obvious name. openedSpecIsComplete
    // pins the pair against every spec class so a third cannot appear unnoticed.
    expect(Reflect.get(dec, 'serialize')).to.equal(undefined);
    expect(Reflect.get(dec, 'allSerializations')).to.equal(undefined);
  });

  it('keeps toCanonical, because hashing stays in memory', async () => {
    const dec = await makeSealedSpecV8().decrypt(mockCryptoProvider);
    expect(dec.toCanonical()).to.be.an('object');
    expect(dec.contentHash()).to.be.a('string');
  });

  it('validates its contents without producing a blob', async () => {
    const dec = await makeSealedSpecV8().decrypt(mockCryptoProvider);
    expect(dec.validateContents({ purpose: 'gossip' }), 'no spec comes back out of the wrapper').to.equal(undefined);
  });

  it('leaves seal as the one route back to bytes, and it yields ciphertext', async () => {
    const dec = await makeSealedSpecV8().decrypt(mockCryptoProvider);
    const sealed = await dec.seal(mockCryptoProvider);
    const wire = sealed.serialize();
    expect(wire.enterprise, 'the wire form is ciphertext').to.be.a('string').and.not.empty;
    expect(JSON.stringify(wire)).to.not.include('nginx');
  });

  it('leaves an ordinary cleartext spec able to serialize', async () => {
    // An unrelated spec of the same content still serializes: the wrapper does
    // not reach outside itself.
    const dec = await makeSealedSpecV8().decrypt(mockCryptoProvider);
    const cleartext = FluxAppSpecV8.deserialize(dec.toCanonical(), { chain: Chain.MAIN });
    expect(cleartext.serialize()).to.be.an('object');
    const allSerializations = Reflect.get(cleartext, 'allSerializations');
    expect(typeof allSerializations === 'function' ? allSerializations.call(cleartext) : allSerializations)
      .to.satisfy((/** @type {unknown} */ v) => v === undefined || Array.isArray(v) || typeof v === 'object');
  });

  it('does not disturb the spec it was given', async () => {
    // The wrapper takes a spec instance; that instance must come out the far side
    // exactly as it went in, serializer included, because the caller may still be
    // holding it.
    const inner = FluxAppSpecV8.deserialize(
      (await makeSealedSpecV8().decrypt(mockCryptoProvider)).toCanonical(), { chain: Chain.MAIN });
    const before = inner.serialize();
    // eslint-disable-next-line no-new
    new OpenedSpec({ spec: inner, sealedSpec: null });
    expect(inner.serialize(), 'still serializes after being wrapped').to.deep.equal(before);
  });
});

describe('encrypted wire envelope byte caps', () => {
  // The sealed envelope every node stores and resyncs has its own byte cap, not
  // only the transport's.

  /** Grow a doc's ciphertext until the whole document is exactly `target` bytes. */
  /**
   * @param {Record<string, unknown>} doc
   * @param {number} target
   * @param {(doc: Record<string, unknown>, cipher: string) => Record<string, unknown>} setCipher
   */
  function padTo(doc, target, setCipher) {
    const size = (/** @type {unknown} */ d) => Buffer.byteLength(JSON.stringify(d), 'utf8');
    let out = setCipher(doc, '');
    const deficit = target - size(out);
    if (deficit < 0) throw new Error(`doc already exceeds ${target}`);
    out = setCipher(doc, 'A'.repeat(deficit));
    if (size(out) !== target) throw new Error('padTo missed its target');
    return out;
  }

  /**
   * @param {Record<string, unknown>} doc
   * @param {string} cipher
   */
  const setV9Cipher = (doc, cipher) => {
    const encrypted = doc['encrypted'];
    assert(isRecord(encrypted));
    return { ...doc, encrypted: { ...encrypted, ciphertext: cipher } };
  };
  /**
   * @param {Record<string, unknown>} doc
   * @param {string} cipher
   */
  const setV8Cipher = (doc, cipher) => ({ ...doc, enterprise: cipher });

  /** @param {() => unknown} fn */
  function expectTooLarge(fn) {
    try {
      fn();
      expect.fail('should have been refused');
    } catch (err) {
      expect(err).to.be.instanceOf(ValidationError);
      assert(ValidationError.isValidationError(err));
      expect(firstOf(err.errors).code).to.equal(CODES.DOCUMENT_TOO_LARGE);
      return firstOf(err.errors);
    }
    return null;
  }

  describe('v9', () => {
    const CAP = SpecConstraintsV9.maxEncryptedSpecBytes;

    it('accepts an envelope exactly on the cap', () => {
      const doc = padTo(makeSealedSpecV9().serialize(), CAP, setV9Cipher);
      expect(() => SealedSpecV9.deserialize(doc, { chain: Chain.MAIN })).to.not.throw();
    });

    it('refuses an envelope one byte over', () => {
      const doc = padTo(makeSealedSpecV9().serialize(), CAP + 1, setV9Cipher);
      const entry = expectTooLarge(() => SealedSpecV9.deserialize(doc, { chain: Chain.MAIN }));
      expect(present(present(entry).meta)['maxBytes']).to.equal(CAP);
    });

    it('derives the cap from the cleartext cap, so the two cannot drift', () => {
      // Metadata and payload are disjoint halves of a document already capped at
      // maxSerializedBytes, and only the payload is base64-expanded — so the
      // envelope is maximised at 4/3 of that cap, plus fixed overhead.
      expect(CAP).to.be.greaterThan(
        Math.ceil((SpecConstraintsV9.maxSerializedBytes * 4) / 3),
      );
      expect(CAP).to.be.lessThan(SpecConstraintsV9.maxSerializedBytes * 2);
    });
  });

  describe('v8', () => {
    const CAP = SealedSpecV8.maxWireBytes;

    it('accepts an envelope exactly on the cap', () => {
      const doc = padTo(makeSealedSpecV8().serialize(), CAP, setV8Cipher);
      expect(() => SealedSpecV8.deserialize(doc, { chain: Chain.MAIN })).to.not.throw();
    });

    it('refuses an envelope one byte over', () => {
      const doc = padTo(makeSealedSpecV8().serialize(), CAP + 1, setV8Cipher);
      const entry = expectTooLarge(() => SealedSpecV8.deserialize(doc, { chain: Chain.MAIN }));
      expect(present(present(entry).meta)['maxBytes']).to.equal(CAP);
    });

    it('clears every v8 spec on chain by orders of magnitude', () => {
      // v8 is frozen: a cap that rejected one historical spec would fork the
      // node applying it off the network on resync. 40298 bytes is the largest
      // legacy spec on chain.
      expect(CAP).to.be.greaterThan(40298 * 20);
    });
  });

  describe('ordering', () => {
    // Measuring size means JSON.stringify, which recurses. A size check running
    // before the depth check would overflow the stack while trying to reject a
    // deep document — turning a rejection into a crash. Both doors must check
    // depth first.
    /**
     * @param {Record<string, unknown>} base
     * @param {number} depth
     */
    function deeplyNested(base, depth) {
      /** @type {unknown} */
      let nested = 'leaf';
      for (let i = 0; i < depth; i += 1) nested = { n: nested };
      return { ...base, deep: nested };
    }

    // The depth guard raises a RangeError deliberately, and so does a blown
    // stack — so the type says nothing and the message is the only thing that
    // distinguishes a rejection from a crash.
    /** @param {() => unknown} fn */
    function depthRejection(fn) {
      try {
        fn();
      } catch (err) {
        assert(err instanceof Error);
        expect(err.message).to.match(/nests deeper than/);
        expect(err.message).to.not.match(/call stack/i);
        return;
      }
      expect.fail('a document this deep must be refused');
    }

    it('v9 rejects a too-deep envelope rather than overflowing on it', () => {
      depthRejection(() => SealedSpecV9.deserialize(
        deeplyNested(makeSealedSpecV9().serialize(), 20000), { chain: Chain.MAIN },
      ));
    });

    it('v8 rejects a too-deep envelope rather than overflowing on it', () => {
      depthRejection(() => SealedSpecV8.deserialize(
        deeplyNested(makeSealedSpecV8().serialize(), 20000), { chain: Chain.MAIN }));
    });
  });
});

// How a viewer gets at the cleartext is a property of how each version was
// sealed, so each class states its own.
describe('viewMechanism', () => {
  it('v9 is opened through an HPKE view, because the node sealed it and the storage key never leaves', () => {
    expect(makeSealedSpecV9().viewMechanism).to.equal(VIEW_MECHANISM.HPKE_VIEW);
  });

  it('v8 is opened with the enterprise key the owner sealed it under', () => {
    expect(makeSealedSpecV8().viewMechanism).to.equal(VIEW_MECHANISM.RSA_WRAP);
  });

  it('the two mechanisms are distinct, frozen, and the only two', () => {
    expect(Object.isFrozen(VIEW_MECHANISM)).to.equal(true);
    expect(new Set(Object.values(VIEW_MECHANISM)).size).to.equal(2);
    expect(Object.keys(VIEW_MECHANISM).sort()).to.deep.equal(['HPKE_VIEW', 'RSA_WRAP']);
  });

  // The base is abstract, so the refusal is reached through a subclass that
  // forgot to answer — which is the case the refusal exists for.
  it('a sealed spec that does not name its version answers no version fact, rather than guessing one', () => {
    class Unanswered extends SealedSpecBase {}
    // @ts-expect-error a caller in plain JavaScript can construct with partial metadata
    const spec = new Unanswered({ name: 'x', version: 9, owner: 'o' }, Chain.MAIN);
    for (const fact of ['viewMechanism', 'pricingModel', 'pricesFlatPerApp']) {
      expect(() => Reflect.get(spec, fact), fact).to.throw(/Not implemented: _versionClass/);
    }
  });
});

describe('a sealed spec answers only its own version\'s term field', () => {
  it('a sealed v8 spec has expire and no ttl; a sealed v9 spec has ttl and no expire', () => {
    const v8 = makeSealedSpecV8();
    const v9 = makeSealedSpecV9();
    expect(v8.expire).to.be.a('number');
    expect('ttl' in v8).to.equal(false);
    expect(v9.ttl).to.be.a('number');
    expect('expire' in v9).to.equal(false);
  });

  it('the base leaves the term to the version', () => {
    class Unanswered extends SealedSpecBase {}
    // @ts-expect-error a caller in plain JavaScript can construct with partial metadata
    const spec = new Unanswered({ name: 'x', version: 8, owner: 'o', expire: 22000 }, Chain.MAIN);
    const state = { registeredAt: 1, height: 1 };
    const clock = { tipBlockTime: 1, currentHeight: 1 };
    expect(() => spec.isExpired(state, clock)).to.throw(/Not implemented: isExpired/);
    expect(() => spec.expiresAt(state)).to.throw(/Not implemented: expiresAt/);
    expect(() => spec.termSeconds(state)).to.throw(/Not implemented: termSeconds/);
    expect(() => spec.remainingSeconds(state, clock)).to.throw(/Not implemented: remainingSeconds/);
  });
});

describe('a sealed v8 spec keeps its chain through decryption', () => {
  it('answers its term on the chain it was read on, sealed and opened', async () => {
    const sealed = makeSealedSpecV8(Chain.LABNET);
    const opened = await sealed.decrypt(mockCryptoProvider);
    expect(sealed.chain).to.equal(Chain.LABNET);
    expect(opened.chain).to.equal(Chain.LABNET);
    expect(sealed.termSeconds({ height: 5_000 })).to.equal(88_000 * 30);
    expect(opened.termSeconds({ height: 5_000 })).to.equal(88_000 * 30);
  });
});

describe('every spec answers its term in seconds, sealed or not', () => {
  const state = { height: 2_500_000, registeredAt: 1_000_000 };
  const clock = { currentHeight: 2_500_000 + 1000, tipBlockTime: 1_000_000 + 3600 };

  it('a sealed v8 spec answers from its cleartext expire, as its decryption does', async () => {
    const sealed = makeSealedSpecV8();
    const opened = await sealed.decrypt(mockCryptoProvider);
    const expected = subscriptionSeconds({ height: state.height, expire: sealed.expire, chain: Chain.MAIN });
    expect(sealed.termSeconds(state)).to.equal(expected);
    expect(opened.termSeconds(state)).to.equal(expected);
    expect(sealed.remainingSeconds(state, clock)).to.equal(expected - 1000 * 30);
    expect(opened.remainingSeconds(state, clock)).to.equal(expected - 1000 * 30);
  });

  it('a sealed v9 spec answers from its cleartext ttl, as its decryption does', async () => {
    const sealed = makeSealedSpecV9();
    const opened = await sealed.decrypt(mockCryptoProvider);
    expect(sealed.termSeconds(state)).to.equal(sealed.ttl);
    expect(opened.termSeconds(state)).to.equal(sealed.ttl);
    expect(sealed.remainingSeconds(state, clock)).to.equal(sealed.ttl - 3600);
    expect(opened.remainingSeconds(state, clock)).to.equal(sealed.ttl - 3600);
    expect(sealed.remainingSecondsAt(state, 1_000_000 + 3600)).to.equal(sealed.ttl - 3600);
    expect(opened.remainingSecondsAt(state, 1_000_000 + 3600)).to.equal(sealed.ttl - 3600);
  });

  it('a sealed v8 spec is credited at a time as its decryption is, from its start time', async () => {
    const sealed = makeSealedSpecV8();
    const opened = await sealed.decrypt(mockCryptoProvider);
    const length = subscriptionSeconds({ height: state.height, expire: sealed.expire, chain: Chain.MAIN });
    expect(sealed.remainingSecondsAt(state, 1_000_000 + 3600)).to.equal(length - 3600);
    expect(opened.remainingSecondsAt(state, 1_000_000 + 3600)).to.equal(length - 3600);
  });

  it('a sealed v8 spec reads its own expire, not the default lifetime', () => {
    const sealed = SealedSpecV8.deserialize({ ...makeSealedSpecV8().serialize(), expire: 5000 }, { chain: Chain.MAIN });
    expect(sealed.termSeconds(state)).to.equal(5000 * 30);
  });

  it('answers 0 remaining exactly when it answers expired', () => {
    const v8 = makeSealedSpecV8();
    const v9 = makeSealedSpecV9();
    const cancelled = SealedSpecV9.deserialize({ ...v9.serialize(), ttl: 0 }, { chain: Chain.MAIN });
    const late = { currentHeight: 9_000_000, tipBlockTime: 9e9 };
    for (const spec of [v8, v9, cancelled]) {
      for (const at of [clock, late]) {
        expect(spec.remainingSeconds(state, at) === 0).to.equal(spec.isExpired(state, at));
      }
    }
  });
});
