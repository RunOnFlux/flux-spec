import { expect } from 'chai';
import { createRequire } from 'module';
import {
  AppEvent, Chain, FluxAppSpecV9, TransportEnvelope, appEventFor,
  authorizeViewerKey, buildSignaturePayload, buildSignaturePayloadV2, buildTransportAad,
} from '@runonflux/flux-spec';
import { EnterpriseSealProvider, HpkeTransportProvider } from '@runonflux/flux-spec-crypto';
import { TestTransportNode } from '@runonflux/flux-spec-crypto/testing';
import {
  AppEventLegacy, SignedAppEvent, SignedAppEventLegacy, deserializeSpec,
  computeMessageHash, computeMessageHashV2, verifySignature, FluxAppSpecV7, FluxAppSpecV8,
} from '../../src/index.js';
import { TestNodeKey } from '../../src/testing/index.js';

const require = createRequire(import.meta.url);
const messages = require('../../../spec/test/fixtures/production-messages.json');
const sealedV9Specs = require('../fixtures/sealed-v9-specs.json');

const TIMESTAMP = 1_760_000_000_000;
/** In every private spec here, and in no body any of them may produce. */
const MARKER = 'private-marker-7f3a';
const owner = TestNodeKey.generate();
const { subtle } = globalThis.crypto;

const v8Document = (pick = (m) => !m.appSpecifications.enterprise) => (
  { ...messages.v8.find(pick).appSpecifications, owner: owner.address }
);
const v8Spec = (pick) => deserializeSpec(v8Document(pick), { chain: Chain.MAIN });
const privateV8Document = () => {
  const doc = v8Document();
  return {
    ...doc,
    enterprise: '',
    compose: doc.compose.map((c) => ({ ...c, environmentParameters: [`SECRET=${MARKER}`] })),
  };
};
const v9Document = (extra = {}) => ({
  version: 9,
  name: 'eventapp',
  description: 'An app to sign',
  owner: owner.address,
  instances: 3,
  ttl: 2592000,
  contacts: { email: ['ops@example.com'] },
  components: {
    web: {
      name: 'web',
      description: 'Web',
      image: 'nginx:latest',
      cpu: 0.5,
      memory: 300,
      rootFsGb: 2,
      ports: { http: { containerPort: 80, hostPort: 31000 } },
      ...extra,
    },
  },
});
const v9Spec = () => FluxAppSpecV9.fromSubmission(v9Document());
const privateV9Spec = () => FluxAppSpecV9.fromPrivateSubmission(v9Document({ secretEnvironment: { TOKEN: MARKER } }));

/** A submission as a node stores it: the spec under `appSpecifications`, with the hash it computes. */
const stored = ({ appSpecification, ...message }, hash) => ({ ...message, appSpecifications: appSpecification, hash });

async function refusal(fn) {
  try { await fn(); } catch (error) { return error; }
  return null;
}

/** A test ArcaneOS node and the key it offers for the event's app, checked as a client checks it. */
async function attestedNodeKey() {
  const node = await TestTransportNode.create();
  const recipient = await node.attestedKey({ appName: 'eventapp', fluxID: owner.address });
  return { node, recipient };
}

