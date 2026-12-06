import { assert, expect } from 'chai';
import { createRequire } from 'module';
import { Chain, FluxAppSpecV9, OpenedSpec } from '@runonflux/flux-spec';
import { versionClassFor } from '../../src/index.js';

const require = createRequire(import.meta.url);
const productionMessages = require('../../../spec/test/fixtures/production-messages.json');

/** @type {Record<string, Array<{appSpecifications?: import('@runonflux/flux-spec').SpecBlob}>|undefined>} */
const messagesByVersion = productionMessages;

/**
 * A production spec of `version`, read through its version class.
 * @param {number} version
 */
function production(version) {
  const doc = messagesByVersion[`v${version}`]?.map((message) => message.appSpecifications)
    .find((candidate) => candidate !== undefined && !candidate.enterprise);
  assert.exists(doc, `the corpus holds a cleartext v${version} spec`);
  const VersionClass = versionClassFor(version);
  assert.exists(VersionClass, `a class reads v${version}`);
  return VersionClass.deserialize(structuredClone(doc), { chain: Chain.MAIN });
}

/**
 * @param {{mesh?: boolean, telemetry?: boolean}} [opts]
 */
const v9Document = ({ mesh, telemetry } = {}) => ({
  version: 9,
  name: 'meshapp',
  description: 'a v9 app',
  owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
  instances: 3,
  ttl: 2592000,
  contacts: { email: ['test@example.com'] },
  ...(mesh === undefined ? {} : { network: { mode: 'isolated', mesh } }),
  ...(telemetry ? { telemetry: { provider: 'datadog', apiKey: 'dd-test-key' } } : {}),
  components: {
    web: {
      name: 'web', description: 'Web', image: 'nginx:latest', cpu: 0.5, memory: 300, rootFsGb: 2,
    },
  },
});

describe('every readable spec answers what a deployment asks of it', () => {
  for (const version of [1, 2, 3, 4, 5, 6, 7, 8]) {
    it(`a v${version} spec sends no telemetry and joins no mesh`, () => {
      const spec = production(version);
      expect(spec.telemetry).to.equal(null);
      expect(spec.joinsMesh()).to.equal(false);
    });
  }

  it('a v9 spec answers its own mesh setting, false when it states none', () => {
    expect(FluxAppSpecV9.fromSubmission(v9Document({ mesh: true }), { chain: Chain.MAIN }).joinsMesh()).to.equal(true);
    expect(FluxAppSpecV9.fromSubmission(v9Document({ mesh: false }), { chain: Chain.MAIN }).joinsMesh()).to.equal(false);
    expect(FluxAppSpecV9.fromSubmission(v9Document(), { chain: Chain.MAIN }).joinsMesh()).to.equal(false);
  });

  it('a v9 spec answers null for its telemetry when it has no sink', () => {
    expect(FluxAppSpecV9.fromSubmission(v9Document(), { chain: Chain.MAIN }).telemetry).to.equal(null);
  });

  it('an opened private spec answers for the spec it holds, its telemetry sink included', () => {
    const opened = FluxAppSpecV9.fromPrivateSubmission(v9Document({ mesh: true, telemetry: true }), { chain: Chain.MAIN });
    assert.instanceOf(opened, OpenedSpec);
    expect(opened.joinsMesh()).to.equal(true);
    expect(opened.telemetry?.provider).to.equal('datadog');
  });
});
