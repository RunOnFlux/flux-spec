import { expect } from 'chai';
import { createRequire } from 'module';
import { FluxAppSpecV9 } from '../../src/spec/FluxAppSpecV9.js';

const require = createRequire(import.meta.url);
const fixtures = require('../fixtures/synthetic-v9-specs.json');

/**
 * The class docstring promises "instances are immutable after construction".
 * That promise is what makes signing mean anything: a spec is hashed and the
 * owner signs the hash, so a spec that can be edited afterwards no longer
 * describes what was signed.
 *
 * A shallow `Object.freeze` does not deliver it — it locks the container and
 * leaves every nested value writable, which is most of what the content hash
 * covers. These tests assert the promise at the depths that matter, so it
 * cannot quietly decay back into a one-level freeze.
 */
describe('FluxAppSpecV9 — immutability after construction', () => {
  const build = (name = 'minimal', mutate) => {
    const blob = structuredClone(fixtures[name]);
    if (mutate) mutate(blob);
    return FluxAppSpecV9.fromSubmission(blob);
  };

  // ── The two flags that describe the spec rather than live in it ──────────
  describe('what the spec says it IS', () => {
    // `isEncrypted` and `sealed` sit OUTSIDE the content hash — they describe
    // the document rather than forming part of it — so a write to either
    // leaves the signature intact and every in-process reader believing it.
    // A writable field would let anything holding the object claim "this spec
    // is sealed".
    //
    // They are answers, not storage: a cleartext spec is unencrypted and
    // unsealed because of which class it is, and the instance knows that by
    // existing. The wrapper classes (OpenedSpec, RegisteredSpec)
    // derive theirs from what they hold, because theirs varies; these cannot.
    for (const flag of ['isEncrypted', 'sealed']) {
      it(`refuses a write to ${flag}, and still answers false`, () => {
        const spec = build();
        expect(spec[flag]).to.equal(false);
        expect(() => { spec[flag] = true; }).to.throw(TypeError);
        expect(spec[flag]).to.equal(false);
      });

      it(`${flag} is an accessor on the prototype, not an own value`, () => {
        // An own data property is writable and could be redefined, so this
        // asserts a getter, not just the value.
        const spec = build();
        expect(Object.getOwnPropertyDescriptor(spec, flag), 'must not be an own property')
          .to.equal(undefined);
        const proto = Object.getOwnPropertyDescriptor(
          Object.getPrototypeOf(Object.getPrototypeOf(spec)), flag,
        );
        expect(proto, `${flag} must be declared on FluxAppSpecBase`).to.not.equal(undefined);
        expect(proto?.get, 'must be a getter').to.be.a('function');
        expect(proto?.set, 'and must have no setter').to.equal(undefined);
      });
    }
  });

  describe('the spec itself', () => {
    it('refuses a write to a nested env var, and the content hash holds', () => {
      const spec = build('minimal', (b) => { Object.values(b.components)[0].env = { FOO: 'bar' }; });
      const comp = Object.keys(spec.components)[0];
      const before = spec.contentHash();

      expect(() => { spec.components[comp].env.FOO = 'HIJACKED'; }).to.throw(TypeError);
      expect(spec.components[comp].env.FOO).to.equal('bar');
      expect(spec.contentHash()).to.equal(before);
    });

    it('refuses adding a new env var', () => {
      const spec = build('minimal', (b) => { Object.values(b.components)[0].env = { FOO: 'bar' }; });
      const comp = Object.keys(spec.components)[0];
      expect(() => { spec.components[comp].env.ADDED = 'x'; }).to.throw(TypeError);
    });

    it('refuses replacing a component in the component map', () => {
      const spec = build();
      expect(() => { spec.components.injected = {}; }).to.throw(TypeError);
    });

    it('refuses a write to a scalar field', () => {
      const spec = build();
      const comp = Object.keys(spec.components)[0];
      expect(() => { spec.components[comp].cpu = 99; }).to.throw(TypeError);
    });
  });

  describe('toCanonical() — the object handed out for signing', () => {
    // The sharpest case: this method exists to give a caller the thing to
    // sign, so a signing pipeline naturally works on what it returns. It hands
    // out live references, so an edit there is an edit to the spec itself.
    it('does not let a caller mutate the spec through the object it returns', () => {
      const spec = build('minimal', (b) => { Object.values(b.components)[0].env = { FOO: 'bar' }; });
      const comp = Object.keys(spec.components)[0];
      const before = spec.contentHash();

      const canonical = spec.toCanonical();
      expect(() => { canonical.components[comp].env.FOO = 'MUTATED'; }).to.throw(TypeError);
      expect(spec.contentHash()).to.equal(before);
    });

    it('does not let a caller push into a canonical array', () => {
      const spec = build();
      const canonical = spec.toCanonical();
      expect(() => { canonical.contacts.email.push('other@example.com'); }).to.throw(TypeError);
    });
  });

  describe('the structured children held outside the field bag', () => {
    // components, placement, assignment and telemetry are separate private
    // fields on the version class, so a freeze applied only to the base
    // class's field bag misses all of them.
    it('freezes placement arrays', () => {
      const spec = build();
      expect(Object.isFrozen(spec.placement.targetIps)).to.equal(true);
      expect(() => spec.placement.targetIps.push('1.2.3.4:16127')).to.throw(TypeError);
    });

    it('freezes persistentStorage mounts', () => {
      const spec = build();
      const comp = Object.keys(spec.components)[0];
      const { mounts } = spec.components[comp].persistentStorage;
      expect(Object.isFrozen(mounts)).to.equal(true);
      expect(() => { mounts['/injected'] = { source: 'x', destination: '/injected' }; })
        .to.throw(TypeError);
    });

    it('freezes a load balancer entry', () => {
      const spec = build('httpLoadBalanced');
      const comp = Object.keys(spec.components)[0];
      const lb = Object.values(spec.components[comp].loadBalancing)[0];
      expect(() => { lb.toCanonical().retries.count = 99; }).to.throw(TypeError);
    });
  });

  describe('every fixture', () => {
    // The property that matters is not "every node is frozen" — toCanonical()
    // builds a fresh container at each level, and those are per-call copies
    // that are harmless to write to. What must hold is that nothing reachable
    // from the returned object is a live handle back into the spec. So: try to
    // mutate everything, then check the content hash did not move.
    for (const name of Object.keys(fixtures)) {
      it(`${name}: no write through the canonical form can move the content hash`, () => {
        let spec;
        try { spec = build(name); } catch { return; } // content-rejected fixtures
        const before = spec.contentHash();
        const canonical = spec.toCanonical();

        let attempted = 0;
        (function walk(node) {
          if (node === null || typeof node !== 'object') return;
          for (const key of Object.keys(node)) {
            const value = node[key];
            attempted += 1;
            try {
              if (Array.isArray(value)) value.push('__INJECTED__');
              else if (value !== null && typeof value === 'object') value.__INJECTED__ = true;
              else node[key] = '__INJECTED__';
            } catch { /* frozen — the point of the exercise */ }
            walk(value);
          }
        }(canonical));

        expect(attempted, 'walked nothing — the fixture or walk is broken').to.be.greaterThan(0);
        expect(spec.contentHash(), `a write through toCanonical() moved ${name}'s hash`)
          .to.equal(before);
      });
    }
  });
});
