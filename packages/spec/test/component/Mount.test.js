import { assert, expect } from 'chai';
import { Mount, CrossComponentMount } from '../../src/component/Mount.js';
import { ComponentPersistentStorage } from '../../src/component/ComponentPersistentStorage.js';
import { canonicalJson } from '../../src/canonicalJson.js';

/** @typedef {import('../../src/v9Types.js').MountData} MountData */

/**
 * A mount in its canonical form, every field present.
 * @param {Omit<Extract<import('../../src/v9Types.js').MountWire, {atomic?: false}>, 'source' | 'destination'>} [fields]
 */
const canonical = (fields = {}) => {
  const mount = ComponentPersistentStorage.withDefaults({
    sizeGb: 1,
    mounts: { '/data': { source: 'data', destination: '/data', ...fields } },
  }).mounts['/data'];
  assert.exists(mount);
  return mount;
};

describe('Mount', () => {
  it('reads every field of its canonical form', () => {
    const data = canonical({
      type: 'file', contentSlot: 'cfg', onUpdate: { action: 'signal', signal: 'SIGHUP' }, uid: 1000, gid: 1000, mode: '0640',
    });
    const mount = Mount.from(data);
    for (const [field, value] of Object.entries(data)) expect(Reflect.get(mount, field), field).to.deep.equal(value);
  });

  it('refuses a form missing a field, which withDefaults supplies', () => {
    // @ts-expect-error a caller in plain JavaScript can leave out the fields withDefaults supplies
    expect(() => Mount.from({ source: 'data', destination: '/data' })).to.throw(TypeError, /type/);
  });

  it('holds its structured fields frozen, apart from the data it was built from', () => {
    const data = canonical({ type: 'file', contentRef: { hash: `sha256:${'a'.repeat(64)}` } });
    const mount = Mount.from(data);
    const { contentRef } = data;
    assert.exists(contentRef);
    contentRef.hash = 'changed';
    expect(mount.contentRef?.hash).to.equal(`sha256:${'a'.repeat(64)}`);
    expect(Object.isFrozen(mount.contentRef)).to.equal(true);
  });

  describe('equals', () => {
    const base = canonical({ type: 'file', contentSlot: 'cfg', onUpdate: { action: 'signal', signal: 'SIGHUP' } });

    it('is true for the same fields', () => {
      expect(Mount.from(base).equals(Mount.from(structuredClone(base)))).to.equal(true);
    });

    /** @type {[string, MountData][]} */
    const variants = [
      ['source', { ...base, source: 'other' }],
      ['destination', { ...base, destination: '/other' }],
      ['type', { ...base, type: 'directory' }],
      ['contentRef', { ...base, contentRef: { hash: `sha256:${'b'.repeat(64)}` } }],
      ['contentSlot', { ...base, contentSlot: 'other' }],
      ['onUpdate', { ...base, onUpdate: { action: 'signal', signal: 'SIGUSR1' } }],
      ['atomic', { ...base, atomic: true }],
      ['readOnly', { ...base, readOnly: true }],
      ['uid', { ...base, uid: 1 }],
      ['gid', { ...base, gid: 1 }],
      ['mode', { ...base, mode: '0600' }],
    ];
    for (const [field, changed] of variants) {
      it(`is false when ${field} differs`, () => {
        expect(Mount.from(base).equals(Mount.from(changed))).to.equal(false);
      });
    }

    it('is false for anything that is not a mount', () => {
      // @ts-expect-error a caller in plain JavaScript can pass anything
      expect(Mount.from(base).equals(null)).to.equal(false);
      // @ts-expect-error a caller in plain JavaScript can pass anything
      expect(Mount.from(base).equals(base)).to.equal(false);
    });
  });

  describe('forms', () => {
    it('canonical carries every field', () => {
      const data = canonical();
      expect(Mount.from(data).toCanonical()).to.deep.equal(data);
    });

    it('the wire form carries source and destination and every field off its default', () => {
      expect(Mount.from(canonical()).serialize()).to.deep.equal({ source: 'data', destination: '/data' });
      expect(Mount.from(canonical({ type: 'file', readOnly: true, uid: 0 })).serialize())
        .to.deep.equal({ source: 'data', destination: '/data', type: 'file', readOnly: true, uid: 0 });
    });

    it('enters a signed form only through toCanonical', () => {
      expect(() => canonicalJson({ mount: Mount.from(canonical()) })).to.throw(TypeError, /mount/);
    });
  });
});

describe('CrossComponentMount', () => {
  const data = { sourceComponent: 'db', source: 'data', destination: '/srv/data' };

  it('reads its fields, and refuses a form missing one', () => {
    const mount = CrossComponentMount.from(data);
    expect([mount.sourceComponent, mount.source, mount.destination]).to.deep.equal(['db', 'data', '/srv/data']);
    // @ts-expect-error a caller in plain JavaScript can leave out the source component
    expect(() => CrossComponentMount.from({ source: 'data', destination: '/x' })).to.throw(TypeError, /sourceComponent/);
  });

  it('equals by every field', () => {
    expect(CrossComponentMount.from(data).equals(CrossComponentMount.from({ ...data }))).to.equal(true);
    for (const [field, value] of Object.entries({ sourceComponent: 'web', source: 'logs', destination: '/x' })) {
      expect(CrossComponentMount.from(data).equals(CrossComponentMount.from({ ...data, [field]: value })), field).to.equal(false);
    }
    // @ts-expect-error a caller in plain JavaScript can pass anything
    expect(CrossComponentMount.from(data).equals(data)).to.equal(false);
  });

  it('has one form, every field required', () => {
    expect(CrossComponentMount.from(data).toCanonical()).to.deep.equal(data);
    expect(CrossComponentMount.from(data).serialize()).to.deep.equal(data);
  });
});
