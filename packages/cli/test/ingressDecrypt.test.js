import { expect } from 'chai';
import {
  seal, sealIngressNote, buildIngressAttestMessage, SEAL_PURPOSE,
} from '@runonflux/flux-spec-backend';
import { X25519SealProvider } from '@runonflux/flux-spec-crypto';
import { TestNodeKey } from '@runonflux/flux-spec-backend/testing';
import { runCli, runCliJson } from './helpers/runCli.js';
import { fixtureFile } from './helpers/callHandler.js';

const provider = new X25519SealProvider();

// What an honest node seals: the source it observed and the headers asserted.
const NOTE = {
  observed: { ip: '203.0.113.9', port: 443 },
  asserted: { userAgent: 'curl/8', forwardedFor: null },
};

describe('ingress decrypt', () => {
  const nodeKey = TestNodeKey.generate();
  const innocent = TestNodeKey.generate().publicKey;
  let keyring;
  let sealKey;

  before(async () => {
    const kr = (await runCliJson(['ingress', 'keygen', '--kid', 'test', '--json'])).json;
    keyring = fixtureFile({ keys: { test: { alg: 'x25519', pub: kr.pub, priv: kr.priv } } }, 'keyring.json');
    sealKey = new Uint8Array(Buffer.from(kr.pub, 'base64'));
  });

  // `sealed` is built by the caller: the honest path through sealIngressNote,
  // a forged note through the raw seal anyone holding the public key can use.
  async function recordFile(sealing, { badSignature = false } = {}) {
    const sealed = await sealing;
    const fields = {
      hash: 'c'.repeat(64), observedAt: 1_700_000_000_000, node: nodeKey.publicKey, sealed,
    };
    const signature = badSignature
      ? Buffer.alloc(65, 7).toString('base64')
      : await nodeKey.sign(buildIngressAttestMessage(fields));
    return fixtureFile({ ...fields, signature }, 'record.json');
  }
  const honest = () => sealIngressNote(NOTE, sealKey, { kid: 'test', provider });
  const forged = (extra) => seal(
    JSON.stringify({ ...NOTE, ...extra }), sealKey, { kid: 'test', purpose: SEAL_PURPOSE.INGRESS_NOTE, provider },
  );

  async function decrypt(file) {
    const run = await runCliJson(['ingress', 'decrypt', '--keyring', keyring, file, '--json']);
    return { status: run.status, result: run.json[0] };
  }

  it('reports an honest record: its own node, a valid signature, and the note', async () => {
    const { status, result } = await decrypt(await recordFile(honest()));
    expect(status).to.equal(0);
    expect(result.node).to.equal(nodeKey.publicKey);
    expect(result.signatureValid).to.equal(true);
    expect(result.observed).to.deep.equal(NOTE.observed);
    expect(result.asserted).to.deep.equal(NOTE.asserted);
    expect(result.error).to.equal(undefined);
  });

  it('fails a genuinely signed record whose note names another node and message', async () => {
    const { status, result } = await decrypt(await recordFile(forged({ node: innocent, hash: 'd'.repeat(64) })));
    expect(status).to.equal(1);
    expect(result.node, 'the node that signed it').to.equal(nodeKey.publicKey);
    expect(result.hash).to.equal('c'.repeat(64));
    expect(result.signatureValid).to.equal(true);
    expect(result.error).to.match(/never carries node/).and.to.match(/never carries hash/);
    expect(result.observed, 'nothing from a forged note is reported').to.equal(undefined);
  });

  it('fails a badly signed record whose note claims the signature is valid', async () => {
    const { status, result } = await decrypt(await recordFile(forged({ signatureValid: true }), { badSignature: true }));
    expect(status).to.equal(1);
    expect(result.signatureValid).to.equal(false);
    expect(result.error).to.match(/never carries signatureValid/);
  });

  it('fails a badly signed honest record', async () => {
    const { status, result } = await decrypt(await recordFile(honest(), { badSignature: true }));
    expect(status).to.equal(1);
    expect(result.signatureValid).to.equal(false);
  });

  it('shows the signing node, never the one a forged note names, in the text view', async () => {
    const run = await runCli(['ingress', 'decrypt', '--keyring', keyring, await recordFile(forged({ node: innocent }))]);
    expect(run.status).to.equal(1);
    expect(run.stdout).to.contain(nodeKey.publicKey);
    expect(run.stdout).to.not.contain(innocent);
    expect(run.stdout).to.contain('never carries node');
  });
});
