import { expect } from 'chai';
import { SealProvider } from '@runonflux/flux-spec';
import { X25519SealProvider } from '../src/index.js';

const provider = new X25519SealProvider();
const bytes = (s) => new TextEncoder().encode(s);
const INFO = bytes('a format domain');
const AAD = bytes('a purpose');

async function refusal(fn) {
  try { await fn(); } catch (e) { return e; }
  return null;
}

describe('X25519SealProvider', () => {
  it('is a SealProvider of x25519-xchacha20poly1305', () => {
    expect(provider).to.be.instanceOf(SealProvider);
    expect(provider.alg).to.equal('x25519-xchacha20poly1305');
  });

  it('generates a fresh 32-byte keypair, and derives its public key from its private key', async () => {
    const a = await provider.generateKeypair();
    const b = await provider.generateKeypair();
    expect(a.publicKey).to.be.instanceOf(Uint8Array).with.length(32);
    expect(a.privateKey).to.be.instanceOf(Uint8Array).with.length(32);
    expect(a.privateKey).to.not.deep.equal(b.privateKey);
    expect(await provider.publicKeyFor(a.privateKey)).to.deep.equal(a.publicKey);
  });

  it('opens what it seals, under the same info and authenticated data', async () => {
    const { publicKey, privateKey } = await provider.generateKeypair();
    const plaintext = bytes('the observed source');
    const box = await provider.seal({ plaintext, recipientPublicKey: publicKey, info: INFO, aad: AAD });
    expect(box.epk).to.have.length(32);
    expect(box.n).to.have.length(24);
    expect(box.ct).to.have.length(plaintext.length + 16);
    expect(await provider.open({ ...box, recipientPrivateKey: privateKey, info: INFO, aad: AAD })).to.deep.equal(plaintext);
  });

  it('seals with a fresh ephemeral key and nonce every time', async () => {
    const { publicKey } = await provider.generateKeypair();
    const seal = () => provider.seal({ plaintext: bytes('same'), recipientPublicKey: publicKey, info: INFO, aad: AAD });
    const [a, b] = [await seal(), await seal()];
    expect(a.epk).to.not.deep.equal(b.epk);
    expect(a.n).to.not.deep.equal(b.n);
  });

  for (const [what, change] of [
    ['a different info', (args) => ({ ...args, info: bytes('another domain') })],
    ['different authenticated data', (args) => ({ ...args, aad: bytes('another purpose') })],
    ['a different private key', async (args) => ({ ...args, recipientPrivateKey: (await provider.generateKeypair()).privateKey })],
    ['an altered ciphertext', (args) => ({ ...args, ct: args.ct.map((b, i) => (i === 0 ? b ^ 1 : b)) })],
    ['an altered nonce', (args) => ({ ...args, n: args.n.map((b, i) => (i === 0 ? b ^ 1 : b)) })],
  ]) {
    it(`refuses to open under ${what}`, async () => {
      const { publicKey, privateKey } = await provider.generateKeypair();
      const box = await provider.seal({ plaintext: bytes('x'), recipientPublicKey: publicKey, info: INFO, aad: AAD });
      const args = { ...box, recipientPrivateKey: privateKey, info: INFO, aad: AAD };
      expect(await provider.open(args), 'the control opens').to.deep.equal(bytes('x'));
      expect(await refusal(async () => provider.open(await change(args)))).to.be.an('error');
    });
  }

  it('refuses keys, a nonce and arguments of the wrong shape', async () => {
    const { publicKey, privateKey } = await provider.generateKeypair();
    const box = await provider.seal({ plaintext: bytes('x'), recipientPublicKey: publicKey, info: INFO, aad: AAD });
    const open = { ...box, recipientPrivateKey: privateKey, info: INFO, aad: AAD };
    const cases = [
      [() => provider.seal({ plaintext: bytes('x'), recipientPublicKey: new Uint8Array(31), info: INFO, aad: AAD }), /recipientPublicKey/],
      [() => provider.seal({ plaintext: 'x', recipientPublicKey: publicKey, info: INFO, aad: AAD }), /plaintext/],
      [() => provider.seal({ plaintext: bytes('x'), recipientPublicKey: publicKey, aad: AAD }), /info/],
      [() => provider.open({ ...open, recipientPrivateKey: new Uint8Array(31) }), /recipientPrivateKey/],
      [() => provider.open({ ...open, epk: new Uint8Array(31) }), /epk/],
      [() => provider.open({ ...open, n: new Uint8Array(12) }), /\bn\b/],
      [() => provider.open({ ...open, aad: undefined }), /aad/],
      [() => provider.publicKeyFor(new Uint8Array(16)), /privateKey/],
    ];
    for (const [fn, message] of cases) {
      expect((await refusal(fn))?.message, String(message)).to.match(message);
    }
  });
});
