import { expect } from 'chai';
import { x25519 } from '@noble/curves/ed25519.js';
import { IngressAttestation } from '../../src/event/IngressAttestation.js';
import {
  INGRESS_ATTEST_DOMAIN,
  buildIngressAttestMessage,
  USER_AGENT_MAX,
  FORWARDED_FOR_MAX,
  MAX_INGRESS_ATTESTATION_BYTES,
} from '../../src/signature/ingressAttestation.js';
import { X25519SealProvider } from '@runonflux/flux-spec-crypto';
import { seal, SEAL_PURPOSE } from '../../src/signature/ingressSeal.js';
import { firstOf } from './helpers/spec-test-helpers.js';

const recipientPub = x25519.getPublicKey(x25519.utils.randomSecretKey());

const sealedFor = (/** @type {object} */ payload = { observed: { ip: '203.0.113.7', port: 51234 } }) => seal(
  JSON.stringify(payload), recipientPub,
  { kid: 'ft-2026a', purpose: SEAL_PURPOSE.INGRESS_NOTE, provider: new X25519SealProvider() },
);

const validDoc = async () => ({
  hash: 'a'.repeat(64),
  observedAt: 1_700_000_000_000,
  node: '04' + 'b'.repeat(128),
  sealed: await sealedFor(),
  signature: 'H' + 'c'.repeat(87),
});

// An attestation arrives from other nodes over the peer network, so its size is
// bounded at the door, before construction and signature verification.
//
// The cap is derived rather than chosen. The largest attestation a capture site can
// produce is bounded because the plaintext it seals is bounded: an IP, a port, and two
// asserted headers already truncated to USER_AGENT_MAX and FORWARDED_FOR_MAX. At those
// caps, the whole document is 2,060 bytes.
describe('IngressAttestation — bounded at the door, like every other wire form', () => {
  // The largest legitimate attestation: both headers at their caps, a full-length
  // IPv6 address, a max port. If someone raises a header cap without raising the byte
  // cap, this is what tells them — rather than production starting to drop real
  // attestations.
  const worstLegitimate = async () => ({
    ...await validDoc(),
    sealed: await sealedFor({
      observed: { ip: '2001:0db8:85a3:0000:0000:8a2e:0370:7334', port: 65535 },
      asserted: {
        userAgent: 'u'.repeat(USER_AGENT_MAX),
        forwardedFor: 'f'.repeat(FORWARDED_FOR_MAX),
      },
    }),
  });

  it('accepts the largest attestation a capture site can produce', async () => {
    const doc = await worstLegitimate();
    expect(JSON.stringify(doc).length).to.be.lessThan(MAX_INGRESS_ATTESTATION_BYTES);
    expect(() => IngressAttestation.deserialize(doc)).to.not.throw();
  });

  it('leaves room above it rather than sitting on the measurement', async () => {
    // Headroom for a longer key id or a field yet to be added. If this ever fails the
    // cap has been tightened onto today's exact shape, which is how a legitimate
    // record starts bouncing after an unrelated change.
    expect(MAX_INGRESS_ATTESTATION_BYTES)
      .to.be.greaterThan(JSON.stringify(await worstLegitimate()).length * 1.5);
  });

  it('refuses one larger than anything a capture site could have made', async () => {
    const doc = { ...await validDoc(), signature: 'c'.repeat(MAX_INGRESS_ATTESTATION_BYTES) };
    expect(() => IngressAttestation.deserialize(doc)).to.throw(/ingress attestation/);
  });

  it('refuses an oversized field wherever it sits', async () => {
    for (const field of ['hash', 'node', 'signature']) {
      const doc = { ...await validDoc(), [field]: 'x'.repeat(MAX_INGRESS_ATTESTATION_BYTES) };
      expect(() => IngressAttestation.deserialize(doc), field).to.throw(/ingress attestation/);
    }
    const doc = await validDoc();
    const sealed = { ...doc.sealed, ct: 'x'.repeat(MAX_INGRESS_ATTESTATION_BYTES) };
    expect(() => IngressAttestation.deserialize({ ...doc, sealed }))
      .to.throw(/ingress attestation/);
  });
});

