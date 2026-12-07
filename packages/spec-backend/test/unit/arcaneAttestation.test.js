import { expect } from 'chai';
import {
  ARCANE_ATTEST_DOMAIN,
  ARCANE_ATTEST_PURPOSE,
  envelopeHash,
  buildArcaneAttestPayload,
  buildArcaneAttestMessage,
} from '../../src/signature/arcaneAttestation.js';

describe('arcane attestation message', () => {
  const contentHash = 'a'.repeat(64);
  const envelopeDigest = 'b'.repeat(64);

  describe('the payload (what gets sent to be signed)', () => {
    it('carries both hashes and nothing else', () => {
      expect(buildArcaneAttestPayload(contentHash, envelopeDigest))
        .to.equal(contentHash + envelopeDigest);
    });

    it('carries no domain', () => {
      // The whole point of the named purpose: the caller supplies a payload and
      // cannot mint bytes shaped like another protocol's message.
      expect(buildArcaneAttestPayload(contentHash, envelopeDigest))
        .to.not.include(ARCANE_ATTEST_DOMAIN);
    });

    it('names the purpose the backend derives its key from', () => {
      expect(ARCANE_ATTEST_PURPOSE).to.equal('app');
    });
  });

  describe('the message (what a verifier checks the signature over)', () => {
    it('is the domain plus the payload', () => {
      expect(buildArcaneAttestMessage(contentHash, envelopeDigest))
        .to.equal(ARCANE_ATTEST_DOMAIN + contentHash + envelopeDigest);
    });

    it('is versioned v2, because the signed message changed shape', () => {
      expect(ARCANE_ATTEST_DOMAIN).to.equal('FLUX_ARCANE_ATTEST_v2:');
    });

    it('changes when the content changes', () => {
      expect(buildArcaneAttestMessage(contentHash, envelopeDigest))
        .to.not.equal(buildArcaneAttestMessage('c'.repeat(64), envelopeDigest));
    });

    it('changes when only the ENVELOPE changes', () => {
      // The property the two-hash message exists for. Same validated content,
      // different bytes on the wire — a signature over one must not verify the
      // other, or a node that cannot decrypt learns nothing about what it holds.
      expect(buildArcaneAttestMessage(contentHash, envelopeDigest))
        .to.not.equal(buildArcaneAttestMessage(contentHash, 'd'.repeat(64)));
    });

    it('cannot be confused by moving bytes between the two halves', () => {
      // Both halves are fixed-width, so concatenation is unambiguous and needs
      // no separator. If either stopped being 64 hex chars that would silently
      // stop being true, which is why the builder enforces it.
      expect(() => buildArcaneAttestPayload('a'.repeat(63), envelopeDigest)).to.throw(TypeError);
      expect(() => buildArcaneAttestPayload('a'.repeat(65), envelopeDigest)).to.throw(TypeError);
      expect(() => buildArcaneAttestPayload(contentHash, 'b'.repeat(63))).to.throw(TypeError);
    });

    it('rejects a non-hex or uppercase digest', () => {
      expect(() => buildArcaneAttestPayload('A'.repeat(64), envelopeDigest)).to.throw(TypeError);
      expect(() => buildArcaneAttestPayload('z'.repeat(64), envelopeDigest)).to.throw(TypeError);
      // @ts-expect-error a caller in plain JavaScript can pass a non-string
      expect(() => buildArcaneAttestPayload(undefined, envelopeDigest)).to.throw(TypeError);
    });
  });

  describe('envelopeHash', () => {
    it('is a 64-char lowercase hex digest, so it fits the payload contract', () => {
      expect(envelopeHash({ a: 1 })).to.match(/^[0-9a-f]{64}$/);
    });

    it('ignores key order — JSON does not fix it, canonicalization does', () => {
      // Two encodings of one document must hash the same, or an intermediary
      // re-serializing the envelope would look like tampering.
      expect(envelopeHash({ a: 1, b: 2 })).to.equal(envelopeHash({ b: 2, a: 1 }));
    });

    it('changes when any part of the envelope changes', () => {
      const base = { encrypted: { ciphertext: 'AAA' }, resources: { cpu: 1 }, name: 'x' };
      const otherCipher = { ...base, encrypted: { ciphertext: 'BBB' } };
      const otherResources = { ...base, resources: { cpu: 2 } };
      const otherMetadata = { ...base, name: 'y' };
      expect(envelopeHash(base)).to.not.equal(envelopeHash(otherCipher));
      // resources is the one field a node schedules on WITHOUT decrypting, so
      // covering it is why this hashes the envelope and not just the ciphertext.
      expect(envelopeHash(base)).to.not.equal(envelopeHash(otherResources));
      expect(envelopeHash(base)).to.not.equal(envelopeHash(otherMetadata));
    });
  });
});
