import { expect } from 'chai';
import {
  AttestedTransportKey,
  Chain,
  TRANSPORT_ATTESTATION_MAX_AGE_MS,
  TRANSPORT_INFO,
  SPEC_VIEW_INFO,
  base64ToBytes,
  buildTransportAad,
  buildSpecViewAad,
  verifyTransportPubkeyAttestation,
} from '@runonflux/flux-spec';
import {
  HpkeTransportProvider, exportSubmissionKey, openSubmission, sealView,
} from '../src/index.js';
import { TestTransportNode } from '../src/testing/index.js';

const encode = (/** @type {string} */ text) => new TextEncoder().encode(text);
const APP = { appName: 'demo', fluxID: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm' };

/**
 * The error `fn` throws or rejects with; null when it does neither.
 * @param {() => unknown} fn
 * @returns {Promise<Error | null>}
 */
async function refusal(fn) {
  try { await fn(); } catch (e) {
    if (e instanceof Error) return e;
    throw e;
  }
  return null;
}

describe('the node half of the transport channel', () => {
  const spec = encode(JSON.stringify({ version: 9, name: 'demo', components: {} }));
  const aad = buildTransportAad({ contentHash: 'ab'.repeat(32), timestamp: 1_760_000_000_000, type: 'fluxappregister' });

  /** @param {TestTransportNode} node */
  async function sealedTo(node) {
    const provider = await HpkeTransportProvider.create();
    return provider.seal({
      plaintext: spec, aad, recipient: await node.attestedKey(APP), info: TRANSPORT_INFO,
    });
  }

  it('opens a submission sealed to its key', async () => {
    const node = await TestTransportNode.create();
    expect(await node.open({ envelope: await sealedTo(node), aad })).to.deep.equal(spec);
  });

  it('does not open a submission sealed to another node', async () => {
    const node = await TestTransportNode.create();
    const other = await TestTransportNode.create();
    const envelope = await sealedTo(other);
    const error = await refusal(() => node.open({ envelope, aad }));
    expect(error?.message).to.match(/does not open under this key and aad/);
  });

  it('openSubmission refuses a view, which carries no nonce', async () => {
    const viewer = await HpkeTransportProvider.create();
    const view = await sealView({
      plaintext: spec, aad, publicKey: viewer.publicKey, info: SPEC_VIEW_INFO,
    });
    expect(view.nonce).to.equal(null);
    expect(() => openSubmission({ envelope: view, aad, key: new Uint8Array(32) }))
      .to.throw(/a view sealed to a viewer, not a submission/);
  });

  it('openSubmission takes only a TransportEnvelope, and exportSubmissionKey only key bytes', async () => {
    // @ts-expect-error a caller in plain JavaScript can pass a plain object
    expect(() => openSubmission({ envelope: {}, aad, key: new Uint8Array(32) })).to.throw(/must be a TransportEnvelope/);
    // @ts-expect-error a caller in plain JavaScript can pass a missing key and text
    expect((await refusal(() => exportSubmissionKey({ privateKey: null, encapsulatedKey: 'AAAA' })))?.message)
      .to.match(/encapsulatedKey must be a Uint8Array/);
  });

  it('seals a view its viewer opens, and no other viewer', async () => {
    const viewer = await HpkeTransportProvider.create();
    const stranger = await HpkeTransportProvider.create();
    const viewAad = buildSpecViewAad({ appName: 'demo', timestamp: 1_760_000_000_000 });
    const view = await sealView({
      plaintext: spec, aad: viewAad, publicKey: viewer.publicKey, info: SPEC_VIEW_INFO,
    });
    expect(await viewer.open({ envelope: view, aad: viewAad, info: SPEC_VIEW_INFO })).to.deep.equal(spec);
    expect((await refusal(() => stranger.open({ envelope: view, aad: viewAad, info: SPEC_VIEW_INFO })))?.message)
      .to.match(/does not open/);
  });
});

describe('TestTransportNode', () => {
  it('offers a key its own chain attests, as a node route answers it', async () => {
    const node = await TestTransportNode.create();
    const offered = node.offer(APP);
    const check = (/** @type {Chain} */ chain) => verifyTransportPubkeyAttestation({
      ...APP,
      publicKey: base64ToBytes(offered.publicKey),
      timestamp: offered.timestamp,
      attestation: base64ToBytes(offered.attestation),
      chain,
      maxAgeMs: TRANSPORT_ATTESTATION_MAX_AGE_MS,
    });
    expect(await check(node.chain)).to.be.an.instanceOf(AttestedTransportKey);
    expect(await check(Chain.MAIN), 'a real network does not trust a test key').to.equal(null);
  });

  it('attests for one app and owner only', async () => {
    const node = await TestTransportNode.create();
    const offered = node.offer(APP);
    const forAnother = await verifyTransportPubkeyAttestation({
      ...APP,
      appName: 'another',
      publicKey: base64ToBytes(offered.publicKey),
      timestamp: offered.timestamp,
      attestation: base64ToBytes(offered.attestation),
      chain: node.chain,
      maxAgeMs: TRANSPORT_ATTESTATION_MAX_AGE_MS,
    });
    expect(forAnother).to.equal(null);
  });

  it('runs on a chain with mainnet\'s block times and rules', async () => {
    const node = await TestTransportNode.create({ name: 'deploy-test' });
    expect(node.chain.name).to.equal('deploy-test');
    expect(node.chain.rulesNetwork).to.equal('main');
    expect(node.chain.blockTimes).to.deep.equal(Chain.MAIN.blockTimes);
  });
});
