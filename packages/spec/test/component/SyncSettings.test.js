import { expect } from 'chai';
import { SyncSettings } from '../../src/component/SyncSettings.js';
import { canonicalJson } from '../../src/canonicalJson.js';
import { deepEqual } from '../../src/compare.js';

describe('SyncSettings', () => {
  /**
   * @param {import('../../src/types.js').SyncModeName} mode
   * @param {string[]} exclude
   */
  const settings = (mode, exclude) => SyncSettings.from({ mode, exclude });

  it('reads its mode and exclusions', () => {
    const sync = settings('activeStandby', ['logs', '*.tmp']);
    expect(sync.mode).to.equal('activeStandby');
    expect(sync.exclude).to.deep.equal(['logs', '*.tmp']);
  });

  it('holds its exclusions frozen, apart from the data it was built from', () => {
    const exclude = ['logs'];
    const sync = settings('sync', exclude);
    exclude.push('cache');
    expect(sync.exclude).to.deep.equal(['logs']);
    expect(Object.isFrozen(sync.exclude)).to.equal(true);
  });

  it('refuses data with no exclusions, which withDefaults supplies', () => {
    // @ts-expect-error a caller in plain JavaScript can leave out the exclusions withDefaults supplies
    expect(() => SyncSettings.from({ mode: 'sync' })).to.throw(TypeError, /exclude/);
  });

  describe('equals', () => {
    it('is true for the same mode and the same exclusions', () => {
      expect(settings('syncFirst', ['a', 'b']).equals(settings('syncFirst', ['a', 'b']))).to.equal(true);
    });

    it('is false when the mode differs', () => {
      expect(settings('syncFirst', ['a']).equals(settings('activeStandby', ['a']))).to.equal(false);
    });

    it('is false when the exclusions differ', () => {
      expect(settings('sync', ['a']).equals(settings('sync', ['b']))).to.equal(false);
      expect(settings('sync', ['a']).equals(settings('sync', ['a', 'b']))).to.equal(false);
      expect(settings('sync', ['a', 'b']).equals(settings('sync', ['a']))).to.equal(false);
    });

    // The order is part of the signed form, so two orders are two specs.
    it('is false when the exclusions are in another order', () => {
      expect(settings('sync', ['a', 'b']).equals(settings('sync', ['b', 'a']))).to.equal(false);
    });

    it('is false for anything that is not sync settings', () => {
      // @ts-expect-error a caller in plain JavaScript can pass anything
      expect(settings('sync', []).equals(null)).to.equal(false);
      // @ts-expect-error a caller in plain JavaScript can pass anything
      expect(settings('sync', []).equals({ mode: 'sync', exclude: [] })).to.equal(false);
    });
  });

  describe('forms', () => {
    it('canonical carries every field', () => {
      expect(settings('sync', []).toCanonical()).to.deep.equal({ mode: 'sync', exclude: [] });
      expect(settings('activeStandby', ['logs']).toCanonical()).to.deep.equal({ mode: 'activeStandby', exclude: ['logs'] });
    });

    it('the wire form omits exclusions left at their default', () => {
      expect(settings('sync', []).serialize()).to.deep.equal({ mode: 'sync' });
      expect(settings('activeStandby', ['logs']).serialize()).to.deep.equal({ mode: 'activeStandby', exclude: ['logs'] });
    });

    it('rebuilds from its own canonical form', () => {
      const sync = settings('syncFirst', ['*.log']);
      expect(SyncSettings.from(sync.toCanonical()).equals(sync)).to.equal(true);
    });

    // Its signed form is the one it states; nothing reaches a signature implicitly.
    it('enters neither a signed form nor a data comparison as itself', () => {
      const sync = settings('sync', []);
      expect(() => JSON.stringify(sync)).to.throw(TypeError, /never JSON.stringify/);
      expect(() => canonicalJson({ sync })).to.throw(TypeError, /sync/);
      expect(() => deepEqual(sync, settings('sync', []))).to.throw(TypeError);
    });
  });
});

describe('SyncSettings built without an exclude list', () => {
  it('excludes nothing, and serializes as its mode alone', () => {
    const bare = new SyncSettings('mirror');
    expect(bare.exclude).to.deep.equal([]);
    expect(bare.serialize()).to.deep.equal({ mode: 'mirror' });
    expect(bare.toCanonical()).to.deep.equal({ mode: 'mirror', exclude: [] });
  });
});
