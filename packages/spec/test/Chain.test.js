import { assert, expect } from 'chai';
import { Chain, requireChain, ATTESTATION_PURPOSE } from '../src/Chain.js';
import { Activation, HeightSchedule } from '../src/Activation.js';
import { V9_ACTIVATION } from '../src/v9Activation.js';
import { QUORUM_GRANT_ACTIVATION } from '../src/quorumGrantActivation.js';
import {
  expiresAtHeightFor, subscriptionSeconds, expireAllowanceEntry, isExpiredByHeight,
  DEFAULT_LIFETIME_SECONDS, MAX_SUBSCRIPTION_SECONDS, MIN_SUBSCRIPTION_BLOCKS, EXPIRE_INTERVAL_DROPPED,
} from '../src/expiry.js';

describe('Chain', () => {
  it('names the chains by the name fluxd reports for them', () => {
    expect(Chain.named('main')).to.equal(Chain.MAIN);
    expect(Chain.named('labnet')).to.equal(Chain.LABNET);
    expect(Chain.named('harness')).to.equal(Chain.HARNESS);
    expect(Chain.MAIN.name).to.equal('main');
    expect(Chain.LABNET.name).to.equal('labnet');
  });

  it('refuses a chain it has no parameters for', () => {
    for (const name of ['test', 'regtest', 'mainnet', '', undefined]) {
      // @ts-expect-error a caller in plain JavaScript can pass a name that is not a string
      expect(() => Chain.named(name), String(name)).to.throw(/no parameters for chain/);
    }
  });

  it('holds fluxd\'s block times: 120 s, then 30 s from the PoN activation', () => {
    expect(Chain.MAIN.blockTimes).to.deep.equal([
      { fromHeight: 0, seconds: 120 }, { fromHeight: 2_020_000, seconds: 30 },
    ]);
    expect(Chain.LABNET.blockTimes).to.deep.equal([
      { fromHeight: 0, seconds: 120 }, { fromHeight: 2, seconds: 30 },
    ]);
  });

  it('is frozen, and so is its table', () => {
    expect(Object.isFrozen(Chain.MAIN)).to.equal(true);
    expect(Object.isFrozen(Chain.MAIN.blockTimes)).to.equal(true);
    expect(Object.isFrozen(Chain.MAIN.blockTimes[1])).to.equal(true);
  });

  it('is the same chain by name, whichever copy of the package built it', () => {
    const copy = Chain.MAIN.withActivations([]);
    expect(copy).to.not.equal(Chain.MAIN);
    expect(copy.equals(Chain.MAIN)).to.equal(true);
    expect(Chain.LABNET.equals(Chain.MAIN)).to.equal(false);
    // @ts-expect-error a caller in plain JavaScript can pass anything
    expect(Chain.MAIN.equals({ name: 'main' })).to.equal(false);
  });

  it('refuses a built-in name to anyone but this module', () => {
    for (const name of ['main', 'labnet', 'harness']) {
      expect(() => new Chain({
        name, powBlockSeconds: 120, ponBlockSeconds: 30, ponActivationHeight: 2,
        attestationKeys: { app: 'fYkJ9M6NBKnQxnr8HD3FrYakKr8JM8BRo/wF4MA9/Ss=' },
      }), name).to.throw(new RegExp(`"${name}" is a built-in chain; use Chain.named`));
    }
    expect(Chain.named('main')).to.equal(Chain.MAIN);
  });

  it('refuses parameters fluxd could not have', () => {
    const valid = {
      name: 'x', powBlockSeconds: 120, ponBlockSeconds: 30, ponActivationHeight: 2,
    };
    for (const bad of [{ name: '' }, { powBlockSeconds: 0 }, { ponBlockSeconds: 1.5 }, { ponActivationHeight: 0 }]) {
      expect(() => new Chain({ ...valid, ...bad }), JSON.stringify(bad)).to.throw(TypeError);
    }
    expect(() => new Chain(valid)).not.to.throw();
  });

  describe('heightAfter', () => {
    it('walks a duration across the block-time change', () => {
      // 1,000 blocks of 120 s reach the fork; the remaining 4,000 blocks' worth
      // of 120 s are 16,000 blocks of 30 s.
      expect(Chain.MAIN.heightAfter(2_019_000, 5_000 * 120)).to.equal(2_020_000 + 16_000);
      expect(Chain.MAIN.heightAfter(2_019_000, 1_000 * 120)).to.equal(2_020_000);
      expect(Chain.MAIN.heightAfter(2_500_000, 30)).to.equal(2_500_001);
    });

    it('is the inverse of secondsBetween', () => {
      /** @type {[number, number][]} */
      const spans = [[1_000_000, 600_000], [2_019_999, 2_640_000], [2_500_000, 31_680_000]];
      for (const [height, seconds] of spans) {
        const end = Chain.MAIN.heightAfter(height, seconds);
        expect(Chain.MAIN.secondsBetween(height, end), `${height} + ${seconds}`).to.equal(seconds);
      }
    });
  });
});

