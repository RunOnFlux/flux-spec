import { createHash } from 'crypto';
import { assert, expect } from 'chai';
import {
  APP_EXTEND_SIGNERS, APP_SUPPORT_SIGNERS, Chain, CODES, FluxAppSpecV9, ValidationError, ValidationPurpose, appUuid,
  registrationIdentity, pgpPayloadFingerprint,
} from '@runonflux/flux-spec';
import {
  AppDecision, ConfirmedAppEventLegacy, ConfirmedAppEvent, CryptoProvider, SealedSpecV9, deserializeSpec,
} from '../../src/index.js';
import {
  decideName, RULE_VERSION, priceMoment, replacedMessage,
} from '../../src/decision/decisionRule.js';

const OWNER = '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm';
const BUYER = '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2';
const OTHER = '1MCBJn6qsy3YRY2YasdYMYdJcdhy1ev8Rd';
const NAME = 'myapp';
// Real PGP messages, as a v7 component seals its secrets and repository credentials.
const SECRETS = '-----BEGIN PGP MESSAGE-----\n\nwy4ECQMIjtW7ugwXyvXgqph3lnHu/039dNOvYD4uwBHgLj9capLE/085rfkD\nbhl20kIB0ljQWwB7yOKYhTLZsnNTb/dpyHnwsWpR7TJQYDWoAUPSga4kWgIN\nbj0Sgai7T64wIPh1JxULO71q+OvyS90DYBs=\n=Bj84\n-----END PGP MESSAGE-----\n';
const REPOAUTH = '-----BEGIN PGP MESSAGE-----\n\nwy4ECQMI/RTPSqXweyLgwzw1M8qnrMeTkgEzCDHOxduLzObnlTW+bm97lMWS\nbdZj0lABln1AC1Y7RXWdQiASAP9pRKh4/XBFr+XHGmprB9Z8OHGT1/jgBtG3\nKIFq2FRt1TwtamJo5LPVcp4b2IUY3vt4FpSLVmpOxMjqnHxs6UwctA==\n=oynt\n-----END PGP MESSAGE-----\n';

// Heights well past every block-rate change, so a v1-v8 term is `expire` blocks.
const H = 2_000_000;
const EXPIRE = 5000;
/** @typedef {import('../../src/decision/types.js').DecisionEntry} DecisionEntry */
/** @typedef {import('../../src/decision/types.js').DecisionChain} DecisionChain */
/** @typedef {import('../../src/types.js').StoredSpec} StoredSpec */

// Every block in these fixtures is stamped at ten times its height.
/** @param {number} height */
const stamp = (height) => height * 10;

/** @param {string} label */
const hashOf = (label) => createHash('sha256').update(label).digest('hex');

/** @param {Record<string, unknown>} [extra] */
const legacyComponent = (extra = {}) => ({
  name: 'web',
  description: 'c',
  repotag: 'nginx:latest',
  ports: [31_000],
  domains: [''],
  environmentParameters: [],
  commands: [],
  containerPorts: [80],
  containerData: '/data',
  cpu: 1,
  ram: 1000,
  hdd: 10,
  tiered: false,
  secrets: '',
  repoauth: '',
  ...extra,
});

/** @param {{owner?: string, name?: string, expire?: number, instances?: number}} [options] */
function v8Spec({
  owner = OWNER, name = NAME, expire = EXPIRE, instances = 3,
} = {}) {
  return deserializeSpec({
    version: 8,
    name,
    description: 'fixture',
    owner,
    instances,
    expire,
    contacts: [],
    geolocation: [],
    nodes: [],
    staticip: false,
    enterprise: '',
    compose: [legacyComponent()],
  }, { chain: Chain.MAIN });
}

/** @param {{owner?: string, component?: string, secrets?: string, repoauth?: string}} [options] */
function v7Spec({
  owner = OWNER, component = 'web', secrets = '', repoauth = '',
} = {}) {
  return deserializeSpec({
    version: 7,
    name: NAME,
    description: 'fixture',
    owner,
    instances: 3,
    expire: EXPIRE,
    contacts: [],
    geolocation: [],
    nodes: ['1.2.3.4:16127'],
    staticip: false,
    compose: [legacyComponent({ name: component, secrets, repoauth })],
  }, { chain: Chain.MAIN });
}

/** @param {Record<string, unknown> & {owner?: string, ttl?: number}} [options] */
function v9Submission({ owner = OWNER, ttl = 2_592_000, ...rest } = {}) {
  return {
    version: 9,
    name: NAME,
    description: 'fixture',
    owner,
    instances: 3,
    ttl,
    contacts: { email: ['test@example.com'] },
    components: {
      web: {
        name: 'web',
        image: 'nginx:latest',
        cpu: 1,
        memory: 1000,
        swapGb: 2,
        rootFsGb: 2,
        persistentStorage: { sizeGb: 10, mounts: {} },
        ports: { tcp_80: { containerPort: 80, hostPort: 31_000, protocol: 'tcp' } },
      },
    },
    ...rest,
  };
}

/** @param {Record<string, unknown> & {owner?: string, ttl?: number}} [options] */
const v9Spec = (options) => FluxAppSpecV9.fromSubmission(v9Submission(options), { chain: Chain.MAIN });

// A v9 app delivering content into a slot of its component's volume.
function contentSubmission() {
  const submission = v9Submission({ content: { manifest: `sha256:${hashOf('manifest')}` } });
  submission.components.web.persistentStorage = {
    sizeGb: 1,
    mounts: {
      '/etc/app.conf': {
        source: 'app.conf', destination: '/etc/app.conf', type: 'file', contentSlot: 'app-config', onUpdate: { action: 'signal', signal: 'SIGHUP' },
      },
    },
  };
  return submission;
}

// That app's document read in the clear: what a node that skipped the
// submission rule would have stored.
const clearContentSpec = () => FluxAppSpecV9.deserialize(
  FluxAppSpecV9.fromSubmission(contentSubmission(), { chain: Chain.MAIN, purpose: ValidationPurpose.INSPECTION }).serialize(), { chain: Chain.MAIN },
);

