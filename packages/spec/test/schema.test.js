import { expect } from 'chai';
import { validateSchema, MAX_REPORTED_ERRORS } from '../src/schema.js';
import { CODES } from '../src/errorCodes.js';
import submissionSchema from '../schemas/v9/submission.schema.js';

describe('schema validation engine (ajv + JSON Schema 2020-12)', () => {
  // ── Required / optional ─────────────────────────────────────────────────

  describe('required fields', () => {
    const schema = {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string' },
        label: { type: 'string' },
      },
    };

    it('returns error for missing required field', () => {
      const errors = validateSchema({}, schema);
      expect(errors).to.have.lengthOf(1);
      expect(errors[0]).to.deep.include({ field: 'name', message: 'Required' });
    });

    it('does not error for missing optional field', () => {
      const errors = validateSchema({ name: 'test' }, schema);
      expect(errors).to.have.lengthOf(0);
    });
  });

  // ── String ──────────────────────────────────────────────────────────────

  describe('string type', () => {
    it('rejects non-string', () => {
      const schema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        required: ['name'],
        properties: { name: { type: 'string' } },
      };
      const errors = validateSchema({ name: 42 }, schema);
      expect(errors[0]?.message).to.equal('Must be string');
      expect(errors[0]?.field).to.equal('name');
      expect(errors[0]?.value).to.equal(42);
    });

    it('validates minLength', () => {
      const schema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { name: { type: 'string', minLength: 3 } },
      };
      const errors = validateSchema({ name: 'ab' }, schema);
      expect(errors[0]?.message).to.equal('Length must be at least 3');
    });

    it('validates maxLength', () => {
      const schema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { name: { type: 'string', maxLength: 5 } },
      };
      const errors = validateSchema({ name: 'abcdef' }, schema);
      expect(errors[0]?.message).to.equal('Length must be at most 5');
    });

    it('validates pattern', () => {
      const schema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { name: { type: 'string', pattern: '^[a-z]+$' } },
      };
      const errors = validateSchema({ name: 'ABC' }, schema);
      expect(errors[0]?.message).to.match(/Must match pattern/);
    });

    it('validates enum', () => {
      const schema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { mode: { type: 'string', enum: ['http', 'tcp'] } },
      };
      const errors = validateSchema({ mode: 'udp' }, schema);
      expect(errors[0]?.message).to.equal('Must be one of: http, tcp');
    });

    it('passes valid string', () => {
      const schema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { name: { type: 'string', minLength: 1, maxLength: 10, pattern: '^[a-z]+$' } },
      };
      const errors = validateSchema({ name: 'hello' }, schema);
      expect(errors).to.have.lengthOf(0);
    });
  });

  // ── Number / Integer ────────────────────────────────────────────────────

  describe('number type', () => {
    it('rejects non-number', () => {
      const schema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { cpu: { type: 'number' } },
      };
      const errors = validateSchema({ cpu: 'fast' }, schema);
      expect(errors[0]?.message).to.equal('Must be number');
    });

    it('validates minimum', () => {
      const schema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { cpu: { type: 'number', minimum: 0.1 } },
      };
      const errors = validateSchema({ cpu: 0.05 }, schema);
      expect(errors[0]?.message).to.equal('Must be at least 0.1');
    });

    it('validates maximum', () => {
      const schema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { cpu: { type: 'number', maximum: 14 } },
      };
      const errors = validateSchema({ cpu: 15 }, schema);
      expect(errors[0]?.message).to.equal('Must be at most 14');
    });

    it('validates multipleOf on a whole-number step', () => {
      const schema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { memory: { type: 'integer', multipleOf: 100 } },
      };
      const errors = validateSchema({ memory: 250 }, schema);
      expect(errors[0]?.message).to.equal('Must be a multiple of 100');
    });

    it('passes a whole-number step', () => {
      const schema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { memory: { type: 'integer', multipleOf: 100 } },
      };
      const errors = validateSchema({ memory: 300 }, schema);
      expect(errors).to.have.lengthOf(0);
    });
  });

  describe('integer type', () => {
    it('rejects float', () => {
      const schema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { instances: { type: 'integer' } },
      };
      const errors = validateSchema({ instances: 3.5 }, schema);
      expect(errors[0]?.message).to.equal('Must be integer');
    });

    it('passes valid integer', () => {
      const schema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { instances: { type: 'integer', minimum: 1, maximum: 100 } },
      };
      const errors = validateSchema({ instances: 3 }, schema);
      expect(errors).to.have.lengthOf(0);
    });
  });

  describe('oneOf for ttl pattern (0 or min-max)', () => {
    const schema = {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      required: ['ttl'],
      properties: {
        ttl: {
          type: 'integer',
          oneOf: [
            { const: 0 },
            { minimum: 86400, maximum: 31536000 },
          ],
        },
      },
    };

    it('allows zero (cancellation)', () => {
      const errors = validateSchema({ ttl: 0 }, schema);
      expect(errors).to.have.lengthOf(0);
    });

    it('rejects values between 1 and min', () => {
      const errors = validateSchema({ ttl: 100 }, schema);
      expect(errors.length).to.be.greaterThan(0);
    });

    it('passes valid ttl', () => {
      const errors = validateSchema({ ttl: 2592000 }, schema);
      expect(errors).to.have.lengthOf(0);
    });

    it('rejects over max', () => {
      const errors = validateSchema({ ttl: 31536001 }, schema);
      expect(errors.length).to.be.greaterThan(0);
    });
  });

  // ── Boolean ─────────────────────────────────────────────────────────────

  describe('boolean type', () => {
    it('rejects non-boolean', () => {
      const schema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { staticip: { type: 'boolean' } },
      };
      const errors = validateSchema({ staticip: 'yes' }, schema);
      expect(errors[0]?.message).to.equal('Must be boolean');
    });

    it('passes false', () => {
      const schema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { staticip: { type: 'boolean' } },
      };
      const errors = validateSchema({ staticip: false }, schema);
      expect(errors).to.have.lengthOf(0);
    });
  });

  // ── Array ───────────────────────────────────────────────────────────────

  describe('array type', () => {
    it('rejects non-array', () => {
      const schema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { emails: { type: 'array' } },
      };
      const errors = validateSchema({ emails: 'a@b.com' }, schema);
      expect(errors[0]?.message).to.equal('Must be array');
    });

    it('validates minItems', () => {
      const schema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { emails: { type: 'array', minItems: 1 } },
      };
      const errors = validateSchema({ emails: [] }, schema);
      expect(errors[0]?.message).to.equal('Must have at least 1 items');
    });

    it('validates maxItems', () => {
      const schema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { emails: { type: 'array', maxItems: 2 } },
      };
      const errors = validateSchema({ emails: ['a', 'b', 'c'] }, schema);
      expect(errors[0]?.message).to.equal('Must have at most 2 items');
    });

    it('validates items schema', () => {
      const schema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: {
          emails: {
            type: 'array',
            items: { type: 'string', maxLength: 5 },
          },
        },
      };
      const errors = validateSchema({ emails: ['ok', 'toolongvalue'] }, schema);
      expect(errors).to.have.lengthOf(1);
      expect(errors[0]?.field).to.equal('emails[1]');
    });
  });

  // ── Object ──────────────────────────────────────────────────────────────

  describe('object type', () => {
    it('rejects non-object', () => {
      const schema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { network: { type: 'object' } },
      };
      const errors = validateSchema({ network: 'isolated' }, schema);
      expect(errors[0]?.message).to.equal('Must be object');
    });

    it('validates nested properties', () => {
      const schema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: {
          network: {
            type: 'object',
            required: ['mode'],
            properties: {
              mode: { type: 'string', enum: ['isolated'] },
            },
          },
        },
      };
      const errors = validateSchema({ network: { mode: 'bridge' } }, schema);
      expect(errors[0]?.field).to.equal('network.mode');
      expect(errors[0]?.message).to.equal('Must be one of: isolated');
    });
  });

  describe('object with dynamic keys (additionalProperties)', () => {
    const schema = {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        components: {
          type: 'object',
          minProperties: 1,
          maxProperties: 10,
          propertyNames: { pattern: '^[a-zA-Z0-9]+$' },
          additionalProperties: {
            type: 'object',
            required: ['name', 'cpu'],
            properties: {
              name: { type: 'string' },
              cpu: { type: 'number', minimum: 0.1 },
            },
          },
        },
      },
    };

    it('validates minProperties', () => {
      const errors = validateSchema({ components: {} }, schema);
      expect(errors[0]?.message).to.equal('Must have at least 1 entries');
    });

    it('validates maxProperties', () => {
      /** @type {Record<string, {name: string, cpu: number}>} */
      const components = {};
      for (let i = 0; i < 11; i++) components[`c${i}`] = { name: `c${i}`, cpu: 0.5 };
      const errors = validateSchema({ components }, schema);
      expect(errors.some((e) => e.message.includes('at most 10'))).to.be.true;
    });

    it('validates propertyNames', () => {
      const errors = validateSchema({
        components: { 'bad-name': { name: 'bad-name', cpu: 0.5 } },
      }, schema);
      expect(errors.some((e) => e.message.includes('Invalid property name'))).to.be.true;
    });

    it('validates additionalProperties schema', () => {
      const errors = validateSchema({
        components: { web: { name: 'web', cpu: 0.01 } },
      }, schema);
      expect(errors.some((e) => e.field === 'components.web.cpu')).to.be.true;
    });

    it('passes valid map', () => {
      const errors = validateSchema({
        components: { web: { name: 'web', cpu: 0.5 } },
      }, schema);
      expect(errors).to.have.lengthOf(0);
    });
  });

  // ── Conditional: if/then (dependentRequired) ──────────────────────────

  describe('conditional validation (if/then)', () => {
    const schema = {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        enabled: { type: 'boolean' },
        sizeGb: { type: 'number', minimum: 1 },
      },
      dependentRequired: {
        enabled: ['sizeGb'],
      },
    };

    it('requires sizeGb when enabled is present', () => {
      const errors = validateSchema({ enabled: true }, schema);
      expect(errors.some((e) => e.message.includes('sizeGb'))).to.be.true;
    });

    it('does not require sizeGb when enabled is absent', () => {
      const errors = validateSchema({}, schema);
      expect(errors).to.have.lengthOf(0);
    });

    it('passes when both present', () => {
      const errors = validateSchema({ enabled: true, sizeGb: 5 }, schema);
      expect(errors).to.have.lengthOf(0);
    });
  });

  describe('conditional validation (if/then/else)', () => {
    const schema = {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['http', 'tcp', 'none'] },
        scheme: { type: 'string', enum: ['http', 'https', 'httpsRedirect'] },
      },
      if: {
        properties: { mode: { const: 'http' } },
        required: ['mode'],
      },
      then: {},
      else: {
        properties: { scheme: { not: {} } },
      },
    };

    it('allows scheme on http mode', () => {
      const errors = validateSchema({ mode: 'http', scheme: 'https' }, schema);
      expect(errors).to.have.lengthOf(0);
    });
  });

  // ── Path prefixing ────────────────────────────────────────────────────

  describe('path prefixing', () => {
    it('prefixes errors with parent path', () => {
      const schema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        required: ['cpu'],
        properties: { cpu: { type: 'number' } },
      };
      const errors = validateSchema({ cpu: 'bad' }, schema, ['components', 'web']);
      expect(errors[0]?.path).to.deep.equal(['components', 'web', 'cpu']);
      expect(errors[0]?.field).to.equal('components.web.cpu');
    });
  });

  // ── Multiple errors ───────────────────────────────────────────────────

  describe('multiple errors', () => {
    it('returns all errors, not just first', () => {
      const schema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        required: ['name', 'version', 'owner'],
        properties: {
          name: { type: 'string' },
          version: { type: 'integer' },
          owner: { type: 'string' },
        },
      };
      const errors = validateSchema({}, schema);
      expect(errors).to.have.lengthOf(3);
    });
  });

  // ── The verdict invariant ───────────────────────────────────────────────

  // Every caller infers validity from this array's length. The noise filtering
  // in validateSchema may narrow the list, but if it ever empties one, a
  // document ajv rejected is reported VALID by fromSubmission, fromCanonical
  // and validateSchema alike — silently, with no failing test anywhere.
  //
  // Messages live in schemas/v9/messages.js and `errorMessage` is not a
  // registered keyword, so ajv strict mode refuses it. This guards the property
  // itself, which no filter change may break.
  describe('an invalid document always yields at least one error', () => {
    /** @type {Record<string, Record<string, unknown>>} */
    const cases = {
      'a bad owner': { owner: 'not-an-address' },
      'a ttl out of range': { ttl: 5 },
      'a missing required field': { name: undefined },
      'an unknown top-level key': { zzUnknown: 1 },
      'a wrong type': { instances: 'three' },
    };

    const base = () => ({
      version: 9,
      name: 'invariant',
      description: 'x',
      owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
      instances: 3,
      ttl: 2592000,
      contacts: { email: ['a@b.com'] },
      components: {
        web: {
          name: 'web',
          image: 'nginx:latest',
          cpu: 1,
          memory: 1000,
          swapGb: 2,
          rootFsGb: 2,
          persistentStorage: { sizeGb: 10, mounts: {} },
          ports: { tcp_80: { containerPort: 80, hostPort: 31000, protocol: 'tcp' } },
        },
      },
    });

    for (const [label, patch] of Object.entries(cases)) {
      it(`reports ${label} rather than filtering it to nothing`, () => {
        /** @type {Record<string, unknown>} */
        const blob = { ...base(), ...patch };
        if (patch['name'] === undefined && 'name' in patch) delete blob['name'];
        const errors = validateSchema(blob, submissionSchema);
        expect(errors, 'ajv rejects this; an empty result would read as valid').to.not.be.empty;
      });
    }

    it('still reports nothing for a document that is actually valid', () => {
      expect(validateSchema(base(), submissionSchema)).to.be.empty;
    });
  });


  // ── Bounded cost on hostile input ──────────────────────────────────────

  // `allErrors` is compiled into an ajv validator and cannot be bounded at
  // runtime, so a document engineered to be maximally wrong would decide how
  // much work is done. The strict validator answers a 4,000-component document
  // against a schema permitting 10 without opening a component.
  describe('a document does not get to choose how much work it costs', () => {
    /** @param {number} n */
    const dense = (n) => {
      /** @type {Record<string, Record<string, unknown>>} */
      const components = {};
      for (let i = 0; i < n; i += 1) {
        components[`c${i}`] = {
          name: `c${i}`, image: 'nginx:latest',
          cpu: 'x', memory: 'x', rootFsGb: 'x', ports: 'x', env: 'x',
          persistentStorage: 'x', dependsOn: 'x', loadBalancing: 'x',
        };
      }
      return {
        version: 9, name: 'probe', description: 'd',
        owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm', ttl: 2592000,
        contacts: { email: ['a@b.c'] }, components,
      };
    };

    it('answers an oversized document with the failure that explains it', () => {
      const errors = validateSchema(dense(4000), submissionSchema);

      // One error, and it is the whole truth: the 12,000 complaints underneath
      // describe components that cannot exist while this one holds.
      expect(errors).to.have.lengthOf(1);
      expect(errors[0]?.code).to.equal(CODES.OUT_OF_RANGE);
      expect(errors[0]?.field).to.equal('components');
      expect(errors[0]?.meta?.['limit']).to.equal(10);
    });

    it('still collects everything for a document a person could have written', () => {
      const errors = validateSchema(dense(3), submissionSchema);
      expect(errors.length).to.be.greaterThan(1);
      expect(errors.length).to.be.at.most(MAX_REPORTED_ERRORS + 1);
    });

    it('caps what it reports and says how many it did not list', () => {
      const errors = validateSchema(dense(200), submissionSchema);

      expect(errors).to.have.lengthOf(MAX_REPORTED_ERRORS + 1);
      const last = errors[errors.length - 1];
      expect(last?.code).to.equal(CODES.ERRORS_TRUNCATED);
      expect(last?.meta?.['reported']).to.equal(MAX_REPORTED_ERRORS);
      expect(last?.meta?.['total'], 'the total must be the real one, not the capped one')
        .to.be.greaterThan(MAX_REPORTED_ERRORS);
      expect(last?.message).to.match(/further problems are not listed/);
    });

    it('adds no truncation notice when nothing was truncated', () => {
      // A spec with a single mistake — the ordinary case, and the one where a
      // trailing "further problems" note would be a lie.
      const nearlyValid = {
        version: 9, name: 'probe', description: 'd',
        owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm', ttl: 2592000,
        contacts: { email: ['a@b.c'] },
        components: {
          web: {
            name: 'web', image: 'nginx:latest', cpu: 0.1, memory: 100,
            rootFsGb: 2, ports: {}, instances: 'not-a-number',
          },
        },
      };
      const errors = validateSchema(nearlyValid, submissionSchema);

      expect(errors.length, JSON.stringify(errors)).to.be.at.least(1);
      expect(errors.length).to.be.at.most(MAX_REPORTED_ERRORS);
      expect(errors.some((e) => e.code === CODES.ERRORS_TRUNCATED)).to.be.false;
    });

    it('trusts a size the caller already measured', () => {
      // fromSubmission measures the document for the byte cap a few lines
      // earlier; re-measuring costs 35.8ms at 1.97MB. Passing a size above the
      // threshold must take the cheap path without stringifying again.
      const errors = validateSchema(dense(3), submissionSchema, undefined, 10 * 1024 * 1024);
      expect(errors).to.have.lengthOf(1);
    });

    it('over the threshold, a rule inside a definition loses its mapped wording', () => {
      // The cheap validator does not carry the failing subschema back, and that
      // is what a message or code is looked up by — so above the threshold the
      // lookup falls back to ajv's own path. That path is right for a rule at the
      // top level and truncated for one inside a definition, which is where the
      // wording is lost. Deliberate: carrying it costs every VALID document
      // 0.0047ms, and this path is only reached by a document too large to
      // describe in full. The field and the failure are reported either way.
      const doc = {
        version: 9, name: 'probe', description: 'd',
        owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm', ttl: 2592000,
        contacts: { email: ['a@b.c'] },
        components: { web: { name: 'web', description: 42, image: 'nginx:latest', cpu: 0.1, memory: 100 } },
      };

      const big = validateSchema(doc, submissionSchema, undefined, 10 * 1024 * 1024);
      expect(big.every((e) => e.field === 'components.web.description')).to.equal(true);
      expect(big.some((e) => e.message === 'must be null or a string')).to.equal(false);

      const small = validateSchema(doc, submissionSchema);
      expect(small.map((e) => e.message)).to.deep.equal(['must be null or a string']);
    });
  });

});
