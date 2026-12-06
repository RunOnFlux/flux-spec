import { expect } from 'chai';
import {
  TransportEnvelope,
  TRANSPORT_INFO,
  SPEC_VIEW_INFO,
  buildTransportAad,
  buildSpecViewAad,
} from '@runonflux/flux-spec';
import { HpkeTransportProvider } from '../src/index.js';
import { TestTransportNode } from '../src/testing/index.js';

const encode = (/** @type {string} */ text) => new TextEncoder().encode(text);

/** A node and the key it offers for an app, checked as a client checks it. */
async function attestedNode() {
  const node = await TestTransportNode.create();
  const recipient = await node.attestedKey({ appName: 'demo', fluxID: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm' });
  return { node, recipient };
}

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

describe('HpkeTransportProvider', () => {
  const spec = encode(JSON.stringify({ version: 9, name: 'demo', components: {} }));
  const submissionAad = buildTransportAad({ contentHash: 'ab'.repeat(32), timestamp: 1_760_000_000_000, type: 'fluxappupdate' });

  it('seals a submission to an attested node key as the node opens it', async () => {
    const { node, recipient } = await attestedNode();
    const provider = await HpkeTransportProvider.create();
    const envelope = await provider.seal({
      plaintext: spec, aad: submissionAad, recipient, info: TRANSPORT_INFO,
    });
    expect(envelope.nonce).to.have.length(12);
    const opened = await node.open({ envelope: TransportEnvelope.fromJSON(envelope.toJSON()), aad: submissionAad });
    expect(opened).to.deep.equal(spec);
  });

  it('seals each submission under a fresh key and nonce', async () => {
    const { recipient } = await attestedNode();
    const provider = await HpkeTransportProvider.create();
    const args = { plaintext: spec, aad: submissionAad, recipient, info: TRANSPORT_INFO };
    const [a, b] = [await provider.seal(args), await provider.seal(args)];
    expect(a.encapsulatedKey).to.not.deep.equal(b.encapsulatedKey);
    expect(a.nonce).to.not.deep.equal(b.nonce);
  });

  it('binds the submission to its AAD: other metadata does not open it', async () => {
    const { node, recipient } = await attestedNode();
    const provider = await HpkeTransportProvider.create();
    const envelope = await provider.seal({
      plaintext: spec, aad: submissionAad, recipient, info: TRANSPORT_INFO,
    });
    const other = buildTransportAad({ contentHash: 'ab'.repeat(32), timestamp: 1_760_000_000_001, type: 'fluxappupdate' });
    expect((await refusal(() => node.open({ envelope, aad: other })))?.message).to.match(/does not open under this key and aad/);
  });

  it('seals only to a key someone vouched for, never to key bytes', async () => {
    const provider = await HpkeTransportProvider.create();
    const error = await refusal(() => provider.seal({
      // @ts-expect-error a caller in plain JavaScript can pass bare key bytes
      plaintext: spec, aad: submissionAad, recipient: new Uint8Array(32), info: TRANSPORT_INFO,
    }));
    expect(error?.message).to.match(/AttestedTransportKey or an OwnerAuthorizedViewerKey/);
  });

  it('opens a view the node sealed to its key', async () => {
    const provider = await HpkeTransportProvider.create();
    expect(provider.publicKey).to.have.length(32);
    const aad = buildSpecViewAad({ appName: 'demo', timestamp: 1_760_000_000_000 });
    const { node } = await attestedNode();
    const envelope = await node.sealView({ plaintext: spec, aad, publicKey: provider.publicKey, info: SPEC_VIEW_INFO });
    expect(await provider.open({ envelope, aad, info: SPEC_VIEW_INFO })).to.deep.equal(spec);
  });

  it('does not open a view sealed to another key, under other metadata, or under another info', async () => {
    const provider = await HpkeTransportProvider.create();
    const other = await HpkeTransportProvider.create();
    const aad = buildSpecViewAad({ appName: 'demo', timestamp: 1_760_000_000_000 });
    const { node } = await attestedNode();
    const envelope = await node.sealView({ plaintext: spec, aad, publicKey: other.publicKey, info: SPEC_VIEW_INFO });
    expect((await refusal(() => provider.open({ envelope, aad, info: SPEC_VIEW_INFO })))?.message).to.match(/does not open/);
    const mine = await node.sealView({ plaintext: spec, aad, publicKey: provider.publicKey, info: SPEC_VIEW_INFO });
    const later = buildSpecViewAad({ appName: 'demo', timestamp: 1_760_000_000_001 });
    expect((await refusal(() => provider.open({ envelope: mine, aad: later, info: SPEC_VIEW_INFO })))?.message).to.match(/does not open/);
    expect((await refusal(() => provider.open({ envelope: mine, aad, info: TRANSPORT_INFO })))?.message).to.match(/does not open/);
  });

  it('refuses to open a submission as a view', async () => {
    const { recipient } = await attestedNode();
    const provider = await HpkeTransportProvider.create();
    const submission = await provider.seal({
      plaintext: spec, aad: submissionAad, recipient, info: TRANSPORT_INFO,
    });
    expect((await refusal(() => provider.open({ envelope: submission, aad: submissionAad, info: SPEC_VIEW_INFO })))?.message)
      .to.match(/submission sealed to a node/);
  });

  it('gives out a copy of its key, and each provider its own', async () => {
    const provider = await HpkeTransportProvider.create();
    const key = provider.publicKey;
    key[0] = (key[0] ?? 0) ^ 0xff;
    expect(provider.publicKey).to.not.deep.equal(key);
    expect((await HpkeTransportProvider.create()).publicKey).to.not.deep.equal(provider.publicKey);
  });

  it('is made only by create', () => {
    // @ts-expect-error a caller in plain JavaScript can call the private constructor
    expect(() => new HpkeTransportProvider()).to.throw(/HpkeTransportProvider.create/);
  });
});