class TestCrypto extends CryptoProvider {
  /**
   * @override
   * @param {Uint8Array<ArrayBuffer>} plaintext
   */
  async encrypt(plaintext) {
    return {
      algorithm: 'AES-256-GCM', ciphertext: Buffer.from(plaintext).toString('base64'), nonce: 'n', tag: 't',
    };
  }

  /**
   * @override
   * @param {import('@runonflux/flux-spec').EncryptedPayload} encrypted
   */
  async decrypt(encrypted) {
    return Buffer.from(encrypted.ciphertext, 'base64');
  }
}

// That app sealed, with the content hash its owner signed: the cleartext's.
async function sealedContentSpec() {
  const clear = FluxAppSpecV9.fromSubmission(contentSubmission(), { chain: Chain.MAIN, purpose: ValidationPurpose.INSPECTION });
  return { spec: await SealedSpecV9.fromSpec(clear, new TestCrypto()), contentHash: clear.contentHash() };
}

/**
 * The event a message deserializes to, as the decider hands it over.
 * @param {StoredSpec} spec
 * @param {{type: 'registration'|'update', hash: string, height: number, contentHash?: ?string, extend?: boolean}} message
 */
function eventOf(spec, {
  type, hash, height, contentHash = spec.contentHash(), extend = type !== 'update',
}) {
  if (spec.version >= 9) {
    if (contentHash === null) throw new TypeError('a v2 message carries the content hash its owner signed');
    return ConfirmedAppEvent.deserialize({
      type: type === 'update' ? 'fluxappupdate' : 'fluxappregister',
      version: 2,
      appSpecifications: spec.serialize(),
      contentHash,
      hash,
      timestamp: 1,
      extend,
      signature: 'signature',
      txid: `tx-${hash}`,
      height,
      valueSat: 100,
      registeredAt: stamp(height),
      arcaneAttestation: null,
    }, { chain: Chain.MAIN });
  }
  return ConfirmedAppEventLegacy.deserialize({
    type: type === 'update' ? 'fluxappupdate' : 'fluxappregister',
    version: 1,
    appSpecifications: spec.serialize(),
    hash,
    timestamp: 1,
    signature: 'signature',
    txid: `tx-${hash}`,
    height,
    valueSat: 100,
  }, { chain: Chain.MAIN });
}

let nextTimestamp = 1;
/**
 * A stored message as the decider reads it.
 * @param {object} fields
 * @param {string} fields.label
 * @param {'registration'|'update'} [fields.type]
 * @param {number} fields.height
 * @param {number} [fields.txIndex]
 * @param {number} [fields.valueSat]
 * @param {?StoredSpec} [fields.spec]
 * @param {string[]} [fields.signers]
 * @param {?number} [fields.blockTime]
 * @param {number} [fields.timestamp]
 * @param {?string} [fields.contentHash]
 * @param {boolean} [fields.extend]
 * @returns {DecisionEntry}
 */
function entry({
  label, type = 'registration', height, txIndex = 0, valueSat = 100, spec = v8Spec(),
  signers = [OWNER], blockTime = stamp(height), timestamp = (blockTime ?? 0) * 1000 - 60_000 + (nextTimestamp++), contentHash,
  extend,
}) {
  const hash = hashOf(label);
  return {
    hash,
    type,
    timestamp,
    record: {
      txid: `tx-${hash}`, height, txIndex, valueSat, blockTime,
    },
    spec,
    event: spec ? eventOf(spec, {
      type, hash, height, ...(contentHash ? { contentHash } : {}), ...(extend === undefined ? {} : { extend }),
    }) : null,
    contentHash: null,
    signers,
    decision: null,
  };
}

/**
 * @param {Partial<DecisionChain>} [overrides]
 */
function makeChain(overrides = {}) {
  /**
   * @type {{
   *   blockTime: string[],
   *   updateFee: Array<Parameters<DecisionChain['updateFee']>[2]>,
   *   secrets: Array<Parameters<DecisionChain['historicalV7SecretsBefore']>[0]>,
   *   pricedAt: Array<{spec: StoredSpec, at: import('../../src/decision/types.js').PriceMoment}>,
   * }}
   */
  const calls = {
    blockTime: [], updateFee: [], secrets: [], pricedAt: [],
  };
  /** @type {Map<number, number>} */
  const ACTIVATION = new Map([[7, 0], [8, 0], [9, 0]]);
  /** @type {DecisionChain} */
  const chain = {
    activationHeight: (version) => ACTIVATION.get(version),
    registrationFee: async () => 10n,
    pricedAt: async (spec, at) => {
      calls.pricedAt.push({ spec, at });
      return true;
    },
    updateFee: async (spec, prevSpec, ctx) => {
      calls.updateFee.push(ctx);
      return 10n;
    },
    entitlementRefusal: async () => null,
    historicalV7SecretsBefore: async (record) => {
      calls.secrets.push(record);
      return [];
    },
    historicalV7RepoauthBefore: async () => [],
    blockTime: async (e) => {
      calls.blockTime.push(e.hash);
      return stamp(e.record.height);
    },
    blockTimeAtHeight: async (height) => stamp(height),
    ...overrides,
  };
  return { chain, calls };
}

/**
 * @param {DecisionEntry[]} entries
 * @param {DecisionChain} [chain]
 * @param {number} [from]
 */
async function decide(entries, chain = makeChain().chain, from = 0) {
  return decideName({
    name: NAME, entries, from, chain,
  });
}

/** @param {import('../../src/decision/types.js').DecideNameResult} result */
const verdicts = (result) => result.decisions.map((d) => (d.decision === 'applied' ? 'applied' : d.reason));

// Where a v1-v8 term registered at H ends, as the spec measures it.
const legacyEnd = () => {
  const { height } = v8Spec().expiresAt({ registeredAt: null, height: H });
  assert.isDefined(height, 'a v1-v8 term ends at a height');
  return height;
};

