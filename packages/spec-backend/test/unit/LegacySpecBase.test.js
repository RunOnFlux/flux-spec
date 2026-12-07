import { expect } from 'chai';
import { createRequire } from 'module';
import {
  Chain, FluxAppSpecBase, FluxAppSpecV9, expiresAtHeightFor, termEndTime, ValidationPurpose,
} from '@runonflux/flux-spec';
import { LegacySpecBase } from '../../src/spec/LegacySpecBase.js';
import { FluxAppSpecV4 } from '../../src/spec/FluxAppSpecV4.js';
import { FluxAppSpecV8 } from '../../src/spec/FluxAppSpecV8.js';
import { firstOf } from './helpers/spec-test-helpers.js';

const require = createRequire(import.meta.url);
const specs = require('../../../spec/test/fixtures/production-specs.json');

const MAIN = Chain.MAIN;

/** @typedef {import('../../src/spec/types.js').LegacySpecFields & {version: number, expire: number}} HeightTermFields */

/**
 * A v1-v8 spec reduced to its term: the v1-v8 base holding a block-count `expire`.
 * @extends {LegacySpecBase<HeightTermFields>}
 */
class HeightTerm extends LegacySpecBase {
  /** @override */
  get expire() { return this._field('expire'); }
}

/**
 * The fields a HeightTerm is read for. A term asks only its version and expire,
 * so this double carries none of the other fields a spec stores.
 * @param {number} expire
 */
const termFields = (expire) => /** @type {HeightTermFields} */ ({ version: 8, expire });

const v9 = () => FluxAppSpecV9.fromSubmission({
  version: 9, name: 'app', description: 'd', owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm', instances: 3, ttl: 2592000,
  contacts: { email: ['a@b.c'] },
  components: { web: { name: 'web', description: 'w', image: 'nginx:latest', cpu: 0.5, memory: 300, rootFsGb: 2, ports: { tcp_80: { containerPort: 80, hostPort: 31000 } } } },
}, { chain: MAIN, purpose: ValidationPurpose.INSPECTION });

describe('a v1-v8 term', () => {
  it('reads as its block count in seconds from the time of the block that began it', () => {
    const spec = new HeightTerm(termFields(22000), MAIN);
    const state = { registeredAt: 1_700_000_000, height: 2_900_000 };
    const length = spec.termSeconds(state);
    expect(length).to.equal(22000 * 30);
    expect(spec.remainingSecondsAt(state, 1_700_000_000 + 1000)).to.equal(length - 1000);
    expect(spec.remainingSecondsAt(state, 1_700_000_000 + length + 1)).to.equal(0);
  });

  it('ends at its end height: that block\'s time once mined, a projection from the tip before', () => {
    const spec = new HeightTerm(termFields(22000), MAIN);
    const height = 2_900_000;
    const endHeight = expiresAtHeightFor({ chain: MAIN, height, expire: 22000 });
    /** @type {number[]} */
    const seen = [];
    const ended = termEndTime(spec.expiresAt({ registeredAt: null, height }), {
      tipBlockTime: 1_800_000_000, currentHeight: endHeight + 5, blockTimeAt: (h) => { seen.push(h); return 1_750_000_000; },
    }, MAIN);
    expect(ended).to.equal(1_750_000_000);
    expect(seen).to.deep.equal([endHeight]);
    const running = termEndTime(spec.expiresAt({ registeredAt: null, height }), { tipBlockTime: 1_800_000_000, currentHeight: endHeight - 10 }, MAIN);
    expect(running).to.equal(1_800_000_000 + MAIN.secondsBetween(endHeight - 10, endHeight));
    expect(() => termEndTime(spec.expiresAt({ registeredAt: null, height }), { tipBlockTime: 1, currentHeight: endHeight }, MAIN)).to.throw(/blockTimeAt/);
  });

  it('is never a cancellation', () => {
    expect(new HeightTerm(termFields(22000), MAIN).isCancellation).to.equal(false);
  });
});

// Each version states its term in one field: v1-v8 `expire` blocks, v9 `ttl`
// seconds. A spec answers only its own, so reading the other version's field
// is a type error, and in plain JavaScript reads nothing.
describe('each version answers only its own term field', () => {
  it('a v1-v8 spec has expire and no ttl', () => {
    const v8 = FluxAppSpecV8.deserialize(firstOf(specs.v8), { chain: MAIN });
    const v4 = FluxAppSpecV4.deserialize(firstOf(specs.v4), { chain: MAIN });
    expect(v8.expire).to.be.a('number');
    expect(v4.expire, 'a version without the field runs the default lifetime').to.equal(null);
    expect('ttl' in v8).to.equal(false);
    expect('ttl' in v4).to.equal(false);
  });

  it('a v9 spec has ttl and no expire', () => {
    const spec = v9();
    expect(spec.ttl).to.equal(2592000);
    expect('expire' in spec).to.equal(false);
  });

  it('the base answers neither, and leaves the term to the version', () => {
    /** @extends {FluxAppSpecBase} */
    class Unanswered extends FluxAppSpecBase {}
    const spec = new Unanswered({ version: 1, name: 'x', description: 'd', owner: 'o', instances: 1 }, MAIN);
    expect('expire' in spec).to.equal(false);
    expect('ttl' in spec).to.equal(false);
    const state = { registeredAt: 1, height: 1 };
    const clock = { tipBlockTime: 1, currentHeight: 1 };
    expect(() => spec.isExpired(state, clock)).to.throw(/Not implemented: isExpired/);
    expect(() => spec.expiresAt(state)).to.throw(/Not implemented: expiresAt/);
    expect(() => spec.termSeconds(state)).to.throw(/Not implemented: termSeconds/);
    expect(() => spec.remainingSeconds(state, clock)).to.throw(/Not implemented: remainingSeconds/);
  });
});