describe('labnet\'s numbers', () => {
  const LABNET = Chain.LABNET;

  it('a month and a year are counted in 30-second blocks from height 2', () => {
    expect(LABNET.blocksFor(DEFAULT_LIFETIME_SECONDS, 10)).to.equal(88_000);
    expect(LABNET.blocksFor(MAX_SUBSCRIPTION_SECONDS, 10)).to.equal(1_056_000);
  });

  it('an app registered at height 5,000 lasts a month of 30-second blocks', () => {
    expect(expiresAtHeightFor({ chain: LABNET, height: 5_000, expire: null })).to.equal(5_000 + 88_000);
    expect(expiresAtHeightFor({ chain: LABNET, height: 5_000, expire: 1_000 })).to.equal(6_000);
    expect(subscriptionSeconds({ chain: LABNET, height: 5_000, expire: 1_000 })).to.equal(1_000 * 30);
  });

  it('the same app on mainnet at the same height ends at a different height', () => {
    // The control: a chain that did not reach the arithmetic would give these equal.
    expect(expiresAtHeightFor({ chain: Chain.MAIN, height: 5_000, expire: null })).to.equal(5_000 + 22_000);
  });

  it('every app rule is in force from height 0', () => {
    expect(MIN_SUBSCRIPTION_BLOCKS.at(LABNET, 0)).to.equal(1);
    expect(EXPIRE_INTERVAL_DROPPED.isActive(LABNET, 0)).to.equal(true);
    expect(expireAllowanceEntry(1, { chain: LABNET, height: 10, maxSeconds: MAX_SUBSCRIPTION_SECONDS })).to.equal(null);
    expect(expireAllowanceEntry(1_056_000, { chain: LABNET, height: 10, maxSeconds: MAX_SUBSCRIPTION_SECONDS })).to.equal(null);
    expect(expireAllowanceEntry(1_056_001, { chain: LABNET, height: 10, maxSeconds: MAX_SUBSCRIPTION_SECONDS }))
      .to.include({ code: 'OUT_OF_RANGE' });
  });
});

describe('a height means nothing without its chain', () => {
  /** @type {[string, (chain: Chain) => unknown][]} */
  const calls = [
    ['expiresAtHeightFor', (chain) => expiresAtHeightFor({ chain, height: 5_000, expire: null })],
    ['subscriptionSeconds', (chain) => subscriptionSeconds({ chain, height: 5_000, expire: 10 })],
    ['isExpiredByHeight', (chain) => isExpiredByHeight({
      chain, height: 5_000, expire: 10, currentHeight: 6_000,
    })],
    ['expireAllowanceEntry', (chain) => expireAllowanceEntry(10, { chain, height: 5_000, maxSeconds: MAX_SUBSCRIPTION_SECONDS })],
  ];
  for (const [label, call] of calls) {
    it(`${label} refuses to answer without a chain, and answers with one`, () => {
      // @ts-expect-error a caller in plain JavaScript can leave out the chain
      expect(() => call(undefined)).to.throw(new RegExp(`${label}: a chain is required`));
      // @ts-expect-error a caller in plain JavaScript can pass something that only looks like a chain
      expect(() => call({ name: 'main' })).to.throw(/a chain is required/);
      expect(() => call(Chain.MAIN)).not.to.throw();
    });
  }

  it('requireChain hands back the chain it accepts', () => {
    expect(requireChain(Chain.LABNET, 'x')).to.equal(Chain.LABNET);
  });
});

