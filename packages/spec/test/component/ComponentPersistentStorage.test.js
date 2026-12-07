import { assert, expect } from 'chai';
import { ComponentPersistentStorage } from '../../src/component/ComponentPersistentStorage.js';
import { Mount, CrossComponentMount } from '../../src/component/Mount.js';
import { SyncSettings } from '../../src/component/SyncSettings.js';

const storage = (fields = {}) => new ComponentPersistentStorage(ComponentPersistentStorage.withDefaults({
  sizeGb: 10,
  mounts: { '/data': { source: 'data', destination: '/data' } },
  crossComponentMounts: { '/shared': { sourceComponent: 'db', source: 'shared', destination: '/shared' } },
  sync: { mode: 'syncFirst', exclude: ['cache'] },
  ...structuredClone(fields),
}));

describe('ComponentPersistentStorage', () => {
  it('holds its parts as objects', () => {
    const ps = storage();
    expect(ps.mounts['/data']).to.be.instanceOf(Mount);
    expect(ps.crossComponentMounts['/shared']).to.be.instanceOf(CrossComponentMount);
    assert.instanceOf(ps.sync, SyncSettings);
    expect(Object.isFrozen(ps.mounts)).to.equal(true);
    expect(Object.isFrozen(ps.crossComponentMounts)).to.equal(true);
  });

  it('builds its canonical and wire forms from its parts', () => {
    const ps = storage();
    const dataMount = ps.mounts['/data'];
    assert.exists(dataMount);
    expect(ps.toCanonical()).to.deep.equal({
      sizeGb: 10,
      mounts: { '/data': dataMount.toCanonical() },
      crossComponentMounts: { '/shared': { sourceComponent: 'db', source: 'shared', destination: '/shared' } },
      sync: { mode: 'syncFirst', exclude: ['cache'] },
    });
    expect(ps.serialize()).to.deep.equal({
      sizeGb: 10,
      mounts: { '/data': { source: 'data', destination: '/data' } },
      crossComponentMounts: { '/shared': { sourceComponent: 'db', source: 'shared', destination: '/shared' } },
      sync: { mode: 'syncFirst', exclude: ['cache'] },
    });
    expect(storage({ crossComponentMounts: {}, sync: null }).serialize())
      .to.not.have.any.keys('crossComponentMounts', 'sync');
  });

  describe('equals', () => {
    it('is true for the same parts', () => {
      expect(storage().equals(storage())).to.equal(true);
    });

    it('is false when the size differs', () => {
      expect(storage().equals(storage({ sizeGb: 20 }))).to.equal(false);
    });

    it('is false when a mount differs, is added or is removed', () => {
      expect(storage().equals(storage({ mounts: { '/data': { source: 'data', destination: '/data', readOnly: true } } }))).to.equal(false);
      expect(storage().equals(storage({
        mounts: { '/data': { source: 'data', destination: '/data' }, '/logs': { source: 'logs', destination: '/logs' } },
      }))).to.equal(false);
      expect(storage({
        mounts: { '/data': { source: 'data', destination: '/data' }, '/logs': { source: 'logs', destination: '/logs' } },
      }).equals(storage())).to.equal(false);
    });

    it('is false when a mount moves to another destination', () => {
      expect(storage().equals(storage({ mounts: { '/srv': { source: 'data', destination: '/data' } } }))).to.equal(false);
    });

    it('is false when a cross-component mount differs, is added or is removed', () => {
      expect(storage().equals(storage({ crossComponentMounts: { '/shared': { sourceComponent: 'web', source: 'shared', destination: '/shared' } } }))).to.equal(false);
      expect(storage().equals(storage({ crossComponentMounts: {} }))).to.equal(false);
      expect(storage({ crossComponentMounts: {} }).equals(storage())).to.equal(false);
    });

    it('is false when the sync settings differ, or only one side syncs', () => {
      expect(storage().equals(storage({ sync: { mode: 'syncFirst', exclude: ['logs'] } }))).to.equal(false);
      expect(storage().equals(storage({ sync: null }))).to.equal(false);
      expect(storage({ sync: null }).equals(storage())).to.equal(false);
      expect(storage({ sync: null }).equals(storage({ sync: null }))).to.equal(true);
    });

    it('is false for anything that is not persistent storage, even one holding the same parts', () => {
      const ps = storage();
      const lookalike = {
        sizeGb: ps.sizeGb, mounts: ps.mounts, crossComponentMounts: ps.crossComponentMounts, sync: ps.sync,
      };
      // @ts-expect-error a caller in plain JavaScript can pass anything
      expect(ps.equals(null)).to.equal(false);
      // @ts-expect-error a caller in plain JavaScript can pass anything
      expect(ps.equals(lookalike)).to.equal(false);
    });
  });
});
