import { expect } from 'chai';
import { createRequire } from 'module';
import { isPastExpiry, Chain } from '@runonflux/flux-spec';
import { AppRegistry, REGISTRY_DERIVED_FIELDS, REGISTRY_LEGACY_FIELDS } from '../../src/domain/AppRegistry.js';
import { RegisteredSpec } from '../../src/domain/RegisteredSpec.js';
import { InMemoryStorageProvider } from '../../src/testing/index.js';
import { firstOf, present } from './helpers/spec-test-helpers.js';

const require = createRequire(import.meta.url);
const specs = require('../../../spec/test/fixtures/production-specs.json');
const sealedV9 = require('../fixtures/sealed-v9-specs.json');
const syntheticV9 = require('../../../spec/test/fixtures/synthetic-v9-specs.json');

const HEIGHT = 3_000_000;
const REGISTERED_AT = 1_750_000_000;

/**
 * A registered record of `spec` at HEIGHT, with `overrides` laid over it.
 * @param {{name: string, version: number} & Record<string, unknown>} spec
 * @param {Record<string, unknown>} [overrides]
 */
function record(spec, overrides = {}) {
  return RegisteredSpec.deserialize({
    ...spec,
    hash: `h-${spec.name}`,
    height: HEIGHT,
    registeredAt: spec.version >= 9 ? REGISTERED_AT : null,
    ...overrides,
  }, { chain: Chain.MAIN });
}

