import { assert, expect } from 'chai';
import { createRequire } from 'module';
import {
  APP_EVENT_TYPE, AppEvent, AppEventLegacy, Chain, expiresAtHeightFor, FluxAppSpecBase, FluxAppSpecV9, TransportEnvelope, appEventFor,
  authorizeViewerKey, buildSignaturePayload, buildSignaturePayloadV2, buildTransportAad,
} from '@runonflux/flux-spec';
import { RsaWrapProvider, HpkeTransportProvider } from '@runonflux/flux-spec-crypto';
import { TestTransportNode } from '@runonflux/flux-spec-crypto/testing';
import {
  SignedAppEvent, SignedAppEventLegacy, deserializeSpec,
  computeMessageHash, computeMessageHashV2, verifySignature, FluxAppSpecV7, FluxAppSpecV8, SealedSpecV8,
} from '../../src/index.js';
import { TestNodeKey } from '../../src/testing/index.js';

const require = createRequire(import.meta.url);
const messages = require('../../../spec/test/fixtures/production-messages.json');
const sealedV9Specs = require('../fixtures/sealed-v9-specs.json');

const TIMESTAMP = 1_760_000_000_000;
const HEIGHT = 3_000_000;
/**
 * An update's fields that renew: it replaces `spec`'s registration and buys a new term.
 * @param {import('@runonflux/flux-spec').AppSpec} spec
 */
const renewing = (spec) => ({ extend: true, updating: { spec, expiresAtHeight: null }, height: HEIGHT });
/** In every private spec here, and in no body any of them may produce. */
const MARKER = 'private-marker-7f3a';
const owner = TestNodeKey.generate();
const { subtle } = globalThis.crypto;

/** @typedef {(typeof messages.v8)[number]} V8Message */

/** @param {(message: V8Message) => unknown} [pick] */
const v8Document = (pick = (m) => !m.appSpecifications.enterprise) => {
  const message = messages.v8.find(pick);
  assert.exists(message, 'the corpus holds the v8 message picked');
  return { ...message.appSpecifications, owner: owner.address };
};
/** A cleartext v8 spec from the chain. */
const v8Spec = () => {
  const spec = deserializeSpec(v8Document(), { chain: Chain.MAIN });
  assert.instanceOf(spec, FluxAppSpecBase);
  return spec;
};
/** A sealed v8 spec from the chain. */
const sealedV8Spec = () => {
  const spec = deserializeSpec(v8Document((m) => m.appSpecifications.enterprise), { chain: Chain.MAIN });
  assert.instanceOf(spec, SealedSpecV8);
  return spec;
};
const privateV8Document = () => {
  const doc = v8Document();
  return {
    ...doc,
    enterprise: '',
    compose: doc.compose.map((c) => ({ ...c, environmentParameters: [`SECRET=${MARKER}`] })),
  };
};
/** @param {Record<string, unknown>} [extra] */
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
const v9Spec = () => FluxAppSpecV9.fromSubmission(v9Document(), { chain: Chain.MAIN });
const privateV9Spec = () => FluxAppSpecV9.fromPrivateSubmission(v9Document({ secretEnvironment: { TOKEN: MARKER } }), { chain: Chain.MAIN });

/**
 * A submission as a node stores it: the spec under `appSpecifications`, with the hash it computes.
 * @template {{appSpecification: import('@runonflux/flux-spec').SpecBlob}} S
 * @param {S} submission
 * @param {string} hash
 * @returns {Omit<S, 'appSpecification'> & {appSpecifications: import('@runonflux/flux-spec').SpecBlob, hash: string}}
 */
const stored = ({ appSpecification, ...message }, hash) => ({ ...message, appSpecifications: appSpecification, hash });

/**
 * @param {() => Promise<unknown>} fn
 * @returns {Promise<unknown>}
 */
async function refusal(fn) {
  try { await fn(); } catch (error) { return error; }
  return null;
}

/** @param {unknown} error */
const messageOf = (error) => (error instanceof Error ? error.message : undefined);

/**
 * The value at `path` inside a plain document, or undefined where the path runs out.
 * @param {unknown} value
 * @param {...string} path
 * @returns {unknown}
 */
function at(value, ...path) {
  let cursor = value;
  for (const key of path) {
    if (typeof cursor !== 'object' || cursor === null) return undefined;
    cursor = Reflect.get(cursor, key);
  }
  return cursor;
}

/** @param {unknown} value */
function keysOf(value) {
  if (typeof value !== 'object' || value === null) throw new TypeError('not an object');
  return Object.keys(value);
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
  const sealer = await RsaWrapProvider.fromPublicKey(
    Buffer.from(await subtle.exportKey('spki', pair.publicKey)).toString('base64'),
  );
  return { sealer, privateKey: pair.privateKey };
}

