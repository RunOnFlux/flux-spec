import assert from 'node:assert';
import { expect } from 'chai';
import crypto from 'crypto';
import { ConfirmedAppEvent } from '../../src/event/ConfirmedAppEvent.js';
import { SignedAppEvent } from '../../src/event/SignedAppEvent.js';
import {
  AppEvent, FluxAppSpecV9, ValidationError, CODES, Chain,
} from '@runonflux/flux-spec';
import { SealedSpecV9 } from '../../src/domain/SealedSpecV9.js';
import { CryptoProvider } from '@runonflux/flux-spec';
import { ARCANE_ATTEST_DOMAIN, envelopeHash } from '../../src/signature/arcaneAttestation.js';
import { firstOf, isRecord } from './helpers/spec-test-helpers.js';

const v9SpecBlob = {
  version: 9,
  name: 'testapp',
  description: 'A test application',
  owner: '196GJWyLxzAw3MirTT7Bqs2iGpUQio29GH',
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
      persistentStorage: {
        sizeGb: 10,
        mounts: { '/usr/share/nginx/html': { source: 'html', destination: '/usr/share/nginx/html' } },
      },
      ports: {
        tcp_80: { containerPort: 80, hostPort: 31000 },
      },
      env: { NODE_ENV: 'production' },
    },
  },
};

const v9Spec = FluxAppSpecV9.fromSubmission(v9SpecBlob, { chain: Chain.MAIN });
const contentHash = v9Spec.contentHash();

const TIMESTAMP = 1751628709048;
const TYPE = 'fluxappregister';
const APP_EVENT_VERSION = 2;
const EXTEND = true;
// A 65-byte signature in canonical base64: the v2 message hash covers the
// signature's BYTES, so a stand-in must be shaped like one.
const FAKE_SIGNATURE = Buffer.concat([
  Buffer.from([31]), Buffer.alloc(32, 0xfb), Buffer.alloc(32, 0x7b),
]).toString('base64');

const signaturePayload = `fluxappevent-${TYPE}:${APP_EVENT_VERSION}|${contentHash}|${TIMESTAMP}|1`;
const messageHash = crypto.createHash('sha256')
  .update(Buffer.from(signaturePayload, 'utf8'))
  .update(Buffer.from(FAKE_SIGNATURE, 'base64'))
  .digest('hex');

const syntheticMessage = {
  type: TYPE,
  version: APP_EVENT_VERSION,
  appSpecifications: v9SpecBlob,
  contentHash,
  hash: messageHash,
  timestamp: TIMESTAMP,
  extend: EXTEND,
  signature: FAKE_SIGNATURE,
  txid: 'abc123def456',
  height: 2500000,
  valueSat: 1000000000,
  registeredAt: 1751628800,
};

// An attestation only means anything on an ENCRYPTED spec: it exists so a node
// that cannot decrypt can still decide, and a cleartext spec needs no such help.
// These tests therefore run against a real sealed envelope rather than the
// cleartext fixture above.
class MockCryptoProvider extends CryptoProvider {
  /**
   * @override
   * @param {Uint8Array<ArrayBuffer>} plaintext
   * @returns {Promise<import('@runonflux/flux-spec').EncryptedPayload>}
   */
  async encrypt(plaintext) {
    return {
      algorithm: 'AES-256-GCM',
      ciphertext: Buffer.from(plaintext).toString('base64'),
      nonce: 'mock-nonce',
      tag: 'mock-tag',
    };
  }

  /**
   * @override
   * @param {import('@runonflux/flux-spec').EncryptedPayload} encrypted
   * @returns {Promise<Uint8Array>}
   */
  async decrypt(encrypted) {
    return Buffer.from(encrypted.ciphertext, 'base64');
  }
}

/** @type {import('@runonflux/flux-spec').SpecBlob} */
let encryptedWire;
/** @type {SealedSpecV9} */
let sealedSpec;

before(async () => {
  sealedSpec = await SealedSpecV9.fromSpec(v9Spec, new MockCryptoProvider());
  encryptedWire = sealedSpec.serialize();
});

