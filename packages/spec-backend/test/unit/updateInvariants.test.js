import { assert, expect } from 'chai';
import { createRequire } from 'module';
import {
  CODES, ValidationError, Chain, FluxAppSpecV9,
} from '@runonflux/flux-spec';
import { FluxAppSpecV8 } from '../../src/spec/FluxAppSpecV8.js';
import { assertUpdateInvariants } from '../../src/validation/updateInvariants.js';

const require = createRequire(import.meta.url);
const fixtures = require('../../../spec/test/fixtures/production-specs.json');

/**
 * A v9 spec of the app my-app: its referral, and its components by name, each
 * with the name it continues (null for none).
 * @param {{referral?: string|null, components?: Record<string, string|null>}} [options]
 */
function v9({ referral = null, components = { web: null } } = {}) {
  /** @type {Record<string, object>} */
  const blobs = {};
  for (const [name, renamedFrom] of Object.entries(components)) {
    blobs[name] = {
      name, image: 'nginx:latest', cpu: 0.5, memory: 300, ...(renamedFrom === null ? {} : { renamedFrom }),
    };
  }
  return FluxAppSpecV9.fromSubmission({
    version: 9,
    name: 'my-app',
    description: 'update invariants',
    owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
    instances: 3,
    ttl: 2592000,
    contacts: { email: ['admin@example.com'] },
    ...(referral === null ? {} : { referral }),
    components: blobs,
  }, { chain: Chain.MAIN });
}

/** A cleartext v8 spec from the chain: it has no referral field. */
function v8() {
  const doc = fixtures.v8.find((d) => typeof d.enterprise !== 'string' || d.enterprise === '');
  assert.exists(doc, 'the corpus holds a cleartext v8 spec');
  return FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
}

/** The name of that v8 spec's first component. */
function v8ComponentName() {
  const [name] = v8().componentNames();
  assert.exists(name, 'the v8 spec has a component');
  return name;
}

describe('assertUpdateInvariants', () => {
  describe('referral immutability', () => {
    it('passes when referral is unchanged', () => {
      expect(() => assertUpdateInvariants(v9({ referral: 'dave10' }), v9({ referral: 'dave10' }))).to.not.throw();
    });

    it('passes when referral is null on both sides', () => {
      expect(() => assertUpdateInvariants(v9(), v9())).to.not.throw();
    });

    it('throws when referral changes', () => {
      expect(() => assertUpdateInvariants(v9({ referral: 'dave10' }), v9({ referral: 'eve20' }))).to.throw(ValidationError);
    });

    it('throws when a referral is added on update', () => {
      expect(() => assertUpdateInvariants(v9(), v9({ referral: 'dave10' }))).to.throw(ValidationError);
    });

    it('throws when a referral is removed on update', () => {
      expect(() => assertUpdateInvariants(v9({ referral: 'dave10' }), v9())).to.throw(ValidationError);
    });

    it('carries a structured error naming the referral field', () => {
      try {
        assertUpdateInvariants(v9({ referral: 'dave10' }), v9({ referral: 'eve20' }));
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.some((e) =>
          e.field === 'referral' && /after registration/.test(e.message),
        )).to.be.true;
      }
    });

    // "It changed" is not actionable on its own — a caller has to be able to
    // show the owner which referrer is being replaced by which. Both ends
    // therefore have to survive the throw structurally; the prose names
    // neither.
    it('carries both ends of the change, and the code, structurally', () => {
      try {
        assertUpdateInvariants(v9({ referral: 'dave10' }), v9({ referral: 'eve20' }));
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors).to.have.lengthOf(1);
        const [entry] = err.errors;
        assert.exists(entry);
        expect(entry.path).to.deep.equal(['referral']);
        expect(entry.code).to.equal(CODES.REFERRAL_IMMUTABLE);
        expect(entry.meta).to.deep.equal({ from: 'dave10', to: 'eve20' });
      }
    });

    it('reports a stripped referral as a change to null, not as an absence', () => {
      try {
        assertUpdateInvariants(v9({ referral: 'dave10' }), v9());
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors[0]?.code).to.equal(CODES.REFERRAL_IMMUTABLE);
        expect(err.errors[0]?.meta).to.deep.equal({ from: 'dave10', to: null });
      }
    });

    it('reports a referral added to a legacy spec as null → the new value', () => {
      try {
        assertUpdateInvariants(v8(), v9({ referral: 'dave10', components: { [v8ComponentName()]: null } }));
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors[0]?.code).to.equal(CODES.REFERRAL_IMMUTABLE);
        expect(err.errors[0]?.meta).to.deep.equal({ from: null, to: 'dave10' });
      }
    });
  });

  describe('cross-version / legacy specs', () => {
    it('treats a legacy spec with no referral field as null (V8 → V9, no referral)', () => {
      expect(() => assertUpdateInvariants(v8(), v9({ components: { [v8ComponentName()]: null } }))).to.not.throw();
    });

    it('rejects adding a referral when upgrading from a referral-less legacy spec', () => {
      expect(() => assertUpdateInvariants(v8(), v9({ referral: 'dave10' }))).to.throw(ValidationError);
    });
  });

  describe('component continuation', () => {
    it('passes a rename that names a component of the version it updates', () => {
      expect(() => assertUpdateInvariants(
        v9({ components: { web: null, db: null } }),
        v9({ components: { site: 'web', db: null } }),
      )).to.not.throw();
    });

    it('passes a v8 component continued under a new name', () => {
      const legacy = v8ComponentName();
      expect(() => assertUpdateInvariants(v8(), v9({ components: { renamed: legacy } }))).to.not.throw();
    });

    it('refuses a rename that names no component of the version it updates', () => {
      try {
        assertUpdateInvariants(v9({ components: { web: null } }), v9({ components: { site: 'www' } }));
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors).to.have.lengthOf(1);
        expect(err.errors[0]?.path).to.deep.equal(['components', 'site', 'renamedFrom']);
        expect(err.errors[0]?.code).to.equal(CODES.UNKNOWN_REFERENCE);
      }
    });

    it('refuses two components continuing one', () => {
      try {
        assertUpdateInvariants(v9({ components: { web: null } }), v9({ components: { site: 'web', www: 'web' } }));
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.map((e) => e.code)).to.deep.equal([CODES.DUPLICATE_VALUE, CODES.DUPLICATE_VALUE]);
      }
    });

    it('lets an error that is not a refusal through as it is', () => {
      // @ts-expect-error a caller in plain JavaScript can pass something that is not a spec
      expect(() => assertUpdateInvariants({ referral: null }, v9())).to.throw(TypeError, /componentNames/);
    });

    it('reports a referral change and a bad rename together', () => {
      try {
        assertUpdateInvariants(v9({ referral: 'dave10', components: { web: null } }), v9({ referral: 'eve20', components: { site: 'www' } }));
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        expect(err.errors.map((e) => e.code)).to.have.members([CODES.REFERRAL_IMMUTABLE, CODES.UNKNOWN_REFERENCE]);
      }
    });
  });
});
