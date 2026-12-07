import { expect } from 'chai';
import { InstanceResourceStore, RESOURCES_DERIVED_FIELDS } from '../../src/domain/InstanceResourceStore.js';
import { InstanceResources } from '../../src/domain/InstanceResources.js';
import { InMemoryStorageProvider } from '../../src/testing/index.js';
import { firstOf, present } from './helpers/spec-test-helpers.js';

/**
 * @param {string} name
 * @param {{replica?: ?string, identity?: string, components?: string[]}} [options]
 */
function resourcesOf(name, { replica = null, identity = `id-${name}`, components = ['web'] } = {}) {
  return new InstanceResources({
    name,
    replica,
    network: { name: `fluxDockerNetwork_${identity}` },
    components: Object.fromEntries(components.map((component) => [component, {
      ...InstanceResources.newBlock({ identifier: `${component}_${identity}`, image: 'nginx:latest' }),
      aliases: [component],
    }])),
  });
}

/**
 * @param {Promise<unknown>} promise
 * @param {RegExp} pattern
 * @param {string} label
 */
async function rejects(promise, pattern, label) {
  await promise.then(() => { throw new Error(`accepted: ${label}`); }, (/** @type {Error} */ error) => expect(error.message, label).to.match(pattern));
}

describe('InstanceResourceStore', () => {
  /** @type {InMemoryStorageProvider} */
  let provider;
  /** @type {InstanceResourceStore} */
  let store;
  /** @type {Array<[unknown, string]>} */
  const unreadable = [];

  beforeEach(() => {
    provider = new InMemoryStorageProvider();
    unreadable.length = 0;
    store = new InstanceResourceStore(provider, { onUnreadable: (stored, error) => unreadable.push(['name' in stored ? stored.name : undefined, error.message]) });
  });

  it('refuses anything but a StorageProvider', () => {
    // @ts-expect-error a caller in plain JavaScript can pass any object
    expect(() => new InstanceResourceStore({ find() {} })).to.throw(/StorageProvider/);
  });

  it('declares the indexes its queries are answered by, the instance key unique', async () => {
    await store.ensureIndexes();
    const declared = present(provider.indexes.get(InstanceResourceStore.STORE));
    expect(present(declared.find((index) => index.fields.join(',') === 'nameKey,replica')).unique).to.equal(true);
    expect(declared.map((index) => index.fields.join(','))).to.include('identifiers');
    expect(declared.map((index) => index.fields.join(','))).to.include('syncFolderIds');
  });

  describe('reading and writing', () => {
    it('stores resources by name and replica, found by instance in any letter case and by a container identifier', async () => {
      await store.put(resourcesOf('Consumer'));
      await store.put(resourcesOf('Pair', { replica: 'r1', components: ['web', 'db'] }));

      expect(present(await store.byInstance('consumer', null)).name).to.equal('Consumer');
      expect(await store.byInstance('pair', null), 'the loose instance of a named one').to.equal(null);
      expect(present(await store.byInstance('PAIR', 'r1')).identifiers()).to.deep.equal(['web_id-Pair', 'db_id-Pair']);
      expect(present(await store.byIdentifier('db_id-Pair')).replica).to.equal('r1');
      expect(await store.byIdentifier('nothing')).to.equal(null);
      expect(present(await store.all()).map((l) => l.name).sort()).to.deep.equal(['Consumer', 'Pair']);
      expect(present(await store.keys()).sort((a, b) => a.name.localeCompare(b.name))).to.deep.equal([{ name: 'Consumer', replica: null }, { name: 'Pair', replica: 'r1' }]);
    });

    it('stores the derived fields and serves the resources without them, and replaces resources by their instance', async () => {
      await store.put(resourcesOf('consumer'));
      await store.put(resourcesOf('consumer', { components: ['web', 'db'] }));
      const stored = await provider.find(InstanceResourceStore.STORE, {});
      expect(stored).to.have.length(1);
      expect(firstOf(stored)['nameKey']).to.equal('consumer');
      expect(firstOf(stored)['identifiers']).to.deep.equal(['web_id-consumer', 'db_id-consumer']);
      const read = present(await store.byInstance('consumer', null));
      for (const field of RESOURCES_DERIVED_FIELDS) expect(read.serialize(), field).to.not.have.property(field);
      expect(read.serialize()).to.deep.equal(resourcesOf('consumer', { components: ['web', 'db'] }).serialize());
    });

    // A folder's id is fixed by the app's registration: for one registered
    // before v9 it is the 8.x container name, which is not the identifier the
    // component's directory is named by.
    it('finds resources by the id of a syncthing folder one of its components shares, through every write that changes it', async () => {
      const folder = { id: 'fluxdb_consumer', path: '/apps/db_idx' };
      await store.put(new InstanceResources({
        name: 'consumer',
        components: {
          web: InstanceResources.newBlock({ identifier: 'web_idx', image: 'nginx:latest' }),
          db: InstanceResources.newBlock({ identifier: 'db_idx', image: 'postgres:16', syncFolder: folder }),
        },
      }));
      await store.put(resourcesOf('other'));

      const found = present(await store.bySyncFolderId('fluxdb_consumer'));
      expect(found.name).to.equal('consumer');
      expect(present(found.blockOfSyncFolder('fluxdb_consumer')).syncFolder).to.deep.equal(folder);
      expect(await store.bySyncFolderId('db_idx'), 'the directory\'s name is not the folder\'s id').to.equal(null);
      expect(await store.bySyncFolderId('nothing')).to.equal(null);
      const stored = present(await provider.findOne(InstanceResourceStore.STORE, { nameKey: 'consumer' }));
      expect(stored['syncFolderIds']).to.deep.equal(['fluxdb_consumer']);

      await store.addComponent('consumer', null, 'cache', { identifier: 'cache_idx', image: 'redis:7', syncFolder: { id: 'cache_idx', path: '/apps/cache_idx' } });
      expect(present(await store.bySyncFolderId('cache_idx')).name, 'a block added with a folder').to.equal('consumer');
      expect(present(await store.bySyncFolderId('fluxdb_consumer')).name, 'the folders already held stay').to.equal('consumer');

      await store.setComponent('consumer', null, 'web', 'syncFolder', { id: 'web_idx', path: '/apps/web_idx' });
      expect(present(await store.bySyncFolderId('web_idx')).name, 'a folder written into a block').to.equal('consumer');
      await store.setComponent('consumer', null, 'web', 'syncFolder', null);
      expect(await store.bySyncFolderId('web_idx'), 'a folder a block no longer shares').to.equal(null);
      await store.setComponent('consumer', null, 'web', 'hostPorts', []);
      expect(present(await store.bySyncFolderId('cache_idx')).name, 'another entry written leaves the folders').to.equal('consumer');

      await store.removeComponent('consumer', null, 'db');
      expect(await store.bySyncFolderId('fluxdb_consumer'), 'the folder of a block removed').to.equal(null);
      expect(present(await store.bySyncFolderId('cache_idx')).name).to.equal('consumer');
    });

    it('answers the resources of every instance of a name', async () => {
      await store.put(resourcesOf('pair', { replica: 'r1', components: ['web'] }));
      await store.put(resourcesOf('pair', { replica: 'r2', components: ['web', 'db'] }));
      await store.put(resourcesOf('other'));
      expect(present(await store.instancesOf('PAIR')).map((l) => `${l.replica}:${l.identifiers().length}`)).to.deep.equal(['r1:1', 'r2:2']);
      expect(await store.instancesOf('nobody')).to.deep.equal([]);
    });

    it('removes an instance\'s resources, or every instance\'s of a name', async () => {
      await store.put(resourcesOf('pair', { replica: 'r1' }));
      await store.put(resourcesOf('pair', { replica: 'r2' }));
      await store.put(resourcesOf('other'));
      await store.remove('PAIR', 'r1');
      expect(present(await store.keys()).map((k) => k.replica)).to.deep.equal(['r2', null]);
      await store.removeAll('PAIR');
      expect(present(await store.keys()).map((k) => k.name)).to.deep.equal(['other']);
    });

    it('removes a component\'s block and no longer finds the resources by its identifier', async () => {
      await store.put(resourcesOf('pair', { replica: 'r1', identity: 'idx', components: ['web', 'db'] }));
      await store.removeComponent('pair', 'r1', 'db');
      const read = present(await store.byInstance('pair', 'r1'));
      expect(read.component('db')).to.equal(null);
      expect(present(read.component('web')).identifier).to.equal('web_idx');
      expect(read.identifiers()).to.deep.equal(['web_idx']);
      expect(await store.byIdentifier('db_idx')).to.equal(null);
      expect(present(await store.byIdentifier('web_idx')).replica).to.equal('r1');
      await store.removeComponent('pair', 'r1', 'db');
      expect(present(await store.byInstance('pair', 'r1')).identifiers(), 'removing it again changes nothing').to.deep.equal(['web_idx']);
      await rejects(store.removeComponent('nobody', null, 'db'), /no resources for nobody/, 'no resources');
    });

    it('leaves out resources it cannot read, and says so', async () => {
      await provider.insert(InstanceResourceStore.STORE, [{ name: 'broken', nameKey: 'broken', replica: null, components: { web: {} } }]);
      expect(await store.byInstance('broken', null)).to.equal(null);
      expect(await store.all()).to.deep.equal([]);
      expect(await store.keys()).to.deep.equal([{ name: 'broken', replica: null }]);
      expect(unreadable.map(([name]) => name)).to.deep.equal(['broken', 'broken']);
    });
  });

  describe('the install path writing in order', () => {
    it('stores the date the install gives the resources, and dates them again only when asked', async () => {
      const installedAt = new Date('2026-11-01T10:00:00Z');
      await store.put(new InstanceResources({ name: 'consumer', replica: 'r1', placedAt: installedAt }));
      await store.put(new InstanceResources({ name: 'consumer', replica: 'r2' }));
      expect(present(present(await store.byInstance('consumer', 'r1')).placedAt).toISOString()).to.equal(installedAt.toISOString());

      await store.setNetwork('consumer', 'r1', { name: 'n' });
      await store.addComponent('consumer', 'r1', 'web', { identifier: 'web_x', image: 'nginx' });
      await store.setComponent('consumer', 'r1', 'web', 'volume', { file: '/f', disk: '/dat', fsUuid: 'u', mountDir: '/m' });
      expect(present(present(await store.byInstance('consumer', 'r1')).placedAt).toISOString(), 'the provisioning writes leave it').to.equal(installedAt.toISOString());

      const rebuiltAt = new Date('2026-11-05T08:00:00Z');
      await store.setPlacedAt('consumer', 'r1', rebuiltAt);
      expect(present(present(await store.byInstance('consumer', 'r1')).placedAt).toISOString()).to.equal(rebuiltAt.toISOString());
      expect(present(await store.byInstance('consumer', 'r2')).placedAt, 'a sibling replica keeps its own').to.equal(null);

      await rejects(store.setPlacedAt('other', null, rebuiltAt), /no resources for other/, 'no resources');
      // @ts-expect-error a caller in plain JavaScript can pass a date as text
    await rejects(store.setPlacedAt('consumer', 'r1', '2026-11-05T08:00:00Z'), /placedAt is a date/, 'a string');
      await rejects(store.setPlacedAt('consumer', 'r1', new Date('nonsense')), /placedAt is a date/, 'an invalid date');
    });

    it('reads a volume recorded before its image is formatted, then with the stamp the format wrote', async () => {
      await store.put(new InstanceResources({ name: 'consumer', replica: null }));
      await store.addComponent('consumer', null, 'web', { identifier: 'web_x', image: 'nginx' });
      const volume = {
        file: '/dat/appvolumes/web_xFLUXFSVOL', disk: '/dat', fsUuid: null, mountDir: '/dat/flux-apps/web_x',
      };
      await store.setComponent('consumer', null, 'web', 'volume', volume);
      expect(present(present(await store.byInstance('consumer', null)).component('web')).volume).to.deep.equal(volume);
      await store.setComponent('consumer', null, 'web', 'volume', { ...volume, fsUuid: 'u1' });
      expect(present(present(await store.byInstance('consumer', null)).component('web')).volume?.fsUuid).to.equal('u1');
      expect(unreadable).to.deep.equal([]);
    });

    it('names the network of empty resources, and refuses to name one for an instance with no resources', async () => {
      await store.put(new InstanceResources({ name: 'consumer' }));
      // @ts-expect-error a caller in plain JavaScript can pass fields the network does not keep
    await store.setNetwork('consumer', null, { name: 'fluxDockerNetwork_x', subnet: '172.23.0.0/16' });
      expect(present(await store.byInstance('consumer', null)).network).to.deep.equal({ name: 'fluxDockerNetwork_x' });
      await rejects(store.setNetwork('other', null, { name: 'n' }), /no resources for other/, 'no resources');
      // @ts-expect-error a caller in plain JavaScript can pass an unnamed network
    await rejects(store.setNetwork('consumer', null, {}), /named/, 'unnamed');
    });

    it('adds a component\'s block with the names known at the start, and the resources are then found by that identifier', async () => {
      await store.put(new InstanceResources({ name: 'consumer' }));
      expect(await store.byIdentifier('web_idx')).to.equal(null);

      expect(await store.addComponent('consumer', null, 'web', { identifier: 'web_idx', image: 'nginx:latest', syncFolder: { id: 'web_idx', path: '/apps/web_idx' } })).to.equal(true);
      expect(await store.addComponent('consumer', null, 'db', { identifier: 'db_idx', image: 'postgres:16' })).to.equal(true);

      const read = present(await store.byInstance('consumer', null));
      expect(read.component('web')).to.deep.equal(InstanceResources.newBlock({ identifier: 'web_idx', image: 'nginx:latest', syncFolder: { id: 'web_idx', path: '/apps/web_idx' } }));
      expect(read.identifiers()).to.deep.equal(['web_idx', 'db_idx']);
      expect(present(await store.byIdentifier('db_idx')).name).to.equal('consumer');
      const stored = firstOf(await provider.find(InstanceResourceStore.STORE, {}));
      expect(stored['identifiers']).to.deep.equal(['web_idx', 'db_idx']);
    });

    it('leaves a block already there under the same identifier, with everything written into it, and refuses one under another', async () => {
      await store.put(resourcesOf('consumer', { identity: 'idx' }));
      await store.setComponent('consumer', null, 'web', 'hostPorts', [{ port: 31000, opened: ['ufw'] }]);

      expect(await store.addComponent('consumer', null, 'web', { identifier: 'web_idx', image: 'nginx:2' })).to.equal(false);
      const web = present(present(await store.byInstance('consumer', null)).component('web'));
      expect(web.hostPorts, 'the ports written stay').to.deep.equal([{ port: 31000, opened: ['ufw'] }]);
      expect(web.aliases).to.deep.equal(['web']);
      expect(web.image.reference, 'the block is left as it is').to.equal('nginx:latest');
      expect(present(await store.byInstance('consumer', null)).identifiers()).to.deep.equal(['web_idx']);

      await rejects(store.addComponent('consumer', null, 'web', { identifier: 'web_other', image: 'nginx:2' }), /web is web_idx, not web_other/, 'another identifier');
      await rejects(store.addComponent('nobody', null, 'web', { identifier: 'web_x', image: 'nginx' }), /no resources for nobody/, 'no resources');
      // @ts-expect-error a caller in plain JavaScript can leave the identifier out
      await rejects(store.addComponent('consumer', null, 'db', { image: 'postgres' }), /identifier/, 'no identifier');
    });

    it('writes one entry of a block and leaves the rest, and refuses the identifier, an entry it does not have, and a block that is not there', async () => {
      await store.put(resourcesOf('pair', { replica: 'r1', identity: 'idx', components: ['web', 'db'] }));
      const volume = {
        file: '/dat/appvolumes/web_idxFLUXFSVOL', disk: '/dat', fsUuid: 'u1', mountDir: '/dat/flux-apps/web_idx',
      };
      await store.setComponent('PAIR', 'r1', 'web', 'volume', volume);
      await store.setComponent('pair', 'r1', 'web', 'image', { reference: 'nginx:latest', digest: 'sha256:1' });
      await store.setComponent('pair', 'r1', 'web', 'mesh', { name: 'web-0' });

      const read = present(await store.byInstance('pair', 'r1'));
      expect(present(read.component('web')).volume).to.deep.equal(volume);
      expect(present(read.component('web')).image.digest).to.equal('sha256:1');
      expect(present(read.component('web')).mesh).to.deep.equal({ name: 'web-0' });
      expect(present(read.component('web')).aliases, 'the block\'s other entries stay').to.deep.equal(['web']);
      expect(present(read.component('db')).volume, 'the other block stays').to.equal(null);
      expect(read.identifiers()).to.deep.equal(['web_idx', 'db_idx']);

      // @ts-expect-error a caller in plain JavaScript can name any entry
      await rejects(store.setComponent('pair', 'r1', 'web', 'identifier', 'x'), /not a component block entry: identifier/, 'identifier');
      // @ts-expect-error a caller in plain JavaScript can name any entry
      await rejects(store.setComponent('pair', 'r1', 'web', 'secrets', 'x'), /not a component block entry: secrets/, 'unknown');
      await rejects(store.setComponent('pair', 'r1', 'job', 'volume', volume), /no block for job/, 'no block');
      await rejects(store.setComponent('pair', null, 'web', 'volume', volume), /no resources for pair/, 'no resources');
      expect(present(await store.byInstance('pair', 'r1')).component('job'), 'nothing was created by a refused write').to.equal(null);
    });
  });
});

