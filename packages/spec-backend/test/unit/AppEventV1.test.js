import assert from 'node:assert';
import { expect } from 'chai';
import { createRequire } from 'module';
import { RenewalVerdict, UpdatePolicy, Chain, FluxAppSpecV9, ValidationPurpose } from '@runonflux/flux-spec';
import { ConfirmedAppEventLegacy } from '../../src/event/ConfirmedAppEventLegacy.js';
import { SignedAppEventLegacy } from '../../src/event/SignedAppEventLegacy.js';
import { SealedSpecV8 } from '../../src/domain/SealedSpecV8.js';
import { CryptoProvider } from '@runonflux/flux-spec';
import { verifySignature } from '../../src/signature/verify.js';
import { deserializeSpec } from '../../src/index.js';
import { firstOf, present } from './helpers/spec-test-helpers.js';

const require = createRequire(import.meta.url);
const messages = require('../../../spec/test/fixtures/production-messages.json');
const sealedV9Specs = require('../fixtures/sealed-v9-specs.json');

// Flatten all messages with version labels
/** @type {Array<{ver: string, msg: typeof messages[keyof typeof messages][number]}>} */
const allMessages = [];
for (const [ver, msgs] of Object.entries(messages)) {
  for (const msg of msgs) {
    allMessages.push({ ver, msg });
  }
}

