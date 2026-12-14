import { assert, expect } from 'chai';
import { createRequire } from 'module';
import {
  Chain, CODES, CryptoProvider, FluxAppSpecBase, FluxAppSpecV9, OpenedSpec, OpenedSpecDraft, SpecDraft,
  SPEC_VIEW_INFO, TransportCryptoProvider, buildSpecViewAad,
} from '@runonflux/flux-spec';
import { FluxAppSpecV8, SealedSpecV8, deserializeSpec } from '../../src/index.js';

const require = createRequire(import.meta.url);
const messages = require('../../../spec/test/fixtures/production-messages.json');

const HEIGHT = 1_700_000;

/** @param {Record<string, unknown>} [overrides] */
const v8Document = (overrides = {}) => ({
  version: 8,
  name: 'upgrademe',
  description: 'a legacy app',
  owner: '19z6SjrVrWqBTLiCXWLRjcu9ydnzWNz3UD',
  compose: [{
    name: 'web',
    description: 'web',
    repotag: 'nginx:latest',
    ports: [31_443],
    domains: [''],
    environmentParameters: [],
    commands: [],
    containerPorts: [443],
    containerData: '/tmp',
    cpu: 0.1,
    ram: 100,
    hdd: 1,
    repoauth: '',
  }],
  instances: 3,
  contacts: ['ops@example.com'],
  geolocation: [],
  expire: 88_000,
  nodes: [],
  staticip: false,
  enterprise: '',
  ...overrides,
});

/**
 * @param {Record<string, unknown>} component
 * @param {Record<string, unknown>} [overrides]
 */
const withComponent = (component, overrides = {}) => v8Document({
  compose: [{ ...v8Document().compose[0], ...component }],
  ...overrides,
});

/** @param {Record<string, unknown>} [overrides] */
const publicV8 = (overrides) => FluxAppSpecV8.fromSubmission(v8Document(overrides), { chain: Chain.MAIN });

/**
 * A private v8 app as its owner holds it; the private door takes no `enterprise`.
 * @param {Record<string, unknown>} [overrides]
 */
function privateV8(overrides) {
  const { enterprise, ...document } = v8Document(overrides);
  return FluxAppSpecV8.fromPrivateSubmission(document, { chain: Chain.MAIN });
}

const v9Document = () => ({
  version: 9,
  name: 'upgrademe',
  description: 'a current app',
  owner: '19z6SjrVrWqBTLiCXWLRjcu9ydnzWNz3UD',
  instances: 3,
  ttl: 2592000,
  contacts: { email: ['ops@example.com'] },
  components: {
    web: {
      name: 'web', description: 'Web', image: 'nginx:latest', cpu: 0.5, memory: 300, rootFsGb: 2,
    },
  },
});

/** Encrypts nothing: enough to seal and open a spec. */
class PassThroughProvider extends CryptoProvider {
  /**
   * @override
   * @param {Uint8Array<ArrayBuffer>} plaintext
   */
  async encrypt(plaintext) {
    return {
      algorithm: 'AES-256-GCM', ciphertext: Buffer.from(plaintext).toString('base64'), nonce: 'n', tag: 't',
    };
  }

  /**
   * @override
   * @param {import('@runonflux/flux-spec').EncryptedPayload} encrypted
   */
  async decrypt(encrypted) {
    return Buffer.from(encrypted.ciphertext, 'base64');
  }
}

/** @typedef {Parameters<TransportCryptoProvider['seal']>[0]} TransportSealArgs */

/**
 * A transport provider that records what it was asked to seal, and answers
 * with a numbered stand-in for the envelope, which these tests only compare.
 */
class RecordingProvider extends TransportCryptoProvider {
  /** @type {TransportSealArgs[]} */
  sealed = [];

  /**
   * @override
   * @param {TransportSealArgs} args
   */
  async seal(args) {
    this.sealed.push(args);
    return /** @type {import('@runonflux/flux-spec').TransportEnvelope} */ (/** @type {object} */ ({ envelope: this.sealed.length }));
  }
}

const recordingProvider = () => new RecordingProvider();

/**
 * A stand-in for the owner's viewer key: sealForView hands it to the provider
 * untouched, and the recording provider reads nothing of it.
 * @param {object} fields
 */
const viewerKey = (fields) => /** @type {import('@runonflux/flux-spec').OwnerAuthorizedViewerKey} */ (fields);

/**
 * @param {Promise<unknown>} promise
 * @returns {Promise<unknown>}
 */