describe('InstanceResourceStore reading a stored record that fails its checks', () => {
  it('tells of a record whose block is not whole and leaves it out', async () => {
    const provider = new InMemoryStorageProvider();
    /** @type {string[]} */
    const unreadable = [];
    const store = new InstanceResourceStore(provider, { onUnreadable: (stored, error) => unreadable.push(error.message) });
    await store.put(resourcesOf('consumer', { replica: 'r1' }));
    const broken = InstanceResourceStore.toStored(resourcesOf('consumer', { replica: 'r2' }));
    Reflect.deleteProperty(present(broken.components['web']), 'hostPorts');
    await provider.insert(InstanceResourceStore.STORE, [broken]);
    expect(present(await store.instancesOf('consumer')).map((resources) => resources.replica)).to.deep.equal(['r1']);
    expect(unreadable).to.deep.equal(['instanceResources: a record stores components of the wrong type']);
  });

  it('refuses to write a syncthing folder that is not an id and a path', async () => {
    const store = new InstanceResourceStore(new InMemoryStorageProvider());
    await store.put(resourcesOf('consumer'));
    // @ts-expect-error a caller in plain JavaScript can pass a folder without a path
    await rejects(store.setComponent('consumer', null, 'web', 'syncFolder', { id: 'web_idx' }), /a syncFolder is an id and a path, or null/, 'pathless');
  });
});