describe('Activation', () => {
  const rule = new Activation({ main: 1_300_000, labnet: 0 });
  const unlisted = new Chain({
    name: 'test', powBlockSeconds: 60, ponBlockSeconds: 30, ponActivationHeight: 800,
  });

  it('is in force from its height on each network, not before', () => {
    expect(rule.isActive(Chain.MAIN, 1_299_999)).to.equal(false);
    expect(rule.isActive(Chain.MAIN, 1_300_000)).to.equal(true);
    expect(rule.isActive(Chain.LABNET, 0)).to.equal(true);
    expect(rule.heightOn(Chain.MAIN)).to.equal(1_300_000);
  });

  it('refuses a network it has no height for, rather than guessing one', () => {
    expect(() => rule.isActive(unlisted, 5)).to.throw(/no entry for chain "test"/);
  });

  it('refuses a height it cannot place and a missing chain', () => {
    // @ts-expect-error a caller in plain JavaScript can leave out the height
    expect(() => rule.isActive(Chain.MAIN, undefined)).to.throw(/height must be a number/);
    expect(() => rule.isActive(undefined, 5)).to.throw(/a chain is required/);
  });

  it('refuses heights that are not heights', () => {
    for (const bad of [{}, null, { main: -1 }, { main: 1.5 }, { main: undefined }]) {
      // @ts-expect-error a caller in plain JavaScript can pass heights that are not heights
      expect(() => new Activation(bad), JSON.stringify(bad)).to.throw(TypeError);
    }
  });

  it('on a network it is not scheduled on, has no height and is never in force', () => {
    const unscheduled = new Activation({ main: null, labnet: 0 });
    expect(unscheduled.heightOn(Chain.MAIN)).to.equal(null);
    expect(unscheduled.isActive(Chain.MAIN, Number.MAX_SAFE_INTEGER)).to.equal(false);
    expect(unscheduled.isActive(Chain.LABNET, 0)).to.equal(true);
  });
});

describe('an activation that follows another', () => {
  const first = new Activation({ main: 1_000, labnet: 0 }, { name: 'first' });

  it('is never scheduled below the one it follows, nor where that one is not scheduled', () => {
    expect(() => new Activation({ main: 999, labnet: 0 }, { notBefore: first })).to.throw(/below "first"/);
    const unscheduled = new Activation({ main: null, labnet: 0 }, { name: 'unscheduled' });
    expect(() => new Activation({ main: 5_000, labnet: 0 }, { notBefore: unscheduled })).to.throw(/at 5000 on "main", where "unscheduled" is not scheduled/);
    // @ts-expect-error a caller in plain JavaScript can name the activation it follows instead of passing it
    expect(() => new Activation({ main: 1_000, labnet: 0 }, { notBefore: 'first' })).to.throw(TypeError);
  });

  it('may share its height or be unscheduled', () => {
    expect(new Activation({ main: 1_000, labnet: 0 }, { notBefore: first }).heightOn(Chain.MAIN)).to.equal(1_000);
    expect(new Activation({ main: null, labnet: null }, { notBefore: first }).heightOn(Chain.MAIN)).to.equal(null);
  });

  it('refuses a test chain started with it below the one it follows', () => {
    const second = new Activation({ main: null, labnet: null }, { name: 'second', notBefore: first });
    const below = Chain.HARNESS.withActivations([[first, 500], [second, 499]]);
    expect(() => second.heightOn(below)).to.throw(/499 is below "first" at 500/);
    expect(() => second.isActive(below, 600)).to.throw(/below "first"/);
    const level = Chain.HARNESS.withActivations([[first, 500], [second, 500]]);
    expect(second.isActive(level, 500)).to.equal(true);
    expect(second.isActive(level, 499)).to.equal(false);
    expect(second.heightOn(Chain.HARNESS.withActivations([[first, 500]]))).to.equal(null);
  });
});

