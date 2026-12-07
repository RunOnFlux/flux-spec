import assert from 'node:assert';
import { expect } from 'chai';
import { Chain } from '@runonflux/flux-spec';
import { createRequire } from 'module';
import { HostedInstances, HOSTED_DERIVED_FIELDS, HOSTED_LEGACY_FIELDS } from '../../src/domain/HostedInstances.js';
import { HostedInstance } from '../../src/domain/HostedInstance.js';
import { RegisteredSpec } from '../../src/domain/RegisteredSpec.js';
import { InMemoryStorageProvider } from '../../src/testing/index.js';
import { firstOf, present } from './helpers/spec-test-helpers.js';

const require = createRequire(import.meta.url);
const specs = require('../../../spec/test/fixtures/production-specs.json');
const sealedV9 = require('../fixtures/sealed-v9-specs.json');

const HEIGHT = 3_000_000;

/** @typedef {{name: string, version: number} & Record<string, unknown>} SpecDocument */

/**
 * A registered record of `spec` at HEIGHT, with `overrides` laid over it.
 * @param {SpecDocument} spec
 * @param {Record<string, unknown>} [overrides]
 */
function registered(spec, overrides = {}) {
  return {
    ...spec,
    hash: `h-${spec.name}`,
    height: HEIGHT,
    registeredAt: spec.version >= 9 ? 1_750_000_000 : null,
    identity: `id-${spec.name}`,
    ...overrides,
  };
}

/**
 * @param {SpecDocument} spec
 * @param {{replica?: ?string, owed?: ?import('../../src/domain/types.js').OwedRemoval}} [options]
 */
function hosted(spec, { replica = null, owed = null } = {}) {
  return HostedInstance.deserialize({ ...registered(spec), replica, owed }, { chain: Chain.MAIN });
}

