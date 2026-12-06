import assert from 'node:assert';
import { expect } from 'chai';
import crypto from 'crypto';
import { ConfirmedAppEvent } from '../../src/event/ConfirmedAppEvent.js';
import { SignedAppEvent } from '../../src/event/SignedAppEvent.js';
import {
  FluxAppSpecV9, RenewalVerdict, ValidationError, CODES,
  Chain,
} from '@runonflux/flux-spec';
import { SealedSpecV9 } from '../../src/domain/SealedSpecV9.js';
import { CryptoProvider } from '@runonflux/flux-spec';
import { ARCANE_ATTEST_DOMAIN, envelopeHash } from '../../src/signature/arcaneAttestation.js';
import { firstOf, present } from './helpers/spec-test-helpers.js';

// ── Synthetic v9 test fixtures ───────────────────────────────────────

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

// Build a valid v9 spec to get its contentHash
const v9Spec = FluxAppSpecV9.fromSubmission(v9SpecBlob, { chain: Chain.MAIN });
const contentHash = v9Spec.contentHash();

// Build a synthetic message document
const TIMESTAMP = 1751628709048;
const TYPE = 'fluxappregister';
const APP_EVENT_VERSION = 2;

// signaturePayload = fluxappevent-<type>:<version>|<contentHash>|<timestamp>|<extend>
const EXTEND = true;
// A 65-byte signature in canonical base64: the v2 message hash covers the
// signature's BYTES, so a stand-in must be shaped like one.
const FAKE_SIGNATURE = Buffer.concat([
  Buffer.from([31]), Buffer.alloc(32, 0xfb), Buffer.alloc(32, 0x7b),
]).toString('base64');
const signaturePayload = `fluxappevent-${TYPE}:${APP_EVENT_VERSION}|${contentHash}|${TIMESTAMP}|1`;
// messageHash = SHA-256(signaturePayload + signature)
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

before(async () => {
  const sealed = await SealedSpecV9.fromSpec(v9Spec, new MockCryptoProvider());
  encryptedWire = sealed.serialize();
});

/** The synthetic message with its spec replaced by the sealed envelope. */
const encryptedMessage = (/** @type {Record<string, unknown>} */ extra = {}) => ({
  ...syntheticMessage,
  appSpecifications: encryptedWire,
  ...extra,
});


// ── Tests ────────────────────────────────────────────────────────────

