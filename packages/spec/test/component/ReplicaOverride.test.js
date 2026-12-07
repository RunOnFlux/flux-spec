import { assert, expect } from 'chai';
import { ReplicaOverride } from '../../src/component/ReplicaOverride.js';

describe('ReplicaOverride', () => {
  const data = { ports: { game: { hostPort: 35001 } }, env: { ROLE: 'follower' } };

  it('reads the ports and env it overrides, frozen, and nothing it does not', () => {
    const override = ReplicaOverride.from(structuredClone(data));
    expect(override.ports).to.deep.equal({ game: { hostPort: 35001 } });
    expect(override.env).to.deep.equal({ ROLE: 'follower' });
    assert.exists(override.ports);
    expect(Object.isFrozen(override.ports['game'])).to.equal(true);
    expect(Object.isFrozen(override.env)).to.equal(true);
    const envOnly = ReplicaOverride.from({ env: { ROLE: 'x' } });
    expect(envOnly.ports).to.equal(undefined);
    expect(envOnly.toCanonical()).to.deep.equal({ env: { ROLE: 'x' } });
  });

  describe('equals', () => {
    it('is true for the same override', () => {
      expect(ReplicaOverride.from(structuredClone(data)).equals(ReplicaOverride.from(structuredClone(data)))).to.equal(true);
    });

    it('is false when a port or a variable differs, or one side overrides less', () => {
      const base = ReplicaOverride.from(structuredClone(data));
      expect(base.equals(ReplicaOverride.from({ ...data, ports: { game: { hostPort: 35002 } } }))).to.equal(false);
      expect(base.equals(ReplicaOverride.from({ ...data, env: { ROLE: 'leader' } }))).to.equal(false);
      expect(base.equals(ReplicaOverride.from({ env: data.env }))).to.equal(false);
    });

    it('is false for anything that is not an override', () => {
      // @ts-expect-error a caller in plain JavaScript can pass anything
      expect(ReplicaOverride.from(structuredClone(data)).equals(data)).to.equal(false);
    });
  });

  it('has one form, sparse by nature', () => {
    expect(ReplicaOverride.from(structuredClone(data)).toCanonical()).to.deep.equal(data);
    expect(ReplicaOverride.from(structuredClone(data)).serialize()).to.deep.equal(data);
  });
});
