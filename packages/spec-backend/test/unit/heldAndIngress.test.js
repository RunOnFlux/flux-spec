import { expect } from 'chai';
import { InMemoryStorageProvider } from '../../src/testing/InMemoryStorageProvider.js';
import { IngressAttestations } from '../../src/domain/IngressAttestations.js';
import { HeldMessages } from '../../src/domain/HeldMessages.js';
import { heldAndIngressBehaviour } from '../helpers/heldAndIngressBehaviour.js';
import * as backend from '../../src/index.js';

// The ingress attestation and held message stores on the in-memory provider;
// the same on MongoDB is test/mongo's.

describe('ingress attestation and held message stores', () => {
  it('are exported from the package, and declare their indexes', async () => {
    expect(backend.IngressAttestations).to.equal(IngressAttestations);
    expect(backend.HeldMessages).to.equal(HeldMessages);
    const provider = new InMemoryStorageProvider();
    await new IngressAttestations(provider).ensureIndexes();
    await new HeldMessages(provider).ensureIndexes();
    expect(provider.indexes.get('ingressAttestations')).to.deep.equal([
      { fields: ['hash', 'node'], unique: true }, { fields: ['hash'] }, { fields: ['bucket', 'expireAt'] },
      { fields: ['expireAt'], expireAfterSeconds: 0 },
    ]);
    expect(provider.indexes.get('heldMessages')).to.deep.equal([
      { fields: ['key'], unique: true }, { fields: ['heldAt'] }, { fields: ['admission.clientTag'] }, { fields: ['admission.originKey'] },
      { fields: ['expireAt'], expireAfterSeconds: 0 },
    ]);
  });

  it('take a StorageProvider', () => {
    expect(() => new IngressAttestations(/** @type {any} */ ({}))).to.throw(/StorageProvider/);
    expect(() => new HeldMessages(/** @type {any} */ ({}))).to.throw(/StorageProvider/);
  });

  heldAndIngressBehaviour(async () => new InMemoryStorageProvider());
});