describe('HostedInstances', () => {
  /** @type {InMemoryStorageProvider} */
  let provider;
  /** @type {HostedInstances} */
  let apps;
  /** @type {Array<[unknown, string]>} */
  const unreadable = [];
  const v8 = present(specs.v8.find((s) => !s.enterprise));
  const v7a = firstOf(specs.v7);
  const v7b = present(specs.v7[1]);

  beforeEach(() => {
    provider = new InMemoryStorageProvider();
    unreadable.length = 0;
    apps = new HostedInstances(provider, { chain: Chain.MAIN, onUnreadable: (stored, error) => unreadable.push(['name' in stored ? stored.name : undefined, error.message]) });
  });

  it('refuses anything but a StorageProvider', () => {
    // @ts-expect-error a caller in plain JavaScript can pass any object
    expect(() => new HostedInstances({ find() {} }, { chain: Chain.MAIN })).to.throw(/StorageProvider/);
  });

  it('declares the indexes its queries are answered by, the instance key unique', async () => {
    await apps.ensureIndexes();
    const declared = present(provider.indexes.get(HostedInstances.STORE));
    expect(present(declared.find((index) => index.fields.join(',') === 'nameKey,replica')).unique).to.equal(true);
    expect(declared.map((index) => index.fields.join(','))).to.include.members(['identity', 'owed']);
  });

  describe('reading and writing', () => {
    it('stores an instance by name and replica, found by name in any letter case, by replica and by identity', async () => {
      const loose = hosted(v8);
      const named = hosted(v7a, { replica: 'r1' });
      await apps.put(loose);
      await apps.put(named);

      expect(present(await apps.byName(v8.name.toUpperCase())).hash).to.equal(loose.hash);
      expect(present(await apps.byReplica(v8.name, null)).replica).to.equal(null);
      expect(present(await apps.byReplica(v7a.name, 'r1')).replica).to.equal('r1');
      expect(await apps.byReplica(v7a.name, null), 'the loose instance of a named one').to.equal(null);
      expect(present(await apps.byIdentity(`id-${v7a.name}`)).name).to.equal(v7a.name);
      expect(present(await apps.all()).map((r) => r.name).sort()).to.deep.equal([v8.name, v7a.name].sort());
    });

    it('holds every instance of a name, and replaces an instance by its name and replica', async () => {
      await apps.put(hosted(v7a, { replica: 'r1' }));
      await apps.put(hosted(v7a, { replica: 'r2' }));
      await apps.put(hosted(v7a, { replica: 'r1', owed: { since: 1, reason: null, force: true, broadcast: false } }));
      const instances = await apps.instancesOf(v7a.name.toUpperCase(), { includeOwed: true });
      expect(instances.map((r) => r.replica).sort()).to.deep.equal(['r1', 'r2']);
      expect(present(instances.find((r) => r.replica === 'r1')).owed).to.deep.equal({ since: 1, reason: null, force: true, broadcast: false });
      expect(await apps.names()).to.deep.equal([v7a.name]);
    });

    it('answers the apps this node hosts one instance per name, and the keys of every record, of one name or all', async () => {
      await apps.put(hosted(v7a, { replica: 'r1' }));
      await apps.put(hosted(v7a, { replica: 'r2' }));
      await apps.put(hosted(v8));
      await provider.insert(HostedInstances.STORE, [{ name: 'broken', nameKey: 'broken', replica: null, owed: null, version: 99 }]);

      expect(present(await apps.apps()).map((r) => `${r.name}:${r.replica}`)).to.deep.equal([`${v7a.name}:r1`, `${v8.name}:null`]);
      expect(present(await apps.keys()).map((k) => `${k.name}:${k.replica}`)).to.deep.equal([`${v7a.name}:r1`, `${v7a.name}:r2`, `${v8.name}:null`, 'broken:null']);
      expect(await apps.keys(v7a.name.toUpperCase())).to.deep.equal([{ name: v7a.name, replica: 'r1' }, { name: v7a.name, replica: 'r2' }]);
      expect(await apps.keys('nobody')).to.deep.equal([]);
    });

    it('reads a stored record without a replica as the single instance of its name', async () => {
      await provider.insert(HostedInstances.STORE, [{ name: 'bare', nameKey: 'bare', owed: null, version: 99 }]);
      expect(await apps.keys('bare')).to.deep.equal([{ name: 'bare', replica: null }]);
    });

    it('leaves an instance whose removal is in progress out of every read unless asked to include it', async () => {
      await apps.put(hosted(v7a, { replica: 'r1' }));
      await apps.put(hosted(v7a, { replica: 'r2', owed: { since: 5, reason: 'expired', force: false, broadcast: true } }));
      await apps.put(hosted(v8, { owed: { since: 6, reason: 'expired', force: true, broadcast: false } }));

      expect((await apps.byName(v8.name))).to.equal(null);
      expect(present(present(await apps.byName(v8.name, { includeOwed: true })).owed).since).to.equal(6);
      expect(present(await apps.instancesOf(v7a.name)).map((r) => r.replica)).to.deep.equal(['r1']);
      expect(present(await apps.instancesOf(v7a.name, { includeOwed: true })).map((r) => r.replica)).to.deep.equal(['r1', 'r2']);
      expect(await apps.byReplica(v7a.name, 'r2')).to.equal(null);
      expect(present(await apps.byReplica(v7a.name, 'r2', { includeOwed: true })).replica).to.equal('r2');
      expect(await apps.byIdentity(`id-${v8.name}`)).to.equal(null);
      expect(present(await apps.byIdentity(`id-${v8.name}`, { includeOwed: true })).name).to.equal(v8.name);
      expect(present(await apps.all()).map((r) => `${r.name}:${r.replica}`)).to.deep.equal([`${v7a.name}:r1`]);
      expect(present(await apps.all({ includeOwed: true })).length).to.equal(3);
      expect(present(await apps.apps()).map((r) => r.name)).to.deep.equal([v7a.name]);
      expect(present(await apps.apps({ includeOwed: true })).map((r) => r.name)).to.deep.equal([v7a.name, v8.name]);
      expect(await apps.names()).to.deep.equal([v7a.name]);
      expect(await apps.names({ includeOwed: true })).to.deep.equal([v7a.name, v8.name]);
      expect(present(await apps.keys(v7a.name)).map((k) => k.replica)).to.deep.equal(['r1']);
      expect(present(await apps.keys(v7a.name, { includeOwed: true })).map((k) => k.replica)).to.deep.equal(['r1', 'r2']);
      expect(present(await apps.owed()).map((r) => r.name)).to.deep.equal([v7a.name, v8.name]);
      expect(present(await apps.owed(v7a.name.toUpperCase())).map((r) => r.replica)).to.deep.equal(['r2']);
      expect(await apps.owed('nobody')).to.deep.equal([]);
    });

    it('stores a registered record as every instance\'s, keeping each replica, removal and stored identity, or as the loose instance', async () => {
      await apps.put(hosted(v7a, { replica: 'r1' }));
      await apps.put(hosted(v7a, { replica: 'r2', owed: { since: 5, reason: null, force: false, broadcast: true } }));
      const updated = RegisteredSpec.deserialize(registered({ ...v7a, cpu: Reflect.get(v7a, 'cpu') + 0.1 }, { hash: 'h-new', identity: null }), { chain: Chain.MAIN });

      await apps.updateRecord(updated, { componentKeys: null, formerNames: new Map() });

      const instances = await apps.instancesOf(v7a.name, { includeOwed: true });
      expect(instances.map((r) => [r.replica, r.hash, r.identity, r.owed])).to.deep.equal([
        ['r1', 'h-new', `id-${v7a.name}`, null], ['r2', 'h-new', `id-${v7a.name}`, { since: 5, reason: null, force: false, broadcast: true }],
      ]);

      const named = RegisteredSpec.deserialize(registered(v7a, { hash: 'h-named', identity: 'id-minted' }), { chain: Chain.MAIN });
      await apps.updateRecord(named, { componentKeys: null, formerNames: new Map() });
      expect(present(await apps.instancesOf(v7a.name, { includeOwed: true })).map((r) => r.identity), 'a record stating an identity states it').to.deep.equal(['id-minted', 'id-minted']);

      await apps.updateRecord(RegisteredSpec.deserialize(registered(v8), { chain: Chain.MAIN }), { componentKeys: null, formerNames: new Map() });
      expect(present(await apps.instancesOf(v8.name)).map((r) => [r.replica, r.hash])).to.deep.equal([[null, `h-${v8.name}`]]);

    });

    it('stores the component keys the update is given on every instance, and requires them stated', async () => {
      await apps.put(hosted(v7a, { replica: 'r1' }));
      await apps.put(hosted(v7a, { replica: 'r2' }));
      const updated = RegisteredSpec.deserialize(registered(v7a, { hash: 'h-new' }), { chain: Chain.MAIN });
      const keys = new Map([['web', `c${'b'.repeat(51)}a`]]);

      await apps.updateRecord(updated, { componentKeys: keys, formerNames: new Map() });

      for (const instance of await apps.instancesOf(v7a.name)) {
        expect([...present(instance.componentKeys)], instance.replica ?? undefined).to.deep.equal([...keys]);
      }
      await apps.updateRecord(RegisteredSpec.deserialize(registered(v8), { chain: Chain.MAIN }), { componentKeys: keys, formerNames: new Map() });
      expect([...present(present(await apps.byName(v8.name)).componentKeys)], 'the loose instance of an app not yet installed').to.deep.equal([...keys]);
      /** @type {Error|undefined} */
      let caught;
      // @ts-expect-error a caller in plain JavaScript can leave the component keys out
      try { await apps.updateRecord(updated); } catch (error) { assert(error instanceof Error); caught = error; }
      expect(caught?.message).to.match(/componentKeys/);
    });

    it('stores the former names the update is given on every instance, and requires them stated', async () => {
      await apps.put(hosted(v7a, { replica: 'r1' }));
      await apps.put(hosted(v7a, { replica: 'r2' }));
      const updated = RegisteredSpec.deserialize(registered(v7a, { hash: 'h-new' }), { chain: Chain.MAIN });
      const key = `c${'b'.repeat(51)}a`;
      const formerNames = new Map([[key, ['web']]]);

      await apps.updateRecord(updated, { componentKeys: new Map([['site', key]]), formerNames });

      for (const instance of await apps.instancesOf(v7a.name)) {
        expect(instance.formerNamesOf('site'), instance.replica ?? undefined).to.deep.equal(['web']);
      }
      await apps.updateRecord(RegisteredSpec.deserialize(registered(v8), { chain: Chain.MAIN }), {
        componentKeys: new Map([['site', key]]), formerNames,
      });
      expect(present(await apps.byName(v8.name)).formerNamesOf('site'), 'the loose instance of an app not yet installed').to.deep.equal(['web']);
      /** @type {Error|undefined} */
      let caught;
      // @ts-expect-error a caller in plain JavaScript can pass null keys and leave the former names out
      try { await apps.updateRecord(updated, { componentKeys: null }); } catch (error) { assert(error instanceof Error); caught = error; }
      expect(caught?.message).to.match(/formerNames/);
    });

    it('stores the record\'s own fields beside the registered form, and serves the record without the derived field', async () => {
      const record = hosted(sealedV9.maximal, { replica: 'r1' });
      await apps.put(record);
      const stored = firstOf(await provider.find(HostedInstances.STORE, {}));
      expect(stored['nameKey']).to.equal(sealedV9.maximal.name.toLowerCase());
      expect(stored['replica']).to.equal('r1');
      expect(stored['owed']).to.equal(null);

      const read = present(await apps.byName(sealedV9.maximal.name));
      expect(read.serialize()).to.deep.equal(record.serialize());
      expect(read.replica).to.equal('r1');
      for (const field of HOSTED_DERIVED_FIELDS) expect(read.serialize(), field).to.not.have.property(field);
    });

    it('marks a removal in progress, lists it, and clears it', async () => {
      await apps.put(hosted(v8));
      await apps.put(hosted(v7a, { replica: 'r1' }));
      expect(await apps.owed()).to.deep.equal([]);
      const owed = { since: 5, reason: 'expired', force: false, broadcast: true };
      await apps.markOwed(v8.name, null, owed);
      expect(present(await apps.owed()).map((r) => r.name)).to.deep.equal([v8.name]);
      expect(await apps.byName(v8.name), 'an owed instance is not hosted').to.equal(null);
      expect(present(await apps.byName(v8.name, { includeOwed: true })).owed).to.deep.equal(owed);
      await apps.markOwed(v8.name, null, null);
      expect(await apps.owed()).to.deep.equal([]);
    });

    it('removes one instance, or every instance of a name', async () => {
      await apps.put(hosted(v7a, { replica: 'r1' }));
      await apps.put(hosted(v7a, { replica: 'r2' }));
      await apps.put(hosted(v7b));
      await apps.remove(v7a.name, 'r1');
      expect(present(await apps.instancesOf(v7a.name)).map((r) => r.replica)).to.deep.equal(['r2']);
      await apps.removeAll(v7a.name.toUpperCase());
      expect(await apps.instancesOf(v7a.name)).to.deep.equal([]);
      expect(present(await apps.all()).map((r) => r.name)).to.deep.equal([v7b.name]);
    });

    it('leaves out a record it cannot read, and says so', async () => {
      await provider.insert(HostedInstances.STORE, [{ name: 'broken', nameKey: 'broken', replica: null, owed: null, version: 99 }]);
      expect(await apps.byName('broken')).to.equal(null);
      expect(await apps.all()).to.deep.equal([]);
      expect(await apps.names()).to.deep.equal(['broken']);
      expect(unreadable.map(([name]) => name)).to.deep.equal(['broken', 'broken']);
    });
  });

  describe('a record stored with fields the collection does not write', () => {
    /**
     * @param {SpecDocument} spec
     * @param {Record<string, unknown>} [extra]
     */
    const legacyRow = (spec, extra = {}) => ({
      ...registered(spec), replica: null, componentIdentifiers: [`web_id-${spec.name}`], ...extra,
    });

    it('is found by name once its derived field is written, and never shows the legacy fields', async () => {
      // A sealed record: its class refuses any field it does not own, so a
      // legacy field handed down would make the row unreadable.
      const sealed = sealedV9.minimal;
      await provider.insert(HostedInstances.STORE, [legacyRow(sealed, { move: { to: 'idx', since: 1 }, registrationVersion: 8 })]);
      expect(await apps.byName(sealed.name), 'not found before').to.equal(null);

      expect(await apps.completeDerivedFields()).to.equal(1);
      expect(await apps.completeDerivedFields(), 'nothing left').to.equal(0);

      const read = await apps.byName(sealed.name);
      expect(read, 'readable').to.not.equal(null);
      assert(read);
      expect(read.isEncrypted).to.equal(true);
      for (const field of HOSTED_LEGACY_FIELDS) expect(read.serialize(), field).to.not.have.property(field);
      const stored = firstOf(await provider.find(HostedInstances.STORE, {}));
      expect(stored['move'], 'the stored form keeps the move for the pass that owns it').to.deep.equal({ to: 'idx', since: 1 });
    });

    it('keys a record stored with no replica field as the loose instance with no removal owed', async () => {
      const { replica, ...bare } = legacyRow(v8);
      await provider.insert(HostedInstances.STORE, [bare]);
      expect(await apps.completeDerivedFields()).to.equal(1);
      expect(await apps.completeDerivedFields(), 'nothing left').to.equal(0);
      expect(present(await apps.byReplica(v8.name, null)).name).to.equal(v8.name);
      expect(present(await apps.byName(v8.name)).name, 'found among the apps this node hosts').to.equal(v8.name);
      const stored = firstOf(await provider.find(HostedInstances.STORE, {}));
      expect(stored['replica']).to.equal(null);
      expect(stored['owed']).to.equal(null);
    });

    it('hands over the move it carries, until the record is put without it', async () => {
      await provider.insert(HostedInstances.STORE, [legacyRow(v8, { move: { to: 'idx', since: 1 } }), legacyRow(v7a)]);
      await apps.put(hosted(v7b));
      await apps.completeDerivedFields();

      const moves = await apps.legacyMoves();
      expect(moves.map(({ record }) => record.name)).to.deep.equal([v8.name]);
      expect(firstOf(moves).move).to.deep.equal({ to: 'idx', since: 1 });

      await apps.put(firstOf(moves).record);
      expect(await apps.legacyMoves()).to.deep.equal([]);
      const [stored] = await provider.find(HostedInstances.STORE, { nameKey: v8.name.toLowerCase() });
      expect(stored, 'the legacy fields are gone with the put').to.not.have.any.keys('componentIdentifiers', 'move');
    });
  });
});

describe('HostedInstances reading a stored record that fails its checks', () => {
  it('tells of it and leaves it out of a read of named fields', async () => {
    const provider = new InMemoryStorageProvider();
    /** @type {string[]} */
    const unreadable = [];
    const apps = new HostedInstances(provider, { chain: Chain.MAIN, onUnreadable: (stored, error) => unreadable.push(error.message) });
    await provider.insert(HostedInstances.STORE, [{ name: 5, nameKey: '5', owed: null }, { name: 'named', nameKey: 'named', owed: null }]);
    expect(await apps.names()).to.deep.equal(['named']);
    expect(unreadable).to.deep.equal(['hostedInstances: a record stores name of the wrong type']);
  });

  it('refuses a registered record whose own fields are of the wrong type', () => {
    const v8 = present(specs.v8.find((spec) => !spec.enterprise));
    expect(() => RegisteredSpec.deserialize(registered(v8, { hash: 5 }), { chain: Chain.MAIN })).to.throw('stores hash of the wrong type');
    expect(() => RegisteredSpec.deserialize(registered(v8, { height: '3000000' }), { chain: Chain.MAIN })).to.throw('stores height of the wrong type');
  });
});