// The pieces a quote reads to price an update as the rule does.
describe('priceMoment and replacedMessage', () => {
  it('prices at the signed time in whole seconds and the given height', () => {
    expect(priceMoment({ timestamp: 1_700_000_000_999, height: H })).to.deep.equal({ time: 1_700_000_000, height: H });
  });

  it('reads a v9 message it replaces: its term start, the moment it was bought at, and the later of its block and its signing', () => {
    const replaced = replacedMessage({
      timestamp: 1_700_000_200_000, height: H, version: 9, termStart: 1_700_000_100, blockTime: 1_700_000_150,
    });
    expect(replaced).to.deep.equal({
      prevAt: { time: 1_700_000_200, height: H }, prevRegisteredAt: 1_700_000_100, signAfter: 1_700_000_200_000,
    });
  });

  it('reads a v1-v8 message it replaces by its block alone, its term from that block when none was recorded', () => {
    const replaced = replacedMessage({
      timestamp: 1_900_000_000_000, height: H, version: 8, termStart: null, blockTime: 1_700_000_150,
    });
    expect(replaced.prevRegisteredAt).to.equal(1_700_000_150);
    expect(replaced.signAfter).to.equal(1_700_000_150_000);
  });
});

describe('decisionRule', () => {
  describe('a registration', () => {
    it('is applied with a uuid minted from its name and message hash, an identity from that uuid, and its term starting at its block', async () => {
      for (const spec of [v8Spec(), v9Spec()]) {
        // eslint-disable-next-line no-await-in-loop
        const result = await decide([entry({ label: `r${spec.version}`, height: H, spec })]);
        const [d] = result.decisions;
        const uuid = appUuid(NAME, hashOf(`r${spec.version}`));
        assert.exists(uuid);
        expect(d).to.include({
          hash: hashOf(`r${spec.version}`), name: NAME, decision: 'applied', uuid, identity: registrationIdentity(uuid), termStart: stamp(H), fee: '10', ruleVersion: RULE_VERSION,
        });
        expect(result.blocked).to.equal(null);
        expect(d).to.be.instanceOf(AppDecision);
      }
    });

    it('is refused as invalid when its name has an identity\'s form', async () => {
      const elsewhere = appUuid('elsewhere', hashOf('elsewhere'));
      assert.exists(elsewhere);
      const reserved = registrationIdentity(elsewhere);
      assert.exists(reserved);
      const result = await decide([entry({ label: 'r', height: H, spec: v8Spec({ name: reserved }) })]);
      expect(verdicts(result)).to.deep.equal(['invalid']);
    });

    it('is refused while the name is held by a live app, and applied once that app has expired', async () => {
      const result = await decide([
        entry({ label: 'first', height: H }),
        entry({ label: 'held', height: H + 500 }),
        entry({ label: 'after', height: legacyEnd() + 100 }),
      ]);
      expect(verdicts(result)).to.deep.equal(['applied', 'name-held', 'applied']);
      expect(result.decisions[2]?.uuid).to.equal(appUuid(NAME, hashOf('after')));
    });

    it('is refused when it pays less than the fee, or no fee is in force', async () => {
      expect(verdicts(await decide([entry({ label: 'r', height: H, valueSat: 9 })]))).to.deep.equal(['underpaid']);
      const { chain } = makeChain({ registrationFee: async () => 0n });
      expect(verdicts(await decide([entry({ label: 'r', height: H })], chain))).to.deep.equal(['pricing-unavailable']);
    });

    it('is refused when its owner is not entitled to its features', async () => {
      const { chain } = makeChain({ entitlementRefusal: async () => 'fluxid not entitled to use: mesh' });
      expect(verdicts(await decide([entry({ label: 'r', height: H })], chain))).to.deep.equal(['not-entitled']);
    });

    it('is refused when its spec does not parse, or its version is not active at its height', async () => {
      expect(verdicts(await decide([entry({ label: 'r', height: H, spec: null })]))).to.deep.equal(['invalid']);
      const { chain } = makeChain({ activationHeight: () => H + 1 });
      expect(verdicts(await decide([entry({ label: 'r', height: H })], chain))).to.deep.equal(['not-activated']);
      for (const never of [null, undefined]) {
        const { chain: unscheduled } = makeChain({ activationHeight: () => never });
        expect(verdicts(await decide([entry({ label: 'r', height: H })], unscheduled)), String(never)).to.deep.equal(['not-activated']);
      }
    });
  });

  describe('a v9 message', () => {
    it('is refused when its payment block is stamped more than an hour after its signing; a v8 message is not', async () => {
      const paid = stamp(H) * 1000;
      const late = (await decide([entry({ label: 'r', height: H, spec: v9Spec(), timestamp: paid - 61 * 60 * 1000 })])).decisions;
      expect(late[0]?.reason).to.equal('paid-late');
      const inTime = (await decide([entry({ label: 'r', height: H, spec: v9Spec(), timestamp: paid - 60 * 60 * 1000 })])).decisions;
      expect(inTime[0]?.decision).to.equal('applied');
      const legacy = (await decide([entry({ label: 'r', height: H, timestamp: paid - 61 * 60 * 1000 })])).decisions;
      expect(legacy[0]?.decision).to.equal('applied');
    });

    it('is refused when it is signed more than five minutes after its payment block; a v8 message is not', async () => {
      const paid = stamp(H) * 1000;
      const ahead = (await decide([entry({ label: 'r', height: H, spec: v9Spec(), timestamp: paid + 5 * 60 * 1000 + 1 })])).decisions;
      expect(ahead[0]?.reason).to.equal('dated-ahead');
      const atLimit = (await decide([entry({ label: 'r', height: H, spec: v9Spec(), timestamp: paid + 5 * 60 * 1000 })])).decisions;
      expect(atLimit[0]?.decision).to.equal('applied');
      const legacy = (await decide([entry({ label: 'r', height: H, timestamp: paid + 60 * 60 * 1000 })])).decisions;
      expect(legacy[0]?.decision).to.equal('applied');
    });

    it('is priced at its signed time and its confirming block', async () => {
      let asked = null;
      const { chain } = makeChain({
        registrationFee: async (spec, at) => {
          asked = at;
          return 10n;
        },
      });
      await decide([entry({
        label: 'r', height: H, spec: v9Spec(), timestamp: stamp(H) * 1000 - 90_500,
      })], chain);
      expect(asked).to.deep.equal({ time: stamp(H) - 91, height: H });
    });

    it('is refused as invalid when it is readable and carries content in the clear; a sealed one carrying content is applied', async () => {
      const clear = (await decide([entry({ label: 'r', height: H, spec: clearContentSpec() })])).decisions;
      expect(clear[0]?.reason).to.equal('invalid');
      const sealed = (await decide([entry({ label: 'r', height: H, ...await sealedContentSpec() })])).decisions;
      expect(sealed[0]?.decision).to.equal('applied');
    });
  });

  describe('the name hold', () => {
    const HOLD_BLOCKS = (30 * 24 * 60 * 60) / 10;

    it('refuses another owner the name within 30 days of the last app\'s term end, and takes the last owner, and anyone after 30 days', async () => {
      const soon = await decide([entry({ label: 'first', height: H }), entry({ label: 'again', height: legacyEnd() + 100, signers: [OTHER], spec: v8Spec({ owner: OTHER }) })]);
      expect(verdicts(soon)).to.deep.equal(['applied', 'name-reserved']);
      const own = await decide([entry({ label: 'first', height: H }), entry({ label: 'again', height: legacyEnd() + 100 })]);
      expect(verdicts(own)).to.deep.equal(['applied', 'applied']);
      const later = await decide([entry({ label: 'first', height: H }), entry({ label: 'again', height: legacyEnd() + HOLD_BLOCKS + 100, signers: [OTHER], spec: v8Spec({ owner: OTHER }) })]);
      expect(verdicts(later)).to.deep.equal(['applied', 'applied']);
    });

    it('judges the hold at the registration\'s block time when neither record carries one', async () => {
      /**
       * @param {string} label
       * @param {number} height
       * @param {{signers?: string[], spec?: StoredSpec}} [over]
       */
      const untimed = (label, height, over = {}) => entry({
        label, height, blockTime: null, timestamp: stamp(height) * 1000 - 60_000, ...over,
      });
      const other = { signers: [OTHER], spec: v8Spec({ owner: OTHER }) };
      /** @param {number} height */
      const at = (height) => decide([untimed('first', H), untimed('again', height, other)]);
      expect(verdicts(await at(legacyEnd() + HOLD_BLOCKS + 100))).to.deep.equal(['applied', 'applied']);
      expect(verdicts(await at(legacyEnd() + HOLD_BLOCKS - 100))).to.deep.equal(['applied', 'name-reserved']);
    });

    it('still holds the name just before the 30 days are up', async () => {
      const late = await decide([entry({ label: 'first', height: H }), entry({ label: 'again', height: legacyEnd() + HOLD_BLOCKS - 100, signers: [OTHER], spec: v8Spec({ owner: OTHER }) })]);
      expect(verdicts(late)).to.deep.equal(['applied', 'name-reserved']);
    });

    it('holds the name of a sealed v9 app for 30 days after its term ends', async () => {
      // the term ends ttl seconds after the registration's block time, stamp(H)
      const endHeight = H + 2_592_000 / 10;
      const sealed = async () => entry({ label: 'first', height: H, ...await sealedContentSpec() });
      /** @param {number} height */
      const other = (height) => entry({ label: 'again', height, signers: [OTHER], spec: v8Spec({ owner: OTHER }) });
      expect(verdicts(await decide([await sealed(), other(endHeight + 100)]))).to.deep.equal(['applied', 'name-reserved']);
      expect(verdicts(await decide([await sealed(), other(endHeight + HOLD_BLOCKS + 100)]))).to.deep.equal(['applied', 'applied']);
    });

    it('holds a cancelled v9 app\'s name for 30 days from the cancellation', async () => {
      const cancelledAt = H + 1000;
      const registered = v9Spec();
      // a cancellation is priced free, so it keeps the term it ends
      const { chain } = makeChain({ updateFee: async (spec) => (spec.isCancellation ? 0n : 10n) });
      /** @param {number} height */
      const at = (height) => decide([
        entry({ label: 'first', height: H, spec: registered }),
        entry({ label: 'cancel', type: 'update', height: cancelledAt, spec: registered.cancellation() }),
        entry({ label: 'again', height, signers: [OTHER], spec: v8Spec({ owner: OTHER }) }),
      ], chain);
      expect(verdicts(await at(cancelledAt + HOLD_BLOCKS - 100))).to.deep.equal(['applied', 'applied', 'name-reserved']);
      expect(verdicts(await at(cancelledAt + HOLD_BLOCKS + 100))).to.deep.equal(['applied', 'applied', 'applied']);
    });

    it('judges nothing below the v9 height or on a chain with none, and reads a v1-v8 term\'s end as its end height\'s block time', async () => {
      const again = () => entry({ label: 'again', height: legacyEnd() + 100, signers: [OTHER], spec: v8Spec({ owner: OTHER }) });
      const { chain } = makeChain({ activationHeight: (version) => new Map([[7, 0], [8, 0], [9, legacyEnd() + 200]]).get(version) });
      expect(verdicts(await decide([entry({ label: 'first', height: H }), again()], chain))).to.deep.equal(['applied', 'applied']);
      const { chain: atIt } = makeChain({ activationHeight: (version) => new Map([[7, 0], [8, 0], [9, legacyEnd() + 100]]).get(version) });
      expect(verdicts(await decide([entry({ label: 'first', height: H }), again()], atIt))).to.deep.equal(['applied', 'name-reserved']);
      const { chain: unscheduled } = makeChain({ activationHeight: (version) => new Map([[7, 0], [8, 0], [9, null]]).get(version) });
      expect(verdicts(await decide([entry({ label: 'first', height: H }), again()], unscheduled))).to.deep.equal(['applied', 'applied']);
      /** @type {number[]} */
      const heights = [];
      const { chain: reading } = makeChain({ blockTimeAtHeight: async (h) => { heights.push(h); return stamp(h); } });
      await decide([entry({ label: 'first', height: H }), again()], reading);
      expect(heights).to.deep.equal([legacyEnd()]);
    });
  });

  describe('component secrets', () => {
    it('refuses secrets another owner used in a message mined before, asking for those mined before this message', async () => {
      const { chain, calls } = makeChain({ historicalV7SecretsBefore: async (record) => { calls.secrets.push(record); return [{ owner: OTHER, secrets: SECRETS }]; } });
      const result = await decide([entry({ label: 'r', height: H, spec: v7Spec({ secrets: SECRETS }) })], chain);
      expect(verdicts(result)).to.deep.equal(['secrets-conflict']);
      expect(calls.secrets[0]?.height).to.equal(H);
    });

    it('lets an update keep the secrets its own app carries, whoever it names as owner', async () => {
      const result = await decide([
        entry({ label: 'r', height: H, spec: v7Spec({ secrets: SECRETS }) }),
        entry({ label: 'u', type: 'update', height: H + 100, spec: v7Spec({ owner: BUYER, secrets: SECRETS }) }),
      ]);
      expect(verdicts(result)).to.deep.equal(['applied', 'applied']);
    });

    it('refuses a registration carrying secrets an earlier app of the name still holds', async () => {
      const result = await decide([
        entry({ label: 'r1', height: H, spec: v7Spec({ secrets: SECRETS }) }),
        entry({ label: 'r2', height: legacyEnd() + 100, spec: v7Spec({ secrets: SECRETS }) }),
      ]);
      expect(verdicts(result)).to.deep.equal(['applied', 'secrets-conflict']);
    });

    it('judges each earlier use by the fingerprint its read carries, never fingerprinting its value again', async () => {
      const OTHER_SECRETS = '-----BEGIN PGP MESSAGE-----\n\nnot sealed for this app\n-----END PGP MESSAGE-----\n';
      let reads = 0;
      /** @param {string} owner @param {string} value */
      const use = (owner, value) => ({ owner, fingerprint: pgpPayloadFingerprint(value), get secrets() { reads += 1; return value; } });
      const read = [use(OTHER, SECRETS), use(OWNER, OTHER_SECRETS)];
      const { chain } = makeChain({ historicalV7SecretsBefore: async () => [...read] });
      const result = await decide([
        entry({ label: 'r', height: H, spec: v7Spec({ secrets: OTHER_SECRETS }) }),
        entry({ label: 'u', type: 'update', height: H + 100, spec: v7Spec({ secrets: SECRETS }) }),
        entry({ label: 'v', type: 'update', height: H + 200, spec: v7Spec({ secrets: OTHER_SECRETS }) }),
      ], chain);
      expect(verdicts(result)).to.deep.equal(['applied', 'secrets-conflict', 'applied']);
      expect(reads).to.equal(0);
    });

    it('reads each spec\'s secrets once, however many later messages of the name meet them', async () => {
      /** @type {Map<string, number>} */
      const reads = new Map();
      /** @template {object} T @param {string} label @param {T} spec @returns {T} */
      const counted = (label, spec) => new Proxy(spec, {
        get(target, key) {
          const value = Reflect.get(target, key);
          if (key === 'getComponentSecrets') reads.set(label, (reads.get(label) ?? 0) + 1);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
      const labels = ['r', 'u1', 'u2', 'u3'];
      const result = await decide(labels.map((label, i) => entry({
        label, type: i === 0 ? 'registration' : 'update', height: H + (100 * i), spec: counted(label, v7Spec({ secrets: SECRETS })),
      })));
      expect(verdicts(result)).to.deep.equal(['applied', 'applied', 'applied', 'applied']);
      expect(Object.fromEntries(reads)).to.deep.equal({ r: 1, u1: 1, u2: 1, u3: 1 });
    });
  });

  describe('component repository credentials', () => {
    it('refuses credentials another owner used in a message mined before, asking for those mined before this message', async () => {
      /** @type {import('../../src/decision/types.js').DecisionPaymentRecord[]} */
      const asked = [];
      const { chain } = makeChain({ historicalV7RepoauthBefore: async (record) => { asked.push(record); return [{ owner: OTHER, repoauth: REPOAUTH }]; } });
      const result = await decide([entry({ label: 'r', height: H, spec: v7Spec({ repoauth: REPOAUTH }) })], chain);
      expect(verdicts(result)).to.deep.equal(['repoauth-conflict']);
      expect(asked[0]?.height).to.equal(H);
    });

    it('lets the owner\'s apps share their credentials', async () => {
      const { chain } = makeChain({ historicalV7RepoauthBefore: async () => [{ owner: OWNER, repoauth: REPOAUTH }] });
      const result = await decide([entry({ label: 'r', height: H, spec: v7Spec({ repoauth: REPOAUTH }) })], chain);
      expect(verdicts(result)).to.deep.equal(['applied']);
    });
  });

  describe('an update', () => {
    it('carries its registration\'s uuid and identity, and starts a new term when it paid for one', async () => {
      const result = await decide([
        entry({ label: 'r', height: H }),
        entry({ label: 'u', type: 'update', height: H + 100 }),
      ]);
      const [, d] = result.decisions;
      const uuid = appUuid(NAME, hashOf('r'));
      assert.exists(uuid);
      expect(d).to.include({
        decision: 'applied', uuid, identity: registrationIdentity(uuid), termStart: stamp(H + 100),
      });
      expect(d, 'a decision states no registration version').to.not.have.property('registrationVersion');
    });

    it('keeps the term it supersedes when it was free', async () => {
      const { chain } = makeChain({ updateFee: async () => 0n });
      const result = await decide([
        entry({ label: 'r', height: H, spec: v9Spec() }),
        entry({ label: 'u', type: 'update', height: H + 100, spec: v9Spec() }),
      ], chain);
      expect(result.decisions[1]).to.include({ decision: 'applied', termStart: stamp(H), fee: '0' });
    });

    it('starts a new term at its signed time when it renews, whatever it cost', async () => {
      const { chain } = makeChain({ updateFee: async () => 0n });
      const result = await decide([
        entry({ label: 'r', height: H, spec: v9Spec() }),
        entry({
          label: 'u', type: 'update', height: H + 100, spec: v9Spec(), extend: true, timestamp: stamp(H + 100) * 1000 - 30_000,
        }),
      ], chain);
      expect(result.decisions[1]).to.include({ decision: 'applied', termStart: stamp(H + 100) - 30, fee: '0' });
    });

    it('starts a v9 term it paid for at its signed time, not its block', async () => {
      const result = await decide([
        entry({ label: 'r', height: H, spec: v9Spec() }),
        entry({
          label: 'u', type: 'update', height: H + 100, spec: v9Spec(), timestamp: stamp(H + 100) * 1000 - 30_500,
        }),
      ]);
      expect(result.decisions[1]).to.include({ decision: 'applied', termStart: stamp(H + 100) - 31 });
    });

    it('asks for a renewal\'s price only when its event renews', async () => {
      const { chain, calls } = makeChain();
      await decide([
        entry({ label: 'r', height: H, spec: v9Spec() }),
        entry({
          label: 'renew', type: 'update', height: H + 100, spec: v9Spec(), extend: true,
        }),
        entry({ label: 'change', type: 'update', height: H + 200, spec: v9Spec() }),
      ], chain);
      expect(calls.updateFee.map((ctx) => ctx.extend)).to.deep.equal([true, false]);
    });

    // Its term starts at its signed time, so it is stamped after the message it
    // replaces was both signed and mined.
    describe('stamped before the message it replaces', () => {
      const regAt = stamp(H) * 1000;

      it('is refused when signed at or before the block of the message it replaces', async () => {
        for (const offset of [0, -1_000]) {
          // eslint-disable-next-line no-await-in-loop
          const result = await decide([
            entry({ label: 'r', height: H, spec: v9Spec() }),
            entry({
              label: `u${offset}`, type: 'update', height: H + 100, spec: v9Spec(), timestamp: regAt + offset,
            }),
          ]);
          expect(verdicts(result), String(offset)).to.deep.equal(['applied', 'stamped-early']);
        }
      });

      it('is applied when signed a millisecond after it', async () => {
        const result = await decide([
          entry({ label: 'r', height: H, spec: v9Spec() }),
          entry({
            label: 'u', type: 'update', height: H + 100, spec: v9Spec(), timestamp: regAt + 1,
          }),
        ]);
        expect(verdicts(result)).to.deep.equal(['applied', 'applied']);
      });

      it('is refused when signed before a v9 predecessor\'s own signed time, though after its block', async () => {
        const result = await decide([
          entry({
            label: 'r', height: H, spec: v9Spec(), timestamp: regAt + 4 * 60 * 1000,
          }),
          entry({
            label: 'u', type: 'update', height: H + 100, spec: v9Spec(), timestamp: regAt + 60 * 1000,
          }),
        ]);
        expect(verdicts(result)).to.deep.equal(['applied', 'stamped-early']);
      });

      it('reads only the block of a v8 predecessor, whose signed time no rule bounds', async () => {
        const result = await decide([
          entry({ label: 'r', height: H, timestamp: regAt + 24 * 60 * 60 * 1000 }),
          entry({
            label: 'u', type: 'update', height: H + 100, spec: v9Spec(), timestamp: regAt + 1,
          }),
        ]);
        expect(verdicts(result)).to.deep.equal(['applied', 'applied']);
      });

      it('does not apply to a v8 update', async () => {
        const result = await decide([
          entry({ label: 'r', height: H }),
          entry({
            label: 'u', type: 'update', height: H + 100, timestamp: regAt - 1_000,
          }),
        ]);
        expect(verdicts(result)).to.deep.equal(['applied', 'applied']);
      });
    });

    it('credits a v8 term recorded without a start from the block of the message that began it', async () => {
      const { chain, calls } = makeChain();
      await decide([
        entry({
          label: 'r', height: H, blockTime: null, timestamp: stamp(H) * 1000 - 60_000,
        }),
        entry({ label: 'u', type: 'update', height: H + 100, spec: v9Spec() }),
      ], chain);
      expect(calls.updateFee[0]?.prevRegisteredAt).to.equal(stamp(H));
    });

    it('asks for no renewal for a v1-v8 update, whose event carries no extend', async () => {
      const { chain, calls } = makeChain();
      await decide([
        entry({ label: 'r', height: H }),
        entry({ label: 'u', type: 'update', height: H + 100 }),
      ], chain);
      expect(calls.updateFee[0]?.extend).to.equal(false);
    });

    it('is refused as pricing-unavailable when its regime has no price at its block, though it would cost nothing', async () => {
      const { chain, calls } = makeChain({ updateFee: async () => 0n });
      chain.pricedAt = async (spec, at) => {
        calls.pricedAt.push({ spec, at });
        return at.height >= H + 200;
      };
      const unpriced = v9Spec();
      const result = await decide([
        entry({ label: 'r', height: H }),
        entry({ label: 'u', type: 'update', height: H + 100, spec: unpriced }),
        entry({ label: 'later', type: 'update', height: H + 200, spec: v9Spec() }),
      ], chain);
      expect(verdicts(result)).to.deep.equal(['applied', 'pricing-unavailable', 'applied']);
      expect(calls.pricedAt[0]?.spec, 'asked of the update').to.equal(unpriced);
      expect(calls.pricedAt[0]?.at.height, 'at its confirming height').to.equal(H + 100);
    });

    it('is refused with nothing to update when it comes before its registration, in the same block', async () => {
      const result = await decide([
        entry({ label: 'u', type: 'update', height: H, txIndex: 1 }),
        entry({ label: 'r', height: H, txIndex: 2 }),
      ]);
      expect(verdicts(result)).to.deep.equal(['nothing-to-update', 'applied']);
    });

    it('is judged against the owner its predecessor names, so a transfer binds the updates after it', async () => {
      // Two updates in one block: the first hands the app to BUYER, the second is
      // signed by the old owner. In chain order the second is unauthorized.
      const result = await decide([
        entry({ label: 'r', height: H }),
        entry({
          label: 'transfer', type: 'update', height: H + 100, txIndex: 1, spec: v8Spec({ owner: BUYER }),
        }),
        entry({
          label: 'late', type: 'update', height: H + 100, txIndex: 2, spec: v8Spec({ owner: OWNER }), signers: [OWNER],
        }),
      ]);
      expect(verdicts(result)).to.deep.equal(['applied', 'applied', 'unauthorized']);
    });

    it('is authorized by a support address in force at its height when the app is a marketplace deployment', async () => {
      const [support] = APP_SUPPORT_SIGNERS.at(Chain.MAIN, H + 100);
      assert.exists(support, 'a support address is in force');
      const marketplaceName = 'wordpress1735018430692';
      /** @param {string} name */
      const appOf = (name) => [
        entry({ label: `r-${name}`, height: H, spec: v8Spec({ name }) }),
        entry({
          label: `u-${name}`, type: 'update', height: H + 100, signers: [support], spec: v8Spec({ name }),
        }),
      ];
      expect(verdicts(await decide(appOf(marketplaceName)))).to.deep.equal(['applied', 'applied']);
      expect(verdicts(await decide(appOf(NAME)))).to.deep.equal(['applied', 'unauthorized']);
    });

    it('is authorized by a renewal address in force at its height when it changes nothing but expire', async () => {
      const [renewer] = APP_EXTEND_SIGNERS.at(Chain.MAIN, H + 100);
      assert.exists(renewer, 'a renewal address is in force');
      const renewal = await decide([
        entry({ label: 'r', height: H }),
        entry({
          label: 'renew', type: 'update', height: H + 100, signers: [renewer], spec: v8Spec({ expire: EXPIRE * 2 }),
        }),
      ]);
      expect(verdicts(renewal)).to.deep.equal(['applied', 'applied']);
      const changed = await decide([
        entry({ label: 'r', height: H }),
        entry({
          label: 'renew', type: 'update', height: H + 100, signers: [renewer], spec: v8Spec({ expire: EXPIRE * 2, instances: 5 }),
        }),
      ]);
      expect(verdicts(changed)).to.deep.equal(['applied', 'unauthorized']);
    });

    it('is judged against an expired predecessor, so a renewal after expiry is decided and not dropped', async () => {
      const result = await decide([
        entry({ label: 'r', height: H }),
        entry({ label: 'renewal', type: 'update', height: legacyEnd() + 1000 }),
      ]);
      expect(verdicts(result)).to.deep.equal(['applied', 'applied']);
    });

    it('is refused when it is not compatible with its predecessor', async () => {
      const lower = await decide([
        entry({ label: 'r', height: H }),
        entry({ label: 'down', type: 'update', height: H + 100, spec: v7Spec() }),
      ]);
      expect(verdicts(lower)).to.deep.equal(['applied', 'incompatible']);
      const renamed = await decide([
        entry({ label: 'r', height: H, spec: v7Spec() }),
        entry({ label: 'rename', type: 'update', height: H + 100, spec: v7Spec({ component: 'api' }) }),
      ]);
      expect(verdicts(renamed)).to.deep.equal(['applied', 'incompatible']);
    });

    it('is refused when it underpays, or asks for nothing with its free updates spent', async () => {
      expect(verdicts(await decide([
        entry({ label: 'r', height: H }),
        entry({ label: 'u', type: 'update', height: H + 100, valueSat: 9 }),
      ]))).to.deep.equal(['applied', 'underpaid']);

      const { chain } = makeChain({ updateFee: async () => null });
      expect(verdicts(await decide([
        entry({ label: 'r', height: H }),
        entry({ label: 'u', type: 'update', height: H + 100 }),
      ], chain))).to.deep.equal(['applied', 'free-allowance-spent']);
    });

    it('is priced at its signed time and confirming block, crediting the term its predecessor holds', async () => {
      const { chain, calls } = makeChain();
      await decide([
        entry({
          label: 'r', height: H, spec: v9Spec(), timestamp: stamp(H) * 1000 - 60_000,
        }),
        entry({
          label: 'u', type: 'update', height: H + 100, spec: v9Spec(), timestamp: stamp(H + 100) * 1000 - 60_000,
        }),
      ], chain);
      expect(calls.updateFee[0]?.at).to.deep.equal({ time: stamp(H + 100) - 60, height: H + 100 });
      expect(calls.updateFee[0]?.prevAt).to.deep.equal({ time: stamp(H) - 60, height: H });
      expect(calls.updateFee[0]?.prevRegisteredAt).to.equal(stamp(H));
    });

    it('counts only the applied updates before it for the free-update limit, at their block times', async () => {
      let events = null;
      const { chain } = makeChain({
        updateFee: async (spec, prevSpec, ctx) => {
          if (ctx.at.height === H + 300) events = await ctx.recentEvents();
          return ctx.at.height === H + 200 ? null : 10n;
        },
      });
      await decide([
        entry({ label: 'r', height: H }),
        entry({ label: 'u1', type: 'update', height: H + 100 }),
        entry({ label: 'refusedU', type: 'update', height: H + 200 }),
        entry({ label: 'u2', type: 'update', height: H + 300 }),
        entry({ label: 'later', type: 'update', height: H + 400 }),
      ], chain);
      expect(events).to.deep.equal([{ type: 'fluxappupdate', timestamp: stamp(H + 100) * 1000 }]);
    });

    it('counts only the updates to its own app, not to an earlier app registered under the name', async () => {
      const again = legacyEnd() + 100;
      let events = null;
      const { chain } = makeChain({
        updateFee: async (spec, prevSpec, ctx) => {
          if (ctx.at.height === again + 100) events = await ctx.recentEvents();
          return 10n;
        },
      });
      const result = await decide([
        entry({ label: 'r1', height: H }),
        entry({ label: 'u1', type: 'update', height: H + 100 }),
        entry({ label: 'r2', height: again }),
        entry({ label: 'u2', type: 'update', height: again + 50 }),
        entry({ label: 'u3', type: 'update', height: again + 100 }),
      ], chain);
      expect(verdicts(result)).to.deep.equal(['applied', 'applied', 'applied', 'applied', 'applied']);
      expect(events).to.deep.equal([{ type: 'fluxappupdate', timestamp: stamp(again + 50) * 1000 }]);
    });
  });

  it('refuses a message carrying the signed timestamp of an earlier one for the name as a replay', async () => {
    const result = await decide([
      entry({ label: 'r', height: H, timestamp: 7 }),
      entry({ label: 'u', type: 'update', height: H + 100, timestamp: 8 }),
      entry({ label: 'replay', type: 'update', height: H + 200, timestamp: 7 }),
    ]);
    expect(verdicts(result)).to.deep.equal(['applied', 'applied', 'replayed']);
  });

  it('refuses a replay of a refused message too', async () => {
    const result = await decide([
      entry({ label: 'u', type: 'update', height: H - 50, timestamp: 9 }),
      entry({ label: 'r', height: H }),
      entry({ label: 'replay', type: 'update', height: H + 100, timestamp: 9 }),
    ]);
    expect(verdicts(result)).to.deep.equal(['nothing-to-update', 'applied', 'replayed']);
  });

  it('refuses a message whose payment is voided as unclaimed, before any other rule, and decides the name on from there', async () => {
    const voided = entry({ label: 'v', height: H - 100, spec: null });
    voided.record.voided = true;

    const result = await decide([voided, entry({ label: 'r', height: H })]);

    expect(verdicts(result)).to.deep.equal(['unclaimed', 'applied']);
    expect(result.decisions[0]).to.include({ decision: 'refused', reason: 'unclaimed', hash: hashOf('v') });
  });

  describe('a rule this node cannot evaluate', () => {
    it('stops the walk before the message, leaving it and every later one undecided', async () => {
      const failure = new Error('price history not in force');
      const { chain } = makeChain({
        updateFee: async (spec, prevSpec, ctx) => {
          if (ctx.at.height === H + 100) throw failure;
          return 10n;
        },
      });
      const result = await decide([
        entry({ label: 'r', height: H }),
        entry({ label: 'u', type: 'update', height: H + 100 }),
        entry({ label: 'later', type: 'update', height: H + 200 }),
      ], chain);
      expect(verdicts(result)).to.deep.equal(['applied']);
      expect(result.blocked).to.deep.equal({ hash: hashOf('u'), error: failure });
    });

    it('is not a spec the library refuses, which is refused as invalid and the walk goes on', async () => {
      const invalid = new ValidationError([{ path: ['ttl'], code: CODES.INVALID_VALUE, message: 'bad spec' }]);
      const { chain } = makeChain({
        updateFee: async (spec, prevSpec, ctx) => {
          if (ctx.at.height === H + 100) throw invalid;
          return 10n;
        },
      });
      const result = await decide([
        entry({ label: 'r', height: H }),
        entry({ label: 'u', type: 'update', height: H + 100 }),
        entry({ label: 'next', type: 'update', height: H + 200 }),
      ], chain);
      expect(verdicts(result)).to.deep.equal(['applied', 'invalid', 'applied']);
    });
  });

  it('decides from a position using the decisions before it, and rewrites none of them', async () => {
    const earlier = { ...entry({ label: 'r', height: H }) };
    // A decision as the rule reads an earlier one: its verdict, uuid, identity and term.
    earlier.decision = /** @type {AppDecision} */ ({
      decision: 'applied', uuid: 'kept-uuid', identity: 'kept-identity', termStart: stamp(H),
    });
    const result = await decide([earlier, entry({ label: 'u', type: 'update', height: H + 100 })], makeChain().chain, 1);
    expect(result.decisions.map((d) => d.hash)).to.deep.equal([hashOf('u')]);
    expect(result.decisions[0]?.uuid).to.equal('kept-uuid');
  });

  describe('block times', () => {
    it('asks for one to check a v9 message\'s payment window when its record has none', async () => {
      const { chain, calls } = makeChain();
      const result = await decide([
        entry({ label: 'r', height: H, spec: v9Spec(), blockTime: null, timestamp: stamp(H) * 1000 - 60_000 }),
      ], chain);
      expect(result.blocked).to.equal(null);
      expect(verdicts(result)).to.deep.equal(['applied']);
      expect(calls.blockTime).to.deep.equal([hashOf('r')]);
    });

    it('asks for none on a legacy term: a record without one decides by height', async () => {
      const { chain, calls } = makeChain();
      const result = await decide([
        entry({ label: 'r', height: H, blockTime: null }),
        entry({ label: 'u', type: 'update', height: H + 100, blockTime: null }),
        entry({ label: 'held', height: H + 200, blockTime: null }),
      ], chain);
      expect(verdicts(result)).to.deep.equal(['applied', 'applied', 'name-held']);
      expect(result.decisions[0]?.termStart).to.equal(null);
      expect(calls.blockTime).to.deep.equal([]);
    });

    it('asks for one where a v9 term is measured against a record without it', async () => {
      const { chain, calls } = makeChain();
      const result = await decide([
        entry({ label: 'r', height: H, spec: v9Spec({ ttl: 2_592_000 }) }),
        entry({ label: 'held', height: H + 100, blockTime: null }),
      ], chain);
      expect(verdicts(result)).to.deep.equal(['applied', 'name-held']);
      expect(calls.blockTime).to.deep.equal([hashOf('held')]);
    });
  });
});
