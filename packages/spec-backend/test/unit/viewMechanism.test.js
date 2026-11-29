import { expect } from 'chai';
import { createRequire } from 'module';
import {
  Chain, CryptoProvider, FluxAppSpecV9, VIEW_MECHANISM as SPEC_VIEW_MECHANISM,
} from '@runonflux/flux-spec';
import { SealedSpecV9, VIEW_MECHANISM, deserializeSpec } from '../../src/index.js';

const require = createRequire(import.meta.url);
const messages = require('../../../spec/test/fixtures/production-messages.json');

/** Encrypts nothing: enough to seal and open a spec. */
class PassThroughProvider extends CryptoProvider {
  async encrypt(plaintext) {
    return {
      algorithm: 'AES-256-GCM', ciphertext: Buffer.from(plaintext).toString('base64'), nonce: 'n', tag: 't',
    };
  }

  async decrypt(encrypted) {
    return Buffer.from(encrypted.ciphertext, 'base64');
  }
}

const v9Spec = () => FluxAppSpecV9.fromSubmission({
  version: 9,
  name: 'privateapp',
  description: 'A private app',
  owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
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
    },
  },
});

const specOf = (message) => deserializeSpec(message.appSpecifications || message.zelAppSpecifications, {
  chain: Chain.MAIN, height: message.height,
});

describe('viewMechanism: the channel a version\'s private specs travel', () => {
  it('is one constant, which spec-backend re-exports', () => {
    expect(VIEW_MECHANISM).to.equal(SPEC_VIEW_MECHANISM);
  });

  it('is none for v1-v7, which cannot be private', () => {
    for (const version of ['v1', 'v2', 'v3', 'v4', 'v5', 'v6', 'v7']) {
      for (const message of messages[version] ?? []) {
        expect(specOf(message).viewMechanism, `${version} ${message.hash}`).to.equal(null);
      }
    }
    expect(Object.keys(messages)).to.include.members(['v1', 'v7']);
  });

  it('is the enterprise key for v8, cleartext or sealed', () => {
    const cleartext = specOf(messages.v8.find((m) => !m.appSpecifications.enterprise));
    const sealed = specOf(messages.v8.find((m) => m.appSpecifications.enterprise));
    expect(cleartext.sealed).to.equal(false);
    expect(sealed.sealed).to.equal(true);
    expect(cleartext.viewMechanism).to.equal(VIEW_MECHANISM.ENTERPRISE_KEY);
    expect(sealed.viewMechanism).to.equal(VIEW_MECHANISM.ENTERPRISE_KEY);
  });

  it('is the HPKE view for v9, cleartext, sealed or opened', async () => {
    const cleartext = v9Spec();
    const sealed = await SealedSpecV9.fromSpec(cleartext, new PassThroughProvider());
    const opened = await sealed.decrypt(new PassThroughProvider());
    for (const spec of [cleartext, sealed, opened]) {
      expect(spec.viewMechanism, spec.constructor.name).to.equal(VIEW_MECHANISM.HPKE_VIEW);
    }
  });
});