describe('a test chain', () => {
  const named = new Activation({ main: 1_300_000, labnet: 0 }, { name: 'rule' });
  const unnamed = new Activation({ main: 1_300_000, labnet: 0 });

  it('the harness runs mainnet\'s block times and follows its rule heights', () => {
    expect(Chain.HARNESS.blockTimes).to.deep.equal(Chain.MAIN.blockTimes);
    expect(Chain.HARNESS.rulesNetwork).to.equal('main');
    expect(Chain.MAIN.rulesNetwork).to.equal('main');
    expect(unnamed.heightOn(Chain.HARNESS)).to.equal(1_300_000);
    expect(MIN_SUBSCRIPTION_BLOCKS.at(Chain.HARNESS, 1_630_039)).to.equal(5_000);
  });

  it('takes the height it was started with for a named activation, and only for that one', () => {
    const started = Chain.HARNESS.withActivations([[named, 7]]);
    expect(named.heightOn(started)).to.equal(7);
    expect(named.isActive(started, 7)).to.equal(true);
    expect(named.isActive(started, 6)).to.equal(false);
    expect(unnamed.heightOn(started)).to.equal(1_300_000);
    expect(named.heightOn(Chain.HARNESS)).to.equal(1_300_000);
    expect(started.equals(Chain.HARNESS)).to.equal(true);
    expect(Object.isFrozen(started)).to.equal(true);
  });

  it('a network that follows its own rule heights takes no height when it starts', () => {
    for (const chain of [Chain.MAIN, Chain.LABNET]) {
      expect(() => chain.withActivations([[named, 7]]), chain.name).to.throw(/follows its own rule heights/);
    }
  });

  it('refuses an unnamed activation, a height that is not one, and a chain that follows itself', () => {
    expect(() => Chain.HARNESS.withActivations([[unnamed, 7]])).to.throw(/only a named Activation/);
    for (const bad of [-1, 1.5, '7']) {
      // @ts-expect-error a caller in plain JavaScript can pass a height that is not a number
      expect(() => Chain.HARNESS.withActivations([[named, bad]]), String(bad)).to.throw(TypeError);
    }
    expect(() => new Chain({
      name: 'x', powBlockSeconds: 120, ponBlockSeconds: 30, ponActivationHeight: 2, rulesOf: 'x',
    })).to.throw(/rulesOf must name another network/);
    expect(() => new Activation({ main: 1 }, { name: '' })).to.throw(TypeError);
  });

  it('names the network it follows when that network has no entry', () => {
    const follower = new Chain({
      name: 'x', powBlockSeconds: 120, ponBlockSeconds: 30, ponActivationHeight: 2, rulesOf: 'test',
    });
    expect(() => unnamed.heightOn(follower)).to.throw(/no entry for chain "x" \(which follows "test"\)/);
  });
});

describe('V9_ACTIVATION', () => {
  it('is set on mainnet, unscheduled on labnet, and set by its name on the harness', () => {
    expect(V9_ACTIVATION.heightOn(Chain.MAIN)).to.equal(3_223_500);
    expect(V9_ACTIVATION.heightOn(Chain.LABNET)).to.equal(null);
    expect(V9_ACTIVATION.isActive(Chain.LABNET, Number.MAX_SAFE_INTEGER)).to.equal(false);
    expect(V9_ACTIVATION.heightOn(Chain.HARNESS)).to.equal(3_223_500);
    expect(V9_ACTIVATION.heightOn(Chain.HARNESS.withActivations([[V9_ACTIVATION, 2_000_000]]))).to.equal(2_000_000);
  });
});

describe('QUORUM_GRANT_ACTIVATION', () => {
  it('is scheduled on no network, so the grant plane governs nothing until it is', () => {
    for (const chain of [Chain.MAIN, Chain.LABNET, Chain.HARNESS]) {
      expect(QUORUM_GRANT_ACTIVATION.heightOn(chain), chain.name).to.equal(null);
      expect(QUORUM_GRANT_ACTIVATION.isActive(chain, Number.MAX_SAFE_INTEGER), chain.name).to.equal(false);
    }
  });

  it('is set by its name on the harness, at or above v9\'s height and never below it', () => {
    /** @param {number} plane */
    const harness = (plane) => Chain.HARNESS.withActivations([[V9_ACTIVATION, 2_000_000], [QUORUM_GRANT_ACTIVATION, plane]]);
    expect(QUORUM_GRANT_ACTIVATION.name).to.equal('quorumGrant');
    expect(QUORUM_GRANT_ACTIVATION.heightOn(harness(2_000_000))).to.equal(2_000_000);
    expect(QUORUM_GRANT_ACTIVATION.heightOn(harness(2_500_000))).to.equal(2_500_000);
    expect(() => QUORUM_GRANT_ACTIVATION.heightOn(harness(1_999_999))).to.throw(/below "v9"/);
  });
});

