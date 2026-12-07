import { assert, expect } from 'chai';
import { readFileSync } from 'node:fs';
import { x25519 } from '@noble/curves/ed25519.js';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { SealProvider } from '@runonflux/flux-spec';
import { X25519SealProvider } from '@runonflux/flux-spec-crypto';
import {
  seal,
  unseal,
  assertSealedEnvelope,
  INGRESS_SEAL_ALG,
  INGRESS_SEAL_VERSION,
  SEAL_PURPOSE,
} from '../../src/signature/ingressSeal.js';

const P = SEAL_PURPOSE.INGRESS_NOTE;
const provider = new X25519SealProvider();

const keypair = () => {
  const priv = x25519.utils.randomSecretKey();
  return { priv, pub: x25519.getPublicKey(priv) };
};

/** @typedef {import('../../src/signature/types.js').SealedEnvelope} SealedEnvelope */

/** @param {Uint8Array} bytes */
const decode = (bytes) => Buffer.from(bytes).toString('utf8');

/**
 * @param {() => Promise<unknown>} fn
 * @returns {Promise<unknown>}
 */
async function refusal(fn) {
  try { await fn(); } catch (e) { return e; }
  return null;
}

/**
 * The error `fn` rejected with.
 * @param {() => Promise<unknown>} fn
 * @returns {Promise<Error>}
 */
async function rejectionOf(fn) {
  const err = await refusal(fn);
  assert.instanceOf(err, Error, 'expected a rejection');
  return err;
}

/**
 * The v1 envelope's construction, written out independently of the module under
 * test: x25519 ECDH, HKDF-SHA256 salted with the ephemeral key over
 * `FLUX_INGRESS_SEAL_v1 ‖ recipient public key`, XChaCha20-Poly1305 under
 * `FLUX_INGRESS_SEAL_v1|purpose|alg|kid`. An envelope the module seals must open
 * here, and the recorded vectors were sealed by it.
 * @param {SealedEnvelope} env
 * @param {Uint8Array} priv
 * @param {string} purpose
 */
function referenceUnseal(env, priv, purpose) {
  /** @param {string} s */
  const b = (s) => new Uint8Array(Buffer.from(s, 'base64'));
  const epk = b(env.epk);
  const info = concatBytes(utf8ToBytes('FLUX_INGRESS_SEAL_v1'), x25519.getPublicKey(priv));
  const key = hkdf(sha256, x25519.getSharedSecret(priv, epk), epk, info, 32);
  const aad = utf8ToBytes(`FLUX_INGRESS_SEAL_v1|${purpose}|${env.alg}|${env.kid}`);
  return xchacha20poly1305(key, b(env.n), aad).decrypt(b(env.ct));
}

