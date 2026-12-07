import { assert, expect } from 'chai';
// The package entry, with flux-spec-backend not loaded: what a browser has.
import {
  Chain, FluxAppSpecV9, SealedSpecV9,
} from '../../src/index.js';
import { WebCryptoProvider } from '../helpers/webCryptoProvider.js';

const privateDocument = () => ({
  version: 9,
  name: 'sealedapp',
  description: 'a private app sealed without the backend',
  owner: '196GJWyLxzAw3MirTT7Bqs2iGpUQio29GH',
  instances: 3,
  ttl: 2592000,
  contacts: { email: ['admin@example.com'] },
  components: {
    web: {
      name: 'web', description: 'Web', image: 'nginx:latest', cpu: 0.5, memory: 300, rootFsGb: 2, imageAuth: 'registryuser:hunter2',
    },
  },
});

describe('a private v9 spec seals with only the spec package loaded', () => {
  /** @type {WebCryptoProvider} */
  let provider;
  before(async () => {
    const key = await globalThis.crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    provider = new WebCryptoProvider(key);
  });

  it('seals a new private spec as its version\'s sealed class, and opens back to the same spec', async () => {
    const opened = FluxAppSpecV9.fromPrivateSubmission(privateDocument(), { chain: Chain.MAIN });
    const sealed = await opened.seal(provider);
    assert.instanceOf(sealed, SealedSpecV9);
    expect(sealed.name).to.equal('sealedapp');
    expect(sealed.chain).to.equal(Chain.MAIN);
    expect(JSON.stringify(sealed.serialize())).to.not.include('hunter2');

    const reopened = await sealed.decrypt(provider);
    expect(reopened.toCanonical()).to.deep.equal(opened.toCanonical());
  });

  it('answers its term as its readable form does: no stated term is null', async () => {
    const opened = FluxAppSpecV9.fromPrivateSubmission(privateDocument(), { chain: Chain.MAIN });
    const sealed = await opened.seal(provider);
    expect(sealed.expire).to.equal(null);
    expect(sealed.expire).to.equal(opened.expire);
  });

  it('reseals an opened spec by the sealed spec it came from', async () => {
    const opened = FluxAppSpecV9.fromPrivateSubmission(privateDocument(), { chain: Chain.MAIN });
    const resealed = await (await (await opened.seal(provider)).decrypt(provider)).seal(provider);
    assert.instanceOf(resealed, SealedSpecV9);
    expect((await resealed.decrypt(provider)).toCanonical()).to.deep.equal(opened.toCanonical());
  });

  it('hands the provider plain Uint8Arrays, which a browser has', async () => {
    const opened = FluxAppSpecV9.fromPrivateSubmission(privateDocument(), { chain: Chain.MAIN });
    provider.handed.length = 0;
    await opened.seal(provider);
    expect(provider.handed).to.have.lengthOf(2);
    for (const bytes of provider.handed) expect(bytes.constructor).to.equal(Uint8Array);
  });
});