async function rejection(promise) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return null;
}

/**
 * The message of the error a promise rejected with.
 * @param {Promise<unknown>} promise
 */
async function rejectionMessage(promise) {
  const error = await rejection(promise);
  return error instanceof Error ? error.message : undefined;
}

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

/**
 * Public members, as openedSpecIsComplete.test.js reads them.
 * @param {Function} Class
 * @returns {Set<string>}
 */
function publicMembers(Class) {
  /** @type {Set<string>} */
  const found = new Set();
  let proto = Class.prototype;
  while (proto && proto !== Object.prototype) {
    for (const key of Object.getOwnPropertyNames(proto)) {
      if (key !== 'constructor' && !key.startsWith('_')) found.add(key);
    }
    proto = Object.getPrototypeOf(proto);
  }
  return found;
}

describe('upgradeDraft: a legacy spec as a draft of the current version', () => {
  describe('from a spec published in the clear', () => {
    it('is an open SpecDraft holding the canonical form when complete', async () => {
      const draft = await publicV8().upgradeDraft({ confirmationHeight: HEIGHT });

      assert.instanceOf(draft, SpecDraft);
      expect(draft.isEncrypted).to.equal(false);
      expect(draft.complete).to.equal(true);
      expect(draft.errors).to.deep.equal([]);
      expect(draft.version).to.equal(9);
      expect(draft.name).to.equal('upgrademe');
      expect(draft.document).to.deep.equal(FluxAppSpecV9.fromCanonical(draft.document, { chain: Chain.MAIN }).toCanonical());
      expect(at(draft.document, 'components', 'web', 'image')).to.equal('nginx:latest');
      expect(draft.toJSON()).to.equal(draft.document);
      expect(Object.isFrozen(at(draft.document, 'components', 'web'))).to.equal(true);
      expect(draft.warnings.join(' ')).to.include('TCP only');
    });

    it('is complete for an app of one or two components with all the disk v8 allows', async () => {
      const [web] = v8Document().compose;
      const hdds = [[820], [800, 20]];
      const drafts = await Promise.all(hdds.map((sizes) => publicV8({
        compose: sizes.map((hdd, index) => ({ ...web, name: `web${index}`, ports: [31000 + index], hdd })),
      }).upgradeDraft({ confirmationHeight: HEIGHT })));

      drafts.forEach((draft) => {
        assert.instanceOf(draft, SpecDraft);
        expect(draft.errors).to.deep.equal([]);
        expect(draft.complete).to.equal(true);
      });
    });

    it('holds the document as the upgrade wrote it, with what is missing, when incomplete', async () => {
      const draft = await publicV8({ contacts: [] }).upgradeDraft({ confirmationHeight: HEIGHT });
      assert.instanceOf(draft, SpecDraft);

      expect(draft.complete).to.equal(false);
      expect(draft.errors.map((e) => ['field' in e ? e.field : undefined, e.code])).to.deep.equal([['contacts', CODES.MISSING_FIELD]]);
      expect(draft.document).to.not.have.property('contacts');
      expect(draft.document).to.not.have.property('network');
    });

    it('names a region it cannot carry as a gap, not a widened pin', async () => {
      const draft = await publicV8({ geolocation: ['acEU_DE_Geneva'] }).upgradeDraft({ confirmationHeight: HEIGHT });
      assert.instanceOf(draft, SpecDraft);

      expect(draft.complete, 'a dropped pin must not read as a finished draft').to.equal(false);
      const gap = draft.errors.find((e) => e.code === CODES.REGION_UNRESOLVED);
      expect(gap?.value).to.equal('Geneva');
      expect(gap?.path).to.deep.equal(['placement', 'geoAllow']);
      const geoAllow = at(draft.document, 'placement', 'geoAllow') ?? [];
      expect(Array.isArray(geoAllow) && geoAllow.every((g) => at(g, 'region'))).to.equal(true);
    });

    it('carries a region it can resolve, completely', async () => {
      const draft = await publicV8({ geolocation: ['acEU_FI'] }).upgradeDraft({ confirmationHeight: HEIGHT });
      assert.instanceOf(draft, SpecDraft);

      expect(draft.complete).to.equal(true);
      expect(at(draft.document, 'placement', 'geoAllow')).to.deep.equal([{ continent: 'EU', country: 'FI' }]);
    });

    it('reports what the current version\'s door refuses as errors on the draft', async () => {
      // A registry login published in the clear: the document passes the
      // schema, and the public door refuses it, since v9 carries one only
      // sealed. The gap is the owner's to resolve, like any other.
      const spec = FluxAppSpecV8.deserialize(withComponent({ repoauth: 'registryuser:hunter2' }), { chain: Chain.MAIN });
      const draft = await spec.upgradeDraft({ confirmationHeight: HEIGHT });

      assert.instanceOf(draft, SpecDraft);
      expect(draft.complete).to.equal(false);
      expect(draft.errors.map((e) => e.code)).to.include(CODES.ENCRYPTION_REQUIRED);
      expect(at(draft.document, 'components', 'web', 'imageAuth')).to.equal('registryuser:hunter2');
    });

    it('turns private when Flux Storage values are inlined into it', async () => {
      const spec = FluxAppSpecV8.fromSubmission(
        withComponent({ environmentParameters: ['F_S_ENV=https://storage.runonflux.io/v1/env/abc'] }),
        { chain: Chain.MAIN },
      );
      /** @type {string[]} */
      const asked = [];
      const draft = await spec.upgradeDraft({
        confirmationHeight: HEIGHT,
        resolveStorageRef: async (link) => { asked.push(link); return ['SECRET=hunter2']; },
      });

      assert.instanceOf(draft, OpenedSpecDraft);
      expect(draft.complete).to.equal(true);
      expect(asked).to.deep.equal(['https://storage.runonflux.io/v1/env/abc']);
      const provider = recordingProvider();
      await draft.sealForView({ provider, recipient: viewerKey({}), timestamp: 1 });
      const [args] = provider.sealed;
      assert.exists(args, 'the provider was asked to seal');
      const { spec: document } = JSON.parse(new TextDecoder().decode(args.plaintext));
      expect(document.components.web.env).to.deep.equal({ SECRET: 'hunter2' });
    });

    it('refuses a Flux Storage reference it is given no means to fetch', async () => {
      const spec = FluxAppSpecV8.fromSubmission(
        withComponent({ environmentParameters: ['F_S_ENV=https://storage.runonflux.io/v1/env/abc'] }),
        { chain: Chain.MAIN },
      );
      expect(await rejectionMessage(spec.upgradeDraft({ confirmationHeight: HEIGHT })))
        .to.match(/needs resolveStorageRef/);
    });

    it('is reached from every legacy version', async () => {
      /** @type {Record<string, import('../../src/event/types.js').StoredLegacyMessage[]|undefined>} */
      const messagesByVersion = messages;
      for (const version of ['v1', 'v2', 'v3', 'v4', 'v5', 'v6', 'v7', 'v8']) {
        const message = (messagesByVersion[version] ?? []).find((m) => {
          const document = m.appSpecifications || m.zelAppSpecifications;
          assert.exists(document, `a ${version} message carries its spec`);
          return !document.enterprise;
        });
        assert.exists(message, `a cleartext ${version} fixture`);
        const document = message.appSpecifications || message.zelAppSpecifications;
        assert.exists(document, `a ${version} message carries its spec`);
        const spec = deserializeSpec(document, {
          chain: Chain.MAIN, height: message.height,
        });
        assert.instanceOf(spec, FluxAppSpecBase, `a cleartext ${version} spec`);
        // A refusal by the conversion is an answer; a missing upgrade is not.
        /** @type {unknown} */
        let answer;
        try {
          answer = await spec.upgradeDraft({ confirmationHeight: message.height });
        } catch (error) {
          answer = error;
        }
        expect(String(at(answer, 'message') ?? ''), version).to.not.match(/current version/);
        if (!(answer instanceof Error)) expect(at(answer, 'version'), version).to.equal(9);
      }
    });
  });

  describe('from a private spec', () => {
    it('is an OpenedSpecDraft, with no wire form', async () => {
      const draft = await privateV8().upgradeDraft({ confirmationHeight: HEIGHT });

      assert.instanceOf(draft, OpenedSpecDraft);
      expect(draft.isEncrypted).to.equal(true);
      expect(draft.complete).to.equal(true);
      expect(draft.name).to.equal('upgrademe');
      expect(draft.owner).to.equal('19z6SjrVrWqBTLiCXWLRjcu9ydnzWNz3UD');
      expect(draft.version).to.equal(9);
      expect(Reflect.get(draft, 'document')).to.equal(undefined);
      expect(Reflect.get(draft, 'warnings')).to.equal(undefined);
      expect(Reflect.get(draft, 'errors')).to.equal(undefined);
      expect(() => draft.toJSON()).to.throw(TypeError, /no wire form/);
      expect(() => JSON.stringify({ draft })).to.throw(TypeError, /no wire form/);
    });

    it('has the view seal as its one route out', () => {
      // A member added to the private draft is a route a private value could
      // leave by; it fails here until it is judged.
      expect([...publicMembers(OpenedSpecDraft)].sort()).to.deep.equal([
        'complete', 'isEncrypted', 'name', 'owner', 'sealForView', 'toJSON', 'version',
      ]);
    });

    it('seals the document, its warnings and its errors to the owner\'s viewer key', async () => {
      const draft = await privateV8({ contacts: [] }).upgradeDraft({ confirmationHeight: HEIGHT });
      const provider = recordingProvider();
      const recipient = viewerKey({ viewer: 'key' });

      const envelope = await draft.sealForView({ provider, recipient, timestamp: 1_700_000_000_000 });

      expect(envelope).to.deep.equal({ envelope: 1 });
      const [args] = provider.sealed;
      assert.exists(args, 'the provider was asked to seal');
      expect(args.recipient).to.equal(recipient);
      expect(args.info).to.equal(SPEC_VIEW_INFO);
      expect(args.aad).to.deep.equal(buildSpecViewAad({ appName: 'upgrademe', timestamp: 1_700_000_000_000 }));
      const opened = JSON.parse(new TextDecoder().decode(args.plaintext));
      expect(opened.spec.components.web.image).to.equal('nginx:latest');
      expect(opened.spec).to.not.have.property('contacts');
      expect(opened.errors.map((/** @type {{field: string}} */ e) => e.field)).to.deep.equal(['contacts']);
      expect(opened.warnings.join(' ')).to.include('TCP only');
      expect(draft.complete).to.equal(false);
    });

    it('is judged by the private rules, so a registry login is no gap', async () => {
      const draft = await privateV8({
        compose: [{ ...v8Document().compose[0], repoauth: 'registryuser:hunter2' }],
      }).upgradeDraft({ confirmationHeight: HEIGHT });
      const provider = recordingProvider();
      await draft.sealForView({ provider, recipient: viewerKey({}), timestamp: 1 });
      const [args] = provider.sealed;
      assert.exists(args, 'the provider was asked to seal');
      const opened = JSON.parse(new TextDecoder().decode(args.plaintext));

      expect(opened.errors).to.deep.equal([]);
      expect(draft.complete).to.equal(true);
      expect(opened.spec.components.web.imageAuth).to.equal('registryuser:hunter2');
    });

    it('comes from a sealed spec only once it is opened', async () => {
      const sealed = await SealedSpecV8.fromSpec(publicV8(), new PassThroughProvider());
      expect(Reflect.get(sealed, 'upgradeDraft')).to.equal(undefined);

      const draft = await (await sealed.decrypt(new PassThroughProvider())).upgradeDraft({ confirmationHeight: HEIGHT });
      assert.instanceOf(draft, OpenedSpecDraft);
      expect(draft.complete).to.equal(true);
    });
  });

  describe('from the current version', () => {
    it('refuses: there is nothing to upgrade it to', async () => {
      for (const spec of [FluxAppSpecV9.fromSubmission(v9Document(), { chain: Chain.MAIN }), FluxAppSpecV9.fromPrivateSubmission(v9Document(), { chain: Chain.MAIN })]) {
        expect(await rejectionMessage(spec.upgradeDraft()), spec.constructor.name)
          .to.equal('upgradeDraft: a version 9 spec is the current version; there is nothing to upgrade it to');
      }
    });
  });
});

describe('OpenedSpec.sealForView', () => {
  it('seals the canonical form to the owner\'s viewer key', async () => {
    const spec = FluxAppSpecV9.fromPrivateSubmission(v9Document(), { chain: Chain.MAIN });
    const provider = recordingProvider();
    const recipient = viewerKey({ viewer: 'key' });

    await spec.sealForView({ provider, recipient, timestamp: 42 });

    const [args] = provider.sealed;
    assert.exists(args, 'the provider was asked to seal');
    expect(args.recipient).to.equal(recipient);
    expect(args.info).to.equal(SPEC_VIEW_INFO);
    expect(args.aad).to.deep.equal(buildSpecViewAad({ appName: 'upgrademe', timestamp: 42 }));
    expect(JSON.parse(new TextDecoder().decode(args.plaintext))).to.deep.equal(spec.toCanonical());
  });
});
