import { assert, expect } from 'chai';
import { assertMaxDepth, withinMaxDepth, MAX_DOCUMENT_DEPTH } from '../src/depth.js';
import { assertWireBounds } from '../src/inputGuards.js';
import { canonicalJson } from '../src/canonicalJson.js';
import { findReservedKeys } from '../src/reservedKeys.js';
import { ContentManifest, MAX_MANIFEST_SLOTS } from '../src/contentManifest.js';
import { FluxAppSpecV9 } from '../src/spec/FluxAppSpecV9.js';
import { CODES } from '../src/errorCodes.js';
import { ValidationError } from '../src/ValidationError.js';
import { Chain } from '../src/Chain.js';

/** @typedef {{n?: Nest}} Nest */

/**
 * What reading a plain manifest refuses: every failure, or none.
 * @param {unknown} m
 * @returns {import('../src/types.js').ErrorEntry[]}
 */
function manifestErrors(m) {
  try {
    ContentManifest.from(m);
    return [];
  } catch (error) {
    if (ValidationError.isValidationError(error)) return error.errors;
    throw error;
  }
}

/** @param {number} depth */
const nest = (depth) => {
  /** @type {Nest} */
  const root = {};
  let cursor = root;
  for (let i = 0; i < depth; i += 1) { const next = {}; cursor.n = next; cursor = next; }
  return root;
};

const HASH = `sha256:${'a'.repeat(64)}`;
const manifest = (extra = {}) => ({
  appName: 'app', identity: 'ab12cd34ef56', version: 1, ownedFrom: 1, timestamp: 1753747200000, ownerSignature: 'sig',
  rollout: { strategy: 'immediate' }, slots: { main: { hash: HASH } }, ...extra,
});

