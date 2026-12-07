import { assert, expect } from 'chai';
import { deepMerge } from '../src/deepMerge.js';

describe('deepMerge', () => {
  it('merges nested plain objects key-by-key', () => {
    const out = deepMerge({ a: 1, c: { x: 1, y: 2 } }, { c: { y: 9 } });
    expect(out).to.deep.equal({ a: 1, c: { x: 1, y: 9 } });
  });

  it('replaces scalars', () => {
    expect(deepMerge({ a: 1 }, { a: 2 })).to.deep.equal({ a: 2 });
  });

  it('replaces arrays wholesale (no concat / index-merge)', () => {
    expect(deepMerge({ ports: [1, 2, 3] }, { ports: [9] })).to.deep.equal({ ports: [9] });
  });

  it('replaces with null', () => {
    expect(deepMerge({ a: { x: 1 } }, { a: null })).to.deep.equal({ a: null });
  });

  it('adds a new nested object from the override', () => {
    expect(deepMerge({ a: 1 }, { b: { x: 1 } })).to.deep.equal({ a: 1, b: { x: 1 } });
  });

  it('models a marketplace tier override (hardware + instances)', () => {
    const base = {
      instances: 1,
      components: { mc: { image: 'itzg/minecraft', ports: [25565], cpu: 1, memory: 2048, storage: 10 } },
    };
    const heavy = { instances: 1, components: { mc: { cpu: 4, memory: 10240, storage: 30 } } };
    expect(deepMerge(base, heavy)).to.deep.equal({
      instances: 1,
      components: { mc: { image: 'itzg/minecraft', ports: [25565], cpu: 4, memory: 10240, storage: 30 } },
    });
  });

  it('does not mutate base or override', () => {
    const base = { c: { x: 1 } };
    const override = { c: { y: 2 } };
    const out = deepMerge(base, override);
    expect(base).to.deep.equal({ c: { x: 1 } });
    expect(override).to.deep.equal({ c: { y: 2 } });
    const merged = typeof out === 'object' && out !== null ? Reflect.get(out, 'c') : undefined;
    assert(typeof merged === 'object' && merged !== null, 'the merge carries c');
    Reflect.set(merged, 'x', 999);
    expect(base.c.x).to.equal(1);
  });

  it('returns a clone of the override when either side is not a plain object', () => {
    expect(deepMerge(5, { a: 1 })).to.deep.equal({ a: 1 });
    expect(deepMerge({ a: 1 }, 7)).to.equal(7);
  });

  it('keeps every key as data: an own __proto__ key stays an own key, never the prototype', () => {
    const merged = /** @type {Record<string, unknown>} */ (deepMerge({ memory: 1 }, JSON.parse('{"__proto__": {"cpu": 64}}')));
    expect(Object.getPrototypeOf(merged)).to.equal(Object.prototype);
    expect(merged['cpu']).to.equal(undefined);
    expect(Object.keys(merged)).to.deep.equal(['memory', '__proto__']);
    expect(Object.getOwnPropertyDescriptor(merged, '__proto__')?.value).to.deep.equal({ cpu: 64 });
  });
});