/**
 * The node's open of a v8 enterprise blob: RSA-OAEP unwraps the AES key, AES-256-GCM opens the payload.
 * @param {unknown} enterprise
 * @param {CryptoKey} privateKey
 */
async function nodeOpensEnterprise(enterprise, privateKey) {
  if (typeof enterprise !== 'string') throw new TypeError('the enterprise blob is base64 text');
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
      const event = await appEventFor({ type: APP_EVENT_TYPE.UPDATE, spec, timestamp: TIMESTAMP, ...renewing(spec) });
      expect(event).to.be.instanceOf(AppEventLegacy);
      expect(event.version).to.equal(1);
      expect(event.signaturePayload).to.equal(buildSignaturePayload('fluxappupdate', 1, spec.toCanonical(), TIMESTAMP));
      expect(event.verifyRequest()).to.deep.equal(spec.toCanonical());
    });

    it('every legacy version has its message: each registers it beside its spec class', async () => {
      /** @type {Record<string, import('../../src/event/types.js').StoredLegacyMessage[]>} */
      const messagesByVersion = messages;
      for (const version of ['v1', 'v2', 'v3', 'v4', 'v5', 'v6', 'v7', 'v8']) {
        const message = (messagesByVersion[version] ?? []).find((m) => {
          const document = m.appSpecifications || m.zelAppSpecifications;
          assert.exists(document, `a ${version} message carries its spec`);
          return !document.enterprise;
        });
        assert.exists(message, `a cleartext ${version} message`);
        const document = message.appSpecifications || message.zelAppSpecifications;
        assert.exists(document, `a ${version} message carries its spec`);
        const spec = deserializeSpec(document, {
          chain: Chain.MAIN, height: message.height,
        });
        assert.instanceOf(spec, FluxAppSpecBase, `a cleartext ${version} spec`);
        const event = await appEventFor({ type: APP_EVENT_TYPE.UPDATE, spec, timestamp: TIMESTAMP, ...renewing(spec) });
        expect(event, version).to.be.instanceOf(AppEventLegacy);
        expect(event.signaturePayload, version)
          .to.equal(buildSignaturePayload('fluxappupdate', 1, spec.toCanonical(), TIMESTAMP));
      }
    });

    it('a v9 spec is an AppEvent, signed over its content hash, time and extend flag', async () => {
      const spec = v9Spec();
      const event = await appEventFor({ type: APP_EVENT_TYPE.REGISTER, spec, timestamp: TIMESTAMP });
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
      const event = await appEventFor({ type: APP_EVENT_TYPE.REGISTER, spec: v8Spec(), timestamp: TIMESTAMP });
      assert.instanceOf(event, AppEventLegacy);
      const signature = await owner.sign(event.signaturePayload);
      const submission = event.submission(signature);
      expect(Object.keys(submission)).to.deep.equal(['type', 'version', 'appSpecification', 'timestamp', 'signature']);
      const hash = computeMessageHash('fluxappregister', 1, submission['appSpecification'], TIMESTAMP, signature);
      const read = SignedAppEventLegacy.deserialize(stored(submission, hash), { chain: Chain.MAIN });
      expect(read.verifyHash().valid).to.equal(true);
      expect((await read.verifySignature(verifySignature, [owner.address])).valid).to.equal(true);
    });

    it('a v9 submission is the message a node reads back as signed by the owner, its content hash its spec\'s', async () => {
      const spec = v9Spec();
      const event = await appEventFor({ type: APP_EVENT_TYPE.UPDATE, spec, timestamp: TIMESTAMP, ...renewing(spec) });
      assert.instanceOf(event, AppEvent);
      const signature = await owner.sign(event.signaturePayload);
      const submission = event.submission(signature);
      expect(submission).to.deep.equal({ ...event.verifyRequest(), signature });
      const hash = computeMessageHashV2('fluxappupdate', 2, spec.contentHash(), TIMESTAMP, true, signature);
      const read = SignedAppEvent.deserialize(stored(submission, hash), { chain: Chain.MAIN });
      expect(read.verifyHash().valid).to.equal(true);
      expect(read.verifyContentHash()).to.equal(true);
      expect((await read.verifySignature(verifySignature, [owner.address])).valid).to.equal(true);
    });

    it('refuses a seal: only a private spec is sealed', async () => {
      const error = await refusal(() => appEventFor({
        // @ts-expect-error a caller in plain JavaScript can pass a seal without a provider
        type: APP_EVENT_TYPE.UPDATE, spec: v9Spec(), timestamp: TIMESTAMP, ...renewing(v9Spec()), seal: {},
      }));
      expect(messageOf(error)).to.match(/only a private spec is sealed/);
    });

    it('refuses a spec already sealed, v8 or v9: a message seals a private spec as it is built', async () => {
      const document = Object.values(sealedV9Specs)[0];
      assert.exists(document, 'a committed sealed v9 spec');
      for (const sealed of [sealedV8Spec(), deserializeSpec(document, { chain: Chain.MAIN })]) {
        const error = await refusal(() => appEventFor({
          // @ts-expect-error a caller in plain JavaScript can pass a sealed spec
          type: APP_EVENT_TYPE.UPDATE, spec: sealed, timestamp: TIMESTAMP, ...renewing(sealed),
        }));
        expect(messageOf(error), sealed.constructor.name).to.match(/already sealed/);
      }
    });

    it('a submission needs a signature', async () => {
      for (const event of [
        // eslint-disable-next-line no-await-in-loop
        await appEventFor({ type: APP_EVENT_TYPE.UPDATE, spec: v8Spec(), timestamp: TIMESTAMP, ...renewing(v8Spec()) }),
        // eslint-disable-next-line no-await-in-loop
        await appEventFor({ type: APP_EVENT_TYPE.UPDATE, spec: v9Spec(), timestamp: TIMESTAMP, ...renewing(v9Spec()) }),
      ]) {
        expect(() => event.submission('')).to.throw(/signature must be a non-empty string/);
        // @ts-expect-error a caller in plain JavaScript can leave the signature out
        expect(() => event.submission(undefined)).to.throw(/signature must be a non-empty string/);
      }
    });

    it('an unsigned legacy event is frozen', async () => {
      expect(Object.isFrozen(await appEventFor({ type: APP_EVENT_TYPE.UPDATE, spec: v8Spec(), timestamp: TIMESTAMP, ...renewing(v8Spec()) }))).to.equal(true);
    });
  });

  describe('an update that keeps its term', () => {
    const END = HEIGHT + 10_000;
    /**
     * @param {import('@runonflux/flux-spec').AppSpec} spec
     * @param {number|null} [end]
     */
    const keeping = (spec, end = /** @type {number|null} */ (END)) => ({ extend: false, updating: { spec, expiresAtHeight: end }, height: HEIGHT });

    it('a v1-v8 update carries the blocks left to the end it replaces, so the app ends where it did', async () => {
      const spec = v8Spec();
      const event = await appEventFor({ type: APP_EVENT_TYPE.UPDATE, spec, timestamp: TIMESTAMP, ...keeping(spec) });
      assert.instanceOf(event, AppEventLegacy);
      expect(at(event.verifyRequest(), 'expire')).to.equal(END - HEIGHT);
      expect(event.signaturePayload)
        .to.equal(buildSignaturePayload('fluxappupdate', 1, { ...spec.toCanonical(), expire: END - HEIGHT }, TIMESTAMP));
      expect(expiresAtHeightFor({ height: HEIGHT, expire: END - HEIGHT, chain: Chain.MAIN })).to.equal(END);
    });

    it('a v1-v8 update that buys a new term carries the spec\'s own term', async () => {
      const spec = v8Spec();
      const event = await appEventFor({
        type: APP_EVENT_TYPE.UPDATE, spec, timestamp: TIMESTAMP, ...keeping(spec), extend: true,
      });
      expect(at(event.verifyRequest(), 'expire')).to.equal(spec.toCanonical()?.expire);
    });

    it('a private v8 update keeps its term in the sealed form it is signed over', async () => {
      const node = await enterpriseNodeKey();
      const spec = FluxAppSpecV8.fromPrivateSubmission(privateV8Document(), { chain: Chain.MAIN });
      const event = await appEventFor({
        type: APP_EVENT_TYPE.UPDATE, spec, timestamp: TIMESTAMP, ...keeping(spec), seal: { provider: node.sealer },
      });
      const submission = event.submission(await owner.sign(event.signaturePayload));
      expect(at(submission, 'appSpecification', 'expire')).to.equal(END - HEIGHT);
      expect(JSON.stringify(submission)).to.not.include(MARKER);
    });

    it('a v9 update keeps its term by its extend flag, its spec as it is', async () => {
      const spec = v9Spec();
      const event = await appEventFor({ type: APP_EVENT_TYPE.UPDATE, spec, timestamp: TIMESTAMP, ...keeping(spec, null) });
      assert.instanceOf(event, AppEvent);
      expect(event.extend).to.equal(false);
      expect(event.contentHash).to.equal(spec.contentHash());
    });

    it('refuses to keep a term that has ended, or one with no end block', async () => {
      const spec = v8Spec();
      for (const end of [HEIGHT, HEIGHT - 1, null]) {
        const error = await refusal(() => appEventFor({ type: APP_EVENT_TYPE.UPDATE, spec, timestamp: TIMESTAMP, ...keeping(spec, end) }));
        assert.instanceOf(error, Error, String(end));
      }
    });

    it('refuses to keep a term for a spec that states none, which always buys its default one', async () => {
      const v5 = messages.v5[0];
      assert.exists(v5, 'the corpus holds a v5 message');
      const spec = deserializeSpec({ ...v5.appSpecifications, owner: owner.address }, { chain: Chain.MAIN });
      assert.instanceOf(spec, FluxAppSpecBase);
      const error = await refusal(() => appEventFor({ type: APP_EVENT_TYPE.UPDATE, spec, timestamp: TIMESTAMP, ...keeping(spec) }));
      assert.instanceOf(error, Error);
    });
  });

  describe('the fields a message is built from', () => {
    it('refuses an update that does not say whether it buys a term, name what it replaces, or state its height', async () => {
      const spec = v8Spec();
      const fields = { type: APP_EVENT_TYPE.UPDATE, spec, timestamp: TIMESTAMP, ...renewing(spec) };
      for (const without of ['extend', 'updating', 'height']) {
        const partial = Object.fromEntries(Object.entries(fields).filter(([key]) => key !== without));
        // @ts-expect-error a caller in plain JavaScript can leave a field out
        const error = await refusal(() => appEventFor(partial));
        assert.instanceOf(error, TypeError, without);
      }
    });

    it('refuses a registration that states a term choice of its own', async () => {
      const spec = v8Spec();
      // @ts-expect-error a registration takes no extend
      const error = await refusal(() => appEventFor({ type: APP_EVENT_TYPE.REGISTER, spec, timestamp: TIMESTAMP, extend: true }));
      assert.instanceOf(error, TypeError);
    });

    it('refuses a type that is not an APP_EVENT_TYPE', async () => {
      // @ts-expect-error a caller in plain JavaScript can pass any type
      const error = await refusal(() => appEventFor({ type: 'zelappupdate', spec: v8Spec(), timestamp: TIMESTAMP }));
      assert.instanceOf(error, TypeError);
    });

    it('refuses an update that is not a compatible update of what it replaces', async () => {
      const error = await refusal(() => appEventFor({
        type: APP_EVENT_TYPE.UPDATE, spec: v8Spec(), timestamp: TIMESTAMP, ...renewing(v9Spec()),
      }));
      assert.instanceOf(error, Error);
      expect(messageOf(error)).to.match(/downgrade/);
    });
  });

  describe('a private v8 spec', () => {
    it('is sealed under the enterprise key before it is signed, and a node opens the blob to its contents', async () => {
      const node = await enterpriseNodeKey();
      const spec = FluxAppSpecV8.fromPrivateSubmission(privateV8Document(), { chain: Chain.MAIN });
      const event = await appEventFor({ type: APP_EVENT_TYPE.REGISTER, spec, timestamp: TIMESTAMP, seal: { provider: node.sealer } });
      assert.instanceOf(event, AppEventLegacy);

      const signature = await owner.sign(event.signaturePayload);
      const submission = event.submission(signature);
      for (const body of [event.verifyRequest(), submission]) {
        expect(JSON.stringify(body)).to.not.include(MARKER);
      }
      expect(at(submission, 'appSpecification', 'compose')).to.deep.equal([]);
      expect((await nodeOpensEnterprise(at(submission, 'appSpecification', 'enterprise'), node.privateKey)).compose[0].environmentParameters)
        .to.deep.equal([`SECRET=${MARKER}`]);

      const hash = computeMessageHash('fluxappregister', 1, submission['appSpecification'], TIMESTAMP, signature);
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
        // @ts-expect-error a caller in plain JavaScript can pass anything
        type: APP_EVENT_TYPE.REGISTER, spec, timestamp: TIMESTAMP, seal: { provider },
      }));
      expect(messageOf(error)).to.match(/sealed by the enterprise key's CryptoProvider/);
    });
  });

  describe('a private v9 spec', () => {
    it('is signed over its cleartext and sealed to the attested key, bound to the message, and a node opens it to that spec', async () => {
      const node = await attestedNodeKey();
      const spec = privateV9Spec();
      const event = await appEventFor({
        type: APP_EVENT_TYPE.REGISTER,
        spec,
        timestamp: TIMESTAMP,
        seal: { provider: await HpkeTransportProvider.create(), recipient: node.recipient },
      });
      expect(event).to.be.instanceOf(AppEvent);
      expect(event.signaturePayload)
        .to.equal(buildSignaturePayloadV2('fluxappregister', 2, spec.contentHash(), TIMESTAMP, true));

      const submission = event.submission(await owner.sign(event.signaturePayload));
      for (const body of [event.verifyRequest(), submission]) {
        expect(JSON.stringify(body)).to.not.include(MARKER);
        expect(keysOf(body['appSpecification'])).to.deep.equal(['name', 'owner', 'transportEncrypted']);
      }
      expect(submission['appSpecification']).to.include({ name: 'eventapp', owner: owner.address });

      const aad = buildTransportAad({ contentHash: spec.contentHash(), timestamp: TIMESTAMP, type: 'fluxappregister' });
      const envelope = TransportEnvelope.fromJSON(at(submission, 'appSpecification', 'transportEncrypted'));
      const opened = JSON.parse(new TextDecoder().decode(await node.node.open({ envelope, aad })));
      expect(FluxAppSpecV9.fromPrivateSubmission(opened, { chain: Chain.MAIN }).contentHash()).to.equal(spec.contentHash());
      const otherTime = buildTransportAad({ contentHash: spec.contentHash(), timestamp: TIMESTAMP + 1, type: 'fluxappregister' });
      expect(messageOf(await refusal(() => node.node.open({ envelope, aad: otherTime }))))
        .to.match(/does not open under this key and aad/);
    });

    it('refuses a seal that is not a TransportCryptoProvider to an AttestedTransportKey', async () => {
      const node = await attestedNodeKey();
      const viewer = await authorizeViewerKey({
        appName: 'eventapp', owner: owner.address, publicKey: node.recipient.publicKey, timestamp: 1, signature: 'sig', maxAgeMs: null,
      }, () => true);
      assert.exists(viewer, 'the viewer key is authorized');
      /** @param {NonNullable<Parameters<typeof appEventFor>[0]['seal']>} seal */
      const sealWith = (seal) => refusal(() => appEventFor({
        type: APP_EVENT_TYPE.REGISTER, spec: privateV9Spec(), timestamp: TIMESTAMP, seal,
      }));
      expect(messageOf(await sealWith({ provider: (await enterpriseNodeKey()).sealer, recipient: node.recipient })))
        .to.match(/sealed for transport by a TransportCryptoProvider/);
      // @ts-expect-error a caller in plain JavaScript can pass anything
      expect(messageOf(await sealWith({ provider: await HpkeTransportProvider.create(), recipient: viewer })))
        .to.match(/sealed for transport to an AttestedTransportKey/);
    });

    it('refuses to build a message without its seal', async () => {
      const error = await refusal(() => appEventFor({
        type: APP_EVENT_TYPE.REGISTER, spec: privateV9Spec(), timestamp: TIMESTAMP,
      }));
      expect(messageOf(error)).to.match(/carried sealed; pass the seal/);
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
      expect(() => new AppEventLegacy({ type: APP_EVENT_TYPE.UPDATE, spec, timestamp: TIMESTAMP }))
        .to.throw(/signed sealed/);
    });

    it('a spec in the clear is not sealed for transport', async () => {
      const node = await attestedNodeKey();
      const event = await appEventFor({ type: APP_EVENT_TYPE.UPDATE, spec: v9Spec(), timestamp: TIMESTAMP, ...renewing(v9Spec()) });
      assert.instanceOf(event, AppEvent);
      const error = await refusal(async () => event.sealedTo(await HpkeTransportProvider.create(), node.recipient));
      expect(messageOf(error)).to.match(/only a private spec/);
    });

    it('a private v8 spec is not sealed for transport', async () => {
      const node = await attestedNodeKey();
      const spec = FluxAppSpecV8.fromPrivateSubmission(privateV8Document(), { chain: Chain.MAIN });
      const error = await refusal(async () => spec.sealForTransport({
        provider: await HpkeTransportProvider.create(), recipient: node.recipient, aad: new Uint8Array(1),
      }));
      expect(messageOf(error)).to.match(/not submitted through the transport seal/);
    });

    it('the private door refuses a version with no private form', () => {
      const message = messages.v7[0];
      assert.exists(message, 'the corpus holds a v7 message');
      const v7 = message.appSpecifications;
      expect(() => FluxAppSpecV7.fromPrivateSubmission(v7, { chain: Chain.MAIN })).to.throw(/no private form/);
    });
  });
});