describe('HeightSchedule', () => {
  const schedule = new HeightSchedule({
    main: [{ from: 0, value: 'a' }, { from: 100, value: 'b' }],
    labnet: [{ from: 0, value: 'c' }],
  });

  it('gives the value in force at a height on each network', () => {
    expect(schedule.at(Chain.MAIN, 99)).to.equal('a');
    expect(schedule.at(Chain.MAIN, 100)).to.equal('b');
    expect(schedule.at(Chain.LABNET, 100)).to.equal('c');
  });

  it('refuses entries that leave a height without a value or out of order', () => {
    expect(() => new HeightSchedule({ main: [{ from: 1, value: 1 }] })).to.throw(TypeError);
    expect(() => new HeightSchedule({ main: [{ from: 0, value: 1 }, { from: 0, value: 2 }] })).to.throw(TypeError);
    expect(() => new HeightSchedule({ main: [] })).to.throw(TypeError);
  });

  it('refuses a suppliable schedule with no value for a network neither defined nor supplied', () => {
    expect(() => new HeightSchedule({ main: [{ from: 0, value: 1 }] }, { name: 'withoutOtherwise', suppliable: true }))
      .to.throw(TypeError, 'a suppliable schedule has an otherwise');
  });

  it('refuses a suppliable schedule that does not state the values it accepts', () => {
    for (const options of [{}, { accepts: Number.isInteger }, { accepted: 'an integer' }]) {
      // @ts-expect-error a caller in plain JavaScript can leave out what a suppliable schedule accepts
      expect(() => new HeightSchedule({ main: [{ from: 0, value: 1 }] }, {
        name: 'withoutAccepts', suppliable: true, otherwise: 0, ...options,
      }), JSON.stringify(options)).to.throw(TypeError, 'a suppliable schedule states the values it accepts');
    }
    expect(() => MIN_SUBSCRIPTION_BLOCKS.checkEntries('private', [{ from: 0, value: 1 }]))
      .to.throw(TypeError, 'supplied only to a suppliable schedule');
  });

  it('holds mainnet\'s minimum-subscription floors as they were walked down', () => {
    expect(MIN_SUBSCRIPTION_BLOCKS.at(Chain.MAIN, 1_630_039)).to.equal(5_000);
    expect(MIN_SUBSCRIPTION_BLOCKS.at(Chain.MAIN, 1_630_040)).to.equal(100);
    expect(MIN_SUBSCRIPTION_BLOCKS.at(Chain.MAIN, 1_964_447)).to.equal(1);
    expect(EXPIRE_INTERVAL_DROPPED.heightOn(Chain.MAIN)).to.equal(1_625_000);
  });
});

