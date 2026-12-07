import { assert, expect } from 'chai';
import { x25519 } from '@noble/curves/ed25519.js';
import { ValidationError, CODES } from '@runonflux/flux-spec';
import { X25519SealProvider } from '@runonflux/flux-spec-crypto';
import {
  sealIngressNote, openIngressNote, seal, buildIngressAttestMessage,
  IngressAttestation, verifySignature, USER_AGENT_MAX, SEAL_PURPOSE,
} from '../../src/index.js';
import { TestNodeKey } from '../../src/testing/index.js';

const NOTE = {
  observed: { ip: '203.0.113.9', port: 443 },
  asserted: { userAgent: 'curl/8', forwardedFor: null },
};

const provider = new X25519SealProvider();

const keypair = () => {
  const privateKey = x25519.utils.randomSecretKey();
  return { publicKey: x25519.getPublicKey(privateKey), privateKey };
};

/**
 * @param {() => Promise<unknown>} fn
 * @returns {Promise<unknown>}
 */
async function refusal(fn) {
  try {
    await fn();
  } catch (e) {
    return e;
  }
  return null;
}

describe('ingress note', () => {
  const { publicKey, privateKey } = keypair();
  // Sealed without the note check, the way anyone holding the public key can.
  /**
   * @param {unknown} value
   * @param {import('../../src/signature/types.js').SealPurpose} [purpose]
   */
  const sealRaw = (value, purpose = SEAL_PURPOSE.INGRESS_NOTE) => seal(
    typeof value === 'string' ? value : JSON.stringify(value), publicKey, { kid: 't', purpose, provider },
  );

  it('opens what it seals', async () => {
    const sealed = await sealIngressNote(NOTE, publicKey, { kid: 't', provider });
    expect(await openIngressNote(sealed, privateKey, { provider })).to.deep.equal(NOTE);
  });

  it('returns only the note, frozen', async () => {
    const note = await openIngressNote(await sealRaw(NOTE), privateKey, { provider });
    expect(Object.isFrozen(note)).to.equal(true);
    expect(Object.isFrozen(note.observed)).to.equal(true);
    expect(Object.isFrozen(note.asserted)).to.equal(true);
  });

  describe('refuses a note an ingress node would not seal', () => {
    /** @type {Array<[string, unknown, string, Array<string|number>]>} */
    const cases = [
      ['a field naming the attesting node', { ...NOTE, node: '04ab' }, CODES.UNKNOWN_FIELD, ['node']],
      ['a field naming the message', { ...NOTE, hash: 'd'.repeat(64) }, CODES.UNKNOWN_FIELD, ['hash']],
      ['a signature verdict', { ...NOTE, signatureValid: true }, CODES.UNKNOWN_FIELD, ['signatureValid']],
      ['an extra observed field', { ...NOTE, observed: { ...NOTE.observed, source: 'forwarded' } }, CODES.UNKNOWN_FIELD, ['observed', 'source']],
      ['no asserted headers', { observed: NOTE.observed }, CODES.MISSING_FIELD, ['asserted']],
      ['no port', { ...NOTE, observed: { ip: '203.0.113.9' } }, CODES.MISSING_FIELD, ['observed', 'port']],
      ['an empty ip', { ...NOTE, observed: { ip: '', port: 1 } }, CODES.WRONG_TYPE, ['observed', 'ip']],
      ['a port past 65535', { ...NOTE, observed: { ip: '1.2.3.4', port: 70000 } }, CODES.OUT_OF_RANGE, ['observed', 'port']],
      ['a header past its cap', { ...NOTE, asserted: { userAgent: 'a'.repeat(USER_AGENT_MAX + 1), forwardedFor: null } }, CODES.OUT_OF_RANGE, ['asserted', 'userAgent']],
      ['an array', [NOTE], CODES.WRONG_TYPE, []],
      ['null', null, CODES.WRONG_TYPE, []],
    ];
    for (const [label, value, code, path] of cases) {
      it(`${label}, when opening`, async () => {
        const sealed = await sealRaw(value);
        const err = await refusal(() => openIngressNote(sealed, privateKey, { provider }));
        assert.instanceOf(err, ValidationError);
        expect(err.errors.map((e) => [e.code, e.path])).to.deep.include([code, path]);
      });
      it(`${label}, when sealing`, async () => {
        // @ts-expect-error a caller in plain JavaScript can pass any value as the note
        const err = await refusal(() => sealIngressNote(value, publicKey, { kid: 't', provider }));
        expect(err).to.be.instanceOf(ValidationError);
      });
    }

    it('text that is not JSON', async () => {
      const sealed = await sealRaw('not json');
      const err = await refusal(() => openIngressNote(sealed, privateKey, { provider }));
      assert.instanceOf(err, ValidationError);
      expect(err.errors[0]?.code).to.equal(CODES.MALFORMED_ENCODING);
    });
  });

  it('refuses a well-formed note sealed for a different purpose', async () => {
    const sealed = await sealRaw(NOTE, SEAL_PURPOSE.PLAYGROUND_AUDIT);
    const err = await refusal(() => openIngressNote(sealed, privateKey, { provider }));
    expect(err).to.be.an('error');
    expect(err).to.not.be.instanceOf(ValidationError);
  });

  it('refuses to open under a different key', async () => {
    const other = keypair();
    const sealed = await sealRaw(NOTE);
    const err = await refusal(() => openIngressNote(sealed, other.privateKey, { provider }));
    expect(err).to.be.an('error');
    expect(err).to.not.be.instanceOf(ValidationError);
  });

  describe('IngressAttestation.open', () => {
    const nodeKey = TestNodeKey.generate();

    /** @param {import('../../src/signature/types.js').SealedEnvelope} sealed */
    async function attestation(sealed) {
      const fields = {
        hash: 'c'.repeat(64), observedAt: 1_700_000_000_000, node: nodeKey.publicKey, sealed,
      };
      return IngressAttestation.deserialize({ ...fields, signature: await nodeKey.sign(buildIngressAttestMessage(fields)) });
    }

    it('opens the note of a record its node genuinely signed', async () => {
      const record = await attestation(await sealIngressNote(NOTE, publicKey, { kid: 't', provider }));
      expect(await record.verify(verifySignature), 'the signature control').to.equal(true);
      expect(await record.open(privateKey, { provider })).to.deep.equal(NOTE);
    });

    // The attack the note's shape exists to stop: a record honestly signed by
    // its own node whose sealed note names another node and message.
    it('refuses a genuinely signed record whose note names another node', async () => {
      const record = await attestation(await sealRaw({ ...NOTE, node: TestNodeKey.generate().publicKey, hash: 'd'.repeat(64) }));
      expect(await record.verify(verifySignature)).to.equal(true);
      const err = await refusal(() => record.open(privateKey, { provider }));
      assert.instanceOf(err, ValidationError);
      expect(err.errors.map((e) => e.path[0])).to.have.members(['node', 'hash']);
    });
  });
});

describe('TestNodeKey', () => {
  it('signs so verifySignature accepts it under its own key, and only that message', async () => {
    const key = TestNodeKey.generate();
    const signature = await key.sign('a message');
    expect(await verifySignature('a message', key.publicKey, signature)).to.equal(true);
    expect(await verifySignature('another message', key.publicKey, signature)).to.equal(false);
    expect(await verifySignature('a message', TestNodeKey.generate().publicKey, signature)).to.equal(false);
  });
});
