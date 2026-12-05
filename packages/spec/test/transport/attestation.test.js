import crypto from 'crypto';
import { assert, expect } from 'chai';
import { createRequire } from 'module';
import {
  attestationMessage,
  attestationDigest,
  verifyTransportPubkeyAttestation,
} from '../../src/transport/attestation.js';
import {
  TRANSPORT_ATTEST_DOMAIN,
  TRANSPORT_ATTESTATION_MAX_AGE_MS,
} from '../../src/transport/constants.js';
import { Chain } from '../../src/Chain.js';
import { AttestedTransportKey } from '../../src/transport/recipient.js';

// TODO: switch to import with { type: 'json' } when minimum Node is v22+
const require = createRequire(import.meta.url);
const vectors = require('../../vectors/transport.json');

/** @typedef {(typeof vectors.cases)[number]} VectorCase */

/** The first captured signer vector. */
const firstCase = () => {
  const c = vectors.cases[0];
  assert.exists(c);
  return c;
};

/** @typedef {Parameters<typeof verifyTransportPubkeyAttestation>[0]} AttestationFields */

/**
 * Ed25519 verifier using node:crypto, wrapping a raw 32-byte pubkey into
 * the SPKI DER form Node expects. We don't add @noble/ed25519 as a
 * dependency just for tests — the production code injects whichever
 * verifier the consumer prefers; this is one such implementation.
 * @param {Uint8Array} signature
 * @param {Uint8Array} message
 * @param {Uint8Array} rawPubkey
 */
function nodeEd25519Verify(signature, message, rawPubkey) {
  const spkiPrefix = Buffer.from('302a300506032b6570032100', 'hex');
  const der = Buffer.concat([spkiPrefix, Buffer.from(rawPubkey)]);
  const key = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
  return crypto.verify(null, Buffer.from(message), key, Buffer.from(signature));
}

/** @param {string} s */
function b64(s) { return new Uint8Array(Buffer.from(s, 'base64')); }

/**
 * A chain whose `default` attestation key is the given one.
 * @param {Uint8Array | null} defaultKey
 */
function chainWith(defaultKey) {
  return new Chain({
    name: 'attestation-test', powBlockSeconds: 120, ponBlockSeconds: 30, ponActivationHeight: 2,
    attestationKeys: defaultKey ? { default: Buffer.from(defaultKey).toString('base64') } : {},
  });
}