describe('ConfirmedAppEventLegacy', () => {
  describe('deserialize', () => {
    it('constructs from all 38 production messages', () => {
      for (const { msg } of allMessages) {
        const event = ConfirmedAppEventLegacy.deserialize(msg, { chain: Chain.MAIN });
        expect(event.version).to.equal(1);
        expect(event.hash).to.equal(msg.hash);
        expect(event.timestamp).to.equal(msg.timestamp);
        expect(event.signature).to.equal(msg.signature);
        expect(event.txid).to.equal(msg.txid);
        expect(event.height).to.equal(msg.height);
        expect(event.valueSat).to.equal(msg.valueSat);
      }
    });

    it('instantiates the correct spec version', () => {
      for (const { msg } of allMessages) {
        const event = ConfirmedAppEventLegacy.deserialize(msg, { chain: Chain.MAIN });
        const specBlob = msg.appSpecifications;
        expect(event.spec.version).to.equal(specBlob.version);
        expect(event.spec.name).to.equal(specBlob.name);
      }
    });

    it('reads its spec with the v1-v8 classes alone, so a v9 spec, sealed or cleartext, is refused', () => {
      const cleartextV9 = FluxAppSpecV9.fromSubmission({
        version: 9, name: 'app', description: 'd', owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm', instances: 3, ttl: 2592000,
        contacts: { email: ['a@b.c'] },
        components: { web: { name: 'web', description: 'w', image: 'nginx:latest', cpu: 0.5, memory: 300, rootFsGb: 2, ports: { tcp_80: { containerPort: 80, hostPort: 31000 } } } },
      }, { chain: Chain.MAIN, purpose: ValidationPurpose.INSPECTION }).serialize();
      for (const spec of [firstOf(Object.values(sealedV9Specs)), cleartextV9]) {
        const envelope = {
          type: 'fluxappregister', version: 1, appSpecifications: spec,
          hash: 'a'.repeat(64), timestamp: 1700000000000, signature: 'sig',
        };
        expect(() => SignedAppEventLegacy.deserialize(envelope, { chain: Chain.MAIN }))
          .to.throw(/no v1-v8 spec reads a version 9 document/);
      }
    });

    it('carries a sealed v8 spec', () => {

      const sealedV8 = present(messages.v8.find((m) => m.appSpecifications.enterprise));
      expect(ConfirmedAppEventLegacy.deserialize(sealedV8, { chain: Chain.MAIN }).verifyHash().valid).to.equal(true);
    });

    it('refuses to sign over a spec with no canonical form when built around one directly', () => {
      const event = new SignedAppEventLegacy({
        originalType: 'fluxappregister',
        // @ts-expect-error a caller in plain JavaScript can build a legacy message around a v9 spec
        spec: deserializeSpec(firstOf(Object.values(sealedV9Specs)), { chain: Chain.MAIN }),
        version: 1,
        hash: 'a'.repeat(64),
        timestamp: 1700000000000,
        signature: 'sig',
      });
      expect(() => event.signaturePayloads()).to.throw(/no canonical form/);
      expect(() => event.verifyHash()).to.throw(/no canonical form/);
    });
  });

  describe('the signed and confirmed stages', () => {
    /** @type {Array<'txid'|'height'|'valueSat'>} */
    const CHAIN_FACTS = ['txid', 'height', 'valueSat'];
    const onChain = firstOf(messages.v8);

    it('a signed message serializes as signed, without the chain facts of a payment', () => {
      const signed = SignedAppEventLegacy.deserialize(onChain, { chain: Chain.MAIN }).serialize();
      expect(Object.keys(signed)).to.deep.equal(['type', 'version', 'appSpecifications', 'hash', 'timestamp', 'signature']);
      expect(signed.signature).to.equal(onChain.signature);
    });

    it('a confirmed message serializes with the chain facts of its payment, and projects to a registered spec', () => {
      const event = ConfirmedAppEventLegacy.deserialize(onChain, { chain: Chain.MAIN });
      const confirmed = event.serialize();
      for (const key of CHAIN_FACTS) expect(confirmed[key]).to.equal(onChain[key]);
      expect(confirmed.hash).to.equal(onChain.hash);
      expect(event.toRegisteredSpec()).to.deep.equal({ spec: event.spec, hash: onChain.hash, height: onChain.height });
    });

    it('a confirmed message is a signed one: it verifies and is checked by the same rules', async () => {
      const event = ConfirmedAppEventLegacy.deserialize(onChain, { chain: Chain.MAIN });
      expect(event).to.be.instanceOf(SignedAppEventLegacy);
      expect(event.verifyHash().valid).to.equal(true);
      expect((await event.verifySignature(verifySignature, [onChain.appSpecifications.owner])).valid).to.equal(true);
    });

    it('a signed message carries no chain facts and cannot be projected to a registered spec', () => {
      const signed = SignedAppEventLegacy.deserialize(onChain, { chain: Chain.MAIN });
      for (const key of CHAIN_FACTS) expect(Reflect.get(signed, key)).to.equal(undefined);
      expect(Reflect.get(signed, 'toRegisteredSpec')).to.equal(undefined);
    });

    it('both are frozen', () => {
      expect(Object.isFrozen(SignedAppEventLegacy.deserialize(onChain, { chain: Chain.MAIN }))).to.equal(true);
      expect(Object.isFrozen(ConfirmedAppEventLegacy.deserialize(onChain, { chain: Chain.MAIN }))).to.equal(true);
    });
  });

  describe('requiresArcaneAttestation', () => {
    it('is always false for legacy (v1-8) events', () => {
      for (const { msg } of allMessages) {
        expect(ConfirmedAppEventLegacy.deserialize(msg, { chain: Chain.MAIN }).requiresArcaneAttestation()).to.be.false;
      }
    });
  });

  describe('type normalization', () => {
    it('normalizes zelappregister → fluxappregister', () => {
      const v1Reg = messages.v1.find((m) => m.type === 'zelappregister');
      expect(v1Reg).to.not.be.undefined;
      assert(v1Reg);
      const event = ConfirmedAppEventLegacy.deserialize(v1Reg, { chain: Chain.MAIN });
      expect(event.type).to.equal('fluxappregister');
      expect(event.isRegistration).to.be.true;
      expect(event.isUpdate).to.be.false;
    });

    it('normalizes zelappupdate → fluxappupdate', () => {
      const v1Upd = messages.v1.find((m) => m.type === 'zelappupdate');
      expect(v1Upd).to.not.be.undefined;
      assert(v1Upd);
      const event = ConfirmedAppEventLegacy.deserialize(v1Upd, { chain: Chain.MAIN });
      expect(event.type).to.equal('fluxappupdate');
      expect(event.isUpdate).to.be.true;
      expect(event.isRegistration).to.be.false;
    });

    it('passes through fluxapp* types unchanged', () => {
      const v4Msg = firstOf(messages.v4);
      const event = ConfirmedAppEventLegacy.deserialize(v4Msg, { chain: Chain.MAIN });
      expect(event.type).to.equal('fluxappregister');
    });
  });

  describe('verifyHash', () => {
    for (const { ver, msg } of allMessages) {
      const specName = (msg.appSpecifications).name;
      it(`${ver} — ${specName}`, () => {
        const event = ConfirmedAppEventLegacy.deserialize(msg, { chain: Chain.MAIN });
        const result = event.verifyHash();
        expect(result.valid).to.be.true;
      });
    }
  });

  describe('verifySignature (real crypto)', () => {
    for (const { ver, msg } of allMessages) {
      const specBlob = msg.appSpecifications;
      it(`${ver} — ${specBlob.name}`, async () => {
        const event = ConfirmedAppEventLegacy.deserialize(msg, { chain: Chain.MAIN });
        const result = await event.verifySignature(verifySignature, [specBlob.owner]);
        expect(result.valid).to.be.true;
        expect(result.signer).to.equal(specBlob.owner);
      });
    }
  });

  describe('toRegisteredSpec', () => {
    it('returns spec, hash, and height', () => {
      const msg = firstOf(messages.v8);
      const event = ConfirmedAppEventLegacy.deserialize(msg, { chain: Chain.MAIN });
      const registered = event.toRegisteredSpec();
      expect(registered.spec).to.equal(event.spec);
      expect(registered.hash).to.equal(msg.hash);
      expect(registered.height).to.equal(msg.height);
    });
  });

  // A usersToExtend address is authorized to renew and nothing else, so the
  // verdict that lets it sign must be one every node reaches alike, and one the
  // submitter cannot reach by choosing the ciphertext.
  describe('assessRenewal', () => {
    const OWNER = '1abc123def456ghi789jkl012mno345p';
    const OTHER_OWNER = '1zzz9876543210abcdefghijklmnopq';

    const payload = () => ({
      compose: [{
        name: 'web', description: 'web', repotag: 'nginx:latest',
        ports: [31000], domains: [''], environmentParameters: [],
        commands: [], containerPorts: [80], containerData: '/data',
        cpu: 0.5, ram: 500, hdd: 5, repoauth: '',
      }],
      contacts: ['admin@example.com'],
    });

    /**
     * @param {Partial<import('../../src/domain/types.js').SealedV8Metadata>} [overrides]
     * @returns {import('../../src/domain/types.js').SealedV8Metadata}
     */
    const metadata = (overrides = {}) => ({
      version: 8,
      name: 'renewal-test',
      description: 'An encrypted app',
      owner: OWNER,
      instances: 3,
      geolocation: [],
      staticip: false,
      expire: 88000,
      nodes: [],
      ...overrides,
    });

    /**
     * @param {object} fields
     * @param {Partial<import('../../src/domain/types.js').SealedV8Metadata>} [metaOverrides]
     */
    const sealed = (fields, metaOverrides = {}) => new SealedSpecV8({ chain: Chain.MAIN, metadata: metadata(metaOverrides),
      encrypted: {
        algorithm: 'AES-256-GCM',
        ciphertext: Buffer.from(JSON.stringify(fields)).toString('base64'),
      },
    });

    // Ciphertext the app's owner did not produce. It opens nowhere.
    /** @param {Partial<import('../../src/domain/types.js').SealedV8Metadata>} [metaOverrides] */
    const junk = (metaOverrides = {}) => new SealedSpecV8({ chain: Chain.MAIN, metadata: metadata(metaOverrides),
      encrypted: {
        algorithm: 'AES-256-GCM',
        ciphertext: Buffer.from('not-a-sealed-payload').toString('base64'),
      },
    });

    // Mirrors FluxOSLegacyCryptoProvider: every failure — an absent key, a
    // rejected unwrap, a GCM tag mismatch — surfaces as a bare Error, so the
    // fault's subject cannot be read off its type.
    class KeyHolder extends CryptoProvider {
      /**
       * @override
       * @returns {Promise<import('@runonflux/flux-spec').EncryptedPayload>}
       */
      async encrypt() { throw new Error('not used'); }

      /**
       * @override
       * @param {import('@runonflux/flux-spec').EncryptedPayload} encrypted
       * @returns {Promise<Uint8Array>}
       */
      async decrypt(encrypted) {
        const blob = Buffer.from(encrypted.ciphertext, 'base64').toString('utf8');
        if (!blob.startsWith('{')) throw new Error('unable to authenticate data');
        return Buffer.from(blob);
      }
    }

    class KeylessNode extends CryptoProvider {
      /**
       * @override
       * @returns {Promise<import('@runonflux/flux-spec').EncryptedPayload>}
       */
      async encrypt() { throw new Error('not used'); }

      /**
       * @override
       * @returns {Promise<Uint8Array>}
       */
      async decrypt() { throw new Error('decryptRSAMessage RPC rejected: no key for this app'); }
    }

    /** @param {import('../../src/types.js').StoredLegacySpec} spec */
    const updateOf = (spec) => new SignedAppEventLegacy({
      originalType: 'fluxappupdate',
      spec,
      version: 1,
      hash: 'hash',
      timestamp: 1700000000000,
      signature: 'sig',
    });

    /** @type {typeof SealedSpecV8._providerFactory} */
    let savedFactory;
    before(() => { savedFactory = SealedSpecV8._providerFactory; });
    after(() => { SealedSpecV8._providerFactory = savedFactory; });

    it('permits nothing when there is no registration to renew', async () => {
      expect(await updateOf(sealed(payload())).assessRenewal(null))
        .to.equal(RenewalVerdict.CHANGED);
    });

    it('calls a sealed update identical but for expire a renewal, on a node with the key and one without', async () => {
      const prior = sealed(payload());
      const renewal = sealed(payload(), { expire: 176000 });
      for (const Provider of [KeyHolder, KeylessNode]) {
        SealedSpecV8.registerProvider(() => new Provider());
        // eslint-disable-next-line no-await-in-loop
        expect(await updateOf(renewal).assessRenewal({ spec: prior }), Provider.name)
          .to.equal(RenewalVerdict.UNCHANGED);
      }
    });

    it('calls any other difference a change, without decrypting, on every node', async () => {
      const prior = sealed(payload());
      const changed = payload();
      firstOf(changed.compose).repotag = 'evil:latest';
      const cases = [
        sealed(changed),
        sealed(payload(), { instances: 4 }),
        junk({ owner: OTHER_OWNER, instances: 100, staticip: true }),
      ];
      for (const Provider of [KeyHolder, KeylessNode]) {
        SealedSpecV8.registerProvider(() => new Provider());
        for (const update of cases) {
          // eslint-disable-next-line no-await-in-loop
          const verdict = await updateOf(update).assessRenewal({ spec: prior });
          expect(verdict, Provider.name).to.equal(RenewalVerdict.CHANGED);
          expect(UpdatePolicy.extensionSignerPermitted(verdict)).to.be.false;
        }
      }
    });

    it('calls a change between sealed and cleartext a change', async () => {
      SealedSpecV8.registerProvider(() => new KeyHolder());
      const cleartext = ConfirmedAppEventLegacy.deserialize(present(messages.v8[1]), { chain: Chain.MAIN }).spec; // enterprise: false
      expect(cleartext.isEncrypted).to.be.false;
      expect(await updateOf(junk()).assessRenewal({ spec: cleartext }))
        .to.equal(RenewalVerdict.CHANGED);
      expect(await updateOf(cleartext).assessRenewal({ spec: sealed(payload()) }))
        .to.equal(RenewalVerdict.CHANGED);
    });
  });

  describe('immutability', () => {
    it('is frozen', () => {
      const event = ConfirmedAppEventLegacy.deserialize(firstOf(messages.v4), { chain: Chain.MAIN });
      // @ts-expect-error a caller in plain JavaScript can write any property
      expect(() => { event.extra = 'nope'; }).to.throw();
    });
  });
});
