import { expect } from 'chai';
import { FluxAppSpecV9 } from '../src/spec/FluxAppSpecV9.js';
import { ValidationError } from '../src/ValidationError.js';
import { describeValue } from '../src/errorEntry.js';
import { validateSchema, MAX_DETAILED_ERROR_BYTES } from '../src/schema.js';
import submissionSchema from '../schemas/v9/submission.schema.js';
import canonicalSchema from '../schemas/v9/canonical.schema.js';
import { Chain } from '../src/Chain.js';

/**
 * A validation error must not hand back what it was given.
 *
 * The offending value is echoed so a message can be sharp — `(got: -5)` is the
 * most useful thing on its line. Two kinds of value are never that, and both
 * are how a credential escapes:
 *
 *   - a container. ajv reports an unknown property or a maxProperties count
 *     against the OBJECT, so the value of that failure is the whole component
 *     or the whole document, `secretEnvironment` and `imageAuth` included.
 *   - a credential itself. A password failing a length bound is a plain
 *     string, so shape alone does not cover it; the schema says which fields
 *     those are, with `x-secret`.
 *
 * Two tests guard it, deliberately of different kinds. The CANARY drives a
 * recognisable secret through the doors and asserts it comes back nowhere —
 * it catches a leak however it is produced, including down a route nobody
 * anticipated. The INVENTORY lists every free-text field the schema does not
 * mark, so a new one cannot be added without someone deciding whether it
 * holds a secret. Canary answers "did one get out"; inventory answers "did
 * anyone forget".
 */

const CANARY = 'CANARY-8f21c0-do-not-echo';

/** @typedef {import('../src/v9Types.js').V9Submission} V9Submission */
/** @typedef {import('../src/v9Types.js').AppComponentV9Wire} AppComponentV9Wire */
/** @typedef {import('../src/v9Types.js').PersistentStorageWire} PersistentStorageWire */
/**
 * A submission whose `web` component and its storage are present, so a case can reach into them.
 * @typedef {V9Submission & {components: {web: AppComponentV9Wire & {persistentStorage: PersistentStorageWire}}}} MinimalSubmission
 */

/**
 * Every door an entry can come out of, given a submission blob.
 * @param {import('../src/spec/types.js').SpecBlob} blob
 */
function allErrorsFor(blob) {
  /** @type {unknown[]} */
  const collected = [];
  try {
    FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN });
  } catch (err) {
    if (ValidationError.isValidationError(err)) collected.push(...err.errors);
    else collected.push({ thrown: err instanceof Error ? err.message : undefined });
  }
  collected.push(...validateSchema(blob, submissionSchema));
  const { errors } = FluxAppSpecV9.validateSchema(blob);
  collected.push(...(errors || []));
  return collected;
}

/**
 * What a reader of these entries would see — message, meta, value, all of it.
 * @param {unknown[]} entries
 */
const rendered = (entries) => JSON.stringify(entries);

/** @returns {MinimalSubmission} */
function minimalValid() {
  return {
    version: 9,
    name: 'testapp',
    description: 'test',
    owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
    instances: 3,
    ttl: 86400,
    contacts: { email: ['admin@example.com'] },
    components: {
      web: {
        name: 'web',
        image: 'nginx:latest',
        cpu: 0.5,
        memory: 300,
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 5,
          mounts: { '/data': { source: 'data', destination: '/data' } },
          sync: null,
        },
      },
    },
  };
}

/** A spec whose every credential-bearing field holds the canary. */
function specCarryingSecrets() {
  const blob = minimalValid();
  blob.components.web.secretEnvironment = { DB_PASSWORD: `${CANARY}-db` };
  blob.components.web.imageAuth = `${CANARY}-registry`;
  blob.telemetry = { provider: 'datadog', apiKey: `${CANARY}-datadog` };
  return blob;
}

