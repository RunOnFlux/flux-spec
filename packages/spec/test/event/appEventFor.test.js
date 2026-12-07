import { assert, expect } from 'chai';
// The package entry, with flux-spec-backend not loaded: what a browser has.
import {
  AppEvent, FluxAppSpecV9, appEventFor,
} from '../../src/index.js';
import { Chain } from '../../src/Chain.js';

const TIMESTAMP = 1_760_000_000_000;

const v9Document = (extra = {}) => ({
  version: 9,
  name: 'messageapp',
  description: 'a message built in a browser',
  owner: '196GJWyLxzAw3MirTT7Bqs2iGpUQio29GH',
  instances: 3,
  ttl: 2592000,
  contacts: { email: ['admin@example.com'] },
  components: {
    web: {
      name: 'web', description: 'Web', image: 'nginx:latest', cpu: 0.5, memory: 300, rootFsGb: 2, ...extra,
    },
  },
});

/**
 * The Error `promise` rejects with, or null when it resolves.
 * @param {Promise<unknown>} promise
 */
async function rejection(promise) {
  try {
    await promise;
  } catch (error) {
    assert.instanceOf(error, Error);
    return error;
  }
  return null;
}

describe('appEventFor in @runonflux/flux-spec alone', () => {
  it('builds a v9 message from the spec', async () => {
    const spec = FluxAppSpecV9.fromSubmission(v9Document(), { chain: Chain.MAIN });

    const message = await appEventFor({
      type: 'fluxappregister', spec, timestamp: TIMESTAMP, extend: true,
    });

    assert.instanceOf(message, AppEvent);
    expect(message.signaturePayload)
      .to.equal(`fluxappevent-fluxappregister:2|${spec.contentHash()}|${TIMESTAMP}|1`);
    expect(message.verifyRequest()).to.deep.equal({
      type: 'fluxappregister',
      version: 2,
      appSpecification: spec.serialize(),
      contentHash: spec.contentHash(),
      timestamp: TIMESTAMP,
      extend: true,
    });
    expect(message.submission('c2ln')).to.deep.equal({ ...message.verifyRequest(), signature: 'c2ln' });
  });

  it('refuses a document that is not a spec flux-spec built', async () => {
    const error = await rejection(appEventFor({
      // @ts-expect-error a caller in plain JavaScript can pass a document that is not a spec
      type: 'fluxappregister', spec: { version: 8, isEncrypted: false, sealed: false }, timestamp: TIMESTAMP,
    }));
    expect(error?.message).to.equal('appEventFor: spec is a spec flux-spec built, cleartext or the OpenedSpec of a private one');
  });

  it('carries a private spec only sealed', async () => {
    const spec = FluxAppSpecV9.fromPrivateSubmission(v9Document({ imageAuth: 'registryuser:hunter2' }), { chain: Chain.MAIN });
    expect((await rejection(appEventFor({
      type: 'fluxappregister', spec, timestamp: TIMESTAMP, extend: true,
    })))?.message).to.match(/a private spec is carried sealed/);
  });

  it('seals only a private spec', async () => {
    const spec = FluxAppSpecV9.fromSubmission(v9Document(), { chain: Chain.MAIN });
    expect((await rejection(appEventFor({
      // @ts-expect-error a caller in plain JavaScript can pass anything
      type: 'fluxappregister', spec, timestamp: TIMESTAMP, extend: true, seal: { provider: {}, recipient: {} },
    })))?.message).to.equal('appEventFor: only a private spec is sealed');
  });
});