describe('buildIngressAttestMessage', () => {
  it('prefixes the payload with the domain separator', async () => {
    const msg = buildIngressAttestMessage(await validDoc());
    expect(msg.startsWith(INGRESS_ATTEST_DOMAIN)).to.be.true;
  });

  it('is deterministic for identical fields', async () => {
    const doc = await validDoc();
    expect(buildIngressAttestMessage(doc)).to.equal(buildIngressAttestMessage(doc));
  });

  it('binds the hash — a different hash produces a different payload', async () => {
    const doc = await validDoc();
    const a = buildIngressAttestMessage(doc);
    const b = buildIngressAttestMessage({ ...doc, hash: 'd'.repeat(64) });
    expect(a).to.not.equal(b);
  });

  it('binds the sealed ciphertext — a different envelope produces a different payload', async () => {
    const doc = await validDoc();
    const a = buildIngressAttestMessage(doc);
    const b = buildIngressAttestMessage({ ...doc, sealed: await sealedFor() });
    expect(a).to.not.equal(b);
  });

  it('treats missing sealed fields as null', async () => {
    const msg = buildIngressAttestMessage({
      hash: 'a'.repeat(64), observedAt: 1, node: 'n',
    });
    expect(msg).to.equal(`${INGRESS_ATTEST_DOMAIN}["${'a'.repeat(64)}",1,"n",null,null,null,null,null,null]`);
  });
});

describe('IngressAttestation', () => {
  it('round-trips through serialize/deserialize', async () => {
    const doc = await validDoc();
    const out = IngressAttestation.deserialize(doc).serialize();
    expect(out).to.deep.equal(doc);
  });

  it('exposes the sealed envelope without decrypting it', async () => {
    const doc = await validDoc();
    const att = IngressAttestation.deserialize(doc);
    expect(att.sealed).to.deep.equal(doc.sealed);
  });

  it('exposes the payload the node signed', async () => {
    const doc = await validDoc();
    const att = IngressAttestation.deserialize(doc);
    expect(att.attestationPayload).to.equal(buildIngressAttestMessage(doc));
  });

  describe('validation', () => {
    /** @type {Record<string, (doc: Awaited<ReturnType<typeof validDoc>>) => object>} */
    const cases = {
      'missing hash': () => ({ hash: undefined }),
      'empty hash': () => ({ hash: '' }),
      'non-positive observedAt': () => ({ observedAt: 0 }),
      'non-numeric observedAt': () => ({ observedAt: 'soon' }),
      'missing node': () => ({ node: undefined }),
      'missing signature': () => ({ signature: undefined }),
      'missing sealed': () => ({ sealed: undefined }),
      'malformed sealed (bad algorithm)': (doc) => ({ sealed: { ...doc.sealed, alg: 'rot13' } }),
      'malformed sealed (missing ct)': (doc) => ({ sealed: { ...doc.sealed, ct: undefined } }),
    };
    for (const [label, override] of Object.entries(cases)) {
      it(`rejects: ${label}`, async () => {
        const doc = await validDoc();
        expect(() => IngressAttestation.deserialize({ ...doc, ...override(doc) })).to.throw();
      });
    }
  });

  describe('verify', () => {
    it('passes the signed payload, node, and signature to verifyFn', async () => {
      const doc = await validDoc();
      const att = IngressAttestation.deserialize(doc);
      /** @type {Array<{message: string, pub: string, sig: string}>} */
      const calls = [];
      /** @type {Parameters<typeof att.verify>[0]} */
      const verifyFn = async (message, pub, sig) => {
        calls.push({ message, pub, sig });
        return true;
      };
      expect(await att.verify(verifyFn)).to.be.true;
      expect(calls).to.have.length(1);
      expect(firstOf(calls)).to.deep.equal({
        message: att.attestationPayload,
        pub: doc.node,
        sig: doc.signature,
      });
    });

    it('returns false when the signature does not verify', async () => {
      const att = IngressAttestation.deserialize(await validDoc());
      expect(await att.verify(async () => false)).to.be.false;
    });

    it('fails verification once the sealed envelope is swapped', async () => {
      // A verifier bound to the original payload rejects any mutated attestation,
      // because swapping the ciphertext changes the payload the node signed.
      const doc = await validDoc();
      const original = IngressAttestation.deserialize(doc);
      const originalPayload = original.attestationPayload;
      /** @type {Parameters<typeof original.verify>[0]} */
      const verifyFn = async (message) => message === originalPayload;

      const tampered = IngressAttestation.deserialize({ ...doc, sealed: await sealedFor() });
      expect(await tampered.verify(verifyFn)).to.be.false;
      expect(await original.verify(verifyFn)).to.be.true;
    });
  });
});
