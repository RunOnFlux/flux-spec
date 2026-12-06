import { expect } from 'chai';
import { Chain } from '@runonflux/flux-spec';
import { InsecureTestCryptoProvider, InsecureLegacyTestCryptoProvider } from '@runonflux/flux-spec-crypto/testing';
import { SealedSpecV8 } from '../../src/domain/SealedSpecV8.js';
import { FluxAppSpecV8 } from '../../src/index.js';

// The `/testing` subpath holds helpers for testing against this library. Nothing
// in it is reachable from the main entry, and its surface is pinned.
describe('the /testing entry point', () => {
  it('is not reachable from the main entry', async () => {
    const main = await import('../../src/index.js');
    const testing = await import('../../src/testing/index.js');
    const leaked = Object.keys(testing).filter((name) => name in main);
    expect(leaked, 'a testing helper must not be a main-entry export').to.deep.equal([]);
  });

  it('exports exactly what it means to, and nothing more', async () => {
    // The list is pinned rather than counted, so widening this published surface
    // has to be a deliberate edit.
    const testing = await import('../../src/testing/index.js');
    expect(Object.keys(testing).sort()).to.deep.equal([
      'InMemoryStorageProvider', 'LEGACY_RULE_DIVERGENCES', 'LEGACY_RULE_ROWS', 'TestNodeKey', 'specTransitions',
    ]);
  });

  // v8 and v9 store a sealed spec differently, and a single test provider cannot
  // serve both. v9 keeps the whole `encrypted` object; v8's wire form is ONE
  // opaque `enterprise` string, so a nonce and tag returned alongside are simply
  // dropped at storage and the spec comes back undecryptable. Production already
  // has two providers for this reason — the legacy one packs the nonce and tag
  // inside the blob.
  it('seals a v8 spec so it survives the wire form v8 actually has', async () => {
    const spec = FluxAppSpecV8.fromPrivateSubmission({
      version: 8,
      name: 'legacyapp',
      description: 'a legacy enterprise app',
      owner: '19z6SjrVrWqBTLiCXWLRjcu9ydnzWNz3UD',
      compose: [{
        name: 'web', description: 'w', repotag: 'nginx:latest', ports: [31443],
        domains: [''], environmentParameters: [], commands: [], containerPorts: [443],
        containerData: '/tmp', cpu: 0.1, ram: 100, hdd: 1, repoauth: '',
      }],
      instances: 3, contacts: [], geolocation: [], expire: 88000, nodes: [], staticip: false,
    }, { chain: Chain.MAIN });

    /** @param {typeof InsecureLegacyTestCryptoProvider | typeof InsecureTestCryptoProvider} Provider */
    const roundTrip = async (Provider) => {
      const stored = (await spec.seal(new Provider())).serialize();
      return SealedSpecV8.deserialize(stored, { chain: Chain.MAIN }).decrypt(new Provider());
    };

    const decrypted = await roundTrip(InsecureLegacyTestCryptoProvider);
    expect(decrypted.getComponent('web')?.name).to.equal('web');

    // And the v9-style provider does NOT survive it — which is the whole reason
    // the legacy one exists, so it is asserted rather than described.
    let error;
    try {
      await roundTrip(InsecureTestCryptoProvider);
    } catch (err) {
      error = err;
    }
    expect(error, 'separate nonce/tag fields have nowhere to live in a v8 wire form')
      .to.be.an('error');
  });
});