describe('ingressSeal', () => {
  describe('seal', () => {
    it('produces a well-formed envelope', async () => {
      const { pub } = keypair();
      const env = await seal('hello', pub, { kid: 'ft-2026a', purpose: P, provider });
      expect(env.v).to.equal(INGRESS_SEAL_VERSION);
      expect(env.alg).to.equal(INGRESS_SEAL_ALG);
      expect(env.kid).to.equal('ft-2026a');
      /** @type {Array<'epk'|'n'|'ct'>} */
      const fields = ['epk', 'n', 'ct'];
      for (const field of fields) {
        expect(env[field]).to.be.a('string').with.length.greaterThan(0);
      }
      expect(() => assertSealedEnvelope(env)).to.not.throw();
    });

    it('is non-deterministic — a fresh ephemeral key per call', async () => {
      const { pub } = keypair();
      const a = await seal('same', pub, { kid: 'ft-2026a', purpose: P, provider });
      const b = await seal('same', pub, { kid: 'ft-2026a', purpose: P, provider });
      expect(a.epk).to.not.equal(b.epk);
      expect(a.ct).to.not.equal(b.ct);
      expect(a.n).to.not.equal(b.n);
    });

    it('does not leak the plaintext into the ciphertext', async () => {
      const { pub } = keypair();
      const secret = '203.0.113.7';
      const env = await seal(JSON.stringify({ ip: secret }), pub, { kid: 'ft-2026a', purpose: P, provider });
      expect(Buffer.from(env.ct, 'base64').includes(Buffer.from(secret))).to.be.false;
    });

    it('seals what the v1 construction opens, for every purpose', async () => {
      const { pub, priv } = keypair();
      for (const purpose of Object.values(SEAL_PURPOSE)) {
        const env = await seal('the source', pub, { kid: 'ft-2026a', purpose, provider });
        expect(decode(referenceUnseal(env, priv, purpose)), purpose).to.equal('the source');
      }
    });

    it('rejects a wrong-length recipient key', async () => {
      const err = await rejectionOf(() => seal('x', new Uint8Array(31), { kid: 'k', purpose: P, provider }));
      expect(err.message).to.match(/recipientPublicKey/);
    });

    it('rejects a missing kid', async () => {
      // @ts-expect-error a caller in plain JavaScript can leave an option out
      const err = await rejectionOf(() => seal('x', keypair().pub, { purpose: P, provider }));
      expect(err.message).to.match(/kid/);
    });
  });

  describe('unseal', () => {
    it('round-trips a string plaintext', async () => {
      const { priv, pub } = keypair();
      const payload = JSON.stringify({ observed: { ip: '203.0.113.7', port: 51234 }, asserted: { userAgent: 'flux-cli/1.2.3' } });
      const env = await seal(payload, pub, { kid: 'ft-2026a', purpose: P, provider });
      expect(decode(await unseal(env, priv, { purpose: P, provider }))).to.equal(payload);
    });

    it('round-trips a Uint8Array plaintext', async () => {
      const { priv, pub } = keypair();
      const bytes = new Uint8Array([1, 2, 3, 250, 251, 252]);
      const env = await seal(bytes, pub, { kid: 'ft-2026a', purpose: P, provider });
      expect(Buffer.from(await unseal(env, priv, { purpose: P, provider })).equals(Buffer.from(bytes))).to.be.true;
    });

    it('opens every recorded v1 envelope', async () => {
      const vectors = JSON.parse(readFileSync(new URL('../fixtures/ingress-seal-vectors.json', import.meta.url), 'utf8'));
      const priv = new Uint8Array(Buffer.from(vectors.privateKey, 'base64'));
      expect(vectors.envelopes.map((/** @type {{purpose: string}} */ e) => e.purpose).sort()).to.deep.equal(Object.values(SEAL_PURPOSE).sort());
      for (const { purpose, plaintext, sealed } of vectors.envelopes) {
        expect(decode(await unseal(sealed, priv, { purpose, provider })), purpose).to.equal(plaintext);
        expect(decode(referenceUnseal(sealed, priv, purpose)), `${purpose}, reference`).to.equal(plaintext);
      }
    });

    it('fails with the wrong private key', async () => {
      const env = await seal('secret', keypair().pub, { kid: 'ft-2026a', purpose: P, provider });
      expect(await refusal(() => unseal(env, keypair().priv, { purpose: P, provider }))).to.be.an('error');
    });

    it('detects a tampered ciphertext', async () => {
      const { priv, pub } = keypair();
      const env = await seal('secret', pub, { kid: 'ft-2026a', purpose: P, provider });
      const ct = Buffer.from(env.ct, 'base64');
      ct[0] = (ct[0] ?? 0) ^ 0x01;
      expect(await refusal(() => unseal({ ...env, ct: ct.toString('base64') }, priv, { purpose: P, provider })))
        .to.be.an('error');
    });

    it('detects a tampered nonce', async () => {
      const { priv, pub } = keypair();
      const env = await seal('secret', pub, { kid: 'ft-2026a', purpose: P, provider });
      const n = Buffer.from(env.n, 'base64');
      n[0] = (n[0] ?? 0) ^ 0x01;
      expect(await refusal(() => unseal({ ...env, n: n.toString('base64') }, priv, { purpose: P, provider })))
        .to.be.an('error');
    });

    it('detects a swapped kid — kid is bound into the ciphertext', async () => {
      const { priv, pub } = keypair();
      const env = await seal('secret', pub, { kid: 'ft-2026a', purpose: P, provider });
      expect(await refusal(() => unseal({ ...env, kid: 'ft-2099z' }, priv, { purpose: P, provider })))
        .to.be.an('error');
    });

    it('rejects a wrong-length private key', async () => {
      const env = await seal('x', keypair().pub, { kid: 'k', purpose: P, provider });
      const err = await rejectionOf(() => unseal(env, new Uint8Array(31), { purpose: P, provider }));
      expect(err.message).to.match(/recipientPrivateKey/);
    });

    it('rejects an epk or nonce of the wrong decoded length', async () => {
      const { priv, pub } = keypair();
      const env = await seal('x', pub, { kid: 'k', purpose: P, provider });
      const short = Buffer.alloc(16).toString('base64');
      // The envelope's own lengths, refused by the format before any provider sees them.
      expect((await rejectionOf(() => unseal({ ...env, epk: short }, priv, { purpose: P, provider }))).message)
        .to.equal('ingress seal: epk must decode to 32 bytes');
      expect((await rejectionOf(() => unseal({ ...env, n: short }, priv, { purpose: P, provider }))).message)
        .to.equal('ingress seal: n must decode to 24 bytes');
    });
  });

  describe('purpose', () => {
    it('refuses to seal or open without a known purpose', async () => {
      const { pub, priv } = keypair();
      // @ts-expect-error a caller in plain JavaScript can leave an option out
      expect((await rejectionOf(() => seal('x', pub, { kid: 'k', provider }))).message).to.match(/purpose/);
      // @ts-expect-error a caller in plain JavaScript can name an unknown purpose
      expect((await rejectionOf(() => seal('x', pub, { kid: 'k', purpose: 'other', provider }))).message).to.match(/purpose/);
      const env = await seal('x', pub, { kid: 'k', purpose: P, provider });
      // @ts-expect-error a caller in plain JavaScript can leave an option out
      expect((await rejectionOf(() => unseal(env, priv, { provider }))).message).to.match(/purpose/);
      // @ts-expect-error a caller in plain JavaScript can name an unknown purpose
      expect((await rejectionOf(() => unseal(env, priv, { purpose: 'other', provider }))).message).to.match(/purpose/);
    });

    it('opens an envelope only as the purpose it was sealed for', async () => {
      const { pub, priv } = keypair();
      for (const sealedAs of Object.values(SEAL_PURPOSE)) {
        const env = await seal('same bytes', pub, { kid: 'k', purpose: sealedAs, provider });
        for (const openedAs of Object.values(SEAL_PURPOSE)) {
          const open = () => unseal(env, priv, { purpose: openedAs, provider });
          if (openedAs === sealedAs) expect(decode(await open()), sealedAs).to.equal('same bytes');
          else expect(await refusal(open), `${sealedAs} opened as ${openedAs}`).to.be.an('error');
        }
      }
    });
  });

  describe('provider', () => {
    it('refuses to seal or open without a SealProvider', async () => {
      const { pub, priv } = keypair();
      const env = await seal('x', pub, { kid: 'k', purpose: P, provider });
      for (const notOne of [undefined, { seal() {}, open() {}, alg: INGRESS_SEAL_ALG }]) {
        // @ts-expect-error a caller in plain JavaScript can pass something that is not a SealProvider
        expect((await rejectionOf(() => seal('x', pub, { kid: 'k', purpose: P, provider: notOne }))).message)
          .to.match(/SealProvider/);
        // @ts-expect-error a caller in plain JavaScript can pass something that is not a SealProvider
        expect((await rejectionOf(() => unseal(env, priv, { purpose: P, provider: notOne }))).message)
          .to.match(/SealProvider/);
      }
    });

    it('refuses a provider of another algorithm', async () => {
      class Other extends X25519SealProvider {
        /** @override */
        // @ts-expect-error a provider in plain JavaScript can name another algorithm
        get alg() { return 'rot13'; }
      }
      const { pub, priv } = keypair();
      const env = await seal('x', pub, { kid: 'k', purpose: P, provider });
      expect((await rejectionOf(() => seal('x', pub, { kid: 'k', purpose: P, provider: new Other() }))).message)
        .to.match(/rot13/);
      expect((await rejectionOf(() => unseal(env, priv, { purpose: P, provider: new Other() }))).message)
        .to.match(/rot13/);
    });

    it('hands the provider the purpose in the authenticated data and the recipient in the info', async () => {
      /** @typedef {Parameters<SealProvider['seal']>[0]} SealArgs */
      /** @type {SealArgs[]} */
      const seen = [];
      class Records extends SealProvider {
        /** @override */
        get alg() { return INGRESS_SEAL_ALG; }

        /**
         * @override
         * @param {SealArgs} args
         */
        async seal(args) { seen.push(args); return provider.seal(args); }
      }
      const { pub } = keypair();
      await seal('x', pub, { kid: 'k1', purpose: P, provider: new Records() });
      const [args] = seen;
      assert.exists(args, 'the provider was asked to seal');
      expect(decode(args.aad)).to.equal(`FLUX_INGRESS_SEAL_v1|${P}|${INGRESS_SEAL_ALG}|k1`);
      expect(Buffer.from(args.info).equals(Buffer.concat([Buffer.from('FLUX_INGRESS_SEAL_v1'), pub]))).to.be.true;
    });
  });

  describe('assertSealedEnvelope', () => {
    /** @type {() => SealedEnvelope} */
    let valid;
    before(async () => {
      const env = await seal('x', keypair().pub, { kid: 'ft-2026a', purpose: P, provider });
      valid = () => ({ ...env });
    });

    it('accepts a valid envelope', () => {
      expect(assertSealedEnvelope(valid())).to.be.true;
    });

    const cases = {
      'null': () => null,
      'non-object': () => 'nope',
      'wrong version': () => ({ ...valid(), v: 2 }),
      'unknown algorithm': () => ({ ...valid(), alg: 'rot13' }),
      'missing kid': () => ({ ...valid(), kid: '' }),
      'missing ct': () => ({ ...valid(), ct: undefined }),
    };
    for (const [label, env] of Object.entries(cases)) {
      it(`rejects: ${label}`, () => {
        expect(() => assertSealedEnvelope(env())).to.throw();
      });
    }
  });
});
