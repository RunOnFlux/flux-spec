import { expect } from 'chai';
import { InstanceResources, COMPONENT_RESOURCE_FIELDS, RESOURCES_DOCUMENT_FIELDS } from '../../src/domain/InstanceResources.js';
import { present } from './helpers/spec-test-helpers.js';

/** @type {import('../../src/domain/types.js').ComponentResourceBlock} */
const webBlock = {
  identifier: 'web_idweb',
  image: { reference: 'nginx:latest', digest: 'sha256:abc' },
  hostPorts: [{ port: 31000, opened: ['ufw'] }],
  volume: { file: '/dat/appvolumes/web_idwebFLUXFSVOL', disk: '/dat', fsUuid: 'u1', mountDir: '/dat/flux-apps/web_idweb' },
  mountSources: [{ path: '/dat/flux-apps/web_idweb/appdata', kind: 'dir' }],
  syncFolder: null,
  aliases: ['web', 'fluxweb_consumer'],
  mesh: null,
  tls: null,
};
/** @type {import('../../src/domain/types.js').ComponentResourceBlock} */
const WEB = Object.freeze(webBlock);

describe('InstanceResources', () => {
  it('holds the instance it belongs to, the network and a block per component', () => {
    const resources = new InstanceResources({
      name: 'Consumer', replica: 'r1', network: { name: 'fluxDockerNetwork_idweb' }, components: { web: WEB },
    });
    expect(resources.name).to.equal('Consumer');
    expect(resources.replica).to.equal('r1');
    expect(resources.network).to.deep.equal({ name: 'fluxDockerNetwork_idweb' });
    expect(resources.component('web')).to.deep.equal(WEB);
    expect(resources.component('db')).to.equal(null);
    expect(resources.identifiers()).to.deep.equal(['web_idweb']);
    expect(resources.blockOf('web_idweb')).to.deep.equal(WEB);
    expect(resources.blockOf('web')).to.equal(null);
    expect(Object.keys(present(resources.component('web'))).sort()).to.deep.equal([...COMPONENT_RESOURCE_FIELDS].sort());
  });

  it('answers the syncthing folders it holds, and the block a folder id belongs to', () => {
    const synced = { ...WEB, identifier: 'db_idweb', syncFolder: { id: 'fluxdb_consumer', path: '/dat/flux-apps/db_idweb' } };
    const resources = new InstanceResources({ name: 'consumer', components: { web: WEB, db: synced } });
    expect(resources.syncFolderIds(), 'a component that shares no folder holds none').to.deep.equal(['fluxdb_consumer']);
    expect(resources.blockOfSyncFolder('fluxdb_consumer')).to.deep.equal(synced);
    expect(present(present(resources.blockOfSyncFolder('fluxdb_consumer')).syncFolder).path).to.equal('/dat/flux-apps/db_idweb');
    expect(resources.blockOfSyncFolder('db_idweb'), 'a container identifier is not a folder id').to.equal(null);
    // @ts-expect-error a caller in plain JavaScript can pass no folder id
    expect(resources.blockOfSyncFolder(undefined), 'no folder id names no block, not the one that shares none').to.equal(null);
  });

  it('starts empty: a loose instance with no network named and no component started', () => {
    const resources = new InstanceResources({ name: 'consumer' });
    expect(resources.replica).to.equal(null);
    expect(resources.network).to.equal(null);
    expect(resources.components).to.deep.equal({});
    expect(resources.identifiers()).to.deep.equal([]);
    expect(resources.syncFolderIds()).to.deep.equal([]);
  });

  it('round-trips its stored document', () => {
    const doc = {
      name: 'consumer', replica: null, placedAt: new Date('2026-11-01T10:00:00Z'), network: { name: 'n' }, components: { web: WEB },
    };
    const resources = InstanceResources.deserialize(doc);
    expect(resources.serialize()).to.deep.equal(doc);
    expect(InstanceResources.deserialize(resources.serialize()).serialize()).to.deep.equal(doc);
  });

  it('holds when this node took the instance, null on a record not dated', () => {
    const at = new Date('2026-11-01T10:00:00Z');
    const resources = new InstanceResources({ name: 'consumer', placedAt: at });
    expect(present(resources.placedAt).toISOString()).to.equal('2026-11-01T10:00:00.000Z');
    at.setTime(0);
    present(resources.placedAt).setTime(0);
    expect(present(resources.placedAt).toISOString(), 'its own copy, in and out').to.equal('2026-11-01T10:00:00.000Z');
    expect(new InstanceResources({ name: 'consumer' }).placedAt).to.equal(null);
    expect(InstanceResources.deserialize({ name: 'consumer', replica: null }).serialize().placedAt, 'a document from before the date').to.equal(null);
  });

  it('keeps what it was given: a change to the document or the resources reaches neither', () => {
    const components = { web: structuredClone(WEB) };
    const network = { name: 'n' };
    const resources = new InstanceResources({ name: 'consumer', network, components });
    components.web.identifier = 'other';
    network.name = 'other';
    expect(resources.identifiers()).to.deep.equal(['web_idweb']);
    expect(resources.network).to.deep.equal({ name: 'n' });
    expect(() => { present(resources.component('web')).identifier = 'other'; }).to.throw();
    // @ts-expect-error a caller in plain JavaScript can write to the network it is handed
    expect(() => { present(resources.network).name = 'other'; }).to.throw();
    const out = resources.serialize();
    present(present(out.components)['web']).identifier = 'other';
    present(out.network).name = 'other';
    expect(resources.identifiers()).to.deep.equal(['web_idweb']);
    expect(resources.network).to.deep.equal({ name: 'n' });
  });

  it('deserializes exactly its document fields and refuses any other', () => {
    expect(RESOURCES_DOCUMENT_FIELDS).to.deep.equal(['name', 'replica', 'placedAt', 'network', 'components']);
    expect(() => InstanceResources.deserialize({ name: 'x', nameKey: 'x', identifiers: [] })).to.throw(/not a resources field: nameKey, identifiers/);
  });

  describe('a new block', () => {
    it('carries the names the node knows when it starts on a component, and nothing provisioned', () => {
      // @ts-expect-error a caller in plain JavaScript can pass a folder with fields it does not keep
      const block = InstanceResources.newBlock({ identifier: 'web_idweb', image: 'nginx:latest', syncFolder: { id: 'web_idweb', path: '/dat/flux-apps/web_idweb', extra: 1 } });
      expect(block).to.deep.equal({
        identifier: 'web_idweb',
        image: { reference: 'nginx:latest', digest: null },
        hostPorts: [],
        volume: null,
        mountSources: [],
        syncFolder: { id: 'web_idweb', path: '/dat/flux-apps/web_idweb' },
        aliases: [],
        mesh: null,
        tls: null,
      });
      expect(Object.keys(block).sort()).to.deep.equal([...COMPONENT_RESOURCE_FIELDS].sort());
      expect(InstanceResources.newBlock({ identifier: 'job_x', image: 'busybox' }).syncFolder).to.equal(null);
    });

    it('is born with the aliases the container is created with, none by default', () => {
      const aliases = ['web', 'web.app'];
      const block = InstanceResources.newBlock({ identifier: 'web_x', image: 'nginx', aliases });
      expect(block.aliases).to.deep.equal(['web', 'web.app']);
      aliases.push('later');
      expect(block.aliases, 'its own copy').to.deep.equal(['web', 'web.app']);
      expect(InstanceResources.newBlock({ identifier: 'web_x', image: 'nginx' }).aliases).to.deep.equal([]);
      // @ts-expect-error a caller in plain JavaScript can pass aliases of any type
      expect(() => InstanceResources.newBlock({ identifier: 'web_x', image: 'nginx', aliases: ['web', 1] })).to.throw(/aliases/);
      // @ts-expect-error a caller in plain JavaScript can pass aliases of any type
      expect(() => InstanceResources.newBlock({ identifier: 'web_x', image: 'nginx', aliases: 'web' })).to.throw(/aliases/);
    });

    it('requires the identifier and the image reference', () => {
      // @ts-expect-error a caller in plain JavaScript can pass a block without an identifier
      expect(() => InstanceResources.newBlock({ image: 'nginx' })).to.throw(/identifier/);
      // @ts-expect-error a caller in plain JavaScript can pass a block without an image
      expect(() => InstanceResources.newBlock({ identifier: 'web_x' })).to.throw(/image reference/);
    });
  });

  describe('refuses', () => {
    it('resources with no name', () => {
      // @ts-expect-error a caller in plain JavaScript can pass resources without a name
      expect(() => new InstanceResources({})).to.throw(/name/);
      expect(() => new InstanceResources({ name: '' })).to.throw(/name/);
    });

    it('a block with no identifier', () => {
      // @ts-expect-error a caller in plain JavaScript can pass a block of any shape
      expect(() => new InstanceResources({ name: 'x', components: { web: { image: {} } } })).to.throw(/web has no identifier/);
      // @ts-expect-error a caller in plain JavaScript can pass a block of any shape
      expect(() => new InstanceResources({ name: 'x', components: { web: null } })).to.throw(/web has no identifier/);
    });

    it('a placedAt that is not a date', () => {
      // @ts-expect-error a caller in plain JavaScript can pass a placedAt of any type
      expect(() => new InstanceResources({ name: 'x', placedAt: '2026-11-01T10:00:00Z' })).to.throw(/placedAt/);
      // @ts-expect-error a caller in plain JavaScript can pass a placedAt of any type
      expect(() => new InstanceResources({ name: 'x', placedAt: Date.now() })).to.throw(/placedAt/);
      expect(() => new InstanceResources({ name: 'x', placedAt: new Date('nonsense') })).to.throw(/placedAt/);
    });

    it('a network that is not a name, and components that are not blocks by name', () => {
      // @ts-expect-error a caller in plain JavaScript can pass a network of any shape
      expect(() => new InstanceResources({ name: 'x', network: 'n' })).to.throw(/network/);
      // @ts-expect-error a caller in plain JavaScript can pass a network of any shape
      expect(() => new InstanceResources({ name: 'x', network: {} })).to.throw(/network/);
      // @ts-expect-error a caller in plain JavaScript can pass components of any shape
      expect(() => new InstanceResources({ name: 'x', components: [] })).to.throw(/components/);
      // @ts-expect-error a caller in plain JavaScript can pass components of any shape
      expect(() => new InstanceResources({ name: 'x', components: null })).to.throw(/components/);
    });
  });
});