describe('AppRegistry', () => {
  /** @type {InMemoryStorageProvider} */
  let provider;
  /** @type {AppRegistry} */
  let registry;
  /** @type {Array<[unknown, string]>} */
  const unreadable = [];

  beforeEach(() => {
    provider = new InMemoryStorageProvider();
    unreadable.length = 0;
    registry = new AppRegistry(provider, { chain: Chain.MAIN, onUnreadable: (stored, error) => unreadable.push(['name' in stored ? stored.name : undefined, error.message]) });
  });

  it('refuses anything but a StorageProvider', () => {
    // @ts-expect-error a caller in plain JavaScript can pass any object
    expect(() => new AppRegistry({ find() {} }, { chain: Chain.MAIN })).to.throw(/StorageProvider/);
  });

  it('declares the indexes its queries are answered by', async () => {
    await registry.ensureIndexes();
    const declared = present(provider.indexes.get(AppRegistry.STORE)).map((i) => i.fields.join(','));
    expect(declared).to.include.members(['nameKey', 'identity', 'hash', 'owner', 'expiresAtHeight', 'expiresAtTime', 'pinTargets', 'name', 'repotag', 'height']);
  });

  describe('reading and writing', () => {
    it('finds a record by name in any letter case, and replaces it by name', async () => {
      const v8 = present(specs.v8.find((s) => !s.enterprise));
      await registry.put(record(v8));
      expect(present(await registry.byName(v8.name.toUpperCase())).hash).to.equal(`h-${v8.name}`);

      await registry.put(record(v8, { hash: 'h-newer' }));
      expect(await registry.all()).to.have.lengthOf(1);
      expect(present(await registry.byName(v8.name)).hash).to.equal('h-newer');
    });

    it('finds several by name, by identity, and by hash, owner and name together', async () => {
      const a = firstOf(specs.v7);
      const b = present(specs.v7[1]);
      await registry.put(record(a, { identity: 'id-a' }));
      await registry.put(record(b));
      expect(present(await registry.byNames([a.name.toUpperCase(), b.name, 'none'])).map((r) => r.name).sort()).to.deep.equal([a.name, b.name].sort());
      expect(await registry.byNames([])).to.deep.equal([]);
      expect(present(await registry.byIdentity('id-a')).name).to.equal(a.name);
      expect(present(await registry.find({ hash: `h-${b.name}` })).map((r) => r.name)).to.deep.equal([b.name]);
      expect(present(await registry.find({ owner: a.owner, name: a.name.toUpperCase() })).map((r) => r.name)).to.deep.equal([a.name]);
      expect(await registry.find({ owner: 'nobody', name: a.name }), 'every stated field must hold').to.deep.equal([]);
    });

    it('removes a record by name in any letter case', async () => {
      const v8 = present(specs.v8.find((s) => !s.enterprise));
      await registry.put(record(v8));
      await registry.remove(v8.name.toUpperCase());
      expect(await registry.byName(v8.name)).to.equal(null);
    });

    it('stores its derived fields beside the record and never hands them to it', async () => {
      const sealed = record(sealedV9.maximal);
      await registry.put(sealed);
      const [stored] = await provider.find(AppRegistry.STORE, {});
      for (const field of ['nameKey', 'expiresAtTime', 'pinTargets']) expect(stored, field).to.have.property(field);

      const read = present(await registry.byName(sealedV9.maximal.name));
      // The record served is the record registered: it carries no derived field.
      expect(read.serialize()).to.deep.equal(sealed.serialize());
      for (const field of REGISTRY_DERIVED_FIELDS) expect(read.serialize(), field).to.not.have.property(field);
    });

    it('takes a stored row\'s registration version off, a field a release before wrote', async () => {
      // A sealed record: its class refuses any field it does not own, so a
      // legacy field handed down would make the row unreadable.
      const sealed = record(sealedV9.minimal);
      await registry.put(sealed);
      const stored = firstOf(await provider.find(AppRegistry.STORE, {}));
      await provider.replace(AppRegistry.STORE, { nameKey: stored['nameKey'] }, { ...stored, registrationVersion: 8 });

      const read = present(await registry.byName(sealedV9.minimal.name));
      expect(read, 'readable').to.not.equal(null);
      for (const field of REGISTRY_LEGACY_FIELDS) expect(read.serialize(), field).to.not.have.property(field);
      expect(read.serialize()).to.deep.equal(sealed.serialize());
    });

    it('stores no pin targets for a record whose placement pins it to no node', async () => {
      await registry.put(record(sealedV9.minimal));
      const [stored] = await provider.find(AppRegistry.STORE, {});
      expect(stored).to.not.have.property('pinTargets');
      expect(present(await registry.byName(sealedV9.minimal.name)).name).to.equal(sealedV9.minimal.name);
    });

    it('names every stored record, the unreadable ones included', async () => {
      const a = firstOf(specs.v7);
      const b = present(specs.v7[1]);
      await registry.put(record(a));
      await registry.put(record(b));
      await provider.insert(AppRegistry.STORE, [{ name: 'Broken', nameKey: 'broken', version: 99 }]);
      expect(present(await registry.names()).sort()).to.deep.equal([a.name, b.name, 'Broken'].sort());
      expect(unreadable, 'a name is read without reading the record').to.deep.equal([]);
    });

    it('counts every stored record without reading one', async () => {
      await registry.put(record(firstOf(specs.v7)));
      await provider.insert(AppRegistry.STORE, [{ name: 'Broken', nameKey: 'broken', version: 99 }]);
      expect(await registry.count()).to.equal(2);
      expect(unreadable).to.deep.equal([]);
    });

    it('leaves out a record it cannot read, and says so', async () => {
      await provider.insert(AppRegistry.STORE, [{ name: 'broken', nameKey: 'broken', version: 99 }]);
      expect(await registry.byName('broken')).to.equal(null);
      expect(await registry.all()).to.deep.equal([]);
      expect(unreadable.map(([name]) => name)).to.deep.equal(['broken', 'broken']);
    });
  });

  // alive and pinnedTo answer by stored fields; each must give the answer the
  // record itself gives, for every kind of record.
  describe('queries agree with the records', () => {
    const all = [
      ...Object.values(specs).flat(),
      ...Object.values(sealedV9),
      ...Object.values(syntheticV9),
    ];

    it('alive: a record is listed exactly when its term is not over at the clock past the margin', async () => {
      const records = all.map((s) => record(s));
      for (const r of records) await registry.put(r); // eslint-disable-line no-await-in-loop
      const marginBlocks = 100;
      const marginSeconds = 3000;
      for (const offset of [-10, 0, 10]) {
        const ends = records.map((r) => r.expiresAt());
        const heights = ends.filter((e) => e.height !== undefined).map((e) => e.height);
        const times = ends.filter((e) => e.time !== undefined).map((e) => e.time);
        const clock = {
          height: Math.min(...heights) - marginBlocks + offset,
          time: Math.min(...times.filter((t) => t > 0)) - marginSeconds + offset,
          marginBlocks,
          marginSeconds,
        };
        // eslint-disable-next-line no-await-in-loop
        const listed = new Set(present(await registry.alive(clock)).map((r) => r.name));
        for (const r of records) {
          const end = r.expiresAt();
          // past the margin, and not at its very end: strictly before it
          const expected = end.height !== undefined
            ? !isPastExpiry(end, { currentHeight: clock.height + marginBlocks, tipBlockTime: 0 })
            : end.time > clock.time + marginSeconds;
          expect(listed.has(r.name), `${r.name} at offset ${offset}`).to.equal(expected);
        }
      }
    });

    it('alive: lists by name', async () => {
      for (const s of specs.v7) await registry.put(record(s)); // eslint-disable-line no-await-in-loop
      const names = present(await registry.alive({ height: 0, time: 0, marginBlocks: 0, marginSeconds: 0 })).map((r) => r.name.toLowerCase());
      expect(names).to.deep.equal([...names].sort());
    });

    it('pinnedTo: a record is listed exactly when its placement pins it to the node', async () => {
      const v8 = present(specs.v8.find((s) => !s.enterprise));
      const pinned = [
        record({ ...v8, name: 'pinnedbare', nodes: ['1.2.3.4'] }),
        record({ ...v8, name: 'pinnedport', nodes: ['5.6.7.8:16197'] }),
        record({ ...v8, name: 'unpinned', nodes: [] }),
        record(syntheticV9.minimal),
      ];
      for (const r of pinned) await registry.put(r); // eslint-disable-line no-await-in-loop
      const nodes = [
        { ip: '1.2.3.4' }, { ip: '1.2.3.4:16127' }, { ip: '1.2.3.4:16197' },
        { ip: '5.6.7.8:16197' }, { ip: '5.6.7.8' }, { ip: '9.9.9.9' },
      ];
      for (const node of nodes) {
        // eslint-disable-next-line no-await-in-loop
        const listed = new Set(present(await registry.pinnedTo(node)).map((r) => r.name));
        for (const r of pinned) {
          expect(listed.has(r.name), `${r.name} for ${node.ip}`).to.equal(r.placement.isPinnedTo(node));
        }
      }
      expect(present(await registry.pinnedTo({ ip: '1.2.3.4' })).map((r) => r.name)).to.deep.equal(['pinnedbare']);
      expect(await registry.pinnedTo({})).to.deep.equal([]);
    });

    it('pinned: a record is listed exactly when its placement pins it to some node', async () => {
      const v8 = present(specs.v8.find((s) => !s.enterprise));
      const records = [
        ...specs.v7.map((s) => record(s)),
        record({ ...v8, name: 'pinnedbare', nodes: ['1.2.3.4'] }),
        record({ ...v8, name: 'unpinned', nodes: [] }),
        record(sealedV9.maximal),
        record(sealedV9.minimal),
      ];
      for (const r of records) await registry.put(r); // eslint-disable-line no-await-in-loop
      const listed = new Set(present(await registry.pinned()).map((r) => r.name));
      expect(records.some((r) => r.placement.hasTargets()) && records.some((r) => !r.placement.hasTargets()), 'both kinds present').to.equal(true);
      for (const r of records) expect(listed.has(r.name), r.name).to.equal(r.placement.hasTargets());
    });
  });

  it('completes the derived fields of records stored without them', async () => {
    const v8 = present(specs.v8.find((s) => !s.enterprise));
    await provider.insert(AppRegistry.STORE, [record(v8).serialize()]);
    expect(await registry.byName(v8.name), 'not found before').to.equal(null);

    expect(await registry.completeDerivedFields()).to.equal(1);

    expect(present(await registry.byName(v8.name)).name).to.equal(v8.name);
    expect(await registry.completeDerivedFields(), 'nothing left to complete').to.equal(0);
  });
});