describe('a chain\'s attestation keys', () => {
  /** @param {Uint8Array} bytes */
  const b64 = (bytes) => Buffer.from(bytes).toString('base64');

  it('mainnet holds the production keys; the harness its stub\'s', () => {
    expect(b64(Chain.MAIN.attestationKey(ATTESTATION_PURPOSE.DEFAULT))).to.equal('fYkJ9M6NBKnQxnr8HD3FrYakKr8JM8BRo/wF4MA9/Ss=');
    expect(b64(Chain.MAIN.attestationKey(ATTESTATION_PURPOSE.APP))).to.equal('ERXxzVN8fg4sCjhIPp37XRu1ealmD4TA6tU7A3o6tQM=');
    expect(b64(Chain.MAIN.attestationKey(ATTESTATION_PURPOSE.MESH))).to.equal('B15YMLgv8ozC3cWXPmNySiu0DuEjMVzX5qh3UYspfXE=');
    expect(b64(Chain.HARNESS.attestationKey(ATTESTATION_PURPOSE.APP))).to.equal('OflaGdLeD2AiUp0OA/riCDF7H6Rgw6cNted3LVtaXqk=');
  });

  it('labnet holds no key for any purpose', () => {
    for (const purpose of Object.values(ATTESTATION_PURPOSE)) {
      expect(() => Chain.LABNET.attestationKey(purpose), purpose).to.throw(new RegExp(`chain "labnet" holds no ${purpose} attestation key`));
    }
  });

  it('refuses a purpose it holds no key for, and one that is not a purpose', () => {
    expect(() => Chain.MAIN.attestationKey(ATTESTATION_PURPOSE.CDN)).to.throw(/holds no cdn attestation key/);
    expect(() => Chain.MAIN.attestationKey('admin')).to.throw(/not an attestation purpose/);
  });

  it('hands out a copy', () => {
    const key = Chain.MAIN.attestationKey(ATTESTATION_PURPOSE.APP);
    const first = key[0];
    assert.isDefined(first);
    key[0] = first ^ 1;
    expect(b64(Chain.MAIN.attestationKey(ATTESTATION_PURPOSE.APP))).to.equal('ERXxzVN8fg4sCjhIPp37XRu1ealmD4TA6tU7A3o6tQM=');
  });

  it('keeps its keys through withActivations', () => {
    const chain = Chain.HARNESS.withActivations([[V9_ACTIVATION, 10]]);
    expect(b64(chain.attestationKey(ATTESTATION_PURPOSE.MESH))).to.equal('GfsZ2SxMPGa4Tbwgku9KzOuHT8qfQA3uF16D3tYvYtg=');
  });

  describe('withAttestationKeys', () => {
    const supplied = {
      default: 'fYkJ9M6NBKnQxnr8HD3FrYakKr8JM8BRo/wF4MA9/Ss=',
      app: 'OflaGdLeD2AiUp0OA/riCDF7H6Rgw6cNted3LVtaXqk=',
      cdn: 'GfsZ2SxMPGa4Tbwgku9KzOuHT8qfQA3uF16D3tYvYtg=',
    };

    it('gives a chain with no keys the supplied ones, the same chain otherwise', () => {
      const chain = Chain.LABNET.withAttestationKeys(supplied);
      expect(b64(chain.attestationKey(ATTESTATION_PURPOSE.APP))).to.equal(supplied.app);
      expect(b64(chain.attestationKey(ATTESTATION_PURPOSE.CDN))).to.equal(supplied.cdn);
      expect(() => chain.attestationKey(ATTESTATION_PURPOSE.MESH)).to.throw(/holds no mesh attestation key/);
      expect(chain.equals(Chain.LABNET)).to.equal(true);
      expect(chain.name).to.equal('labnet');
      expect(chain.blockTimes).to.deep.equal(Chain.LABNET.blockTimes);
      expect(chain.rulesNetwork).to.equal(Chain.LABNET.rulesNetwork);
      expect(Object.isFrozen(chain)).to.equal(true);
    });

    it('leaves the chain it was called on without keys', () => {
      Chain.LABNET.withAttestationKeys(supplied);
      expect(() => Chain.LABNET.attestationKey(ATTESTATION_PURPOSE.APP)).to.throw(/holds no app attestation key/);
    });

    it('keeps a test chain\'s activation heights', () => {
      const params = { name: 'x', powBlockSeconds: 120, ponBlockSeconds: 30, ponActivationHeight: 2, rulesOf: 'main' };
      const chain = new Chain(params).withActivations([[V9_ACTIVATION, 10]]).withAttestationKeys(supplied);
      expect(chain.activationHeightFor(V9_ACTIVATION)).to.equal(10);
      expect(chain.activationHeightFor(new Activation({ main: 1, labnet: 1 })), 'an unnamed rule').to.equal(undefined);
      expect(chain.rulesNetwork).to.equal('main');
    });

    it('is refused by a chain that holds keys of its own', () => {
      for (const chain of [Chain.MAIN, Chain.HARNESS]) {
        expect(() => chain.withAttestationKeys(supplied), chain.name).to.throw(new RegExp(`chain "${chain.name}" holds its own attestation keys`));
      }
      const keyed = Chain.LABNET.withAttestationKeys(supplied);
      expect(() => keyed.withAttestationKeys({ app: supplied.default })).to.throw(/holds its own attestation keys/);
    });

    it('refuses a key or purpose the constructor refuses', () => {
      const identity = Buffer.alloc(32); identity[0] = 1;
      expect(() => Chain.LABNET.withAttestationKeys({ app: identity.toString('base64') })).to.throw(/prime-order/);
      expect(() => Chain.LABNET.withAttestationKeys({ admin: supplied.app })).to.throw(/not an attestation purpose/);
    });
  });

  it('refuses a key that is not prime-order, a malformed key, and an unknown purpose', () => {
    const params = { name: 'x', powBlockSeconds: 120, ponBlockSeconds: 30, ponActivationHeight: 2 };
    const identity = Buffer.alloc(32); identity[0] = 1;
    for (const key of [identity.toString('base64'), 'not base64!', Buffer.alloc(31).toString('base64'), 7]) {
      // @ts-expect-error a caller in plain JavaScript can pass a key that is not base64 text
      expect(() => new Chain({ ...params, attestationKeys: { app: key } }), String(key)).to.throw(/prime-order/);
    }
    expect(() => new Chain({ ...params, attestationKeys: { admin: 'fYkJ9M6NBKnQxnr8HD3FrYakKr8JM8BRo/wF4MA9/Ss=' } }))
      .to.throw(/not an attestation purpose/);
  });
});