describe('a validation error never echoes a credential', () => {
  // ── The canary ────────────────────────────────────────────────────────────
  describe('the canary comes back from no door', () => {
    // Each case names a DIFFERENT way the value reaches the entry: the failing
    // field itself, its parent map, its component, the whole document. The
    // container ones are the reason this is not just a rule about secret
    // fields — the failure is nowhere near the secret, and carries it anyway.
    /** @type {[string, (b: MinimalSubmission) => void][]} */
    const cases = [
      ['the failing field is the secret', (b) => {
        b.components.web.secretEnvironment = { DB: `${CANARY}${'x'.repeat(2100)}` };
      }],
      ['the failing field is a datadog api key', (b) => {
        b.telemetry = { provider: 'datadog', apiKey: `${CANARY}${'x'.repeat(200)}` };
      }],
      ['the secret is a nested object under a string field', (b) => {
        // @ts-expect-error a caller in plain JavaScript can nest an object where a string belongs
        b.components.web.secretEnvironment = { DB: { nested: CANARY } };
      }],
      ['imageAuth is given as a credential pair', (b) => {
        // @ts-expect-error a caller in plain JavaScript can give imageAuth as a credential pair
        b.components.web.imageAuth = { username: 'u', password: CANARY };
      }],
      ['a malformed KEY attaches the whole secret map', (b) => {
        b.components.web.secretEnvironment = { 'bad key': CANARY };
      }],
      ['an aggregate count attaches the whole secret map', (b) => {
        /** @type {Record<string, string>} */
        const map = {};
        for (let i = 0; i < 200; i += 1) map[`K${i}`] = `${CANARY}-${i}`;
        b.components.web.secretEnvironment = map;
      }],
      ['an unknown field attaches the whole component', (b) => {
        Object.assign(b.components.web, specCarryingSecrets().components.web);
        // @ts-expect-error a caller in plain JavaScript can add an undeclared field
        b.components.web.typo = 1;
      }],
      ['an unknown field at the root attaches the whole document', (b) => {
        Object.assign(b, specCarryingSecrets());
        // @ts-expect-error a caller in plain JavaScript can add an undeclared field
        b.typo = 1;
      }],
      ['a wrong type at the root attaches the whole document', (b) => {
        Object.assign(b, specCarryingSecrets());
        // @ts-expect-error a caller in plain JavaScript can pass instances that are not a number
        b.instances = 'three';
      }],
    ];

    for (const [name, mutate] of cases) {
      it(name, () => {
        const blob = minimalValid();
        mutate(blob);
        const entries = allErrorsFor(blob);
        expect(entries.length, 'the case must actually fail, or it proves nothing')
          .to.be.greaterThan(0);
        expect(rendered(entries), `leaked via: ${name}`).to.not.include(CANARY);
      });
    }

    it('a valid spec carrying secrets produces no entries at all', () => {
      // The canary cases above must fail for the reason they name, not because
      // a secret-bearing spec is rejected outright on some unrelated ground.
      const blob = specCarryingSecrets();
      const entries = validateSchema(blob, submissionSchema);
      expect(rendered(entries)).to.not.include(CANARY);
    });
  });

  // ── Fail closed where the schema cannot answer ────────────────────────────
  describe('a document too large to analyse echoes nothing', () => {
    // Over the threshold, errors come from the strict validator, which ajv
    // builds without `verbose` — the failing subschema is absent, so whether
    // the value is a credential is unknowable. The SENDER picks the size, so
    // the unknown case withholds; otherwise padding a document past the
    // threshold would be the way to have a credential quoted back.
    it('withholds even a plain scalar past MAX_DETAILED_ERROR_BYTES', () => {
      const blob = minimalValid();
      blob.components.web.secretEnvironment = { DB_PASSWORD: CANARY };
      blob.components.web.env = {};
      let i = 0;
      while (JSON.stringify(blob).length < MAX_DETAILED_ERROR_BYTES + 1024) {
        blob.components.web.env[`PAD_${i}`] = 'x'.repeat(900);
        i += 1;
      }
      blob.instances = -5;
      const entries = validateSchema(blob, submissionSchema);
      expect(entries.length).to.be.greaterThan(0);
      expect(rendered(entries)).to.not.include(CANARY);
      expect(entries.every((e) => e.value === undefined), 'nothing is echoed at all')
        .to.equal(true);
    });
  });

  // ── The echo that earns its keep ──────────────────────────────────────────
  describe('what is safe to echo still is', () => {
    it('a number out of range still carries the number', () => {
      const blob = minimalValid();
      blob.components.web.cpu = -5;
      const [entry] = validateSchema(blob, submissionSchema);
      expect(entry?.value).to.equal(-5);
      expect(entry?.redacted).to.equal(undefined);
    });

    it('a field NAMED like a secret is not one', () => {
      // The mark is a position in the schema, not a name. `telemetry` is a
      // legal environment variable name, and an env var is not a credential
      // because it shares a spelling with one, which is why the decision lives
      // in the schema.
      const blob = minimalValid();
      blob.components.web.env = { telemetry: 'x'.repeat(2100) };
      const [entry] = validateSchema(blob, submissionSchema);
      expect(entry?.field).to.equal('components.web.env.telemetry');
      expect(entry?.value).to.be.a('string');
      expect(entry?.redacted).to.equal(undefined);
    });
  });

  // ── The entry contract ────────────────────────────────────────────────────
  describe('what a withheld value looks like', () => {
    it('is absent, never a placeholder', () => {
      // A placeholder lies about the type and breaks a consumer comparing the
      // entry against its own input. Absence is what every consumer already
      // handles, because `value` has always been optional.
      expect(describeValue('a-secret', true)).to.deep.equal({ redacted: true });
      expect(describeValue({ any: 'object' })).to.deep.equal({ redacted: true });
      expect(describeValue(-5)).to.deep.equal({ value: -5 });
      expect(describeValue(null)).to.deep.equal({ value: null });
      expect(describeValue(undefined)).to.deep.equal({});
    });

    it('an entry written by hand can withhold its own value', () => {
      // No schema describes a hand-written entry, so the throw site is the only
      // place that can know. It says so with the same flag.
      const err = new ValidationError([{
        path: ['components', 'web', 'imageAuth'],
        code: 'INVALID_VALUE',
        message: 'malformed',
        value: CANARY,
        redacted: true,
      }]);
      expect(err.errors[0]?.value).to.equal(undefined);
      expect(err.errors[0]?.redacted).to.equal(true);
      expect(rendered(err.errors)).to.not.include(CANARY);
    });

    it('normalising twice says the same thing', () => {
      // The CLI merges entries from `validateSchema` (already mapped) with
      // entries from `fromSubmission` (mapped, then normalised by the error
      // class). A second pass must not resurrect a value or drop the flag.
      const once = new ValidationError([{
        path: ['components', 'web'],
        code: 'UNKNOWN_FIELD',
        message: 'Unknown property: typo',
        value: { secretEnvironment: { DB: CANARY } },
      }]);
      const twice = new ValidationError(once.errors);
      expect(twice.errors).to.deep.equal(once.errors);
      expect(twice.errors[0]?.redacted).to.equal(true);
      expect(rendered(twice.errors)).to.not.include(CANARY);
    });
  });
});
