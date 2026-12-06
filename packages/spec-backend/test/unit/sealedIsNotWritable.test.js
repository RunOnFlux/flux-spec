import { assert, expect } from 'chai';
import { FluxAppSpecV9, Chain } from '@runonflux/flux-spec';
import { SealedSpecBase, SealedSpecV8, OpenedSpec } from '../../src/index.js';

/**
 * `sealed` is what a guard asks before reading a spec, so it is a getter
 * declared on SealedSpecBase, not a field: no holder can change it, whether or
 * not the subclass freezes itself. The test that matters is the one on a
 * subclass that does NOT freeze.
 */

/** A subclass deliberately missing the freeze its shipped siblings perform. */
class UnfrozenSealedSpec extends SealedSpecBase {
  /**
   * @param {ConstructorParameters<typeof SealedSpecBase>[0]} metadata
   * @param {Chain} chain
   */
  constructor(metadata, chain) {
    super(metadata, chain);
    // No Object.freeze(this) — on purpose.
  }

  /**
   * @override
   * @returns {import('../../src/domain/types.js').ViewMechanism}
   */
  get viewMechanism() { return 'enterprise-key'; }
}

const metadata = {
  name: 'test', version: 8, owner: '1abc', description: 'test', instances: 3,
};

describe('sealed cannot be written off an encrypted spec', () => {
  /** @type {Array<'sealed'|'isEncrypted'>} */
  const flags = ['sealed', 'isEncrypted'];
  for (const flag of flags) {
    it(`a shipped subclass refuses a write to ${flag}`, () => {
      const spec = SealedSpecV8.deserialize({
        version: 8, name: 'test', description: 'test', owner: '1abc',
        enterprise: 'blob', compose: [], contacts: [], geolocation: [],
        instances: 3, expire: 22000, nodes: [], staticip: false,
      }, { chain: Chain.MAIN });
      expect(spec[flag]).to.equal(true);
      // @ts-expect-error a caller in plain JavaScript can write to a read-only getter
      expect(() => { spec[flag] = false; }).to.throw(TypeError);
      expect(spec[flag]).to.equal(true);
    });

    it(`a subclass that never freezes itself ALSO refuses a write to ${flag}`, () => {
      // The whole point: no freeze anywhere on this object, and the answer
      // still cannot be changed, because it is not stored on the object.
      const spec = new UnfrozenSealedSpec(metadata, Chain.MAIN);
      expect(Object.isFrozen(spec), 'the subclass must really be unfrozen, or this proves nothing')
        .to.equal(false);
      expect(spec[flag]).to.equal(true);
      // @ts-expect-error a caller in plain JavaScript can write to a read-only getter
      expect(() => { spec[flag] = false; }).to.throw(TypeError);
      expect(spec[flag]).to.equal(true);
    });

    it(`${flag} is a getter on SealedSpecBase, with no setter`, () => {
      const d = Object.getOwnPropertyDescriptor(SealedSpecBase.prototype, flag);
      assert.exists(d, `${flag} must be declared on SealedSpecBase`);
      expect(d.get, 'must be a getter').to.be.a('function');
      expect(d.set, 'and must have no setter').to.equal(undefined);
    });
  }

  // The pair: the sealed container, and the view a node holding the key opens
  // from it. Both are encrypted apps; only the container is sealed. A guard
  // reads `sealed` to decide whether contents are available, and that second
  // answer, which exists only on the opened view, is the information the flag
  // carries.
  it('the container and the opened view disagree on sealed and agree they are encrypted', () => {
    const container = new UnfrozenSealedSpec(metadata, Chain.MAIN);
    const opened = new OpenedSpec({
      spec: FluxAppSpecV9.fromSubmission({
        version: 9,
        name: 'opened',
        description: 'fixture',
        owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
        instances: 3,
        ttl: 2592000,
        contacts: { email: ['test@example.com'] },
        components: {
          web: {
            name: 'web',
            image: 'nginx:latest',
            cpu: 0.5,
            memory: 300,
            rootFsGb: 2,
            persistentStorage: { sizeGb: 10, mounts: { '/data': { source: 'data', destination: '/data' } } },
          },
        },
      }, { chain: Chain.MAIN }),
      sealedSpec: container,
    });
    expect(container.sealed).to.equal(true);
    expect(opened.sealed).to.equal(false);
    expect(container.isEncrypted).to.equal(true);
    expect(opened.isEncrypted).to.equal(true);
  });
});