describe('transport/attestation', () => {
  describe('attestationMessage', () => {
    it('prefixes the domain separator FLUX_TRANSPORT_PUBKEY_v1', () => {
      const msg = attestationMessage({
        appName: 'a',
        fluxID: 'b',
        publicKey: new Uint8Array(32),
        timestamp: 1,
      });
      const prefix = Buffer.from(msg.slice(0, TRANSPORT_ATTEST_DOMAIN.length)).toString('utf8');
      expect(prefix).to.equal(TRANSPORT_ATTEST_DOMAIN);
    });

    it('encodes timestamp as 8-byte big-endian at the tail', () => {
      const msg = attestationMessage({
        appName: 'x',
        fluxID: 'y',
        publicKey: new Uint8Array(32),
        timestamp: 0x01020304,
      });
      const tail = Buffer.from(msg.slice(-8));
      expect(tail.toString('hex')).to.equal('0000000001020304');
    });

    it('rejects non-32-byte publicKey', () => {
      expect(() => attestationMessage({
        appName: 'a', fluxID: 'b',
        publicKey: new Uint8Array(31), timestamp: 1,
      })).to.throw(/32-byte Uint8Array/);
    });

    it('rejects negative or non-integer timestamp', () => {
      expect(() => attestationMessage({
        appName: 'a', fluxID: 'b',
        publicKey: new Uint8Array(32), timestamp: -1,
      })).to.throw(/non-negative integer/);
      expect(() => attestationMessage({
        appName: 'a', fluxID: 'b',
        publicKey: new Uint8Array(32), timestamp: 1.5,
      })).to.throw(/non-negative integer/);
    });
  });

  describe('attestationDigest', () => {
    it('returns a 32-byte SHA-256 digest', () => {
      const d = attestationDigest({
        appName: 'a', fluxID: 'b',
        publicKey: new Uint8Array(32), timestamp: 1,
      });
      assert.instanceOf(d, Uint8Array);
      expect(d.length).to.equal(32);
    });

    it('is deterministic across calls', () => {
      const args = {
        appName: 'foo', fluxID: '1bar',
        publicKey: new Uint8Array(32).fill(7), timestamp: 123,
      };
      const a = attestationDigest(args);
      const b = attestationDigest(args);
      expect([...a]).to.deep.equal([...b]);
    });
  });

  // The message now length-prefixes its two variable fields. Bare concatenation
  // had only publicKey (32) and timestamp (8) fixed-width, so bytes could slide
  // across both boundaries and one signature attested two different triples.
  describe('length-prefixed variable fields', () => {
    it('places a 4-byte big-endian length before appName and before fluxID', () => {
      const appName = 'demo';
      const fluxID = 'ID';
      const publicKey = new Uint8Array(32).fill(7);
      const msg = attestationMessage({ appName, publicKey, fluxID, timestamp: 0 });
      const buf = Buffer.from(msg);

      let at = Buffer.byteLength(TRANSPORT_ATTEST_DOMAIN);
      expect(buf.readUInt32BE(at)).to.equal(Buffer.byteLength(appName));
      at += 4 + Buffer.byteLength(appName) + 32;
      expect(buf.readUInt32BE(at)).to.equal(Buffer.byteLength(fluxID));
      expect(msg.length).to.equal(
        Buffer.byteLength(TRANSPORT_ATTEST_DOMAIN)
        + 4 + Buffer.byteLength(appName) + 32 + 4 + Buffer.byteLength(fluxID) + 8,
      );
    });

    // The collision the bare layout allowed: one byte slid out of appName into
    // publicKey, and one out of publicKey into fluxID. Under the old layout these
    // two triples produced identical bytes, so a signature over either verified
    // for both.
    it('gives the sliding-byte pair distinct digests', () => {
      const p1 = new Uint8Array(32).fill(0x41); p1[0] = 0x62;
      const p2 = new Uint8Array(32); p2.set(p1.slice(1), 0); p2[31] = 0x58;

      const one = { appName: 'a', publicKey: p1, fluxID: 'XY', timestamp: 1 };
      const two = { appName: 'ab', publicKey: p2, fluxID: 'Y', timestamp: 1 };

      /** @param {Uint8Array} b */
      const hex = (b) => Buffer.from(b).toString('hex');
      expect(hex(attestationDigest(one))).to.not.equal(hex(attestationDigest(two)));
    });
  });

  // Captured from a live labnet node: they verify through the library's own
  // verifier, on a labnet chain carrying the key they were signed under.
  describe('against real signer vectors', () => {
    const chain = Chain.named('labnet').withAttestationKeys({ default: vectors.attestationPubkey_base64 });
    /** @param {VectorCase} c */
    const argsOf = (c) => ({
      appName: c.appName,
      fluxID: c.fluxID,
      publicKey: b64(c.publicKey_base64),
      timestamp: c.timestamp,
    });
    // Captured vectors carry fixed timestamps; these tests are about the bytes,
    // so they decline the freshness check rather than dating themselves.
    /**
     * @param {ReturnType<typeof argsOf>} args
     * @param {Uint8Array} attestation
     */
    const verify = (args, attestation) => verifyTransportPubkeyAttestation(
      {
        ...args, attestation, chain, maxAgeMs: null,
      },
      nodeEd25519Verify,
    );

    for (const c of vectors.cases) {
      describe(c.description, () => {
        it('builds the message the signer signed', () => {
          const message = attestationMessage(argsOf(c));
          expect(message.length).to.equal(c.expected_message_length);
          const hex = Buffer.from(attestationDigest(argsOf(c))).toString('hex');
          expect(hex.startsWith(c.expected_digest_hex_prefix)).to.equal(true);
        });

        it('verifies against the attestation key it was signed under', async () => {
          expect(await verify(argsOf(c), b64(c.attestation_base64))).to.not.equal(null);
        });
      });
    }

    it('rejects a tampered attestation (last byte flipped)', async () => {
      const c = firstCase();
      const bad = b64(c.attestation_base64);
      const lastByte = bad.at(-1);
      assert.isDefined(lastByte);
      bad[bad.length - 1] = lastByte ^ 0x01;
      expect(await verify(argsOf(c), bad)).to.equal(null);
    });

    it('rejects a modified appName (cross-binding check)', async () => {
      const c = firstCase();
      expect(await verify({ ...argsOf(c), appName: `${c.appName}X` }, b64(c.attestation_base64))).to.equal(null);
    });

    it('does not verify on a labnet chain with no attestation key supplied', async () => {
      const c = firstCase();
      let thrown;
      try {
        await verifyTransportPubkeyAttestation(
          {
            ...argsOf(c), attestation: b64(c.attestation_base64), chain: Chain.LABNET, maxAgeMs: null,
          },
          nodeEd25519Verify,
        );
      } catch (err) {
        assert.instanceOf(err, Error);
        thrown = err;
      }
      expect(thrown?.message).to.match(/holds no default attestation key/);
    });
  });

  describe('freshness window', () => {
    // The timestamp is inside the signed message, so an attestation verifies
    // only within the freshness window: it cannot be forged, but it could
    // otherwise outlive whatever it vouched for.
    // Signed here with a fresh timestamp: a freshness test needs an attestation
    // whose signature is genuinely good, so that a `false` can only mean the
    // window rejected it.
    const { publicKey: attestPubObj, privateKey: attestPrivObj } = crypto.generateKeyPairSync('ed25519');
    const attestPubRaw = new Uint8Array(
      attestPubObj.export({ format: 'der', type: 'spki' }).subarray(-32),
    );
    const TIMESTAMP = 1750000000; // unix seconds
    const signedAtMs = TIMESTAMP * 1000;
    const HOUR = 60 * 60 * 1000;

    const base = {
      appName: 'freshness-app',
      fluxID: '1CbErtneaX2QVyUfwU7JGB7VzvPgrgc3uC',
      publicKey: new Uint8Array(32).fill(7),
      timestamp: TIMESTAMP,
    };
    const signature = new Uint8Array(
      crypto.sign(null, Buffer.from(attestationDigest(base)), attestPrivObj),
    );

    /** @param {Partial<AttestationFields> & {maxAgeMs: number | null}} extra */
    const args = (extra) => ({
      ...base,
      attestation: signature,
      chain: chainWith(attestPubRaw),
      ...extra,
    });

    it('refuses to guess: an absent maxAgeMs throws rather than skipping the check', async () => {
      const { maxAgeMs, ...withoutWindow } = args({ maxAgeMs: null });
      try {
        // @ts-expect-error a caller in plain JavaScript can leave out maxAgeMs
        await verifyTransportPubkeyAttestation(withoutWindow, nodeEd25519Verify);
        expect.fail('should have thrown');
      } catch (e) {
        assert.instanceOf(e, Error);
        expect(e.message).to.match(/explicit maxAgeMs/);
      }
    });

    it('verifies under the network rule when no verifier is passed', async () => {
      const key = await verifyTransportPubkeyAttestation(args({ maxAgeMs: 24 * HOUR, now: signedAtMs + HOUR }));
      assert.instanceOf(key, AttestedTransportKey);
      expect(key?.publicKey).to.deep.equal(base.publicKey);
      expect([key.appName, key.fluxID, key.timestamp]).to.deep.equal([base.appName, base.fluxID, base.timestamp]);
      const tampered = Uint8Array.from(signature);
      const firstByte = tampered[0];
      assert.isDefined(firstByte);
      tampered[0] = firstByte ^ 1;
      expect(await verifyTransportPubkeyAttestation(
        args({ maxAgeMs: 24 * HOUR, now: signedAtMs + HOUR, attestation: tampered }),
      )).to.equal(null);
    });

    it('verifies against the chain\'s key, and no other', async () => {
      const other = crypto.generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
      expect(await verifyTransportPubkeyAttestation(
        args({ maxAgeMs: null, chain: chainWith(new Uint8Array(other)) }),
      )).to.equal(null);
    });

    it('verifies inside the window', async () => {
      const ok = await verifyTransportPubkeyAttestation(
        args({ maxAgeMs: 24 * HOUR, now: signedAtMs + HOUR }), nodeEd25519Verify,
      );
      assert.instanceOf(ok, AttestedTransportKey);
    });

    it('rejects once past the window, without asking the verifier', async () => {
      // A stale attestation is untrustworthy whether or not its signature is
      // good, so this must not depend on the signature check to fail.
      let verifierCalled = false;
      const ok = await verifyTransportPubkeyAttestation(
        args({ maxAgeMs: 24 * HOUR, now: signedAtMs + 25 * HOUR }),
        (...a) => { verifierCalled = true; return nodeEd25519Verify(...a); },
      );
      expect(ok).to.equal(null);
      expect(verifierCalled, 'the freshness check should short-circuit').to.equal(false);
    });

    it('rejects an attestation from the future by the same margin', async () => {
      // Symmetric on purpose: an attesting node with a fast clock would
      // otherwise mint attestations that outlive their intended window.
      const ok = await verifyTransportPubkeyAttestation(
        args({ maxAgeMs: 24 * HOUR, now: signedAtMs - 25 * HOUR }), nodeEd25519Verify,
      );
      expect(ok).to.equal(null);
    });

    it('null skips the check, and that is the only way to skip it', async () => {
      const ok = await verifyTransportPubkeyAttestation(
        args({ maxAgeMs: null, now: signedAtMs + 365 * 24 * HOUR }), nodeEd25519Verify,
      );
      assert.instanceOf(ok, AttestedTransportKey);
    });

    it('rejects a nonsensical window rather than treating it as no window', async () => {
      for (const bad of [0, -1, NaN, '24h', undefined]) {
        try {
          // @ts-expect-error a caller in plain JavaScript can pass a window that is not a positive number
          await verifyTransportPubkeyAttestation(args({ maxAgeMs: bad }), nodeEd25519Verify);
          expect.fail(`maxAgeMs ${String(bad)} should have thrown`);
        } catch (e) {
          assert.instanceOf(e, Error);
          expect(e.message).to.match(/maxAgeMs|explicit maxAgeMs/);
        }
      }
    });

    it('the recommended window clears any clock a browser could still do TLS with', () => {
      expect(TRANSPORT_ATTESTATION_MAX_AGE_MS).to.equal(24 * HOUR);
    });
  });

  describe('verifyTransportPubkeyAttestation input validation', () => {
    const c = firstCase();
    const goodArgs = () => ({
      appName: c.appName,
      fluxID: c.fluxID,
      publicKey: b64(c.publicKey_base64),
      timestamp: c.timestamp,
      attestation: b64(c.attestation_base64),
      chain: chainWith(b64(vectors.attestationPubkey_base64)),
      maxAgeMs: null,
    });

    it('throws when ed25519Verify is not a function', async () => {
      try {
        // @ts-expect-error a caller in plain JavaScript can pass a verifier that is not a function
        await verifyTransportPubkeyAttestation(goodArgs(), 'nope');
        expect.fail('should have thrown');
      } catch (e) {
        assert.instanceOf(e, Error);
        expect(e.message).to.match(/must be a function/);
      }
    });

    it('throws on wrong attestation length', async () => {
      const args = goodArgs();
      args.attestation = new Uint8Array(63);
      try {
        await verifyTransportPubkeyAttestation(args, nodeEd25519Verify);
        expect.fail('should have thrown');
      } catch (e) {
        assert.instanceOf(e, Error);
        expect(e.message).to.match(/64-byte Uint8Array/);
      }
    });

    it('throws without a chain, and with one that holds no default attestation key', async () => {
      /** @type {[Chain | undefined, RegExp][]} */
      const cases = [[undefined, /a chain is required/], [chainWith(null), /holds no default attestation key/]];
      for (const [chain, message] of cases) {
        try {
          // @ts-expect-error a caller in plain JavaScript can leave out the chain
          await verifyTransportPubkeyAttestation({ ...goodArgs(), chain }, nodeEd25519Verify);
          expect.fail('should have thrown');
        } catch (e) {
          assert.instanceOf(e, Error);
          expect(e.message).to.match(message);
        }
      }
    });
  });
});