describe('document depth bound', () => {
  describe('assertMaxDepth', () => {
    it('accepts a document within the bound', () => {
      expect(() => assertMaxDepth(nest(MAX_DOCUMENT_DEPTH - 2))).to.not.throw();
    });

    it('rejects one past the bound', () => {
      expect(() => assertMaxDepth(nest(MAX_DOCUMENT_DEPTH + 5))).to.throw(RangeError, /nests deeper/);
    });

    it('does not itself overflow on the input it exists to reject', () => {
      // The whole point: a recursive depth check dies on exactly the document
      // it is meant to refuse, which turns the guard into the vulnerability.
      expect(() => assertMaxDepth(nest(500000))).to.throw(RangeError, /nests deeper/);
    });

    it('handles arrays and primitives', () => {
      expect(() => assertMaxDepth(null)).to.not.throw();
      expect(() => assertMaxDepth('a string')).to.not.throw();
      /** @typedef {Nested[]} Nested */
      /** @type {Nested} */
      let arr = [];
      const root = arr;
      for (let i = 0; i < 5000; i += 1) {
        /** @type {Nested} */
        const next = [];
        arr.push(next);
        arr = next;
      }
      expect(() => assertMaxDepth(root)).to.throw(RangeError);
    });

    it('withinMaxDepth is the non-throwing form', () => {
      expect(withinMaxDepth(nest(3))).to.equal(true);
      expect(withinMaxDepth(nest(500000))).to.equal(false);
    });
  });

  describe('the recursive walkers refuse rather than overflow', () => {
    it('canonicalJson', () => {
      expect(() => canonicalJson(nest(500000))).to.throw(TypeError, /nests deeper/);
    });

    it('findReservedKeys walks iteratively, so depth cannot stop it', () => {
      // It must not give up early either: a reserved key hidden below the
      // point a recursive scan died would go unreported.
      const deep = nest(200000);
      let cursor = deep;
      while (cursor.n) cursor = cursor.n;
      // defineProperty, not assignment: `cursor.__proto__ = x` and
      // `Object.assign` both route through the prototype setter and create no
      // key at all — the trap this whole reserved-name rule exists for.
      Object.defineProperty(cursor, '__proto__', {
        value: 'hidden', enumerable: true, writable: true, configurable: true,
      });
      const found = findReservedKeys(deep);
      expect(found.length, 'the deeply buried reserved key must still be found').to.equal(1);
    });
  });

  describe('findReservedKeys', () => {
    /** @param {string} key @param {unknown} value */
    const own = (key, value) => Object.defineProperty({}, key, {
      value, enumerable: true, writable: true, configurable: true,
    });

    it('finds none in a clean document', () => {
      expect(findReservedKeys({ a: [1, { b: null, c: ['x', { d: {} }] }], e: 'constructor' })).to.deep.equal([]);
      expect(findReservedKeys('__proto__')).to.deep.equal([]);
      expect(findReservedKeys(null)).to.deep.equal([]);
    });

    it('finds every reserved key, inside maps and lists, with its path', () => {
      const doc = { a: [1, { b: own('constructor', 1) }], c: own('__proto__', { toString: 2 }) };
      expect(findReservedKeys(doc)).to.have.deep.members([
        ['a', 1, 'b', 'constructor'],
        ['c', '__proto__'],
        ['c', '__proto__', 'toString'],
      ]);
      expect(findReservedKeys([[own('valueOf', null)]])).to.deep.equal([[0, 0, 'valueOf']]);
    });
  });

  describe('entry points reject instead of crashing', () => {
    it('ContentManifest.from refuses it with an error, honouring its contract', () => {
      const errors = manifestErrors(manifest({ padding: nest(200000) }));
      // Assert the code, not the prose — the prose is explicitly not contract.
      expect(errors.map((e) => e.code)).to.deep.equal([CODES.DOCUMENT_TOO_DEEP]);
      expect(errors[0]?.meta).to.deep.equal({ maxDepth: MAX_DOCUMENT_DEPTH });
    });

    it('a manifest within the bound still validates', () => {
      expect(manifestErrors(manifest())).to.deep.equal([]);
    });

    it('ContentManifest.from bounds the slot count', () => {
      /** @type {Record<string, {hash: string}>} */
      const slots = {};
      for (let i = 0; i <= MAX_MANIFEST_SLOTS; i += 1) slots[`s${i}`] = { hash: HASH };
      const errors = manifestErrors(manifest({ slots }));
      expect(errors.map((e) => [e.field, e.code]))
        .to.deep.include(['slots', CODES.OUT_OF_RANGE]);
      expect(errors.find((e) => e.field === 'slots')?.meta)
        .to.deep.equal({ count: MAX_MANIFEST_SLOTS + 1, maximum: MAX_MANIFEST_SLOTS });
    });

    it('a manifest at exactly the slot cap is accepted', () => {
      /** @type {Record<string, {hash: string}>} */
      const slots = {};
      for (let i = 0; i < MAX_MANIFEST_SLOTS; i += 1) slots[`s${i}`] = { hash: HASH };
      expect(manifestErrors(manifest({ slots }))).to.deep.equal([]);
    });

    it('fromSubmission rejects before the size check serializes the blob', () => {
      // The 2MB size guard calls JSON.stringify, which recurses — so on a deep
      // document the guard overflows while measuring what it meant to reject.
      // Nesting costs ~5 bytes a level, so the byte cap never bounds depth.
      let err;
      try { FluxAppSpecV9.fromSubmission({ version: 9, deep: nest(200000) }, { chain: Chain.MAIN }); } catch (e) { err = e; }
      assert.exists(err, 'must throw');
      expect(err.constructor.name, 'a rejection, not a RangeError crash').to.equal('ValidationError');
      assert.instanceOf(err, ValidationError);
      expect(err.errors[0]?.message).to.match(/nests deeper/);
    });
  });
});

describe('a document the depth walk cannot read', () => {
  const unreadable = () => ({ inner: new Proxy({}, { ownKeys() { throw new TypeError('keys refused'); } }) });

  it('is not reported as too deep: what it threw propagates', () => {
    expect(() => assertMaxDepth(unreadable())).to.throw(TypeError, 'keys refused');
    expect(() => withinMaxDepth(unreadable())).to.throw(TypeError, 'keys refused');
    expect(() => assertWireBounds(unreadable(), 1024 * 1024, 'document')).to.throw(TypeError, 'keys refused');
  });

  it('a document that is too deep is still refused as one', () => {
    let caught;
    try { assertWireBounds(nest(MAX_DOCUMENT_DEPTH + 1), 1024 * 1024, 'document'); } catch (err) { caught = err; }
    assert.instanceOf(caught, ValidationError);
    expect(caught.errors[0]?.code).to.equal(CODES.DOCUMENT_TOO_DEEP);
    expect(caught.errors[0]?.message).to.equal(`document nests deeper than the maximum of ${MAX_DOCUMENT_DEPTH} levels`);
  });
});
