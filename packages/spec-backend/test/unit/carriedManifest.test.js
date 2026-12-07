import { assert, expect } from 'chai';
import crypto from 'crypto';
import {
  FluxAppSpecV9, ValidationError, CODES, ValidationPurpose, Chain, ContentManifest, SealedContentManifest,
} from '@runonflux/flux-spec';
import { ConfirmedAppEvent } from '../../src/event/ConfirmedAppEvent.js';
import { SignedAppEvent } from '../../src/event/SignedAppEvent.js';

// A spec update that adds a content slot carries the file list covering it in
// its own message, beside the attestation and outside the signed text.
const specBlob = {
  version: 9,
  name: 'slotapp',
  description: 'An app with a content slot',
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
        sizeGb: 1,
        mounts: {
          '/etc/app.conf': {
            source: 'app.conf', destination: '/etc/app.conf', type: 'file', contentSlot: 'app-config', onUpdate: { action: 'signal', signal: 'SIGHUP' },
          },
        },
      },
      ports: { tcp_80: { containerPort: 80, hostPort: 31000 } },
    },
  },
};
const spec = FluxAppSpecV9.fromSubmission(specBlob, { chain: Chain.MAIN, purpose: ValidationPurpose.INSPECTION });
const contentHash = spec.contentHash();
const TIMESTAMP = 1751628709048;
const TYPE = 'fluxappupdate';
const SIGNATURE = Buffer.concat([Buffer.from([31]), Buffer.alloc(32, 0xfb), Buffer.alloc(32, 0x7b)]).toString('base64');
const payload = `fluxappevent-${TYPE}:2|${contentHash}|${TIMESTAMP}|0`;
const hash = crypto.createHash('sha256').update(Buffer.from(payload, 'utf8')).update(Buffer.from(SIGNATURE, 'base64')).digest('hex');

/** @type {import('@runonflux/flux-spec').ContentManifestDocument} */
const manifest = {
  appName: 'slotapp',
  identity: `b${'a'.repeat(51)}q`,
  version: 1,
  ownedFrom: 2400000,
  slots: { 'app-config': { hash: `sha256:${'c'.repeat(64)}` } },
  rollout: { strategy: 'immediate' },
  timestamp: TIMESTAMP - 1000,
  ownerSignature: 'H-owner-sig',
};

/**
 * @template {object} T
 * @param {T} extra
 */
const doc = (extra) => ({
  type: TYPE, version: 2, appSpecifications: specBlob, contentHash, hash, timestamp: TIMESTAMP, extend: false, signature: SIGNATURE, ...extra,
});
/**
 * @template {object} T
 * @param {T} extra
 */
const confirmedDoc = (extra) => doc({
  txid: 'abc123def456', height: 2500000, valueSat: 1000000000, registeredAt: 1751628800, ...extra,
});

describe('a manifest carried by a spec update', () => {
  it('rides in the update message beside the attestation and comes back from the wire form', () => {
    const event = SignedAppEvent.deserialize(doc({ contentManifest: manifest }), { chain: Chain.MAIN });
    expect(event.contentManifest).to.be.instanceOf(ContentManifest);
    expect(event.contentManifest?.serialize()).to.deep.equal(manifest);
    expect(event.serialize().contentManifest).to.deep.equal(manifest);
    const again = SignedAppEvent.deserialize(event.serialize(), { chain: Chain.MAIN });
    expect(again.contentManifest?.serialize()).to.deep.equal(manifest);
  });

  it('rides with its slots sealed, which is how an encrypted app\'s manifest travels', () => {
    /** @type {import('@runonflux/flux-spec').ContentManifestDocument} */
    const sealed = { ...manifest, slots: { sealed: { algorithm: 'aes-256-gcm', ciphertext: 'c', nonce: 'n', tag: 't' } } };
    const carried = SignedAppEvent.deserialize(doc({ contentManifest: sealed }), { chain: Chain.MAIN }).contentManifest;
    expect(carried).to.be.instanceOf(SealedContentManifest);
    expect(carried?.serialize()).to.deep.equal(sealed);
    expect(ConfirmedAppEvent.deserialize(confirmedDoc({ contentManifest: sealed }), { chain: Chain.MAIN }).serialize().contentManifest).to.deep.equal(sealed);
  });

  it('is absent from the wire form when the update carries none', () => {
    const event = SignedAppEvent.deserialize(doc({}), { chain: Chain.MAIN });
    expect(event.contentManifest).to.equal(null);
    expect(event.serialize()).to.not.have.property('contentManifest');
    expect(ConfirmedAppEvent.deserialize(confirmedDoc({}), { chain: Chain.MAIN }).serialize()).to.not.have.property('contentManifest');
  });

  it('is outside the signed text: the message hash and signature payload are the same with and without it', () => {
    const bare = SignedAppEvent.deserialize(doc({}), { chain: Chain.MAIN });
    const carrying = SignedAppEvent.deserialize(doc({ contentManifest: manifest }), { chain: Chain.MAIN });
    expect(carrying.signaturePayload).to.equal(bare.signaturePayload);
    expect(carrying.verifyHash()).to.deep.equal({ valid: true });
    expect(bare.verifyHash()).to.deep.equal({ valid: true });
  });

  it('is kept with the message once the payment is recorded', () => {
    const event = ConfirmedAppEvent.deserialize(confirmedDoc({ contentManifest: manifest }), { chain: Chain.MAIN });
    expect(event.contentManifest?.serialize()).to.deep.equal(manifest);
    expect(ConfirmedAppEvent.deserialize(event.serialize(), { chain: Chain.MAIN }).contentManifest?.serialize()).to.deep.equal(manifest);
  });

  it('is refused when it is not a manifest, naming the field', () => {
    /** @type {Partial<typeof manifest>} */
    const bad = { ...manifest };
    delete bad.ownedFrom;
    // @ts-expect-error a caller in plain JavaScript can carry a manifest missing a field
    for (const build of [() => SignedAppEvent.deserialize(doc({ contentManifest: bad }), { chain: Chain.MAIN }), () => ConfirmedAppEvent.deserialize(confirmedDoc({ contentManifest: bad }), { chain: Chain.MAIN })]) {
      let caught;
      try {
        build();
      } catch (err) {
        caught = err;
      }
      assert.instanceOf(caught, ValidationError);
      expect(caught.errors.map((e) => [e.path.join('.'), e.code])).to.deep.include(['contentManifest.ownedFrom', CODES.MISSING_FIELD]);
    }
  });
});