/** A node's RSA key for an app, and the client's sealer to it. */
async function enterpriseNodeKey() {
  const pair = await subtle.generateKey(
    { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true, ['encrypt', 'decrypt'],
  );
  const sealer = await EnterpriseSealProvider.fromPublicKey(
    Buffer.from(await subtle.exportKey('spki', pair.publicKey)).toString('base64'),
  );
  return { sealer, privateKey: pair.privateKey };
}

/** The node's open of a v8 enterprise blob: RSA-OAEP unwraps the AES key, AES-256-GCM opens the payload. */
async function nodeOpensEnterprise(enterprise, privateKey) {
  const blob = Buffer.from(enterprise, 'base64');
  const keyText = new TextDecoder().decode(await subtle.decrypt({ name: 'RSA-OAEP' }, privateKey, blob.subarray(0, 256)));
  const aesKey = await subtle.importKey('raw', Buffer.from(keyText, 'base64'), 'AES-GCM', false, ['decrypt']);
  const plain = await subtle.decrypt({ name: 'AES-GCM', iv: blob.subarray(256, 268) }, aesKey, blob.subarray(268));
  return JSON.parse(new TextDecoder().decode(plain));
}

describe('appEventFor', () => {
  describe('a spec in the clear', () => {
    it('a v1-v8 spec is an AppEventLegacy, signed over its canonical form', async () => {
      const spec = v8Spec();
      const event = await appEventFor({ type: 'fluxappupdate', spec, timestamp: TIMESTAMP, extend: false });
      expect(event).to.be.instanceOf(AppEventLegacy);
      expect(event.version).to.equal(1);
      expect(event.signaturePayload).to.equal(buildSignaturePayload('fluxappupdate', 1, spec.toCanonical(), TIMESTAMP));
      expect(event.verifyRequest()).to.deep.equal(spec.toCanonical());
    });

    it('every legacy version has its message: each registers it beside its spec class', async () => {
      for (const version of ['v1', 'v2', 'v3', 'v4', 'v5', 'v6', 'v7', 'v8']) {
        const message = messages[version].find((m) => {
          const document = m.appSpecifications || m.zelAppSpecifications;
          return !document.enterprise;
        });
        const spec = deserializeSpec(message.appSpecifications || message.zelAppSpecifications, {
          chain: Chain.MAIN, height: message.height,
        });
        const event = await appEventFor({ type: 'fluxappupdate', spec, timestamp: TIMESTAMP });
        expect(event, version).to.be.instanceOf(AppEventLegacy);
        expect(event.signaturePayload, version)
          .to.equal(buildSignaturePayload('fluxappupdate', 1, spec.toCanonical(), TIMESTAMP));
      }
    });

    it('a v9 spec is an AppEvent, signed over its content hash, time and extend flag', async () => {
      const spec = v9Spec();
      const event = await appEventFor({ type: 'fluxappregister', spec, timestamp: TIMESTAMP, extend: true });
      expect(event).to.be.instanceOf(AppEvent);
      expect(event.signaturePayload)
        .to.equal(buildSignaturePayloadV2('fluxappregister', 2, spec.contentHash(), TIMESTAMP, true));
      expect(event.verifyRequest()).to.deep.equal({
        type: 'fluxappregister',
        version: 2,
        appSpecification: spec.serialize(),
        contentHash: spec.contentHash(),
        timestamp: TIMESTAMP,
        extend: true,
      });
    });

    it('a v1-v8 submission is the message a node reads back as signed by the owner', async () => {
      for (const spec of [v8Spec(), v8Spec((m) => m.appSpecifications.enterprise)]) {
        // eslint-disable-next-line no-await-in-loop
        const event = await appEventFor({ type: 'fluxappregister', spec, timestamp: TIMESTAMP, extend: true });
        // eslint-disable-next-line no-await-in-loop
        const signature = await owner.sign(event.signaturePayload);
        const submission = event.submission(signature);
        expect(Object.keys(submission)).to.deep.equal(['type', 'version', 'appSpecification', 'timestamp', 'signature']);
        const hash = computeMessageHash('fluxappregister', 1, submission.appSpecification, TIMESTAMP, signature);
        const read = SignedAppEventLegacy.deserialize(stored(submission, hash), { chain: Chain.MAIN });
        expect(read.verifyHash().valid).to.equal(true);
        // eslint-disable-next-line no-await-in-loop
        expect((await read.verifySignature(verifySignature, [owner.address])).valid).to.equal(true);
      }
    });

    it('a v9 submission is the message a node reads back as signed by the owner, its content hash its spec\'s', async () => {
      const spec = v9Spec();
      const event = await appEventFor({ type: 'fluxappupdate', spec, timestamp: TIMESTAMP, extend: true });
      const signature = await owner.sign(event.signaturePayload);
      const submission = event.submission(signature);
      expect(submission).to.deep.equal({ ...event.verifyRequest(), signature });
      const hash = computeMessageHashV2('fluxappupdate', 2, spec.contentHash(), TIMESTAMP, true, signature);
      const read = SignedAppEvent.deserialize(stored(submission, hash));
      expect(read.verifyHash().valid).to.equal(true);
      expect(read.verifyContentHash()).to.equal(true);
      expect((await read.verifySignature(verifySignature, [owner.address])).valid).to.equal(true);
    });

    it('refuses a seal: only a private spec is sealed', async () => {
      const error = await refusal(() => appEventFor({
        type: 'fluxappupdate', spec: v9Spec(), timestamp: TIMESTAMP, extend: false, seal: {},
      }));
      expect(error?.message).to.match(/only a private spec is sealed/);
    });

    it('refuses a sealed v9 spec: its owner signs the cleartext', async () => {
      const sealed = deserializeSpec(Object.values(sealedV9Specs)[0]);
      expect(await refusal(() => appEventFor({
        type: 'fluxappupdate', spec: sealed, timestamp: TIMESTAMP, extend: false,
      }))).to.be.an('error');
    });

    it('a submission needs a signature', async () => {
      for (const event of [
        // eslint-disable-next-line no-await-in-loop
        await appEventFor({ type: 'fluxappupdate', spec: v8Spec(), timestamp: TIMESTAMP }),
        // eslint-disable-next-line no-await-in-loop
        await appEventFor({ type: 'fluxappupdate', spec: v9Spec(), timestamp: TIMESTAMP, extend: false }),
      ]) {
        expect(() => event.submission('')).to.throw(/signature must be a non-empty string/);
        expect(() => event.submission(undefined)).to.throw(/signature must be a non-empty string/);
      }
    });

    it('an unsigned legacy event is frozen', async () => {
      expect(Object.isFrozen(await appEventFor({ type: 'fluxappupdate', spec: v8Spec(), timestamp: TIMESTAMP }))).to.equal(true);
    });
  });

  describe('a private v8 spec', () => {
    it('is sealed under the enterprise key before it is signed, and a node opens the blob to its contents', async () => {
      const node = await enterpriseNodeKey();
      const spec = FluxAppSpecV8.fromPrivateSubmission(privateV8Document(), { chain: Chain.MAIN });
      const event = await appEventFor({ type: 'fluxappregister', spec, timestamp: TIMESTAMP, seal: { provider: node.sealer } });
      expect(event).to.be.instanceOf(AppEventLegacy);

      const signature = await owner.sign(event.signaturePayload);
      const submission = event.submission(signature);
      for (const body of [event.verifyRequest(), submission]) {
        expect(JSON.stringify(body)).to.not.include(MARKER);
      }
      expect(submission.appSpecification.compose).to.deep.equal([]);
      expect((await nodeOpensEnterprise(submission.appSpecification.enterprise, node.privateKey)).compose[0].environmentParameters)
        .to.deep.equal([`SECRET=${MARKER}`]);

      const hash = computeMessageHash('fluxappregister', 1, submission.appSpecification, TIMESTAMP, signature);
      const read = SignedAppEventLegacy.deserialize(stored(submission, hash), { chain: Chain.MAIN });
      expect(read.verifyHash().valid).to.equal(true);
      expect((await read.verifySignature(verifySignature, [owner.address])).valid).to.equal(true);
    });
  });

  describe('a private v8 spec sealed by anything but a CryptoProvider', () => {
    it('is refused', async () => {
      const spec = FluxAppSpecV8.fromPrivateSubmission(privateV8Document(), { chain: Chain.MAIN });
      const provider = await HpkeTransportProvider.create();
      const error = await refusal(() => appEventFor({
        type: 'fluxappregister', spec, timestamp: TIMESTAMP, seal: { provider },
      }));
      expect(error?.message).to.match(/sealed by the enterprise key's CryptoProvider/);
    });
  });

  describe('a private v9 spec', () => {
    it('is signed over its cleartext and sealed to the attested key, bound to the message, and a node opens it to that spec', async () => {
      const node = await attestedNodeKey();
      const spec = privateV9Spec();
      const event = await appEventFor({
        type: 'fluxappregister',
        spec,
        timestamp: TIMESTAMP,
        extend: true,
        seal: { provider: await HpkeTransportProvider.create(), recipient: node.recipient },
      });
      expect(event).to.be.instanceOf(AppEvent);
      expect(event.signaturePayload)
        .to.equal(buildSignaturePayloadV2('fluxappregister', 2, spec.contentHash(), TIMESTAMP, true));

      const submission = event.submission(await owner.sign(event.signaturePayload));
      for (const body of [event.verifyRequest(), submission]) {
        expect(JSON.stringify(body)).to.not.include(MARKER);
        expect(Object.keys(body.appSpecification)).to.deep.equal(['name', 'owner', 'transportEncrypted']);
      }
      expect(submission.appSpecification).to.include({ name: 'eventapp', owner: owner.address });

      const aad = buildTransportAad({ contentHash: spec.contentHash(), timestamp: TIMESTAMP, type: 'fluxappregister' });
      const envelope = TransportEnvelope.fromJSON(submission.appSpecification.transportEncrypted);
      const opened = JSON.parse(new TextDecoder().decode(await node.node.open({ envelope, aad })));
      expect(FluxAppSpecV9.fromPrivateSubmission(opened).contentHash()).to.equal(spec.contentHash());
      const otherTime = buildTransportAad({ contentHash: spec.contentHash(), timestamp: TIMESTAMP + 1, type: 'fluxappregister' });
      expect((await refusal(() => node.node.open({ envelope, aad: otherTime })))?.message)
        .to.match(/does not open under this key and aad/);
    });

    it('refuses a seal that is not a TransportCryptoProvider to an AttestedTransportKey', async () => {
      const node = await attestedNodeKey();
      const viewer = await authorizeViewerKey({
        appName: 'eventapp', owner: owner.address, publicKey: node.recipient.publicKey, timestamp: 1, signature: 'sig', maxAgeMs: null,
      }, () => true);
      const sealWith = (seal) => refusal(() => appEventFor({
        type: 'fluxappregister', spec: privateV9Spec(), timestamp: TIMESTAMP, extend: true, seal,
      }));
      expect((await sealWith({ provider: (await enterpriseNodeKey()).sealer, recipient: node.recipient }))?.message)
        .to.match(/sealed for transport by a TransportCryptoProvider/);
      expect((await sealWith({ provider: await HpkeTransportProvider.create(), recipient: viewer }))?.message)
        .to.match(/sealed for transport to an AttestedTransportKey/);
    });

    it('refuses to build a message without its seal', async () => {
      const error = await refusal(() => appEventFor({
        type: 'fluxappregister', spec: privateV9Spec(), timestamp: TIMESTAMP, extend: true,
      }));
      expect(error?.message).to.match(/carried sealed; pass the seal/);
    });
  });

  describe('a private spec has no cleartext body by any other route', () => {
    it('a v9 message built on one directly carries no body until it is sealed', () => {
      const spec = privateV9Spec();
      const event = new AppEvent({
        type: 'fluxappupdate', spec, version: 2, contentHash: spec.contentHash(), timestamp: TIMESTAMP, extend: false,
      });
      expect(() => event.verifyRequest()).to.throw(/carried sealed/);
      expect(() => event.submission('sig')).to.throw(/carried sealed/);
    });

    it('a legacy message refuses one: a private v8 spec is signed sealed', () => {
      const spec = FluxAppSpecV8.fromPrivateSubmission(privateV8Document(), { chain: Chain.MAIN });
      expect(() => new AppEventLegacy({ type: 'fluxappupdate', spec, timestamp: TIMESTAMP }))
        .to.throw(/signed sealed/);
    });

    it('a spec in the clear is not sealed for transport', async () => {
      const node = await attestedNodeKey();
      const event = await appEventFor({ type: 'fluxappupdate', spec: v9Spec(), timestamp: TIMESTAMP, extend: false });
      const error = await refusal(async () => event.sealedTo(await HpkeTransportProvider.create(), node.recipient));
      expect(error?.message).to.match(/only a private spec/);
    });

    it('a private v8 spec is not sealed for transport', async () => {
      const node = await attestedNodeKey();
      const spec = FluxAppSpecV8.fromPrivateSubmission(privateV8Document(), { chain: Chain.MAIN });
      const error = await refusal(async () => spec.sealForTransport({
        provider: await HpkeTransportProvider.create(), recipient: node.recipient, aad: new Uint8Array(1),
      }));
      expect(error?.message).to.match(/not submitted through the transport seal/);
    });

    it('the private door refuses a version with no private form', () => {
      const v7 = messages.v7[0].appSpecifications;
      expect(() => FluxAppSpecV7.fromPrivateSubmission(v7, { chain: Chain.MAIN })).to.throw(/no private form/);
    });
  });
});
