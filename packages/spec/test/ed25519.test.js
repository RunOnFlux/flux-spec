import { expect } from 'chai';
import crypto from 'node:crypto';
import { ed25519 } from '@noble/curves/ed25519.js';
import {
  verifyEd25519, isPrimeOrderKey, assertEd25519Agrees, hasIdentityR,
} from '../src/index.js';
import { ED25519_VECTORS } from '../src/ed25519Vectors.js';

const hex = (h) => Uint8Array.from(Buffer.from(h, 'hex'));

/** OpenSSL through node:crypto, the raw key wrapped as SPKI. */
const rawOpenssl = (signature, message, publicKey) => crypto.verify(
  null, message,
  crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), publicKey]), format: 'der', type: 'spki' }),
  signature,
);

/** FluxOS's verifier: the identity R refused first, then OpenSSL. */
const openssl = (signature, message, publicKey) => !hasIdentityR(signature) && rawOpenssl(signature, message, publicKey);

async function refusal(fn) {
  try { await fn(); } catch (e) { return e; }
  return null;
}

describe('the Ed25519 rule', () => {
  it('has the vectors it is held to', () => {
    expect(ED25519_VECTORS).to.have.length(47);
    expect(ED25519_VECTORS.filter((v) => v.primeOrderKey)).to.have.length(37);
    expect(ED25519_VECTORS.filter((v) => v.valid)).to.have.length(4);
  });

  it('verifyEd25519 gives the declared answer on every vector', () => {
    for (const v of ED25519_VECTORS) {
      expect(verifyEd25519(hex(v.signature), hex(v.message), hex(v.publicKey)), v.name).to.equal(v.valid);
    }
  });

  it('OpenSSL agrees with the rule on every case a network key can meet', async () => {
    await assertEd25519Agrees(openssl);
  });

  it('refuses verifiers that answer differently', async () => {
    const zip215 = (s, m, k) => ed25519.verify(s, m, k);
    const strictWithoutR = (s, m, k) => ed25519.verify(s, m, k, { zip215: false });
    const always = () => true;
    for (const [name, verify, vector] of [
      ['noble ZIP-215', zip215, /S recomputed with the private key/],
      ['strict noble without the R check', strictWithoutR, /S recomputed with the private key/],
      ['a verifier that accepts everything', always, /another message/],
    ]) {
      expect((await refusal(() => assertEd25519Agrees(verify)))?.message, name).to.match(vector);
    }
    expect((await refusal(() => assertEd25519Agrees(() => { throw new Error('boom'); })))?.message).to.match(/threw on .*boom/);
    expect((await refusal(() => assertEd25519Agrees(() => { throw Symbol('boom'); })))?.message)
      .to.match(/threw on .*a value that is not an Error was thrown \(symbol\)/);
    expect((await refusal(() => assertEd25519Agrees('not a function')))?.message).to.match(/must be a function/);
  });

  it('names an identity R in its canonical encoding, and nothing else', () => {
    const named = ED25519_VECTORS.filter((v) => hasIdentityR(hex(v.signature))).map((v) => v.name);
    expect(named).to.deep.equal(['R the identity, canonical, S recomputed with the private key']);
    expect(hasIdentityR(new Uint8Array(31))).to.equal(false);
    expect(hasIdentityR('01')).to.equal(false);
  });

  it('refuses an identity R that satisfies the equation', () => {
    const v = ED25519_VECTORS.find((x) => x.name === 'R the identity, canonical, S recomputed with the private key');
    const [s, m, k] = [hex(v.signature), hex(v.message), hex(v.publicKey)];
    expect(ed25519.verify(s, m, k, { zip215: false }), 'the equation alone holds').to.equal(true);
    expect(verifyEd25519(s, m, k)).to.equal(false);
  });

  it('accepts an async verifier', async () => {
    await assertEd25519Agrees(async (...args) => openssl(...args));
  });

  it('refuses a malformed signature or key, and throws on a non-byte argument', () => {
    const v = ED25519_VECTORS.find((x) => x.valid);
    expect(verifyEd25519(hex(v.signature).subarray(0, 63), hex(v.message), hex(v.publicKey))).to.equal(false);
    expect(verifyEd25519(hex(v.signature), hex(v.message), hex(v.publicKey).subarray(0, 31))).to.equal(false);
    expect(() => verifyEd25519(v.signature, hex(v.message), hex(v.publicKey))).to.throw(TypeError);
  });

  it('isPrimeOrderKey refuses small-order, mixed-order and malformed keys', () => {
    const prime = ED25519_VECTORS.find((x) => x.primeOrderKey).publicKey;
    expect(isPrimeOrderKey(hex(prime))).to.equal(true);
    const speccheck = ED25519_VECTORS.filter((x) => x.name.startsWith('speccheck') && !x.primeOrderKey);
    expect(speccheck.length).to.be.greaterThan(0);
    for (const x of speccheck) expect(isPrimeOrderKey(hex(x.publicKey)), x.name).to.equal(false);
    const identity = new Uint8Array(32); identity[0] = 1;
    expect(isPrimeOrderKey(identity), 'the identity: small-order, yet torsion-free').to.equal(false);
    expect(isPrimeOrderKey(new Uint8Array(31))).to.equal(false);
    expect(isPrimeOrderKey('not bytes')).to.equal(false);
  });
});