describe('ConfirmedAppEvent', () => {
  describe('deserialize', () => {
    it('constructs from a v9 message document', () => {
      const event = ConfirmedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      expect(event.version).to.equal(2);
      expect(event.type).to.equal('fluxappregister');
      expect(event.contentHash).to.equal(contentHash);
      expect(event.hash).to.equal(messageHash);
      expect(event.timestamp).to.equal(TIMESTAMP);
      expect(event.signature).to.equal(FAKE_SIGNATURE);
      expect(event.txid).to.equal('abc123def456');
      expect(event.height).to.equal(2500000);
      expect(event.valueSat).to.equal(1000000000);
      expect(event.registeredAt).to.equal(1751628800);
    });

    it('instantiates a FluxAppSpecV9', () => {
      const event = ConfirmedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      expect(event.spec.version).to.equal(9);
      expect(event.spec.name).to.equal('testapp');
    });

    it('rejects non-v9 specs', () => {
      const badDoc = { ...syntheticMessage, appSpecifications: { version: 8, name: 'x' } };
      expect(() => ConfirmedAppEvent.deserialize(badDoc, { chain: Chain.MAIN })).to.throw('v9+');
    });

    it('exposes isRegistration/isUpdate', () => {
      const reg = ConfirmedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      expect(reg.isRegistration).to.be.true;
      expect(reg.isUpdate).to.be.false;

      const upd = ConfirmedAppEvent.deserialize({ ...syntheticMessage, type: 'fluxappupdate' }, { chain: Chain.MAIN });
      expect(upd.isRegistration).to.be.false;
      expect(upd.isUpdate).to.be.true;
    });
  });

  describe('signaturePayload', () => {
    it('answers rather than throws when the payload cannot be encoded', async () => {
      // `verifyHash` and `verifySignature` both judge untrusted input. A
      // gossiped event carrying a field the encoding cannot express has to be
      // refused, not turned into an exception on the path asked to judge it.
      const event = ConfirmedAppEvent.deserialize({ ...syntheticMessage, type: 'flux|appupdate' }, { chain: Chain.MAIN });
      expect(event.verifyHash()).to.deep.equal({ valid: false });
      expect(await event.verifySignature(async () => true, ['1abc']))
        .to.deep.equal({ valid: false, signer: null });

      // The control: the same doors on a well-formed event still say yes, so
      // the refusals above are the encoding's and not a door stuck shut.
      const ok = ConfirmedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      expect(ok.verifyHash()).to.deep.equal({ valid: true });
      expect(await ok.verifySignature(async () => true, ['1abc']))
        .to.deep.equal({ valid: true, signer: '1abc' });

      // Both classes hold the same doors, and a message reaches gossip through
      // this one — asserting only the confirmed class leaves the live path
      // free to throw.
      const signed = SignedAppEvent.deserialize({ ...syntheticMessage, type: 'flux|appupdate' }, { chain: Chain.MAIN });
      expect(signed.verifyHash()).to.deep.equal({ valid: false });
      expect(await signed.verifySignature(async () => true, ['1abc']))
        .to.deep.equal({ valid: false, signer: null });
      expect(await SignedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN }).verifySignature(async () => true, ['1abc']))
        .to.deep.equal({ valid: true, signer: '1abc' });
    });

    it('refuses an extend flag that is not a boolean', () => {
      // The flag is read twice — the payload encodes it, `assessV2Renewal`
      // compares it to `true` — so a value that is neither reads one way in
      // one place and the other way in the other.
      for (const bad of ['0', 'no', 1, [], {}, null]) {
        expect(
          // @ts-expect-error a caller in plain JavaScript can pass any extend flag
          () => ConfirmedAppEvent.deserialize({ ...syntheticMessage, extend: bad }, { chain: Chain.MAIN }),
          `extend=${JSON.stringify(bad)}`,
        ).to.throw(/extend must be a boolean/);
      }
      expect(() => ConfirmedAppEvent.deserialize({ ...syntheticMessage, extend: true }, { chain: Chain.MAIN })).to.not.throw();
    });

    it('takes the default only when the flag is absent', () => {
      // Absent is a shape the format allows and means config-only. Present and
      // malformed is not the same thing, so `null` is refused above rather than
      // read as no extension.
      const { extend: _omitted, ...withoutExtend } = { ...syntheticMessage, type: 'fluxappupdate' };
      expect(ConfirmedAppEvent.deserialize(withoutExtend, { chain: Chain.MAIN }).extend).to.equal(false);
    });

    it('names its domain and separates its fields', () => {
      const event = ConfirmedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      expect(event.signaturePayload).to.equal(
        `fluxappevent-fluxappregister:2|${contentHash}|${TIMESTAMP}|1`,
      );
    });

    it('does NOT include the full serialized spec', () => {
      const event = ConfirmedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      expect(event.signaturePayload).to.not.include('"components"');
      expect(event.signaturePayload).to.include(contentHash);
    });
  });

  describe('verifyHash', () => {
    it('verifies the synthetic message hash', () => {
      const event = ConfirmedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      expect(event.verifyHash().valid).to.be.true;
    });

    it('fails with tampered hash', () => {
      const tampered = { ...syntheticMessage, hash: 'deadbeef'.repeat(8) };
      const event = ConfirmedAppEvent.deserialize(tampered, { chain: Chain.MAIN });
      expect(event.verifyHash().valid).to.be.false;
    });
  });

  describe('verifySignature', () => {
    it('calls verifyFn with contentHash-based payload', async () => {
      const event = ConfirmedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      let capturedPayload;
      /** @type {Parameters<typeof event.verifySignature>[0]} */
      const mockVerify = async (payload, address, sig) => {
        capturedPayload = payload;
        return true;
      };
      const result = await event.verifySignature(mockVerify, [v9SpecBlob.owner]);
      expect(result.valid).to.be.true;
      expect(result.signer).to.equal(v9SpecBlob.owner);
      expect(capturedPayload).to.equal(event.signaturePayload);
    });

    it('tries signers in order', async () => {
      const event = ConfirmedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      let capturedAddr;
      const result = await event.verifySignature(async (payload, addr, sig) => {
        capturedAddr = addr;
        return addr === 'second';
      }, ['first', 'second']);
      expect(result.valid).to.be.true;
      expect(result.signer).to.equal('second');
    });

    it('returns false when no signer matches', async () => {
      const event = ConfirmedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      const result = await event.verifySignature(async () => false, ['nobody']);
      expect(result.valid).to.be.false;
      expect(result.signer).to.be.null;
    });

    it('throws when signers array is empty', async () => {
      const event = ConfirmedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      try {
        await event.verifySignature(async () => true, []);
        expect.fail('should have thrown');
      } catch (e) {
        assert(e instanceof Error);
        expect(e.message).to.include('signers array is required');
      }
    });
  });

  describe('verifyContentHash', () => {
    it('verifies contentHash against the spec', () => {
      const event = ConfirmedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      expect(event.verifyContentHash()).to.be.true;
    });

    // The constructor refuses an event whose spec is not the spec its
    // signature authorises, so no caller can hold one.
    it('cannot be constructed with a contentHash the spec does not produce', () => {
      const tampered = { ...syntheticMessage, contentHash: 'deadbeef'.repeat(8) };
      const payload = TYPE + APP_EVENT_VERSION + tampered.contentHash + TIMESTAMP + '1';
      tampered.hash = crypto.createHash('sha256')
        .update(Buffer.from(payload, 'utf8'))
        .update(Buffer.from(FAKE_SIGNATURE, 'base64')).digest('hex');

      try {
        ConfirmedAppEvent.deserialize(tampered, { chain: Chain.MAIN });
        expect.fail('should refuse an event whose spec does not match its signed contentHash');
      } catch (err) {
        assert(err instanceof Error);
        expect(ValidationError.isValidationError(err), `threw ${err.constructor.name}: ${err.message}`).to.be.true;
        assert(ValidationError.isValidationError(err));
        expect(firstOf(err.errors).code).to.equal(CODES.CONTENT_HASH_MISMATCH);
        expect(firstOf(err.errors).path).to.deep.equal(['contentHash']);
        expect(present(firstOf(err.errors).meta)['signed']).to.equal(tampered.contentHash);
      }
    });

    // The attack the guard exists for — and the reason a tampered *hash* is not
    // the interesting case. The hash is what the owner signed, so an attacker
    // leaves it alone and swaps the SPEC. Every field the signature and the
    // message hash are built from is untouched, so both still verify. Only
    // reconciling the spec against the hash catches it.
    it('refuses a spec swapped under a signature that still verifies', () => {
      const swapped = {
        ...syntheticMessage,
        appSpecifications: { ...v9Spec.toCanonical(), name: 'attackerapp' },
      };

      // Untouched: everything the signature and the message hash cover.
      expect(swapped.contentHash).to.equal(syntheticMessage.contentHash);
      expect(swapped.signature).to.equal(syntheticMessage.signature);
      expect(swapped.hash).to.equal(syntheticMessage.hash);
      expect(swapped.appSpecifications.name).to.not.equal(syntheticMessage.appSpecifications.name);

      try {
        ConfirmedAppEvent.deserialize(swapped, { chain: Chain.MAIN });
        expect.fail('should refuse a spec that is not the one the signature authorises');
      } catch (err) {
        assert(err instanceof Error);
        expect(ValidationError.isValidationError(err), `threw ${err.constructor.name}: ${err.message}`).to.be.true;
        assert(ValidationError.isValidationError(err));
        expect(firstOf(err.errors).code).to.equal(CODES.CONTENT_HASH_MISMATCH);
      }
    });
  });

  describe('verifyContentHashFromDecrypted', () => {
    it('verifies against a provided cleartext spec', () => {
      const event = ConfirmedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      expect(event.verifyContentHashFromDecrypted(v9Spec)).to.be.true;
    });
  });

  // A sealed spec cannot be hashed without opening it, so the constructor
  // cannot reconcile it the way it does for cleartext. This is the same check,
  // moved to the only point where the content exists — and folded into the
  // decrypt so that opening the envelope and checking what came out are one
  // call rather than two.
  describe('decryptAndVerify', () => {
    it('returns the decrypted spec when the content is what was signed', async () => {
      const event = ConfirmedAppEvent.deserialize(encryptedMessage(), { chain: Chain.MAIN });
      const decrypted = await event.decryptAndVerify(new MockCryptoProvider());

      expect(decrypted.contentHash()).to.equal(contentHash);
      expect(decrypted.name).to.equal('testapp');
      expect(decrypted.sealed).to.be.false;
    });

    it('refuses an envelope resealed over different content', async () => {
      // A genuine seal of a DIFFERENT spec, attached to a message that still
      // carries the original signed contentHash. The envelope is internally
      // consistent and would decrypt cleanly — only the reconciliation says no.
      const otherSpec = FluxAppSpecV9.fromSubmission({ ...v9SpecBlob, name: 'attackerapp' }, { chain: Chain.MAIN });
      const otherSealed = await SealedSpecV9.fromSpec(otherSpec, new MockCryptoProvider());

      const swapped = encryptedMessage({ appSpecifications: otherSealed.serialize() });
      expect(swapped.contentHash).to.equal(contentHash);
      expect(otherSpec.contentHash()).to.not.equal(contentHash);

      const event = ConfirmedAppEvent.deserialize(swapped, { chain: Chain.MAIN });
      try {
        await event.decryptAndVerify(new MockCryptoProvider());
        expect.fail('should refuse content that is not what the signature authorises');
      } catch (err) {
        assert(err instanceof Error);
        expect(ValidationError.isValidationError(err), `threw ${err.constructor.name}: ${err.message}`).to.be.true;
        assert(ValidationError.isValidationError(err));
        expect(firstOf(err.errors).code).to.equal(CODES.CONTENT_HASH_MISMATCH);
        expect(present(firstOf(err.errors).meta)['signed']).to.equal(contentHash);
        expect(present(firstOf(err.errors).meta)['actual']).to.equal(otherSpec.contentHash());
      }
    });

    it('refuses a cleartext event, which is reconciled at construction instead', async () => {
      const event = ConfirmedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      try {
        await event.decryptAndVerify(new MockCryptoProvider());
        expect.fail('should refuse — there is nothing to decrypt');
      } catch (err) {
        assert(err instanceof Error);
        expect(err.message).to.match(/not encrypted/);
      }
    });
  });

  describe('verifyArcaneAttestation', () => {
    it('returns false when no attestation present', async () => {
      const event = ConfirmedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      expect(event.arcaneAttestation).to.be.undefined;
      expect(await event.verifyArcaneAttestation(Chain.HARNESS, { verify: () => true })).to.be.false;
    });

    it('verifies over the domain, the contentHash AND the envelope hash', async () => {
      const event = ConfirmedAppEvent.deserialize(
        encryptedMessage({ arcaneAttestation: 'attestation-sig-123' }), { chain: Chain.MAIN },
      );

      let capturedMsg, capturedKey, capturedSig;
      await event.verifyArcaneAttestation(Chain.HARNESS, {
        verify: (sig, msg, key) => {
          capturedMsg = new TextDecoder().decode(msg);
          capturedKey = Buffer.from(key).toString('base64');
          capturedSig = Buffer.from(sig).toString('base64');
          return true;
        },
      });

      expect(capturedMsg).to.equal(
        ARCANE_ATTEST_DOMAIN + contentHash + envelopeHash(encryptedWire),
      );
      expect(capturedKey).to.equal(Buffer.from(Chain.HARNESS.attestationKey('app')).toString('base64'));
      expect(capturedSig).to.equal(Buffer.from('attestation-sig-123', 'base64').toString('base64'));
    });

    it('refuses an attestation on an event whose spec is in the clear', () => {
      let refusal = null;
      try {
        ConfirmedAppEvent.deserialize({ ...syntheticMessage, arcaneAttestation: 'attestation-sig-123' }, { chain: Chain.MAIN });
      } catch (err) {
        refusal = err;
      }
      expect(refusal, 'a cleartext event carrying an attestation was built').to.be.instanceOf(ValidationError);
      assert(ValidationError.isValidationError(refusal));
      expect(firstOf(refusal.errors).path).to.deep.equal(['arcaneAttestation']);
      expect(firstOf(refusal.errors).code).to.equal(CODES.UNSUPPORTED_COMBINATION);
    });

    it('takes the same attestation on an event whose spec is sealed', () => {
      const event = ConfirmedAppEvent.deserialize(encryptedMessage({ arcaneAttestation: 'attestation-sig-123' }), { chain: Chain.MAIN });
      expect(event.arcaneAttestation).to.equal('attestation-sig-123');
    });

    it('reads a null attestation on a cleartext event as none', async () => {
      const event = ConfirmedAppEvent.deserialize({ ...syntheticMessage, arcaneAttestation: null }, { chain: Chain.MAIN });
      expect(await event.verifyArcaneAttestation(Chain.HARNESS, { verify: () => true })).to.be.false;
    });
  });

  describe('toRegisteredSpec', () => {
    it('includes registeredAt for v9 time-based expiration', () => {
      const event = ConfirmedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      const inst = event.toRegisteredSpec();

      expect(inst.spec).to.equal(event.spec);
      expect(inst.hash).to.equal(messageHash);
      expect(inst.height).to.equal(2500000);
      expect(inst.registeredAt).to.equal(1751628800);
    });
  });

  describe('immutability', () => {
    it('is frozen', () => {
      const event = ConfirmedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      // @ts-expect-error a caller in plain JavaScript can write any property
      expect(() => { event.extra = 'nope'; }).to.throw();
    });
  });

  describe('isEncrypted', () => {
    it('returns false for non-encrypted spec', () => {
      const event = ConfirmedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      expect(event.isEncrypted).to.be.false;
    });

    it('returns true for encrypted v9 spec', () => {
      // Build a message with an encrypted spec blob
      const encryptedSpecBlob = {
        version: 9,
        name: 'encrypted-app',
        description: 'test',
        owner: v9SpecBlob.owner,
        instances: 3,
        ttl: 2592000,
        placement: { staticIp: false, dataCenter: false, geoAllow: null, geoDeny: null },
        encrypted: {
          algorithm: 'AES-256-GCM',
          ciphertext: 'base64data',
          nonce: 'nonce',
          tag: 'tag',
        },
        resources: { cpu: 0.5, memoryMb: 300, storageGb: 10, rootFsGb: 2, swapGb: 0, componentCount: 1 },
      };
      const encMessage = {
        ...syntheticMessage,
        appSpecifications: encryptedSpecBlob,
      };
      const event = ConfirmedAppEvent.deserialize(encMessage, { chain: Chain.MAIN });
      expect(event.isEncrypted).to.be.true;
    });
  });

  describe('requiresArcaneAttestation', () => {
    const encryptedSpecBlob = {
      version: 9,
      name: 'encrypted-app',
      description: 'test',
      owner: v9SpecBlob.owner,
      instances: 3,
      ttl: 2592000,
      placement: { staticIp: false, dataCenter: false, geoAllow: null, geoDeny: null },
      encrypted: {
        algorithm: 'AES-256-GCM', ciphertext: 'base64data', nonce: 'nonce', tag: 'tag',
      },
      resources: {
        cpu: 0.5, memoryMb: 300, storageGb: 10, rootFsGb: 2, swapGb: 0, componentCount: 1,
      },
    };
    const encMessage = { ...syntheticMessage, appSpecifications: encryptedSpecBlob };

    it('is false for cleartext v9 events — no attestation needed', () => {
      expect(SignedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN }).requiresArcaneAttestation()).to.be.false;
      expect(ConfirmedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN }).requiresArcaneAttestation()).to.be.false;
    });

    it('is true for encrypted v9 events', () => {
      expect(SignedAppEvent.deserialize(encMessage, { chain: Chain.MAIN }).requiresArcaneAttestation()).to.be.true;
      expect(ConfirmedAppEvent.deserialize(encMessage, { chain: Chain.MAIN }).requiresArcaneAttestation()).to.be.true;
    });
  });

  describe('verifyContentHash on encrypted spec', () => {
    it('throws when spec is encrypted', () => {
      const encryptedSpecBlob = {
        version: 9,
        name: 'encrypted-app',
        description: 'test',
        owner: v9SpecBlob.owner,
        instances: 3,
        ttl: 2592000,
        placement: { staticIp: false, dataCenter: false, geoAllow: null, geoDeny: null },
        encrypted: {
          algorithm: 'AES-256-GCM',
          ciphertext: 'base64data',
          nonce: 'nonce',
          tag: 'tag',
        },
      };
      const encMessage = { ...syntheticMessage, appSpecifications: encryptedSpecBlob };
      const event = ConfirmedAppEvent.deserialize(encMessage, { chain: Chain.MAIN });
      // "sealed", not "encrypted": the refusal is about readability. The spec
      // answers null for its hash and the event asks it, rather than asking
      // the spec's class.
      expect(() => event.verifyContentHash()).to.throw('sealed');
    });
  });

  describe('serialize', () => {
    it('produces a plain object with all event fields', () => {
      const event = ConfirmedAppEvent.deserialize(syntheticMessage, { chain: Chain.MAIN });
      const doc = event.serialize();
      expect(doc.type).to.equal(TYPE);
      expect(doc.version).to.equal(2);
      expect(doc.contentHash).to.equal(contentHash);
      expect(doc.hash).to.equal(messageHash);
      expect(doc.timestamp).to.equal(TIMESTAMP);
      expect(doc.appSpecifications).to.be.an('object');
      expect(doc.appSpecifications.name).to.equal('testapp');
    });
  });


  describe('assessRenewal', () => {
    it('is UNCHANGED when extend is set and the contentHash matches the prior', async () => {
      const event = ConfirmedAppEvent.deserialize({ ...syntheticMessage, type: 'fluxappupdate' }, { chain: Chain.MAIN });
      expect(await event.assessRenewal({ contentHash })).to.equal(RenewalVerdict.UNCHANGED);
    });

    it('is CHANGED when the contentHash differs from the prior', async () => {
      const event = ConfirmedAppEvent.deserialize({ ...syntheticMessage, type: 'fluxappupdate' }, { chain: Chain.MAIN });
      expect(await event.assessRenewal({ contentHash: 'a-different-content-hash' })).to.equal(RenewalVerdict.CHANGED);
    });

    it('is CHANGED when extend is false even if the contentHash matches', async () => {
      const event = ConfirmedAppEvent.deserialize({ ...syntheticMessage, type: 'fluxappupdate', extend: false }, { chain: Chain.MAIN });
      expect(await event.assessRenewal({ contentHash })).to.equal(RenewalVerdict.CHANGED);
    });
  });
});