/** The synthetic message with its spec replaced by the sealed envelope. */
const encryptedMessage = (/** @type {Record<string, unknown>} */ extra = {}) => ({
  ...syntheticMessage,
  appSpecifications: encryptedWire,
  ...extra,
});


describe('Three-stage event lifecycle', () => {
  describe('AppEvent (stage 1 — unsigned)', () => {
    it('is built from a spec', () => {
      const event = AppEvent.of({
        type: 'fluxappregister',
        spec: v9Spec,
        timestamp: TIMESTAMP,
        extend: true,
      });
      expect(event.type).to.equal('fluxappregister');
      expect(event.version).to.equal(2);
      expect(event.extend).to.equal(true);
      expect(event.contentHash).to.equal(contentHash);
      expect(event.isRegistration).to.be.true;
    });

    it('rejects registration with extend=false', () => {
      expect(() => AppEvent.of({
        type: 'fluxappregister',
        spec: v9Spec,
        timestamp: TIMESTAMP,
        extend: false,
      })).to.throw('extend=true');
    });

    it('defaults an update to extend=false, the config-only case', () => {
      const event = AppEvent.of({
        type: 'fluxappupdate',
        spec: v9Spec,
        timestamp: TIMESTAMP,
      });
      expect(event.extend).to.equal(false);
    });

    it('allows update with extend=false', () => {
      const event = AppEvent.of({
        type: 'fluxappupdate',
        spec: v9Spec,
        timestamp: TIMESTAMP,
        extend: false,
      });
      expect(event.extend).to.equal(false);
      expect(event.isUpdate).to.be.true;
    });

    it('allows update with extend=true', () => {
      const event = AppEvent.of({
        type: 'fluxappupdate',
        spec: v9Spec,
        timestamp: TIMESTAMP,
        extend: true,
      });
      expect(event.extend).to.equal(true);
    });

    it('builds the correct signature payload with extend flag', () => {
      const event = AppEvent.of({
        type: 'fluxappregister',
        spec: v9Spec,
        timestamp: TIMESTAMP,
        extend: true,
      });
      expect(event.signaturePayload).to.equal(
        `fluxappevent-fluxappregister:2|${contentHash}|${TIMESTAMP}|1`,
      );
    });

    it('includes "0" in payload for extend=false', () => {
      const event = AppEvent.of({
        type: 'fluxappupdate',
        spec: v9Spec,
        timestamp: TIMESTAMP,
        extend: false,
      });
      expect(event.signaturePayload).to.equal(
        `fluxappevent-fluxappupdate:2|${contentHash}|${TIMESTAMP}|0`,
      );
    });

    it('is frozen', () => {
      const event = AppEvent.of({
        type: 'fluxappregister',
        spec: v9Spec,
        timestamp: TIMESTAMP,
        extend: true,
      });
      // @ts-expect-error a caller in plain JavaScript can write any property
      expect(() => { event.extra = 'nope'; }).to.throw();
    });
  });

  describe('SignedAppEvent (stage 2 — signed, broadcastable)', () => {
    it('deserializes from a network message', () => {
      const event = SignedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      expect(event.type).to.equal(TYPE);
      expect(event.version).to.equal(2);
      expect(event.extend).to.equal(true);
      expect(event.signature).to.equal(FAKE_SIGNATURE);
      expect(event.hash).to.equal(messageHash);
    });

    it('verifies the message hash', () => {
      const event = SignedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      expect(event.verifyHash().valid).to.be.true;
    });

    it('fails hash verification on tampered hash', () => {
      const tampered = { ...syntheticMessage, hash: 'deadbeef'.repeat(8) };
      const event = SignedAppEvent.deserialize(tampered, { chain: Chain.MAIN });
      expect(event.verifyHash().valid).to.be.false;
    });

    it('verifies signature against authorized signers', async () => {
      const event = SignedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      const result = await event.verifySignature(async () => true, [v9SpecBlob.owner]);
      expect(result.valid).to.be.true;
      expect(result.signer).to.equal(v9SpecBlob.owner);
    });

    it('verifies contentHash against the spec', () => {
      const event = SignedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      expect(event.verifyContentHash()).to.be.true;
    });

    // SignedAppEvent is the RELAY class — the object a node builds from a
    // message another node gossiped at it — so it is the one the swap actually
    // travels through. Its sibling carries the identical guard and is covered
    // in AppEventV2.test.js; the guard is tested on this class as well.
    it('refuses a spec swapped under a signature that still verifies', () => {
      const swapped = {
        ...syntheticMessage,
        appSpecifications: { ...v9SpecBlob, name: 'attackerapp' },
      };

      // Every field the signature and the message hash are built from is
      // untouched, which is exactly why nothing else catches this.
      expect(swapped.contentHash).to.equal(syntheticMessage.contentHash);
      expect(swapped.signature).to.equal(syntheticMessage.signature);
      expect(swapped.hash).to.equal(syntheticMessage.hash);

      try {
        SignedAppEvent.deserialize(swapped, { chain: Chain.MAIN });
        expect.fail('should refuse a spec that is not the one the signature authorises');
      } catch (err) {
        assert(err instanceof Error);
        expect(ValidationError.isValidationError(err), `threw ${err.constructor.name}: ${err.message}`).to.be.true;
        assert(ValidationError.isValidationError(err));
        expect(firstOf(err.errors).code).to.equal(CODES.CONTENT_HASH_MISMATCH);
        expect(firstOf(err.errors).path).to.deep.equal(['contentHash']);
      }
    });

    it('refuses a contentHash the spec does not produce', () => {
      const tampered = { ...syntheticMessage, contentHash: 'deadbeef'.repeat(8) };
      try {
        SignedAppEvent.deserialize(tampered, { chain: Chain.MAIN });
        expect.fail('should refuse an event whose spec does not match its signed contentHash');
      } catch (err) {
        expect(ValidationError.isValidationError(err)).to.be.true;
        assert(ValidationError.isValidationError(err));
        expect(firstOf(err.errors).code).to.equal(CODES.CONTENT_HASH_MISMATCH);
      }
    });

    it('serializes for broadcast with extend field', () => {
      const event = SignedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      const doc = event.serialize();
      expect(doc.extend).to.equal(true);
      expect(doc.type).to.equal(TYPE);
      expect(doc.signature).to.equal(FAKE_SIGNATURE);
    });

    it('rejects registration with extend=false', () => {
      const bad = { ...syntheticMessage, extend: false };
      expect(() => SignedAppEvent.deserialize(bad, { chain: Chain.MAIN })).to.throw('extend=true');
    });

    it('leaves arcaneAttestation undefined when absent and serializes without it', () => {
      const event = SignedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      expect(event.arcaneAttestation).to.be.undefined;
      expect(event.serialize().arcaneAttestation).to.be.undefined;
    });

    it('carries the attestation of a sealed spec onto the broadcast wire', () => {
      const event = SignedAppEvent.deserialize(encryptedMessage({ arcaneAttestation: 'attestation-sig-123' }), { chain: Chain.MAIN });
      expect(event.arcaneAttestation).to.equal('attestation-sig-123');
      expect(event.serialize().arcaneAttestation).to.equal('attestation-sig-123');
    });

    it('refuses an attestation on an event whose spec is in the clear', () => {
      let refusal = null;
      try {
        SignedAppEvent.deserialize({ ...syntheticMessage, arcaneAttestation: 'attestation-sig-123' }, { chain: Chain.MAIN });
      } catch (err) {
        refusal = err;
      }
      expect(refusal, 'a cleartext event carrying an attestation was built').to.be.instanceOf(ValidationError);
      assert(ValidationError.isValidationError(refusal));
      expect(firstOf(refusal.errors).path).to.deep.equal(['arcaneAttestation']);
      expect(firstOf(refusal.errors).code).to.equal(CODES.UNSUPPORTED_COMBINATION);
    });

    it('reads a null attestation on a cleartext event as none', async () => {
      const event = SignedAppEvent.deserialize({ ...syntheticMessage, arcaneAttestation: null }, { chain: Chain.MAIN });
      expect(await event.verifyArcaneAttestation(Chain.HARNESS, { verify: () => true })).to.be.false;
    });

    it('returns false from verifyArcaneAttestation when no attestation is present', async () => {
      const event = SignedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      expect(await event.verifyArcaneAttestation(Chain.HARNESS, { verify: () => true })).to.be.false;
    });

    it('verifies over the domain, the contentHash AND the envelope hash', async () => {
      const event = SignedAppEvent.deserialize(
        encryptedMessage({ arcaneAttestation: 'attestation-sig-123' }), { chain: Chain.MAIN },
      );

      let capturedMsg, capturedKey, capturedSig;
      const result = await event.verifyArcaneAttestation(Chain.HARNESS, {
        verify: (sig, msg, key) => {
          capturedMsg = new TextDecoder().decode(msg);
          capturedKey = Buffer.from(key).toString('base64');
          capturedSig = Buffer.from(sig).toString('base64');
          return true;
        },
      });

      expect(result).to.be.true;
      expect(capturedMsg).to.equal(
        ARCANE_ATTEST_DOMAIN + contentHash + envelopeHash(encryptedWire),
      );
      expect(capturedKey).to.equal(Buffer.from(Chain.HARNESS.attestationKey('app')).toString('base64'));
      expect(capturedSig).to.equal(Buffer.from('attestation-sig-123', 'base64').toString('base64'));
    });

    // An async verifier's valid attestation verifies: the result is awaited,
    // not compared as a Promise.
    it('accepts an async verifier and uses its answer', async () => {
      const event = SignedAppEvent.deserialize(
        encryptedMessage({ arcaneAttestation: 'attestation-sig-123' }), { chain: Chain.MAIN },
      );
      const asyncTrue = async () => true;
      const asyncFalse = async () => false;

      expect(await event.verifyArcaneAttestation(Chain.HARNESS, { verify: asyncTrue })).to.equal(true);
      expect(await event.verifyArcaneAttestation(Chain.HARNESS, { verify: asyncFalse })).to.equal(false);
    });

    it('still accepts a sync verifier, which is what production passes', async () => {
      // awaiting a boolean is that boolean, so the live caller is unaffected.
      const event = SignedAppEvent.deserialize(
        encryptedMessage({ arcaneAttestation: 'attestation-sig-123' }), { chain: Chain.MAIN },
      );
      expect(await event.verifyArcaneAttestation(Chain.HARNESS, { verify: () => true })).to.equal(true);
      expect(await event.verifyArcaneAttestation(Chain.HARNESS, { verify: () => false })).to.equal(false);
    });

    it('answers with a boolean, so a gate can read it — the unawaited form cannot', async () => {
      // The hazard the async return creates: the returned Promise is truthy
      // whatever it resolves to, so `if (!event.verifyArcaneAttestation(...))`
      // never fires. A caller must await, and this states what awaiting yields.
      const event = SignedAppEvent.deserialize(
        encryptedMessage({ arcaneAttestation: 'attestation-sig-123' }), { chain: Chain.MAIN },
      );
      const unawaited = event.verifyArcaneAttestation(Chain.HARNESS, { verify: async () => false });
      expect(unawaited, 'the return is not a promise').to.be.a('promise');
      expect(Boolean(unawaited), 'an unawaited refusal reads as truthy').to.equal(true);
      expect(await unawaited).to.equal(false);
    });

    it('verifies a genuinely signed attestation under the chain\'s app key by default', async () => {
      const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
      const appKey = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
      const chain = new Chain({
        name: 'attest-test', powBlockSeconds: 120, ponBlockSeconds: 30, ponActivationHeight: 2,
        attestationKeys: { app: appKey },
      });
      const message = ARCANE_ATTEST_DOMAIN + contentHash + envelopeHash(encryptedWire);
      const signature = crypto.sign(null, Buffer.from(message), privateKey);
      const event = (/** @type {string} */ attestation) => SignedAppEvent.deserialize(encryptedMessage({ arcaneAttestation: attestation }), { chain: Chain.MAIN });

      expect(await event(signature.toString('base64')).verifyArcaneAttestation(chain)).to.equal(true);
      const tampered = Buffer.from(signature); tampered.writeUInt8(tampered.readUInt8(10) ^ 1, 10);
      expect(await event(tampered.toString('base64')).verifyArcaneAttestation(chain)).to.equal(false);
      expect(await event(signature.toString('base64')).verifyArcaneAttestation(Chain.HARNESS), 'another chain\'s key').to.equal(false);

      let error;
      try { await event(signature.toString('base64')).verifyArcaneAttestation(Chain.named('main').withActivations([])); } catch (e) { error = e; }
      expect(error, 'the chain holds an app key, so this one answers').to.equal(undefined);
      const keyless = new Chain({ name: 'keyless', powBlockSeconds: 120, ponBlockSeconds: 30, ponActivationHeight: 2 });
      try { await event(signature.toString('base64')).verifyArcaneAttestation(keyless); } catch (e) { error = e; }
      expect(error instanceof Error ? error.message : undefined).to.match(/holds no app attestation key/);
      error = undefined;
      // @ts-expect-error a caller in plain JavaScript can leave the chain out
      try { await event(signature.toString('base64')).verifyArcaneAttestation(); } catch (e) { error = e; }
      expect(error instanceof Error ? error.message : undefined).to.match(/a chain is required/);
    });

    it('builds a different message when the envelope bytes change', async () => {
      // The property the two-hash message exists for. Same validated content,
      // different bytes on the wire: a signature made over one must not verify
      // the other, or a node that cannot decrypt learns nothing about what it
      // is about to store and relay.
      const sealed = encryptedWire['encrypted'];
      assert(isRecord(sealed));
      const tampered = {
        ...encryptedWire,
        encrypted: { ...sealed, ciphertext: 'dGFtcGVyZWQ=' },
      };
      const capture = async (/** @type {import('@runonflux/flux-spec').SpecBlob} */ message) => {
        let seen;
        await SignedAppEvent.deserialize({
          ...syntheticMessage,
          appSpecifications: message,
          arcaneAttestation: 'attestation-sig-123',
        }, { chain: Chain.MAIN }).verifyArcaneAttestation(Chain.HARNESS, { verify: (sig, msg) => { seen = new TextDecoder().decode(msg); return true; } });
        return seen;
      };
      expect(await capture(tampered)).to.not.equal(await capture(encryptedWire));
    });
  });

  describe('ConfirmedAppEvent (stage 3 — chain-confirmed)', () => {
    it('deserializes from a permanent message document', () => {
      const event = ConfirmedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      expect(event.type).to.equal(TYPE);
      expect(event.version).to.equal(2);
      expect(event.extend).to.equal(true);
      expect(event.txid).to.equal('abc123def456');
      expect(event.height).to.equal(2500000);
      expect(event.valueSat).to.equal(1000000000);
      expect(event.registeredAt).to.equal(1751628800);
    });

    it('verifies hash', () => {
      const event = ConfirmedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      expect(event.verifyHash().valid).to.be.true;
    });

    it('verifies signature', async () => {
      const event = ConfirmedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      const result = await event.verifySignature(async () => true, [v9SpecBlob.owner]);
      expect(result.valid).to.be.true;
    });

    it('projects to RegisteredSpec with registeredAt', () => {
      const event = ConfirmedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      const inst = event.toRegisteredSpec();
      expect(inst.spec).to.equal(event.spec);
      expect(inst.hash).to.equal(messageHash);
      expect(inst.height).to.equal(2500000);
      expect(inst.registeredAt).to.equal(1751628800);
    });

    it('serializes with all fields including extend', () => {
      const event = ConfirmedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      const doc = event.serialize();
      expect(doc.extend).to.equal(true);
      expect(doc.txid).to.equal('abc123def456');
      expect(doc.registeredAt).to.equal(1751628800);
    });

    it('handles arcaneAttestation', async () => {
      const event = ConfirmedAppEvent.deserialize(
        encryptedMessage({ arcaneAttestation: 'attestation-sig' }), { chain: Chain.MAIN },
      );
      expect(event.arcaneAttestation).to.equal('attestation-sig');

      let capturedMsg;
      await event.verifyArcaneAttestation(Chain.HARNESS, {
        verify: (sig, msg) => { capturedMsg = new TextDecoder().decode(msg); return true; },
      });
      expect(capturedMsg).to.equal(
        ARCANE_ATTEST_DOMAIN + contentHash + envelopeHash(encryptedWire),
      );
    });

    it('rejects registration with extend=false', () => {
      const bad = { ...syntheticMessage, extend: false };
      expect(() => ConfirmedAppEvent.deserialize(bad, { chain: Chain.MAIN })).to.throw('extend=true');
    });

    it('is frozen', () => {
      const event = ConfirmedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      // @ts-expect-error a caller in plain JavaScript can write any property
      expect(() => { event.extra = 'nope'; }).to.throw();
    });

  });

  describe('update with extend=false (config-only)', () => {
    const updatePayload = `fluxappevent-fluxappupdate:2|${contentHash}|${TIMESTAMP}|0`;
    const updateHash = crypto.createHash('sha256')
      .update(Buffer.from(updatePayload, 'utf8'))
      .update(Buffer.from(FAKE_SIGNATURE, 'base64'))
      .digest('hex');

    const updateMessage = {
      ...syntheticMessage,
      type: 'fluxappupdate',
      extend: false,
      hash: updateHash,
    };

    it('verifies hash with extend=false in payload', () => {
      const event = ConfirmedAppEvent.deserialize(updateMessage, { chain: Chain.MAIN });
      expect(event.extend).to.equal(false);
      expect(event.verifyHash().valid).to.be.true;
    });

    it('signature payload ends with "0"', () => {
      const event = ConfirmedAppEvent.deserialize(updateMessage, { chain: Chain.MAIN });
      expect(event.signaturePayload).to.match(/0$/);
    });
  });

  describe('update with extend=true (config + time)', () => {
    const updatePayload = `fluxappevent-fluxappupdate:2|${contentHash}|${TIMESTAMP}|1`;
    const updateHash = crypto.createHash('sha256')
      .update(Buffer.from(updatePayload, 'utf8'))
      .update(Buffer.from(FAKE_SIGNATURE, 'base64'))
      .digest('hex');

    const updateMessage = {
      ...syntheticMessage,
      type: 'fluxappupdate',
      extend: true,
      hash: updateHash,
    };

    it('verifies hash with extend=true in payload', () => {
      const event = ConfirmedAppEvent.deserialize(updateMessage, { chain: Chain.MAIN });
      expect(event.extend).to.equal(true);
      expect(event.verifyHash().valid).to.be.true;
    });

    it('signature payload ends with "1"', () => {
      const event = ConfirmedAppEvent.deserialize(updateMessage, { chain: Chain.MAIN });
      expect(event.signaturePayload).to.match(/1$/);
    });
  });

  // A v9 event signs `type + version + contentHash + timestamp + extend`, so an
  // event whose contentHash is not a digest signs a string with "null" or
  // "undefined" spliced into it. For a cleartext spec the reconcile in the
  // constructor refuses a WRONG value; for a sealed spec the reconcile waits for
  // the decrypt, so an absent or malformed hash is refused at construction.
  describe('a content hash is a digest, or the event does not exist', () => {
    const DIGEST = 'a'.repeat(64);
    /** @type {Array<[string, unknown, string]>} */
    const notDigests = [
      ['absent', undefined, CODES.MISSING_FIELD],
      ['null', null, CODES.MISSING_FIELD],
      ['a number', 12345, CODES.WRONG_TYPE],
      ['too short', 'deadbeef', CODES.INVALID_VALUE],
      ['uppercase hex', DIGEST.toUpperCase(), CODES.INVALID_VALUE],
    ];

    /**
     * @param {() => unknown} build
     * @param {string} code
     * @param {string} what
     */
    function expectRefusal(build, code, what) {
      try {
        build();
        expect.fail(`${what}: constructed an event with no content-hash digest`);
      } catch (err) {
        assert(err instanceof Error);
        expect(ValidationError.isValidationError(err), `${what}: threw ${err.constructor.name}: ${err.message}`).to.be.true;
        assert(ValidationError.isValidationError(err));
        expect(firstOf(err.errors).path).to.deep.equal(['contentHash']);
        expect(firstOf(err.errors).code).to.equal(code);
      }
    }

    for (const [what, value, code] of notDigests) {
      it(`SignedAppEvent refuses a sealed event whose contentHash is ${what}`, () => {
        expectRefusal(() => SignedAppEvent.deserialize(encryptedMessage({ contentHash: value }), { chain: Chain.MAIN }), code, what);
      });
      it(`ConfirmedAppEvent refuses a sealed event whose contentHash is ${what}`, () => {
        expectRefusal(() => ConfirmedAppEvent.deserialize(encryptedMessage({ contentHash: value }), { chain: Chain.MAIN }), code, what);
      });
    }

    it('names a missing hash on a cleartext event too, before comparing it', () => {
      // @ts-expect-error a caller in plain JavaScript can pass a null contentHash
      expectRefusal(() => SignedAppEvent.deserialize({ ...syntheticMessage, contentHash: null }, { chain: Chain.MAIN }), CODES.MISSING_FIELD, 'cleartext null');
    });

    // A sealed spec answers null for its content and reconciles after
    // decryption; an absent spec is refused, since it would take that branch
    // with nothing to reconcile later. The sealed fixtures in sealedV9Fixtures.test.js
    // are what keep this refusal from over-reaching.
    it('refuses an event built with no spec, in every class', () => {
      const fields = {
        type: 'fluxappupdate', version: 2, contentHash: 'a'.repeat(64), timestamp: TIMESTAMP, extend: false,
        signature: 'sig', hash: 'b'.repeat(64),
      };
      // @ts-expect-error a caller in plain JavaScript can leave the spec out
      expect(() => new AppEvent({ ...fields, spec: undefined })).to.throw(/spec must be a spec instance/);
      for (const Cls of [SignedAppEvent, ConfirmedAppEvent]) {
        let error;
        // @ts-expect-error a caller in plain JavaScript can pass a null spec
        try { new Cls({ ...fields, spec: null, txid: 't', height: 1, valueSat: 1, registeredAt: 1 }); } catch (e) { error = e; }
        expect(ValidationError.isValidationError(error), Cls.name).to.be.true;
        assert(ValidationError.isValidationError(error));
        expect(firstOf(error.errors).path).to.deep.equal(['spec']);
      }
    });

    it('refuses at the constructor, so no construction path can skip it', () => {
      expectRefusal(() => new AppEvent({
        // @ts-expect-error a caller in plain JavaScript can pass a null contentHash
        type: 'fluxappupdate', spec: v9Spec, version: 2, contentHash: null, timestamp: TIMESTAMP, extend: false,
      }), CODES.MISSING_FIELD, 'direct construction');
    });

    // AppEvent.of builds the payload an owner signs. A sealed container answers
    // null for its content hash because the owner signed the cleartext and the
    // node sealed it afterwards. There is nothing here for an owner to sign, and
    // asking is a caller mistake, not bad input.
    it('AppEvent.of refuses a sealed container as a caller error, naming why', () => {
      expect(() => AppEvent.of({
        // @ts-expect-error a caller in plain JavaScript can pass a sealed container
        type: 'fluxappregister', spec: sealedSpec, timestamp: TIMESTAMP, extend: true,
      })).to.throw(TypeError, /owner-signable/);
    });

    it('still accepts a sealed event carrying a real digest', () => {
      const event = SignedAppEvent.deserialize(encryptedMessage({ contentHash: DIGEST }), { chain: Chain.MAIN });
      expect(event.contentHash).to.equal(DIGEST);
    });
  });
});
