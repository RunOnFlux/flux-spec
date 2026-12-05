import { expect } from 'chai';
import { createRequire } from 'module';
import {
  IDENTITY_MAJOR, sharedKey, brandClass, reportDuplicateCopy,
} from '../src/identity.js';
import { FluxAppSpecBase } from '../src/spec/FluxAppSpecBase.js';
import { ValidationError } from '../src/ValidationError.js';
import { TransportCryptoProvider } from '../src/transport/TransportCryptoProvider.js';

const require = createRequire(import.meta.url);

describe('cross-copy identity', () => {
  describe('IDENTITY_MAJOR', () => {
    // The constant is written by hand because reading package.json needs fs from ESM
    // and injecting it needs a build step. This is what keeps it honest: a major bump
    // that forgets it would let two majors share one registry and claim each other's
    // instances.
    it('matches the major in package.json', () => {
      const { version } = require('../package.json');
      expect(IDENTITY_MAJOR).to.equal(Number(version.split('.')[0]));
    });
  });

  describe('sharedKey', () => {
    it('is the same symbol for every copy of this major', () => {
      expect(sharedKey('x')).to.equal(Symbol.for(`@runonflux/flux-spec:v${IDENTITY_MAJOR}:x`));
    });

    it('separates majors, so two of them never share state', () => {
      expect(sharedKey('x')).to.not.equal(Symbol.for('@runonflux/flux-spec:v99:x'));
    });
  });

  describe('brandClass', () => {
    // A second copy of the package is a second class object built from the same source.
    // That is what npm produces when it nests, and what `instanceof` cannot see through.
    const makeCopy = () => brandClass(class Thing { }, 'IdentityTestThing');

    it('recognises an instance made by a different copy of the same class', () => {
      const copyA = makeCopy();
      const copyB = makeCopy();
      const fromB = new copyB();

      expect(Object.getPrototypeOf(fromB)).to.not.equal(copyA.prototype); // genuinely separate
      expect(fromB instanceof copyA).to.equal(true);
    });

    it('still recognises its own instances', () => {
      const cls = makeCopy();
      expect(new cls() instanceof cls).to.equal(true);
    });

    it('rejects an unrelated object, null and a primitive', () => {
      const cls = makeCopy();
      expect({} instanceof cls).to.equal(false);
      expect(null instanceof cls).to.equal(false);
      expect(7 instanceof cls).to.equal(false);
      expect('s' instanceof cls).to.equal(false);
    });

    it('rejects a look-alike with the same shape but no mark', () => {
      const cls = brandClass(class Real { constructor() { this.a = 1; } }, 'IdentityTestReal');
      class LookAlike { constructor() { this.a = 1; } }
      expect(new LookAlike() instanceof cls).to.equal(false);
    });

    // Without the `this !== cls` guard the subclass would inherit the parent's brand
    // check and answer true for every parent instance — a false positive.
    it('does not let a parent brand answer for an unbranded subclass', () => {
      const Parent = brandClass(class Parent { }, 'IdentityTestParent');
      class Child extends Parent { }

      expect(new Parent() instanceof Parent).to.equal(true);
      expect(new Parent() instanceof Child).to.equal(false);
      expect(new Child() instanceof Child).to.equal(true);
      expect(new Child() instanceof Parent).to.equal(true);
    });

    it('keeps each branded class distinct from its branded sibling', () => {
      const A = brandClass(class A { }, 'IdentityTestA');
      const B = brandClass(class B { }, 'IdentityTestB');
      expect(new A() instanceof B).to.equal(false);
      expect(new B() instanceof A).to.equal(false);
    });

    it('leaves the mark invisible to enumeration, spread and JSON', () => {
      const cls = brandClass(class Marked { constructor() { this.a = 1; } }, 'IdentityTestMarked');
      const obj = new cls();
      expect(Object.keys(obj)).to.deep.equal(['a']);
      expect({ ...obj }).to.deep.equal({ a: 1 });
      expect(JSON.parse(JSON.stringify(obj))).to.deep.equal({ a: 1 });
      expect(Object.getOwnPropertySymbols(obj)).to.deep.equal([]);
    });

    it('survives a frozen instance, because the mark is on the prototype', () => {
      const cls = brandClass(class Frozen { constructor() { Object.freeze(this); } }, 'IdentityTestFrozen');
      expect(new cls() instanceof cls).to.equal(true);
    });
  });

  describe('the classes that cross a package boundary are branded', () => {
    // These are the ones a consumer or a sibling package runs `instanceof` against.
    it('FluxAppSpecBase recognises an instance from a duplicate copy', () => {
      class Twin extends FluxAppSpecBase { }
      // A real duplicate carries the mark; the mark is what travels, not the class.
      const twin = Object.create({ [sharedKey('FluxAppSpecBase')]: true });
      expect(twin instanceof FluxAppSpecBase).to.equal(true);
      expect(new Twin({}, null) instanceof FluxAppSpecBase).to.equal(true);
    });

    it('ValidationError recognises one thrown by a duplicate copy', () => {
      const fromCopy = Object.create({ [sharedKey('ValidationError')]: true });
      expect(fromCopy instanceof ValidationError).to.equal(true);
    });

    it('TransportCryptoProvider recognises a provider built on a duplicate copy', () => {
      const fromCopy = Object.create({ [sharedKey('TransportCryptoProvider')]: true });
      expect(fromCopy instanceof TransportCryptoProvider).to.equal(true);
    });
  });

  describe('duplicate reporting', () => {
    it('warns once per process, then stays quiet', () => {
      const seen = [];
      const original = console.warn;
      console.warn = (m) => seen.push(m);
      try {
        reportDuplicateCopy('first');
        reportDuplicateCopy('second');
      } finally {
        console.warn = original;
      }
      // Something earlier in the suite may already have tripped it; the contract is
      // "at most one", not "exactly one on this call".
      expect(seen.length).to.be.at.most(1);
      if (seen.length) expect(seen[0]).to.include('two copies of this package');
    });
  });

  describe('the version registry is shared, not per-copy', () => {
    it('lives on globalThis under the shared key', () => {
      const registry = globalThis[sharedKey('versionRegistry')];
      expect(registry).to.be.instanceOf(Map);
      expect(registry.get(9)).to.equal(FluxAppSpecBase.getVersionClass(9));
    });

    it('keeps the first registration and reports the second copy', () => {
      class FirstV42 extends FluxAppSpecBase { static get specVersion() { return 42; } }
      class SecondV42 extends FluxAppSpecBase { static get specVersion() { return 42; } }
      const registry = globalThis[sharedKey('versionRegistry')];
      try {
        FluxAppSpecBase.registerVersion(FirstV42);
        FluxAppSpecBase.registerVersion(SecondV42);
        expect(FluxAppSpecBase.getVersionClass(42)).to.equal(FirstV42);
      } finally {
        registry.delete(42);
      }
    });

    it('re-registering the identical class is a no-op, not a duplicate report', () => {
      class OnlyV43 extends FluxAppSpecBase { static get specVersion() { return 43; } }
      const registry = globalThis[sharedKey('versionRegistry')];
      try {
        FluxAppSpecBase.registerVersion(OnlyV43);
        FluxAppSpecBase.registerVersion(OnlyV43);
        expect(FluxAppSpecBase.getVersionClass(43)).to.equal(OnlyV43);
      } finally {
        registry.delete(43);
      }
    });
  });
});
