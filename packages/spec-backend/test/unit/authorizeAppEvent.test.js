import { assert, expect } from 'chai';
import { FluxAppSpecV9, buildSignaturePayloadV2, Chain } from '@runonflux/flux-spec';
import {
  SignedAppEvent, authorizeAppEvent, computeMessageHashV2, verifySignature,
} from '../../src/index.js';
import { TestNodeKey } from '../../src/testing/index.js';

const SUBMISSION = {
  version: 9,
  name: 'testapp',
  description: 'A test application',
  instances: 3,
  ttl: 2592000,
  contacts: { email: ['test@example.com'] },
  components: {
    web: {
      name: 'web',
      description: 'Web frontend',
      image: 'nginx:latest',
      cpu: 0.5,
      memory: 300,
      rootFsGb: 2,
      ports: { tcp_80: { containerPort: 80, hostPort: 31000 } },
    },
  },
};

/**
 * A v9 event the way an owner's wallet produces one, signed by `signer`.
 * @param {object} args
 * @param {string} [args.type]
 * @param {string} args.owner
 * @param {TestNodeKey} args.signer
 * @param {boolean} [args.extend]
 * @param {Record<string, unknown>} [args.overrides]
 */
async function signedEvent({
  type = 'fluxappupdate', owner, signer, extend = type === 'fluxappregister', overrides = {},
}) {
  const spec = FluxAppSpecV9.fromSubmission({ ...SUBMISSION, owner, ...overrides }, { chain: Chain.MAIN });
  const contentHash = spec.contentHash();
  const timestamp = 1_751_628_709_048;
  const signature = await signer.sign(buildSignaturePayloadV2(type, 2, contentHash, timestamp, extend));
  return SignedAppEvent.deserialize({
    type,
    version: 2,
    appSpecifications: spec.serialize(),
    contentHash,
    timestamp,
    extend,
    signature,
    hash: computeMessageHashV2(type, 2, contentHash, timestamp, extend, signature),
  }, { chain: Chain.MAIN });
}

describe('authorizeAppEvent', () => {
  const owner = TestNodeKey.generate();
  const stranger = TestNodeKey.generate();
  const support = TestNodeKey.generate();
  const renewer = TestNodeKey.generate();
  const verifyFn = verifySignature;

  it('authorizes a registration by the owner its spec names', async () => {
    const event = await signedEvent({ type: 'fluxappregister', owner: owner.address, signer: owner });
    const result = await authorizeAppEvent(event, { verifyFn });
    expect(result.valid).to.equal(true);
    expect(result.signer).to.equal(owner.address);
  });

  it('refuses a registration signed by anyone else', async () => {
    const event = await signedEvent({ type: 'fluxappregister', owner: owner.address, signer: stranger });
    expect((await authorizeAppEvent(event, { verifyFn })).valid).to.equal(false);
  });

  it('authorizes an update by the owner on record', async () => {
    const event = await signedEvent({ owner: owner.address, signer: owner });
    const result = await authorizeAppEvent(event, { verifyFn, previousState: { owner: owner.address } });
    expect(result.valid).to.equal(true);
    expect(result.authority).to.deep.equal([owner.address]);
  });

  it('authorizes a transfer: the owner on record signs a spec naming the new owner', async () => {
    const event = await signedEvent({ owner: stranger.address, signer: owner });
    const result = await authorizeAppEvent(event, { verifyFn, previousState: { owner: owner.address } });
    expect(result.valid).to.equal(true);
    expect(result.signer).to.equal(owner.address);
  });

  // The takeover: an update naming its signer as owner. Its signature is
  // genuine for the owner it names, which is exactly the authority an update
  // does not have.
  it('refuses an update that names its own signer as owner', async () => {
    const event = await signedEvent({ owner: stranger.address, signer: stranger });
    expect(await verifySignature(event.signaturePayload, stranger.address, event.signature), 'genuine signature')
      .to.equal(true);
    const result = await authorizeAppEvent(event, { verifyFn, previousState: { owner: owner.address } });
    expect(result.valid).to.equal(false);
    expect(result.authority).to.deep.equal([owner.address]);
  });

  it('refuses to judge an update with no owner on record', async () => {
    const event = await signedEvent({ owner: owner.address, signer: owner });
    let refusal = null;
    try {
      await authorizeAppEvent(event, { verifyFn });
    } catch (e) {
      refusal = e;
    }
    assert.instanceOf(refusal, Error);
    expect(refusal.message).to.match(/no registration to update/);
  });

  it('accepts an update signer the caller names, and only for updates', async () => {
    const update = await signedEvent({ owner: owner.address, signer: support });
    const withSupport = { verifyFn, previousState: { owner: owner.address }, updateSigners: [support.address] };
    expect((await authorizeAppEvent(update, withSupport)).valid).to.equal(true);
    const register = await signedEvent({ type: 'fluxappregister', owner: owner.address, signer: support });
    expect((await authorizeAppEvent(register, withSupport)).valid).to.equal(false);
  });

  describe('a renewal signer', () => {
    /** @type {Parameters<typeof authorizeAppEvent>[1]} */
    let opts = { verifyFn };
    before(async () => {
      const previous = await signedEvent({ owner: owner.address, signer: owner });
      const previousState = { owner: owner.address, contentHash: previous.contentHash };
      opts = { verifyFn, previousState, renewalSigners: [renewer.address] };
    });

    it('may sign a renewal that leaves the content unchanged', async () => {
      const renewal = await signedEvent({ owner: owner.address, signer: renewer, extend: true });
      const result = await authorizeAppEvent(renewal, opts);
      expect(result.valid).to.equal(true);
      expect(result.signer).to.equal(renewer.address);
    });

    it('may not sign an update that changes the content', async () => {
      const changed = await signedEvent({
        owner: owner.address, signer: renewer, extend: true, overrides: { instances: 5 },
      });
      expect((await authorizeAppEvent(changed, opts)).valid).to.equal(false);
    });

    it('may not sign an update that is not a renewal', async () => {
      const notRenewal = await signedEvent({ owner: owner.address, signer: renewer, extend: false });
      expect((await authorizeAppEvent(notRenewal, opts)).valid).to.equal(false);
    });
  });
});
