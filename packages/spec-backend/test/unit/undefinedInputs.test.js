import { expect } from 'chai';
import { Chain } from '@runonflux/flux-spec';
import {
  AppDecisions, AppMessages, AppRegistry, ContentManifests, HostedInstances, InstanceResourceStore,
} from '../../src/index.js';
import { resourceRules } from '../../src/legacy/resourceValidation.js';
import {
  countEntry, lengthEntry, listEntryTypeEntry, rangeEntry, reservedNameEntry,
} from '../../src/validation/documentValidator.js';
import { InMemoryStorageProvider } from '../../src/testing/index.js';

// An optional field of an input object reads the same left out or passed as
// undefined. Each case passes undefined for every optional field it names and
// expects the answer given with the field left out; the type check of this
// file holds the declarations to it.

describe('an optional input field passed as undefined reads as left out', () => {
  it('a store without an unreadable-record callback', () => {
    const provider = new InMemoryStorageProvider();
    for (const Store of [AppDecisions, AppMessages, ContentManifests, InstanceResourceStore]) {
      expect(() => new Store(provider, { onUnreadable: undefined }), Store.name).to.not.throw();
    }
  });

  it('a registry query without a filter field or a node identity', async () => {
    const registry = new AppRegistry(new InMemoryStorageProvider(), { chain: Chain.MAIN, onUnreadable: undefined });
    expect(await registry.find({ hash: undefined, owner: undefined, name: undefined })).to.deep.equal(await registry.find({}));
    expect(await registry.pinnedTo({ ip: undefined, outpoint: undefined, operator: undefined })).to.deep.equal(await registry.pinnedTo({}));
  });

  it('a hosted-instance query without includeOwed', async () => {
    const hosted = new HostedInstances(new InMemoryStorageProvider(), { chain: Chain.MAIN });
    expect(await hosted.all({ includeOwed: undefined })).to.deep.equal(await hosted.all({}));
    expect(await hosted.names({ includeOwed: undefined })).to.deep.equal(await hosted.names({}));
  });

  it('a message query without its optional bounds', async () => {
    const messages = new AppMessages(new InMemoryStorageProvider());
    expect(await messages.pool({ receivedAfter: undefined })).to.deep.equal(await messages.pool({}));
    expect(await messages.confirmedOfSpecVersion(8, { before: undefined })).to.deep.equal(await messages.confirmedOfSpecVersion(8, {}));
    expect(await messages.confirmedOfSpecVersion(8, { before: { height: 10, txIndex: undefined } }))
      .to.deep.equal(await messages.confirmedOfSpecVersion(8, { before: { height: 10 } }));
    expect(await messages.awaitingContents({ height: 10, force: undefined })).to.deep.equal(await messages.awaitingContents({ height: 10 }));
  });

  it('a resource rule without quantized', () => {
    expect(resourceRules('cpu', { quantized: undefined })).to.deep.equal(resourceRules('cpu', {}));
  });

  it('a document entry check without its optional bounds', () => {
    expect(lengthEntry(['a'], 'xyz', {
      min: undefined, max: undefined, echo: undefined, meta: undefined,
    })).to.deep.equal(lengthEntry(['a'], 'xyz', {}));
    expect(countEntry(['a'], [1], { min: undefined, max: undefined, meta: undefined })).to.deep.equal(countEntry(['a'], [1], {}));
    expect(rangeEntry(['a'], 5, { min: undefined, max: undefined, meta: undefined })).to.deep.equal(rangeEntry(['a'], 5, {}));
    expect(reservedNameEntry(['a'], 'x', { prefixes: undefined, names: undefined })).to.deep.equal(reservedNameEntry(['a'], 'x', {}));
    const isString = (/** @type {unknown} */ v) => typeof v === 'string';
    expect(listEntryTypeEntry(['a'], [1], 'a string', isString, { echo: undefined }))
      .to.deep.equal(listEntryTypeEntry(['a'], [1], 'a string', isString, {}));
  });
});
