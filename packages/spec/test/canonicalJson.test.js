import { expect } from 'chai';
import { createRequire } from 'module';
import { canonicalJson } from '../src/canonicalJson.js';

const require = createRequire(import.meta.url);
const vectors = require('../vectors/canonicalJson.json');

describe('canonicalJson', () => {
  // Each vector's `expected` is the output TEXT, not a JSON value. It has to
  // be: the property under test is byte order, and parsing an expected
  // document back into an object destroys exactly that. Comparing
  // `JSON.stringify(result)` against `JSON.stringify(vector.expected)` would
  // renormalize both sides through the same engine, and every ordering vector
  // would pass whatever the implementation emitted.
  for (const vector of vectors) {
    it(vector.description, () => {
      expect(canonicalJson(vector.input)).to.equal(vector.expected);
    });
  }

  describe('key ordering', () => {
    it('sorts integer-like keys as strings, which no JavaScript object can express', () => {
      // Built through JSON.parse: an object literal cannot hold this order
      // either, so writing the input inline would test nothing.
      const input = JSON.parse('{"9":1,"10":2,"1":3}');
      expect(Object.keys(input)).to.deep.equal(['1', '9', '10']);
      expect(canonicalJson(input)).to.equal('{"1":3,"10":2,"9":1}');
    });

    it('does not sort array elements', () => {
      expect(canonicalJson([3, 1, 2])).to.equal('[3,1,2]');
    });

    it('is stable across calls', () => {
      const spec = { z: [{ b: 2, a: 1 }], m: { y: 3, x: 4 }, a: 1 };
      expect(canonicalJson(spec)).to.equal(canonicalJson(spec));
    });

    it('is independent of insertion order', () => {
      expect(canonicalJson({ a: 1, b: 2 })).to.equal(canonicalJson({ b: 2, a: 1 }));
    });

    it('does not mutate its input', () => {
      const input = { b: 1, a: 2 };
      canonicalJson(input);
      expect(Object.keys(input)).to.deep.equal(['b', 'a']);
    });
  });

  describe('__proto__ keys', () => {
    // The key has to be planted via JSON.parse. In an object literal
    // `__proto__: v` sets the prototype instead of creating a property, so an
    // inline test object would be empty and the assertion would prove nothing.
    const withProto = () => JSON.parse('{"FOO":"bar","__proto__":"INJECTED"}');

    it('is an own enumerable property when parsed from JSON', () => {
      expect(Object.hasOwn(withProto(), '__proto__')).to.equal(true);
    });

    it('reaches the canonical form, so it is covered by the content hash', () => {
      expect(canonicalJson(withProto())).to.equal('{"FOO":"bar","__proto__":"INJECTED"}');
    });

    it('changes the output, so adding one cannot preserve a signature', () => {
      const honest = JSON.parse('{"FOO":"bar"}');
      expect(canonicalJson(withProto())).to.not.equal(canonicalJson(honest));
    });
  });

  describe('values JSON cannot represent', () => {
    // JSON.stringify substitutes for each of these silently: NaN and Infinity
    // become null, an undefined member vanishes, a Date becomes a string.
    // Any of them would sign a document that differs from the one in memory.
    const rejected = [
      ['NaN', { cpu: NaN }],
      ['Infinity', { cpu: Infinity }],
      ['-Infinity', { cpu: -Infinity }],
      ['undefined', { cpu: undefined }],
      ['a BigInt', { n: 10n }],
      ['a function', { f: () => 1 }],
      ['a symbol', { s: Symbol('x') }],
      ['a value carrying toJSON', { t: new Date(0) }],
      ['a domain object, whose state is its own', { sync: new (class Settings { #mode = 'sync'; get mode() { return this.#mode; } })() }],
      ['a Map', { m: new Map([['a', 1]]) }],
    ];

    for (const [label, value] of rejected) {
      it(`throws on ${label}`, () => {
        expect(() => canonicalJson(value)).to.throw(TypeError);
      });
    }

    // A value whose prototype is not Object's has state the serializer cannot
    // see: an object with private fields, or a Map, writes as `{}`, so two
    // different ones would sign the same.
    it('writes plain data, frozen or without a prototype', () => {
      expect(canonicalJson(Object.freeze({ a: [1, Object.freeze({ b: 2 })] }))).to.equal('{"a":[1,{"b":2}]}');
      expect(canonicalJson(Object.assign(Object.create(null), { a: 1 }))).to.equal('{"a":1}');
    });

    it('names the offending path', () => {
      expect(() => canonicalJson({ components: { web: { cpu: NaN } } }))
        .to.throw(TypeError, 'components.web.cpu');
    });

    it('names the offending array index', () => {
      expect(() => canonicalJson({ cmd: ['sh', undefined] }))
        .to.throw(TypeError, 'cmd[1]');
    });

    it('accepts -0, which serializes as 0 like any other zero', () => {
      expect(canonicalJson({ a: -0 })).to.equal('{"a":0}');
    });
  });
});
