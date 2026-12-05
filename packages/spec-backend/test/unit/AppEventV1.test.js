import { expect } from 'chai';
import { createRequire } from 'module';
import { RenewalVerdict, UpdatePolicy, Chain } from '@runonflux/flux-spec';
import { ConfirmedAppEventLegacy } from '../../src/event/ConfirmedAppEventLegacy.js';
import { SignedAppEventLegacy } from '../../src/event/SignedAppEventLegacy.js';
import { SealedSpecV8 } from '../../src/domain/SealedSpecV8.js';
import { CryptoProvider } from '@runonflux/flux-spec';
import { verifySignature } from '../../src/signature/verify.js';
import { deserializeSpec } from '../../src/index.js';

const require = createRequire(import.meta.url);
const messages = require('../../../spec/test/fixtures/production-messages.json');
const sealedV9Specs = require('../fixtures/sealed-v9-specs.json');

// Flatten all messages with version labels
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
        const specBlob = msg.appSpecifications || msg.zelAppSpecifications;
        expect(event.spec.version).to.equal(specBlob.version);
        expect(event.spec.name).to.equal(specBlob.name);
      }
    });

    it('refuses a spec with no canonical form to sign over, and carries a sealed v8 spec', () => {
      const sealedV9 = Object.values(sealedV9Specs)[0];
      const envelope = {
        type: 'fluxappregister', version: 1, appSpecifications: sealedV9,
        hash: 'a'.repeat(64), timestamp: 1700000000000, signature: 'sig',
      };
      expect(() => ConfirmedAppEventLegacy.deserialize(envelope, { chain: Chain.MAIN })).to.throw(/no canonical form/);

      const sealedV8 = messages.v8.find((m) => m.appSpecifications.enterprise);
      expect(ConfirmedAppEventLegacy.deserialize(sealedV8, { chain: Chain.MAIN }).verifyHash().valid).to.equal(true);
    });

    it('refuses to sign over a spec with no canonical form when built around one directly', () => {
      const event = new SignedAppEventLegacy({
        originalType: 'fluxappregister',
        spec: deserializeSpec(Object.values(sealedV9Specs)[0], { chain: Chain.MAIN }),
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
    const CHAIN_FACTS = ['txid', 'height', 'valueSat'];
    const onChain = messages.v8[0];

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
      for (const key of CHAIN_FACTS) expect(signed[key]).to.equal(undefined);
      expect(signed.toRegisteredSpec).to.equal(undefined);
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
      const event = ConfirmedAppEventLegacy.deserialize(v1Reg, { chain: Chain.MAIN });
      expect(event.type).to.equal('fluxappregister');
      expect(event.isRegistration).to.be.true;
      expect(event.isUpdate).to.be.false;
    });

    it('normalizes zelappupdate → fluxappupdate', () => {
      const v1Upd = messages.v1.find((m) => m.type === 'zelappupdate');
      expect(v1Upd).to.not.be.undefined;
      const event = ConfirmedAppEventLegacy.deserialize(v1Upd, { chain: Chain.MAIN });
      expect(event.type).to.equal('fluxappupdate');
      expect(event.isUpdate).to.be.true;
      expect(event.isRegistration).to.be.false;
    });

    it('passes through fluxapp* types unchanged', () => {
      const v4Msg = messages.v4[0];
      const event = ConfirmedAppEventLegacy.deserialize(v4Msg, { chain: Chain.MAIN });
      expect(event.type).to.equal('fluxappregister');
    });
  });

  describe('verifyHash', () => {
    for (const { ver, msg } of allMessages) {
      const specName = (msg.appSpecifications || msg.zelAppSpecifications).name;
      it(`${ver} — ${specName}`, () => {
        const event = ConfirmedAppEventLegacy.deserialize(msg, { chain: Chain.MAIN });
        const result = event.verifyHash();
        expect(result.valid).to.be.true;
      });
    }
  });

  describe('verifySignature (real crypto)', () => {
    for (const { ver, msg } of allMessages) {
      const specBlob = msg.appSpecifications || msg.zelAppSpecifications;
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
      const msg = messages.v8[0];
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

    const sealed = (fields, metaOverrides = {}) => new SealedSpecV8({ chain: Chain.MAIN, metadata: metadata(metaOverrides),
      encrypted: {
        algorithm: 'AES-256-GCM',
        ciphertext: Buffer.from(JSON.stringify(fields)).toString('base64'),
      },
    });

    // Ciphertext the app's owner did not produce. It opens nowhere.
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
      async encrypt() { throw new Error('not used'); }

      async decrypt(encrypted) {
        const blob = Buffer.from(encrypted.ciphertext, 'base64').toString('utf8');
        if (!blob.startsWith('{')) throw new Error('unable to authenticate data');
        return Buffer.from(blob);
      }
    }

    class KeylessNode extends CryptoProvider {
      async encrypt() { throw new Error('not used'); }

      async decrypt() { throw new Error('decryptRSAMessage RPC rejected: no key for this app'); }
    }

    const updateOf = (spec) => new SignedAppEventLegacy({
      originalType: 'fluxappupdate',
      spec,
      version: 1,
      hash: 'hash',
      timestamp: 1700000000000,
      signature: 'sig',
    });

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
      changed.compose[0].repotag = 'evil:latest';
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
      const cleartext = ConfirmedAppEventLegacy.deserialize(messages.v8[1], { chain: Chain.MAIN }).spec; // enterprise: false
      expect(cleartext.isEncrypted).to.be.false;
      expect(await updateOf(junk()).assessRenewal({ spec: cleartext }))
        .to.equal(RenewalVerdict.CHANGED);
      expect(await updateOf(cleartext).assessRenewal({ spec: sealed(payload()) }))
        .to.equal(RenewalVerdict.CHANGED);
    });
  });

  describe('immutability', () => {
    it('is frozen', () => {
      const event = ConfirmedAppEventLegacy.deserialize(messages.v4[0], { chain: Chain.MAIN });
      expect(() => { event.extra = 'nope'; }).to.throw();
    });
  });
});
