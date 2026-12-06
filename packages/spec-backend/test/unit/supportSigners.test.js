import { assert, expect } from 'chai';
import { createRequire } from 'module';
import {
  APP_SUPPORT_SIGNERS, Chain, FluxAppSpecV9, appUpdateSigners,
} from '@runonflux/flux-spec';
import { InsecureLegacyTestCryptoProvider, InsecureTestCryptoProvider } from '@runonflux/flux-spec-crypto/testing';
import { versionClassFor } from '../../src/index.js';

const require = createRequire(import.meta.url);
const productionMessages = require('../../../spec/test/fixtures/production-messages.json');

/** @type {Record<string, Array<{appSpecifications?: import('@runonflux/flux-spec').SpecBlob}>|undefined>} */
const messagesByVersion = productionMessages;

/** A height every support list on mainnet has reached. */
const HEIGHT = 3_000_000;

/**
 * A cleartext production spec of `version`, renamed, read through its version class.
 * @param {number} version
 * @param {string} name
 */
function production(version, name) {
  const doc = messagesByVersion[`v${version}`]?.map((message) => message.appSpecifications)
    .find((candidate) => candidate !== undefined && !candidate.enterprise);
  assert.exists(doc, `the corpus holds a cleartext v${version} spec`);
  const VersionClass = versionClassFor(version);
  assert.exists(VersionClass, `a class reads v${version}`);
  return VersionClass.deserialize({ ...structuredClone(doc), name }, { chain: Chain.MAIN });
}

const v9Document = () => ({
  version: 9,
  name: 'plainapp',
  description: 'a v9 app',
  owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
  instances: 3,
  ttl: 2592000,
  contacts: { email: ['test@example.com'] },
  components: {
    web: {
      name: 'web', description: 'Web', image: 'nginx:latest', cpu: 0.5, memory: 300, rootFsGb: 2,
    },
  },
});

describe('who besides its owner may sign an update to an app', () => {
  const support = APP_SUPPORT_SIGNERS.at(Chain.MAIN, HEIGHT);

  for (const version of [1, 2, 3, 4, 5, 6, 7, 8]) {
    it(`a v${version} app: the support addresses, only when its name marks a marketplace deployment`, () => {
      const marketplace = production(version, 'wordpress1735018430692');
      const plain = production(version, 'myapp2019');
      expect(marketplace.supportMaySignUpdates()).to.equal(true);
      expect(appUpdateSigners(marketplace, HEIGHT)).to.deep.equal(support);
      expect(plain.supportMaySignUpdates()).to.equal(false);
      expect(appUpdateSigners(plain, HEIGHT)).to.deep.equal([]);
    });
  }

  it('a name marks a marketplace deployment by a run of digits above 2020-01-01 in milliseconds', () => {
    expect(production(8, 'app1577836800000').supportMaySignUpdates(), 'exactly 2020-01-01').to.equal(false);
    expect(production(8, 'app1577836800001').supportMaySignUpdates()).to.equal(true);
    expect(production(8, 'a1b1735018430692c').supportMaySignUpdates()).to.equal(true);
  });

  it('a v9 app, whatever its name: the support addresses', () => {
    const spec = FluxAppSpecV9.fromSubmission(v9Document(), { chain: Chain.MAIN });
    expect(spec.supportMaySignUpdates()).to.equal(true);
    expect(appUpdateSigners(spec, HEIGHT)).to.deep.equal(support);
  });

  it('a private v9 app answers the same sealed and opened, without its key being used', async () => {
    const opened = FluxAppSpecV9.fromPrivateSubmission(v9Document(), { chain: Chain.MAIN });
    const sealed = await opened.seal(new InsecureTestCryptoProvider());
    expect(opened.supportMaySignUpdates()).to.equal(true);
    expect(sealed.supportMaySignUpdates()).to.equal(true);
    expect(appUpdateSigners(sealed, HEIGHT)).to.deep.equal(support);
  });

  it('a private v8 app answers from the name its sealed form carries in the clear', async () => {
    const doc = production(8, 'wordpress1735018430692').toCanonical();
    const VersionClass = versionClassFor(8);
    assert.exists(VersionClass);
    const opened = VersionClass.fromPrivateSubmission({ ...doc, enterprise: '' }, { chain: Chain.MAIN });
    const sealed = await opened.seal(new InsecureLegacyTestCryptoProvider());
    expect(sealed.sealed).to.equal(true);
    expect(sealed.supportMaySignUpdates()).to.equal(true);
    expect(appUpdateSigners(sealed, HEIGHT)).to.deep.equal(support);
  });

  it('none before the first support list is in force', () => {
    const spec = FluxAppSpecV9.fromSubmission(v9Document(), { chain: Chain.MAIN });
    expect(appUpdateSigners(spec, 1_851_658)).to.deep.equal([]);
  });
});
