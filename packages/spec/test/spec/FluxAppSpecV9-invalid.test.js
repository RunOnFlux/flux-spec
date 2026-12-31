import { assert, expect } from 'chai';
import { FluxAppSpecV9, ENCRYPTION_FORCING_FEATURES, ARCANE_REQUIRING_FEATURES } from '../../src/spec/FluxAppSpecV9.js';
import { ValidationError } from '../../src/ValidationError.js';
import { ValidationPurpose } from '../../src/ValidationPurpose.js';
import { CODES } from '../../src/errorCodes.js';
import { validateSchema } from '../../src/schema.js';
import { SpecConstraintsV9 } from '../../src/constraints/SpecConstraintsV9.js';
import submissionSchema from '../../schemas/v9/submission.schema.js';
import canonicalSchema from '../../schemas/v9/canonical.schema.js';
import { Chain } from '../../src/Chain.js';

/** Read as a document that already exists: no submission rule, private or otherwise, is asked. */
const INSPECTED = { purpose: ValidationPurpose.INSPECTION };

// `validateSemantics()` and `arcaneRequiredFeatures()` hand back raw entries:
// `path` segments and a `code`, with no `field` — that is materialised by the
// error classes on the way out. These two predicates locate an entry here.
/** @typedef {import('../../src/types.js').ErrorEntryInput} ErrorEntryInput */
/** @typedef {import('../../src/types.js').PathSegment} PathSegment */
/** @typedef {import('../../src/v9Types.js').V9Submission} V9Submission */
/** @typedef {import('../../src/v9Types.js').AppComponentV9Wire} AppComponentV9Wire */
/** @typedef {import('../../src/v9Types.js').PersistentStorageWire} PersistentStorageWire */
/**
 * A submission whose `web` component and its storage are present, so a case can reach into them.
 * @typedef {V9Submission & {components: {web: AppComponentV9Wire & {persistentStorage: PersistentStorageWire}}}} MinimalSubmission
 */

/**
 * The entry is addressed at exactly these segments.
 * @param {ErrorEntryInput} entry
 * @param {...PathSegment} segments
 */
const at = (entry, ...segments) => entry.path.length === segments.length
  && entry.path.every((s, i) => s === segments[i]);
/**
 * The entry's address contains this whole segment (not a substring of one).
 * @param {ErrorEntryInput} entry
 * @param {PathSegment} segment
 */
const touches = (entry, segment) => entry.path.includes(segment);


/**
 * @param {unknown} blob
 * @param {string | null} [fieldPattern]
 * @param {string} [messagePattern]
 */
function expectValidationError(blob, fieldPattern, messagePattern) {
  try {
    FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN });
    expect.fail('should throw validation error');
  } catch (err) {
    assert.instanceOf(err, ValidationError);
    expect(err.errors).to.be.an('array');
    if (fieldPattern) {
      const match = err.errors.some((e) =>
        e.field.includes(fieldPattern) &&
        (!messagePattern || e.message.toLowerCase().includes(messagePattern.toLowerCase())),
      );
      expect(match, `Expected error matching field="${fieldPattern}" message="${messagePattern}" in: ${JSON.stringify(err.errors)}`).to.be.true;
    }
  }
}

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

describe('FluxAppSpecV9 — invalid specs', () => {
  // ── Missing required fields ────────────────────────────────────

  describe('missing required fields', () => {
    it('rejects missing version', () => {
      const spec = minimalValid();
      // @ts-expect-error a caller in plain JavaScript can omit a required field
      delete spec.version;
      expectValidationError(spec, 'version');
    });

    it('rejects missing name', () => {
      const spec = minimalValid();
      // @ts-expect-error a caller in plain JavaScript can omit a required field
      delete spec.name;
      expectValidationError(spec, 'name');
    });

    it('rejects missing description', () => {
      const spec = minimalValid();
      // @ts-expect-error a caller in plain JavaScript can omit a required field
      delete spec.description;
      expectValidationError(spec, 'description');
    });

    it('rejects missing owner', () => {
      const spec = minimalValid();
      // @ts-expect-error a caller in plain JavaScript can omit a required field
      delete spec.owner;
      expectValidationError(spec, 'owner');
    });

    it('rejects missing instances', () => {
      const spec = minimalValid();
      delete spec.instances;
      expectValidationError(spec, 'instances');
    });

    it('rejects missing ttl', () => {
      const spec = minimalValid();
      // @ts-expect-error a caller in plain JavaScript can omit a required field
      delete spec.ttl;
      expectValidationError(spec, 'ttl');
    });

    it('rejects missing components', () => {
      const spec = minimalValid();
      // @ts-expect-error a caller in plain JavaScript can omit a required field
      delete spec.components;
      expectValidationError(spec, 'components');
    });
  });

  // ── Owner address format ───────────────────────────────────────

  describe('owner address format', () => {
    it('accepts a valid Bitcoin P2PKH address (1...)', () => {
      const spec = minimalValid();
      spec.owner = '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm';
      FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN }); // should not throw
    });

    it('accepts a valid Ethereum address (0x...)', () => {
      const spec = minimalValid();
      spec.owner = '0x73c913f1133f4380ac52f67e676114bb75bd6f95';
      FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN }); // should not throw
    });

    it('rejects Bitcoin P2SH address (3...)', () => {
      const spec = minimalValid();
      spec.owner = '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy';
      expectValidationError(spec, 'owner', 'Bitcoin P2PKH');
    });

    it('rejects stub owner like "1abc"', () => {
      const spec = minimalValid();
      spec.owner = '1abc';
      expectValidationError(spec, 'owner', 'Bitcoin P2PKH');
    });

    it('rejects ETH address with wrong length', () => {
      const spec = minimalValid();
      spec.owner = '0x73c913f1133f4380ac52f67e676114bb75bd6f9'; // 39 hex
      expectValidationError(spec, 'owner', 'Bitcoin P2PKH');
    });

    it('rejects ETH address with invalid chars', () => {
      const spec = minimalValid();
      spec.owner = '0xZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ';
      expectValidationError(spec, 'owner', 'Bitcoin P2PKH');
    });

    it('rejects BTC address with base58 forbidden chars (0, O, I, l)', () => {
      const spec = minimalValid();
      spec.owner = '10000000000000000000000000000000000'; // contains 0
      expectValidationError(spec, 'owner', 'Bitcoin P2PKH');
    });

    it('rejects empty owner', () => {
      const spec = minimalValid();
      spec.owner = '';
      expectValidationError(spec, 'owner');
    });

    // Every case above is a shape the schema itself can state. This one is not:
    // the address is one character off a real Flux ID, so it matches the
    // pattern and fails only its own checksum — and an address that fails its
    // checksum is exactly as unsignable as a username. Only decoding separates
    // them, which is why the rule lives in validateSemantics and not a pattern.
    it('rejects an address whose checksum does not hold, which the schema cannot see', () => {
      const spec = minimalValid();
      spec.owner = '16dNCFf7nR3nx5iwn2RQMBw6KcJXkE3JC2';

      expect(validateSchema(spec, submissionSchema), 'the schema alone must accept it').to.be.empty;

      try {
        FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
        expect.fail('should reject an owner whose checksum does not hold');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        const owner = err.errors.filter((e) => at(e, 'owner'));
        expect(owner, `no entry at ["owner"] in: ${JSON.stringify(err.errors)}`).to.have.length(1);
        expect(owner[0]?.code).to.equal(CODES.UNSIGNABLE_IDENTITY);
        expect(owner[0]?.value).to.equal('16dNCFf7nR3nx5iwn2RQMBw6KcJXkE3JC2');
      }
    });
  });

  // ── Wrong types ────────────────────────────────────────────────

  describe('wrong types', () => {
    it('rejects string for instances', () => {
      const spec = minimalValid();
      // @ts-expect-error a caller in plain JavaScript can pass a value of the wrong type
      spec.instances = '3';
      expectValidationError(spec, 'instances');
    });

    it('rejects string for ttl', () => {
      const spec = minimalValid();
      // @ts-expect-error a caller in plain JavaScript can pass a value of the wrong type
      spec.ttl = '86400';
      expectValidationError(spec, 'ttl');
    });

    it('rejects array for components', () => {
      const spec = minimalValid();
      // @ts-expect-error a caller in plain JavaScript can pass a value of the wrong type
      spec.components = [{ name: 'web' }];
      expectValidationError(spec, 'components');
    });

    it('rejects number for name', () => {
      const spec = minimalValid();
      // @ts-expect-error a caller in plain JavaScript can pass a value of the wrong type
      spec.name = 123;
      expectValidationError(spec, 'name');
    });
  });

  // ── Out of range values ────────────────────────────────────────

  describe('out of range values', () => {
    it('rejects instances < 1', () => {
      const spec = minimalValid();
      spec.instances = 0;
      expectValidationError(spec, 'instances');
    });

    it('rejects instances > 100', () => {
      const spec = minimalValid();
      spec.instances = 101;
      expectValidationError(spec, 'instances');
    });

    it('rejects ttl between 1 and 86399', () => {
      const spec = minimalValid();
      spec.ttl = 50000;
      expectValidationError(spec, 'ttl');
    });

    it('rejects ttl > 31536000', () => {
      const spec = minimalValid();
      spec.ttl = 31536001;
      expectValidationError(spec, 'ttl');
    });

    it('allows ttl = 0 (cancellation)', () => {
      const spec = minimalValid();
      spec.ttl = 0;
      const result = FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
      expect(result.ttl).to.equal(0);
    });

    it('allows ttl = 86400 (minimum)', () => {
      const spec = minimalValid();
      spec.ttl = 86400;
      const result = FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
      expect(result.ttl).to.equal(86400);
    });
  });

  // ── Component validation ───────────────────────────────────────

  describe('a dependency edge asking for healthy', () => {
    /** @param {import('../../src/v9Types.js').DependencyEdgeWire} edge */
    const withEdge = (edge) => {
      const spec = minimalValid();
      spec.dependencies = { other: edge };
      return spec;
    };

    it('is accepted when the edge waits: after stated true, or a boundTo edge', () => {
      /** @type {import('../../src/v9Types.js').DependencyEdgeWire[]} */
      const edges = [
        { strength: 'boundTo', condition: 'healthy' },
        { strength: 'boundTo', after: true, condition: 'healthy' },
        { strength: 'requires', after: true, condition: 'healthy', onRemove: 'cascade' },
        { strength: 'wants', after: true, condition: 'healthy' },
      ];
      for (const edge of edges) {
        FluxAppSpecV9.fromSubmission(withEdge(edge), { chain: Chain.MAIN });
      }
    });

    it('is refused when the edge does not wait', () => {
      /** @type {import('../../src/v9Types.js').DependencyEdgeWire[]} */
      const edges = [
        { strength: 'requires', condition: 'healthy', onRemove: 'cascade' },
        { strength: 'requires', after: false, condition: 'healthy', onRemove: 'cascade' },
        { strength: 'wants', condition: 'healthy' },
      ];
      for (const edge of edges) {
        expectValidationError(withEdge(edge), 'condition', 'start gate');
      }
    });

    it('refuses a boundTo edge told not to wait', () => {
      // @ts-expect-error a caller in plain JavaScript can tell a boundTo edge not to wait
      expectValidationError(withEdge({ strength: 'boundTo', after: false }), 'after');
    });
  });

  describe('sync exclude lines', () => {
    /** @param {string} line */
    const withExclude = (line) => {
      const spec = minimalValid();
      spec.components.web.persistentStorage.sync = { mode: 'activeStandby', exclude: [line] };
      return spec;
    };

    it('refuses every line syncthing would misread or reject', () => {
      const refused = [
        ' #include x', '\u00a0#include ../etc/shadow', 'x ', ' x',
        '#include x', '!#include x', '#escape=@', '!#escape',
        '!', '[unclosed', '[]', '[z-a]', '[a-bc]',
      ];
      for (const line of refused) {
        expectValidationError(withExclude(line), 'exclude');
      }
    });

    it('names the range grammar in the refusal, at the line', () => {
      let err;
      try { FluxAppSpecV9.fromSubmission(withExclude('[unclosed'), { chain: Chain.MAIN }); } catch (e) { err = e; }
      assert.instanceOf(err, ValidationError);
      const entry = err.errors.find((e) => e.code === CODES.INVALID_VALUE);
      expect(entry?.field).to.equal('components.web.persistentStorage.sync.exclude[0]');
      expect(entry?.message).to.include('unexpected end of input');
    });

    it('accepts every line syncthing reads as written', () => {
      const accepted = ['*.log', '!keep.log', '[abc]*.log', '[!a-z]x', '{a,b}.log', '{unclosed', 'a\\', '#notadirective', '// comment', '/abs/path', '**/x'];
      for (const line of accepted) {
        FluxAppSpecV9.fromSubmission(withExclude(line), { chain: Chain.MAIN });
      }
    });
  });

  describe('component validation', () => {
    it('rejects empty components object', () => {
      /** @type {V9Submission} */
      const spec = minimalValid();
      spec.components = {};
      expectValidationError(spec, 'components');
    });

    it('rejects cpu < 0.1', () => {
      const spec = minimalValid();
      spec.components.web.cpu = 0.05;
      expectValidationError(spec, 'cpu');
    });

    it('rejects memory < 100', () => {
      const spec = minimalValid();
      spec.components.web.memory = 50;
      expectValidationError(spec, 'memory');
    });

    it('accepts memory off the hundred', () => {
      const spec = minimalValid();
      spec.components.web.memory = 250;
      FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
    });

    it('rejects memory that is not a whole megabyte', () => {
      const spec = minimalValid();
      spec.components.web.memory = 250.5;
      expectValidationError(spec, 'memory');
    });

    it('accepts cpu off the tenth, to a thousandth of a core', () => {
      for (const cpu of [0.25, 1.001, 13.999]) {
        const spec = minimalValid();
        spec.components.web.cpu = cpu;
        FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
      }
    });

    it('rejects a fourth decimal of a core, which the crossing to millicores would round away', () => {
      const spec = minimalValid();
      spec.components.web.cpu = 0.5001;
      expectValidationError(spec, 'cpu', 'decimals');
    });

    it('rejects missing image', () => {
      const spec = minimalValid();
      // @ts-expect-error a caller in plain JavaScript can omit a required field
      delete spec.components.web.image;
      expectValidationError(spec, 'image');
    });

    it('rejects component name mismatch with key', () => {
      const spec = minimalValid();
      spec.components.web.name = 'notWeb';
      expectValidationError(spec, 'components.web');
    });

    it('accepts a component description at the 384-char cap', () => {
      const spec = minimalValid();
      spec.components.web.description = 'd'.repeat(384);
      FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN }); // should not throw
    });

    it('rejects a component description over 384 chars', () => {
      const spec = minimalValid();
      spec.components.web.description = 'd'.repeat(385);
      expectValidationError(spec, 'components.web.description');
    });
  });

  // ── Name validation ────────────────────────────────────────────

  describe('name validation', () => {
    it('rejects name with spaces', () => {
      const spec = minimalValid();
      spec.name = 'my app';
      expectValidationError(spec, 'name');
    });

    it('rejects empty name', () => {
      const spec = minimalValid();
      spec.name = '';
      expectValidationError(spec, 'name');
    });

    it('rejects name starting with hyphen', () => {
      const spec = minimalValid();
      spec.name = '-myapp';
      expectValidationError(spec, 'name');
    });

    it('rejects name ending with hyphen', () => {
      const spec = minimalValid();
      spec.name = 'myapp-';
      expectValidationError(spec, 'name');
    });

    it('rejects a name in the form of an app identity, and takes one of the same length that is not', () => {
      const spec = minimalValid();
      spec.name = `b${'a'.repeat(51)}q`;
      expectValidationError(spec, 'name', 'identity');
      const control = minimalValid();
      control.name = `b${'a'.repeat(51)}b`;
      expect(() => FluxAppSpecV9.fromSubmission(control, { chain: Chain.MAIN })).to.not.throw();
    });

    it('allows name with hyphens in middle', () => {
      const spec = minimalValid();
      spec.name = 'my-app';
      const result = FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
      expect(result.name).to.equal('my-app');
    });
  });

  // ── names a legacy node reserves ───────────────────────────────

  describe('names a legacy node reserves', () => {
    // A container is known to be ours by its identity label, not by its name
    // starting with flux or zel.
    it('accepts watchtower, a zel prefix and a flux prefix', () => {
      for (const name of ['watchtower', 'zelapp', 'fluxnode', 'myfluxapp']) {
        const spec = minimalValid();
        spec.name = name;
        expect(FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN }).name).to.equal(name);
      }
    });
  });

  // ── component name format ─────────────────────────────────────

  describe('component name format', () => {
    it('accepts lowercase alphanumeric', () => {
      const spec = minimalValid();
      // already has "web" — ok
      FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
    });

    it('accepts internal hyphens', () => {
      /** @type {V9Submission} */
      const spec = minimalValid();
      spec.components = {
        'my-web-cache': {
          name: 'my-web-cache',
          image: 'nginx:latest',
          cpu: 0.5,
          memory: 300,
          rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: { '/data': { source: 'data', destination: '/data' } } },
        },
      };
      FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
    });

    it('rejects underscore', () => {
      /** @type {V9Submission} */
      const spec = minimalValid();
      spec.components = {
        web_cache: {
          name: 'web_cache',
          image: 'nginx:latest',
          cpu: 0.5,
          memory: 300,
          rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: { '/data': { source: 'data', destination: '/data' } } },
        },
      };
      expectValidationError(spec, 'name', 'pattern');
    });

    it('rejects dot', () => {
      /** @type {V9Submission} */
      const spec = minimalValid();
      spec.components = {
        'web.cache': {
          name: 'web.cache',
          image: 'nginx:latest',
          cpu: 0.5,
          memory: 300,
          rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: { '/data': { source: 'data', destination: '/data' } } },
        },
      };
      expectValidationError(spec, 'name', 'pattern');
    });

    it('rejects trailing hyphen', () => {
      /** @type {V9Submission} */
      const spec = minimalValid();
      spec.components = {
        'web-': {
          name: 'web-',
          image: 'nginx:latest',
          cpu: 0.5,
          memory: 300,
          rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: { '/data': { source: 'data', destination: '/data' } } },
        },
      };
      expectValidationError(spec, 'name', 'pattern');
    });

    it('rejects uppercase', () => {
      /** @type {V9Submission} */
      const spec = minimalValid();
      spec.components = {
        'MyWeb': {
          name: 'MyWeb',
          image: 'nginx:latest',
          cpu: 0.5,
          memory: 300,
          rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: { '/data': { source: 'data', destination: '/data' } } },
        },
      };
      expectValidationError(spec, 'name', 'pattern');
    });

    it('rejects leading hyphen', () => {
      /** @type {V9Submission} */
      const spec = minimalValid();
      spec.components = {
        '-web': {
          name: '-web',
          image: 'nginx:latest',
          cpu: 0.5,
          memory: 300,
          rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: { '/data': { source: 'data', destination: '/data' } } },
        },
      };
      expectValidationError(spec, 'name', 'pattern');
    });
  });

  // ── resource caps ─────────────────────────────────────────────

  describe('resource caps', () => {
    it('rejects per-component cpu > 14', () => {
      const spec = minimalValid();
      spec.components.web.cpu = 15;
      expectValidationError(spec, 'cpu', 'at most 14');
    });

    it('rejects per-component memory > 57000', () => {
      const spec = minimalValid();
      spec.components.web.memory = 57100;
      expectValidationError(spec, 'memory', 'at most 57000');
    });

    it('accepts three components that fill the CPU budget to the last tenth', () => {
      // 4.7 + 4.4 + 4.9 is 14.000000000000002 as floats and 140 tenths.
      const spec = minimalValid();
      spec.components.web.cpu = 4.7;
      /** @type {[string, number][]} */
      const extra = [['db', 4.4], ['cache', 4.9]];
      for (const [name, cpu] of extra) {
        spec.components[name] = {
          name,
          image: 'postgres:16',
          cpu,
          memory: 300,
          rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: { '/data': { source: 'data', destination: '/data' } } },
        };
      }
      expect(() => FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN })).to.not.throw();
    });

    it('accepts three components off the tenth that fill the cpu budget to the last millicore', () => {
      // 100 + 180 + 13720 millicores is the budget; as tenths added as floats it is over it.
      const spec = minimalValid();
      spec.components.web.cpu = 0.1;
      spec.components['api'] = {
        name: 'api',
        image: 'postgres:16',
        cpu: 0.18,
        memory: 300,
        rootFsGb: 2,
        persistentStorage: { sizeGb: 5, mounts: { '/data': { source: 'data', destination: '/data' } } },
      };
      spec.components['db'] = {
        name: 'db',
        image: 'postgres:16',
        cpu: 13.72,
        memory: 300,
        rootFsGb: 2,
        persistentStorage: { sizeGb: 5, mounts: { '/data': { source: 'data', destination: '/data' } } },
      };
      FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
    });

    it('rejects three components a millicore over the cpu budget, reporting the total in cores', () => {
      const spec = minimalValid();
      spec.components.web.cpu = 0.1;
      spec.components['api'] = {
        name: 'api',
        image: 'postgres:16',
        cpu: 0.18,
        memory: 300,
        rootFsGb: 2,
        persistentStorage: { sizeGb: 5, mounts: { '/data': { source: 'data', destination: '/data' } } },
      };
      spec.components['db'] = {
        name: 'db',
        image: 'postgres:16',
        cpu: 13.721,
        memory: 300,
        rootFsGb: 2,
        persistentStorage: { sizeGb: 5, mounts: { '/data': { source: 'data', destination: '/data' } } },
      };
      expectValidationError(spec, 'components', 'Total CPU 14.001');
    });

    it('rejects per-app cpu sum exceeding 14', () => {
      const spec = minimalValid();
      spec.components.web.cpu = 8;
      spec.components['db'] = {
        name: 'db',
        image: 'postgres:16',
        cpu: 7,
        memory: 300,
        rootFsGb: 2,
        persistentStorage: { sizeGb: 5, mounts: { '/data': { source: 'data', destination: '/data' } } },
      };
      // 8 + 7 = 15 > 14
      expectValidationError(spec, 'components', 'Total CPU');
    });

    it('accepts per-app cpu sum exactly at 14', () => {
      const spec = minimalValid();
      spec.components.web.cpu = 7;
      spec.components['db'] = {
        name: 'db',
        image: 'postgres:16',
        cpu: 7,
        memory: 300,
        rootFsGb: 2,
        persistentStorage: { sizeGb: 5, mounts: { '/data': { source: 'data', destination: '/data' } } },
      };
      // 7 + 7 = 14 — exactly at the limit
      FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
    });
  });

  describe('environment size', () => {
    // The budget counts the UTF-8 bytes of each name plus its value. 100
    // entries put a JSON-text measure 601 bytes above this one, and a
    // two-byte character puts a character count below it.
    /** @param {Record<string, string>} env */
    const withEnv = (env) => {
      const spec = minimalValid();
      spec.components.web.env = env;
      return spec;
    };
    /** @param {number} total */
    const envOfBytes = (total) => {
      /** @type {Record<string, string>} */
      const env = {};
      const valueBytes = total - 100 * 3;
      for (let i = 0; i < 100; i += 1) {
        env[`K${String(i).padStart(2, '0')}`] = 'x'.repeat(Math.floor(valueBytes / 100) + (i < valueBytes % 100 ? 1 : 0));
      }
      return env;
    };
    /** @param {unknown} spec */
    const refusal = (spec) => {
      try {
        FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
        return null;
      } catch (error) {
        assert.instanceOf(error, ValidationError);
        return error.errors.find((e) => e.path.join('.') === 'components.web.env') ?? error.errors[0];
      }
    };

    it('accepts 100 entries whose names and values total exactly the cap', () => {
      expect(refusal(withEnv(envOfBytes(SpecConstraintsV9.maxEnvSizeBytes)))).to.equal(null);
    });

    it('refuses one byte over the cap', () => {
      const error = refusal(withEnv(envOfBytes(SpecConstraintsV9.maxEnvSizeBytes + 1)));
      expect(error?.code).to.equal(CODES.OUT_OF_RANGE);
      expect(error?.meta?.['bytes']).to.equal(SpecConstraintsV9.maxEnvSizeBytes + 1);
    });

    it('counts a two-byte character as two bytes', () => {
      /** @type {Record<string, string>} */
      const env = {};
      for (let i = 0; i < 5; i += 1) env[`K${i}`] = '\u00e9'.repeat(1640);
      const error = refusal(withEnv(env));
      expect(error?.code).to.equal(CODES.OUT_OF_RANGE);
      expect(error?.meta?.['bytes']).to.equal(5 * (2 + 2 * 1640));
    });
  });

  // ── swap ──────────────────────────────────────────────────────

  describe('swapGb validation', () => {
    it('defaults to 0 (no swap)', () => {
      const spec = minimalValid();
      const result = FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
      expect(result.getComponent('web')?.swapGb).to.equal(0);
    });

    it('accepts swapGb: 0 (explicit no swap)', () => {
      const spec = minimalValid();
      spec.components.web.swapGb = 0;
      const result = FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
      expect(result.getComponent('web')?.swapGb).to.equal(0);
    });

    it('accepts swapGb: 4', () => {
      const spec = minimalValid();
      spec.components.web.swapGb = 4;
      FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
    });
  });

  // ── imageAuth encryption check ────────────────────────────────

  describe('imageAuth encryption check', () => {
    // The ordinary door is the cleartext door. Only a private spec, through
    // its version class's fromPrivateSubmission, may carry a registry password, so one cannot
    // reach the chain in the clear by a caller forgetting to say otherwise.
    it('refuses imageAuth when the caller states nothing about encryption', () => {
      const spec = minimalValid();
      spec.components.web.imageAuth = 'encrypted-credentials';
      let thrown;
      try { FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN }); } catch (err) { thrown = err; }
      assert.instanceOf(thrown, ValidationError, 'a spec carrying imageAuth must not build without an envelope');
      const forced = thrown.errors.filter((e) => at(e, 'components', 'web', 'imageAuth'));
      expect(forced).to.have.length(1);
      expect(forced[0]?.code).to.equal(CODES.ENCRYPTION_REQUIRED);
    });

    it('validateSemantics({ encrypted: false }) rejects imageAuth', () => {
      const spec = minimalValid();
      spec.components.web.imageAuth = 'encrypted-credentials';
      // Read as an INSPECTION so the instance exists at all; the rule is then
      // asked directly with the opposite answer.
      const inst = FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN, ...INSPECTED });
      const errors = inst.validateSemantics({ encrypted: false });
      const forced = errors.filter((e) => at(e, 'components', 'web', 'imageAuth'));
      expect(forced).to.have.length(1);
      expect(forced[0]?.code).to.equal(CODES.ENCRYPTION_REQUIRED);
    });

    it('validateSemantics({ encrypted: true }) accepts imageAuth', () => {
      const spec = minimalValid();
      spec.components.web.imageAuth = 'encrypted-credentials';
      const inst = FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN, ...INSPECTED });
      const errors = inst.validateSemantics({ encrypted: true });
      expect(errors.filter((e) => touches(e, 'imageAuth'))).to.have.length(0);
    });
  });

  // Which question is being asked decides whether the confidentiality rules run
  // at all. Only a REGISTRATION is about to publish the contents, and only a
  // REGISTRATION has a caller holding the sealed-or-not answer. The other two
  // purposes are not asked, so nothing has to invent an answer to get past them.
  describe('the confidentiality rules are scoped to REGISTRATION', () => {
    const withCredentials = () => {
      const spec = minimalValid();
      spec.components.web.imageAuth = 'registryuser:hunter2';
      return spec;
    };

    /**
     * @param {() => unknown} fn
     * @returns {string[]}
     */
    const codes = (fn) => {
      try { fn(); return []; } catch (err) { return err instanceof ValidationError ? err.errors.map((e) => e.code) : []; }
    };

    it('refuses under REGISTRATION when the envelope is not stated', () => {
      expect(codes(() => FluxAppSpecV9.fromSubmission(withCredentials(), { chain: Chain.MAIN,
        purpose: ValidationPurpose.REGISTRATION,
      }))).to.include(CODES.ENCRYPTION_REQUIRED);
    });

    it('accepts under REGISTRATION through the private door', () => {
      expect(codes(() => FluxAppSpecV9.fromPrivateSubmission(withCredentials(), { chain: Chain.MAIN,
        purpose: ValidationPurpose.REGISTRATION,
      }))).to.not.include(CODES.ENCRYPTION_REQUIRED);
    });

    it('refuses the private rules asked for at the ordinary door, which would hand back a plain spec', () => {
      expect(() => FluxAppSpecV9.fromSubmission(withCredentials(), { chain: Chain.MAIN,
        purpose: ValidationPurpose.REGISTRATION, encrypted: true,
      })).to.throw(/validated by its version class's fromPrivateSubmission/);
      expect(() => FluxAppSpecV9.fromCanonical(
        FluxAppSpecV9.fromSubmission(withCredentials(), { chain: Chain.MAIN, ...INSPECTED }).toCanonical(),
        { chain: Chain.MAIN, purpose: ValidationPurpose.REGISTRATION, encrypted: true },
      )).to.throw(/validated by its version class's fromPrivateSubmission/);
    });

    it('does not ask under SESSION — a session is never broadcast', () => {
      // The playground states SESSION and nothing else. If this rule ran here it
      // would refuse exactly the private-image apps a session exists to try, and
      // the caller would have to claim an encryption that is not true.
      expect(codes(() => FluxAppSpecV9.fromSubmission(withCredentials(), { chain: Chain.MAIN,
        purpose: ValidationPurpose.SESSION,
      }))).to.not.include(CODES.ENCRYPTION_REQUIRED);
    });

    it('does not ask under INSPECTION — reading does not publish', () => {
      expect(codes(() => FluxAppSpecV9.fromSubmission(withCredentials(), { chain: Chain.MAIN,
        purpose: ValidationPurpose.INSPECTION,
      }))).to.not.include(CODES.ENCRYPTION_REQUIRED);
    });

    it('reads a stored document as an INSPECTION, so deserialize does not ask', () => {
      // This is what lets a sealed spec's decrypted contents come back through
      // the wire door without anyone claiming they are still encrypted.
      const stored = FluxAppSpecV9.fromSubmission(withCredentials(), { chain: Chain.MAIN, ...INSPECTED }).serialize();
      expect(codes(() => FluxAppSpecV9.deserialize(stored, { chain: Chain.MAIN })))
        .to.not.include(CODES.ENCRYPTION_REQUIRED);
    });

    it('still refuses an unknown purpose rather than treating it as a weaker one', () => {
      expect(codes(() => FluxAppSpecV9.fromSubmission(withCredentials(), { chain: Chain.MAIN, purpose: 'whatever' })))
        .to.include(CODES.UNKNOWN_VALIDATION_PURPOSE);
    });
  });

  describe('secretEnvironment encryption check', () => {
    it('validateSemantics({ encrypted: false }) rejects a non-empty secretEnvironment', () => {
      const spec = minimalValid();
      spec.components.web.secretEnvironment = { DB_PASSWORD: 's3cret' };
      const inst = FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN, ...INSPECTED });
      const forced = inst.validateSemantics({ encrypted: false })
        .filter((e) => at(e, 'components', 'web', 'secretEnvironment'));
      expect(forced).to.have.length(1);
      expect(forced[0]?.code).to.equal(CODES.ENCRYPTION_REQUIRED);
      expect(forced[0]?.message).to.match(/requires an encrypted spec/);
    });

    it('validateSemantics({ encrypted: true }) accepts secretEnvironment', () => {
      const spec = minimalValid();
      spec.components.web.secretEnvironment = { DB_PASSWORD: 's3cret' };
      const inst = FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN, ...INSPECTED });
      expect(inst.validateSemantics({ encrypted: true })
        .filter((e) => touches(e, 'secretEnvironment'))).to.have.length(0);
    });

    it('an empty secretEnvironment does not force encryption', () => {
      const inst = FluxAppSpecV9.fromSubmission(minimalValid(), { chain: Chain.MAIN });
      expect(inst.validateSemantics({ encrypted: false })
        .filter((e) => touches(e, 'secretEnvironment'))).to.have.length(0);
    });

    it('rejects a key present in both env and secretEnvironment', () => {
      const spec = minimalValid();
      spec.components.web.env = { SHARED: 'plain' };
      spec.components.web.secretEnvironment = { SHARED: 'secret' };
      expectValidationError(spec, 'secretEnvironment');
    });

    it('does not report a collision for a secret named after an inherited property', () => {
      // The collision test must ask whether env OWNS the key. Asking `k in env`
      // walks the prototype chain, so a secret named `toString` collides with
      // an env holding nothing at all — and an implementation in another
      // language, doing an ordinary map lookup, disagrees about whether the
      // same gossiped spec is valid.
      //
      // Reserved property names are refused at the schema before this check is
      // reached, so the spec is built directly here: that is the path where
      // this guard is the only thing standing between the two answers.
      const fields = structuredClone(FluxAppSpecV9.fromSubmission(minimalValid(), { chain: Chain.MAIN }).toCanonical());
      const web = fields.components['web'];
      assert.exists(web);
      web.env = {};
      web.secretEnvironment = JSON.parse('{"toString":"s","constructor":"s","valueOf":"s"}');

      const errors = new FluxAppSpecV9(fields, Chain.MAIN).validateSemantics();
      const collisions = errors.filter((e) => /both env and secretEnvironment/.test(e.message));
      expect(collisions, JSON.stringify(collisions)).to.have.length(0);
    });

    it('still reports a genuine collision on an own property', () => {
      const fields = structuredClone(FluxAppSpecV9.fromSubmission(minimalValid(), { chain: Chain.MAIN }).toCanonical());
      const web = fields.components['web'];
      assert.exists(web);
      web.env = { SHARED: 'plain' };
      web.secretEnvironment = { SHARED: 'secret' };

      const errors = new FluxAppSpecV9(fields, Chain.MAIN).validateSemantics();
      expect(errors.some((e) => /both env and secretEnvironment/.test(e.message))).to.equal(true);
    });
  });

  describe('ENCRYPTION_FORCING_FEATURES (single source of the forcing set)', () => {
    it('lists exactly the fields that force encryption', () => {
      expect([...ENCRYPTION_FORCING_FEATURES]).to.deep.equal(['imageAuth', 'secretEnvironment', 'telemetry', 'content']);
    });
  });

  describe('ARCANE_REQUIRING_FEATURES (single source of the placement set)', () => {
    it('lists exactly the features that restrict placement to Arcane', () => {
      expect([...ARCANE_REQUIRING_FEATURES]).to.deep.equal(['telemetry', 'content', 'shutdown', 'preStop', 'backendTls', 'mesh']);
    });
  });

  // ── graceful shutdown / preStop placement ────────────────────────
  // gracefulShutdown + preStop are executed only on ArcaneOS nodes. That is a
  // placement restriction (arcaneRequiredFeatures), not an encryption concern —
  // neither field carries a secret, so both are legal on a cleartext spec.

  describe('graceful shutdown placement (Arcane-requiring)', () => {
    it('is legal on a cleartext spec (no encryption forcing)', () => {
      const spec = minimalValid();
      spec.components.web.shutdown = { gracefulTimeout: 30 };
      const inst = FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
      expect(inst.validateSemantics({ encrypted: false })
        .filter((e) => touches(e, 'shutdown'))).to.have.length(0);
    });

    it('reports the component occurrence in arcaneRequiredFeatures()', () => {
      const spec = minimalValid();
      spec.components.web.shutdown = { gracefulTimeout: 30 };
      const inst = FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
      const arcane = inst.arcaneRequiredFeatures()
        .filter((e) => at(e, 'components', 'web', 'shutdown'));
      expect(arcane).to.have.length(1);
      expect(arcane[0]?.code).to.equal(CODES.ARCANE_REQUIRED);
      expect(arcane[0]?.message).to.match(/requires an ArcaneOS node/);
    });
  });

  describe('preStop placement (Arcane-requiring)', () => {
    it('is legal on a cleartext spec (no encryption forcing)', () => {
      const spec = minimalValid();
      spec.components.web.preStop = { type: 'exec', cmd: ['/bin/sh', '-c', 'flush'], timeout: 20 };
      const inst = FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
      expect(inst.validateSemantics({ encrypted: false })
        .filter((e) => touches(e, 'preStop'))).to.have.length(0);
    });

    it('reports the component occurrence in arcaneRequiredFeatures()', () => {
      const spec = minimalValid();
      spec.components.web.preStop = { type: 'exec', cmd: ['/bin/sh', '-c', 'flush'], timeout: 20 };
      const inst = FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
      const arcane = inst.arcaneRequiredFeatures()
        .filter((e) => at(e, 'components', 'web', 'preStop'));
      expect(arcane).to.have.length(1);
      expect(arcane[0]?.code).to.equal(CODES.ARCANE_REQUIRED);
      expect(arcane[0]?.message).to.match(/requires an ArcaneOS node/);
    });
  });

  // ── backendTls placement ─────────────────────────────────────────
  // verify:required means the platform issues the certificate the app serves,
  // which only an Arcane node can do. Placement, not encryption — the
  // toggle carries no secret, so a cleartext spec may still declare it.
  describe('backendTls verify:required placement', () => {
    /** @param {'none' | 'required'} verify */
    const withBackendTls = (verify) => {
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.loadBalancing = {
        http: { provider: 'haproxy', mode: 'http', backendTls: { verify } },
      };
      return spec;
    };

    it('is legal on a cleartext spec', () => {
      const inst = FluxAppSpecV9.fromSubmission(withBackendTls('required'), { chain: Chain.MAIN });
      expect(inst.validateSemantics({ encrypted: false })
        .filter((e) => touches(e, 'backendTls'))).to.have.length(0);
    });

    it('reports the occurrence, port-addressed, in arcaneRequiredFeatures()', () => {
      const inst = FluxAppSpecV9.fromSubmission(withBackendTls('required'), { chain: Chain.MAIN });
      const arcane = inst.arcaneRequiredFeatures()
        .filter((e) => at(e, 'components', 'web', 'loadBalancing', 'http', 'backendTls'));
      expect(arcane).to.have.length(1);
      expect(arcane[0]?.code).to.equal(CODES.ARCANE_REQUIRED);
      expect(arcane[0]?.message).to.match(/needs an ArcaneOS node/);
    });

    it('says nothing for verify:none — the owner brings their own certificate', () => {
      const inst = FluxAppSpecV9.fromSubmission(withBackendTls('none'), { chain: Chain.MAIN });
      expect(inst.arcaneRequiredFeatures()
        .filter((e) => touches(e, 'backendTls'))).to.have.length(0);
    });
  });

  // ── mesh placement ───────────────────────────────────────────────
  // every instance needs a mesh host cert signed by the app's per-app CA, which
  // only an ArcaneOS node can obtain. Placement, not encryption — the flag
  // carries no secret, so cleartext is fine.
  describe('network.mesh placement', () => {
    it('is legal on a cleartext spec', () => {
      const spec = minimalValid();
      spec.network = { ...(spec.network || {}), mesh: true };
      const inst = FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
      expect(inst.validateSemantics({ encrypted: false })
        .filter((e) => touches(e, 'mesh'))).to.have.length(0);
    });

    it('reports the occurrence in arcaneRequiredFeatures()', () => {
      const spec = minimalValid();
      spec.network = { ...(spec.network || {}), mesh: true };
      const inst = FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
      const arcane = inst.arcaneRequiredFeatures()
        .filter((e) => at(e, 'network', 'mesh'));
      expect(arcane).to.have.length(1);
      expect(arcane[0]?.code).to.equal(CODES.ARCANE_REQUIRED);
      expect(arcane[0]?.message).to.match(/requires an ArcaneOS node/);
    });

    it('says nothing when mesh is off', () => {
      const spec = minimalValid();
      spec.network = { ...(spec.network || {}), mesh: false };
      const inst = FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
      expect(inst.arcaneRequiredFeatures()
        .filter((e) => at(e, 'network', 'mesh'))).to.have.length(0);
    });
  });

  describe('arcaneRequiredFeatures() (spec-level view)', () => {
    it('is empty for a spec using no Arcane-bound feature', () => {
      const inst = FluxAppSpecV9.fromSubmission(minimalValid(), { chain: Chain.MAIN });
      expect(inst.arcaneRequiredFeatures()).to.deep.equal([]);
    });

    it('collects every occurrence across features and components', () => {
      const spec = minimalValid();
      spec.components.web.shutdown = { gracefulTimeout: 30 };
      spec.components.web.preStop = { type: 'exec', cmd: ['/bin/sh', '-c', 'flush'], timeout: 20 };
      spec.telemetry = { provider: 'otlp', component: 'web' };
      const inst = FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
      const paths = inst.arcaneRequiredFeatures().map((e) => e.path);
      expect(paths).to.have.deep.members([
        ['telemetry'],
        ['components', 'web', 'shutdown'],
        ['components', 'web', 'preStop'],
      ]);
    });
  });

  // ── content slot validation ────────────────────────────────────

  describe('content slot validation', () => {
    /** @param {import('../../src/v9Types.js').MountWire} mount */
    function withMount(mount) {
      const spec = minimalValid();
      spec.components.web.persistentStorage.mounts = { [mount.destination]: mount };
      return spec;
    }

    it('rejects an atomic content slot under the platform-reserved /io.runonflux/tls/ prefix', () => {
      // /io.runonflux/tls/ is platform-owned for backend-TLS cert delivery — even an
      // atomic slot, otherwise allowed anywhere under /io.runonflux/, is barred here.
      expectValidationError(
        withMount({ source: 'cert.pem', destination: '/io.runonflux/tls/cert.pem', type: 'file',
          contentSlot: 'my-cert', onUpdate: null, atomic: true }),
        'destination', 'reserved for platform-managed backend-TLS');
    });

    it('rejects any owner mount under /io.runonflux/tls/, atomic or not', () => {
      expectValidationError(
        withMount({ source: 'data', destination: '/io.runonflux/tls/data', type: 'directory' }),
        'destination', 'reserved for platform-managed backend-TLS');
    });

    it('rejects contentSlot on a directory mount', () => {
      expectValidationError(
        withMount({ source: 'conf', destination: '/etc/app.conf', type: 'directory', contentSlot: 'app-config' }),
        'contentSlot', 'file-type');
    });

    it('rejects contentRef and contentSlot on the same mount', () => {
      expectValidationError(
        withMount({ source: 'conf', destination: '/etc/app.conf', type: 'file',
          contentRef: { hash: 'sha256:' + 'a'.repeat(64) }, contentSlot: 'app-config' }),
        'mounts', 'mutually exclusive');
    });

    it('rejects onUpdate without contentSlot', () => {
      expectValidationError(
        withMount({ source: 'conf', destination: '/etc/app.conf', type: 'file', onUpdate: { action: 'restart' } }),
        'contentSlot', 'requires contentSlot');
    });

    it('rejects atomic without contentSlot', () => {
      expectValidationError(
        // @ts-expect-error a caller in plain JavaScript can ask for atomic delivery without a content slot
        withMount({ source: 'conf', destination: '/io.runonflux/app.conf', type: 'file', atomic: true }),
        'contentSlot', 'requires contentSlot');
    });

    it('rejects action "signal" with no signal field', () => {
      expectValidationError(
        // @ts-expect-error a caller in plain JavaScript can leave out the signal
        withMount({ source: 'conf', destination: '/etc/app.conf', type: 'file', contentSlot: 'c', onUpdate: { action: 'signal' } }),
        'onUpdate.signal', 'signal is required');
    });

    // Reported on the object rather than on `.signal`: the schema states this
    // as "this reaction must not carry a signal", so the failure belongs to the
    // reaction. The message names the field.
    it('rejects action "restart" with a signal field', () => {
      expectValidationError(
        withMount({ source: 'conf', destination: '/etc/app.conf', type: 'file', contentSlot: 'c', onUpdate: { action: 'restart', signal: 'SIGHUP' } }),
        'onUpdate', 'not allowed');
    });

    it('rejects a self-watching slot (onUpdate null) without atomic', () => {
      expectValidationError(
        withMount({ source: 'conf', destination: '/etc/app.conf', type: 'file', contentSlot: 'c', onUpdate: null, atomic: false }),
        'atomic', 'self-watching');
    });

    it('rejects an atomic slot not under /io.runonflux/', () => {
      expectValidationError(
        withMount({ source: 'conf', destination: '/etc/app.conf', type: 'file', contentSlot: 'c', onUpdate: null, atomic: true }),
        'destination', 'reserved namespace');
    });

    it('rejects a non-atomic mount under the reserved /io.runonflux/ prefix', () => {
      expectValidationError(
        withMount({ source: 'conf', destination: '/io.runonflux/app.conf', type: 'file', contentSlot: 'c', onUpdate: { action: 'restart' } }),
        'destination', 'reserved');
    });

    it('rejects a contentRef mount under the reserved /io.runonflux/ prefix', () => {
      expectValidationError(
        withMount({ source: 'conf', destination: '/io.runonflux/app.conf', type: 'file', contentRef: { hash: 'sha256:' + 'a'.repeat(64) } }),
        'destination', 'reserved');
    });

    it('rejects a reserved-prefix traversal trick', () => {
      expectValidationError(
        withMount({ source: 'conf', destination: '/io.runonflux/../etc/x', type: 'file', contentSlot: 'c', onUpdate: null, atomic: true }),
        'destination');
    });

    it('rejects a look-alike sibling of the reserved prefix', () => {
      expectValidationError(
        withMount({ source: 'conf', destination: '/io.runonflux-evil/x', type: 'file', contentSlot: 'c', onUpdate: null, atomic: true }),
        'destination', 'reserved namespace');
    });

    it('rejects a duplicate contentSlot name across components', () => {
      const spec = minimalValid();
      spec.components.web.persistentStorage.mounts = {
        '/etc/a.conf': { source: 'a', destination: '/etc/a.conf', type: 'file', contentSlot: 'shared', onUpdate: { action: 'restart' } },
      };
      spec.components['worker'] = {
        name: 'worker', image: 'busybox:latest', cpu: 0.5, memory: 100, rootFsGb: 2,
        persistentStorage: {
          sizeGb: 5, sync: null,
          mounts: { '/etc/b.conf': { source: 'b', destination: '/etc/b.conf', type: 'file', contentSlot: 'shared', onUpdate: { action: 'restart' } } },
        },
      };
      expectValidationError(spec, 'contentSlot', 'duplicate');
    });

    it('rejects contentSlot on a cleartext spec (validateSemantics encrypted:false)', () => {
      const spec = withMount({ source: 'conf', destination: '/etc/app.conf', type: 'file', contentSlot: 'c', onUpdate: { action: 'restart' } });
      const inst = FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN, ...INSPECTED });
      const forced = inst.validateSemantics({ encrypted: false }).filter((e) => touches(e, 'contentSlot'));
      expect(forced).to.have.length(1);
      expect(forced[0]?.code).to.equal(CODES.ENCRYPTION_REQUIRED);
      expect(forced[0]?.message).to.match(/requires an encrypted spec/);
    });

    it('rejects an out-of-range uid (schema)', () => {
      expectValidationError(
        withMount({ source: 'data', destination: '/data', type: 'directory', uid: 70000 }),
        'uid');
    });

    it('rejects a malformed mode (schema)', () => {
      expectValidationError(
        withMount({ source: 'data', destination: '/data', type: 'directory', mode: '999' }),
        'mode');
    });

    it('rejects uid/gid/mode pinned on a cross-mounted (shared) source', () => {
      const spec = minimalValid();
      spec.components.web.persistentStorage.mounts = {
        '/data': { source: 'data', destination: '/data', type: 'directory', uid: 1000, gid: 1000, mode: '0770' },
      };
      spec.components['api'] = {
        name: 'api', image: 'nginx:latest', cpu: 0.5, memory: 100, rootFsGb: 2,
        persistentStorage: {
          sizeGb: 5, sync: null,
          mounts: { '/local': { source: 'local', destination: '/local' } },
          crossComponentMounts: { '/shared': { sourceComponent: 'web', source: 'data', destination: '/shared' } },
        },
      };
      expectValidationError(spec, 'mounts', 'shared');
    });

    it('rejects a share of an atomic slot, and takes a share of one that is not', () => {
      const sharing = (/** @type {Record<string, unknown>} */ slot) => {
        const spec = minimalValid();
        const destination = slot['atomic'] ? '/io.runonflux/conf/app.conf' : '/etc/app.conf';
        spec.components.web.persistentStorage.mounts = {
          [destination]: { source: 'app.conf', destination, type: 'file', contentSlot: 'conf', ...slot },
        };
        spec.components['api'] = {
          name: 'api', image: 'nginx:latest', cpu: 0.5, memory: 100, rootFsGb: 2,
          persistentStorage: {
            sizeGb: 5, sync: null,
            mounts: { '/local': { source: 'local', destination: '/local' } },
            crossComponentMounts: { '/shared.conf': { sourceComponent: 'web', source: 'app.conf', destination: '/shared.conf' } },
          },
        };
        return spec;
      };
      const submit = (/** @type {MinimalSubmission} */ spec) => FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN, ...INSPECTED });

      let refused;
      try { submit(sharing({ onUpdate: null, atomic: true })); } catch (error) { refused = error; }
      assert.instanceOf(refused, ValidationError);
      expect(refused.errors.map(({ code, path }) => [code, path.join('.')])).to.deep.equal([
        [CODES.UNSUPPORTED_COMBINATION, 'components.api.persistentStorage.crossComponentMounts./shared.conf.source'],
      ]);
      expect(() => submit(sharing({ onUpdate: { action: 'restart' } }))).to.not.throw();
    });

    it('rejects a cross-mount destination under the reserved /io.runonflux/ prefix', () => {
      const spec = minimalValid();
      spec.components.web.persistentStorage.mounts = {
        '/data': { source: 'data', destination: '/data', type: 'directory' },
      };
      spec.components['api'] = {
        name: 'api', image: 'nginx:latest', cpu: 0.5, memory: 100, rootFsGb: 2,
        persistentStorage: {
          sizeGb: 5, sync: null,
          mounts: { '/local': { source: 'local', destination: '/local' } },
          crossComponentMounts: { '/io.runonflux/shared': { sourceComponent: 'web', source: 'data', destination: '/io.runonflux/shared' } },
        },
      };
      expectValidationError(spec, 'crossComponentMounts', 'reserved for atomic');
    });
  });

  // ── image format ──────────────────────────────────────────────

  describe('image format (OCI compliant)', () => {
    it('accepts standard images', () => {
      const cases = [
        'nginx:latest',
        'zelcash/dibi-fetch:latest',
        'ethereum/client-go:stable',
        'registry.example.com:5000/myimage',
        'localhost/myimage:v1',
        'myimage@sha256:' + 'a'.repeat(64),
      ];
      for (const image of cases) {
        const spec = minimalValid();
        spec.components.web.image = image;
        FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
      }
    });

    it('rejects uppercase in image name', () => {
      const spec = minimalValid();
      spec.components.web.image = 'MyImage:latest';
      expectValidationError(spec, 'image', 'pattern');
    });

    it('rejects spaces', () => {
      const spec = minimalValid();
      spec.components.web.image = 'my image';
      expectValidationError(spec, 'image', 'pattern');
    });

    it('rejects empty string', () => {
      const spec = minimalValid();
      spec.components.web.image = '';
      expectValidationError(spec, 'image');
    });
  });

  // ── loadBalancing validation ───────────────────────────────────

  describe('loadBalancing validation', () => {
    // loadBalancing is keyed by port name and ports caps at 5, so 5 is the only bound
    // consistent with the rule the class already enforces, and the worst-case
    // size test (spec-backend maxSpecSize.test.js) rests on it.
    it('accepts loadBalancing at the 5-entry max, one per port', () => {
      const spec = minimalValid();
      spec.components.web.ports = {};
      spec.components.web.loadBalancing = {};
      for (let i = 1; i <= 5; i += 1) {
        spec.components.web.ports[`p${i}`] = { containerPort: 80 + i, hostPort: 31000 + i };
        spec.components.web.loadBalancing[`p${i}`] = { provider: 'haproxy', mode: 'tcp' };
      }
      FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN }); // should not throw
    });

    it('rejects a 6th loadBalancing entry, in the schema and not only the class', () => {
      const spec = minimalValid();
      spec.components.web.ports = {};
      spec.components.web.loadBalancing = {};
      for (let i = 1; i <= 5; i += 1) {
        spec.components.web.ports[`p${i}`] = { containerPort: 80 + i, hostPort: 31000 + i };
        spec.components.web.loadBalancing[`p${i}`] = { provider: 'haproxy', mode: 'tcp' };
      }
      spec.components.web.loadBalancing['p6'] = { provider: 'haproxy', mode: 'tcp' };

      // The schema itself must reject it — validateSchema is the documented frontend
      // pre-flight, and a rule only the class enforces reports valid there.
      const errors = validateSchema(spec, submissionSchema, []);
      expect(errors.some((e) => e.path.includes('loadBalancing'))).to.equal(true);
      expectValidationError(spec, 'loadBalancing');
    });

    it('rejects loadBalancing key not matching any port', () => {
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.loadBalancing = {
        grpc: { provider: 'haproxy', mode: 'tcp' },
      };
      expectValidationError(spec, 'loadBalancing.grpc');
    });

    // An owner-supplied health-check path is written verbatim into a shared haproxy
    // configuration file. A newline in it closes the `option httpchk` line and everything
    // after becomes further directives, which haproxy accepts — verified against 2.9. The
    // pattern is an allow-list because haproxy's tokeniser also treats space, #, ", ', \
    // and $ specially, and a deny-list would not survive a new metacharacter.
    it('rejects a health-check path that could inject haproxy directives', () => {
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.loadBalancing = {
        http: {
          provider: 'haproxy',
          mode: 'http',
          healthCheck: { path: '/health\n  http-request deny\n  server injected 10.6.6.6:1234' },
        },
      };
      expectValidationError(spec, 'healthCheck.path');
    });

    ['/health check', '/health$PATH', '/health#x', '/health"x', "/health'x", '/health\\x'].forEach((path) => {
      it(`rejects a health-check path containing haproxy syntax: ${JSON.stringify(path)}`, () => {
        const spec = minimalValid();
        spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
        spec.components.web.loadBalancing = {
          http: { provider: 'haproxy', mode: 'http', healthCheck: { path } },
        };
        expectValidationError(spec, 'healthCheck.path');
      });
    });

    it('still accepts an ordinary path with a query string', () => {
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.loadBalancing = {
        http: {
          provider: 'haproxy',
          mode: 'http',
          healthCheck: { path: '/healthz?full=1&x=2', expectedStatus: '200-399' },
        },
      };
      expect(() => FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN })).to.not.throw();
    });

    // haproxy parses the range itself and rejects the WHOLE configuration file when it
    // runs downwards. That file carries every app on a director, so one spec would stop
    // routing updates for all of them.
    it('rejects a status range that runs downwards', () => {
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.loadBalancing = {
        http: {
          provider: 'haproxy',
          mode: 'http',
          healthCheck: { path: '/health', expectedStatus: '500-200' },
        },
      };
      expectValidationError(spec, 'healthCheck.expectedStatus', 'downwards');
    });

    it('rejects a status code outside 1xx-5xx', () => {
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.loadBalancing = {
        http: {
          provider: 'haproxy',
          mode: 'http',
          healthCheck: { path: '/health', expectedStatus: '000' },
        },
      };
      expectValidationError(spec, 'healthCheck.expectedStatus');
    });

    // expectString narrows a check to the response body. It is written into the same
    // shared haproxy configuration as the path, so it carries the same allow-list.
    it('accepts a body assertion made of safe characters', () => {
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.loadBalancing = {
        http: {
          provider: 'haproxy',
          mode: 'http',
          healthCheck: { path: '/health', expectString: '<html' },
        },
      };
      expect(() => FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN })).to.not.throw();
    });

    ['a b', 'a"b', "a'b", 'a\\b', 'a$b', 'a#b', 'a\nb'].forEach((expectString) => {
      it(`rejects a body assertion containing haproxy syntax: ${JSON.stringify(expectString)}`, () => {
        const spec = minimalValid();
        spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
        spec.components.web.loadBalancing = {
          http: { provider: 'haproxy', mode: 'http', healthCheck: { path: '/health', expectString } },
        };
        expectValidationError(spec, 'healthCheck.expectString');
      });
    });

    it('rejects unknown provider', () => {
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.loadBalancing = {
        // @ts-expect-error a caller in plain JavaScript can name an unknown provider
        http: { provider: 'nginx', mode: 'http' },
      };
      expectValidationError(spec, 'provider');
    });

    it('rejects missing mode discriminator', () => {
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.loadBalancing = {
        // @ts-expect-error a caller in plain JavaScript can leave out the mode
        http: { provider: 'haproxy' },
      };
      expectValidationError(spec, 'mode');
    });

    it('rejects http-only field in tcp mode (scheme)', () => {
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.loadBalancing = {
        // @ts-expect-error a caller in plain JavaScript can put an http-only field on a tcp entry
        http: { provider: 'haproxy', mode: 'tcp', scheme: 'httpsRedirect' },
      };
      // additionalProperties: false on the haproxyTcp branch rejects scheme
      expectValidationError(spec, 'loadBalancing.http', 'scheme');
    });

    it('rejects http-only field in tcp mode (managedCertificates)', () => {
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.loadBalancing = {
        // @ts-expect-error a caller in plain JavaScript can put an http-only field on a tcp entry
        http: { provider: 'haproxy', mode: 'tcp', managedCertificates: true },
      };
      expectValidationError(spec, 'loadBalancing.http', 'managedCertificates');
    });

    it('rejects http-only field in tcp mode (backendTls)', () => {
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.loadBalancing = {
        // @ts-expect-error a caller in plain JavaScript can put an http-only field on a tcp entry
        http: { provider: 'haproxy', mode: 'tcp', backendTls: { verify: 'required' } },
      };
      expectValidationError(spec, 'loadBalancing.http', 'backendTls');
    });

    it('accepts a powerdns LB carrying nothing but the provider', () => {
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.loadBalancing = {
        http: { provider: 'powerdns' },
      };
      // Should not throw
      FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
    });

    // Every load-balancer variant accepts its declared fields and nothing else.
    // Asserted as a property over all of them rather than as a list of retired
    // field names: it covers whatever a variant drops in future without anyone
    // remembering to add a case, and it is what actually keeps a field a caller
    // still sends from being silently accepted and ignored.
    //
    // The dispatcher these branch from is deliberately open — an `if` that
    // closed would match nothing — so the closure lives on the concrete
    // branches, which is exactly what this exercises.
    /** @type {Record<string, import('../../src/v9Types.js').LoadBalancingEntryWire>} */
    const lbVariants = {
      'haproxy http': { provider: 'haproxy', mode: 'http' },
      'haproxy tcp': { provider: 'haproxy', mode: 'tcp' },
      powerdns: { provider: 'powerdns' },
    };

    for (const [variant, entry] of Object.entries(lbVariants)) {
      it(`rejects an unknown field on a ${variant} load balancer`, () => {
        const spec = minimalValid();
        spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
        spec.components.web.loadBalancing = {
          // @ts-expect-error a caller in plain JavaScript can add a field no variant declares
          http: { ...entry, notAFieldWeDeclare: 'x' },
        };
        expectValidationError(spec, 'loadBalancing.http');
      });
    }

    // Only one instance of an activeStandby component ever runs — the platform
    // stops the container everywhere else — so a multi-answer strategy would
    // publish the addresses of deliberately stopped nodes.
    it('rejects roundRobin on an activeStandby component', () => {
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.persistentStorage.sync = { mode: 'activeStandby' };
      spec.components.web.loadBalancing = {
        http: { provider: 'powerdns', strategy: 'roundRobin' },
      };
      expectValidationError(spec, 'loadBalancing.http.strategy', 'activeStandby');
    });

    it('accepts failover on an activeStandby component', () => {
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.persistentStorage.sync = { mode: 'activeStandby' };
      spec.components.web.loadBalancing = {
        http: { provider: 'powerdns', strategy: 'failover' },
      };
      // Should not throw
      FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
    });

    // The constraint is the sync mode, not the provider: a component that does
    // not hold a single writer is free to publish every address.
    it('accepts roundRobin on a component that is not activeStandby', () => {
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.loadBalancing = {
        http: { provider: 'powerdns', strategy: 'roundRobin' },
      };
      // Should not throw
      FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
    });

    // reload says how the app is told a rotated platform-managed certificate is
    // in place. verify:none means there is no managed certificate, so nothing
    // would ever rotate and the instruction could never fire — a spec that
    // reads as configured and does nothing.
    it('rejects a reload instruction when backendTls.verify is "none"', () => {
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.loadBalancing = {
        http: {
          provider: 'haproxy',
          mode: 'http',
          // @ts-expect-error a caller in plain JavaScript can give verify:none a reload instruction
          backendTls: { verify: 'none', reload: { action: 'signal', signal: 'SIGHUP' } },
        },
      };
      expectValidationError(spec, 'loadBalancing.http.backendTls.reload', 'no platform-managed certificate');
    });

    it('accepts backendTls.verify "none" with reload null, the only value it can take', () => {
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.loadBalancing = {
        http: { provider: 'haproxy', mode: 'http', backendTls: { verify: 'none', reload: null } },
      };
      // Should not throw
      FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
    });

    // Canonical is the shape that gets signed and hashed, so it must admit one
    // document per spec. Both of these are materialized by withDefaults, so
    // canonical requires them: otherwise one app could hash two ways.
    it('rejects a canonical document missing backendTls.reload or healthCheck.expectString', () => {
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.loadBalancing = {
        http: {
          provider: 'haproxy',
          mode: 'http',
          healthCheck: { path: '/healthz' },
          backendTls: { verify: 'none' },
        },
      };
      const canonical = structuredClone(FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN }).toCanonical());

      const noReload = structuredClone(canonical);
      const reloadEntry = noReload.components['web']?.loadBalancing?.['http'];
      assert(reloadEntry?.provider === 'haproxy' && reloadEntry.mode === 'http' && reloadEntry.backendTls);
      // @ts-expect-error a canonical document in plain JavaScript can lack a field withDefaults materialises
      delete reloadEntry.backendTls.reload;
      expect(() => FluxAppSpecV9.fromCanonical(noReload, { chain: Chain.MAIN })).to.throw();

      const noExpect = structuredClone(canonical);
      const expectEntry = noExpect.components['web']?.loadBalancing?.['http'];
      assert(expectEntry?.provider === 'haproxy' && expectEntry.mode === 'http' && expectEntry.healthCheck);
      // @ts-expect-error a canonical document in plain JavaScript can lack a field withDefaults materialises
      delete expectEntry.healthCheck.expectString;
      expect(() => FluxAppSpecV9.fromCanonical(noExpect, { chain: Chain.MAIN })).to.throw();
    });

    it('rejects powerdns LB ttl below minimum (60)', () => {
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.loadBalancing = {
        http: {
          provider: 'powerdns',
          ttl: 30,
        },
      };
      expectValidationError(spec, 'loadBalancing.http', 'ttl');
    });

    it('rejects powerdns LB ttl above maximum (300)', () => {
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.loadBalancing = {
        http: {
          provider: 'powerdns',
          ttl: 3600,
        },
      };
      expectValidationError(spec, 'loadBalancing.http', 'ttl');
    });

    it('rejects powerdns LB with unknown strategy', () => {
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.loadBalancing = {
        http: {
          provider: 'powerdns',
          // @ts-expect-error a caller in plain JavaScript can name an unknown strategy
          strategy: 'weighted',
        },
      };
      expectValidationError(spec, 'loadBalancing.http', 'strategy');
    });


    it('rejects duplicate customDomains across components', () => {
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.loadBalancing = {
        http: { provider: 'haproxy', mode: 'http', customDomains: ['myapp.com'] },
      };
      spec.components['api'] = {
        name: 'api',
        image: 'api:latest',
        cpu: 0.5,
        memory: 300,
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 5,
          mounts: { '/data': { source: 'data', destination: '/data' } },
          sync: null,
        },
        ports: { http: { containerPort: 3000, hostPort: 33000 } },
        loadBalancing: {
          http: { provider: 'haproxy', mode: 'http', customDomains: ['myapp.com'] },
        },
      };
      expectValidationError(spec, 'customDomains', 'duplicate');

      // The second claim is the one reported, addressed at the array entry
      // that has to change. There is no `config` level on an LB entry —
      // getRoutedDomains reads `customDomains` off the entry itself.
      try {
        FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        const dup = err.errors.find((e) => e.message.includes('Duplicate domain'));
        expect(dup?.path).to.deep.equal(
          ['components', 'api', 'loadBalancing', 'http', 'customDomains', 0],
        );
        expect(dup?.code).to.equal(CODES.DUPLICATE_VALUE);
        expect(dup?.meta?.['heldBy']).to.deep.equal(
          ['components', 'web', 'loadBalancing', 'http', 'customDomains', 0],
        );
      }
    });
  });

  // ── dependsOn validation ───────────────────────────────────────

  describe('dependsOn validation', () => {
    it('rejects self-dependency', () => {
      const spec = minimalValid();
      spec.components.web.dependsOn = { web: { condition: 'started' } };
      expectValidationError(spec, 'dependsOn');
    });

    it('rejects reference to non-existent component', () => {
      const spec = minimalValid();
      spec.components.web.dependsOn = { nonexistent: { condition: 'started' } };
      expectValidationError(spec, 'dependsOn');
    });

    it('rejects circular dependency', () => {
      const spec = minimalValid();
      spec.components['api'] = {
        name: 'api',
        image: 'api:latest',
        cpu: 0.5,
        memory: 300,
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 5,
          mounts: { '/data': { source: 'data', destination: '/data' } },
          sync: null,
        },
        dependsOn: { web: { condition: 'started' } },
      };
      spec.components.web.dependsOn = { api: { condition: 'started' } };
      expectValidationError(spec, null, 'circular');
    });

    // Allowed on purpose: the dependent starts only where the target runs, so this places
    // it on the elected node with the active instance. The hold IS the placement.
    it('allows a dependsOn target that is active-standby (co-location with the elected node)', () => {
      const spec = minimalValid();
      spec.components['db'] = {
        name: 'db',
        image: 'postgres:latest',
        cpu: 0.5,
        memory: 300,
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 5,
          mounts: { '/data': { source: 'data', destination: '/data' } },
          sync: { mode: 'activeStandby' },
        },
      };
      spec.components.web.dependsOn = { db: { condition: 'started' } };
      expect(() => FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN })).to.not.throw();
    });

    it('allows a dependsOn target that is sync-first (it starts on the same node, just later)', () => {
      const spec = minimalValid();
      spec.components['db'] = {
        name: 'db',
        image: 'postgres:latest',
        cpu: 0.5,
        memory: 300,
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 5,
          mounts: { '/data': { source: 'data', destination: '/data' } },
          sync: { mode: 'syncFirst' },
        },
      };
      spec.components.web.dependsOn = { db: { condition: 'started' } };
      expect(() => FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN })).to.not.throw();
    });
  });

  // ── Persistent storage validation ──────────────────────────────

  describe('persistentStorage validation', () => {
    it('rejects negative sizeGb', () => {
      const spec = minimalValid();
      spec.components.web.persistentStorage.sizeGb = -1;
      expectValidationError(spec, 'sizeGb');
    });

    // sizeGb 0 is the stateless component — legal, but nothing that lives on
    // the (absent) volume may come with it.
    it('rejects mounts on a stateless component', () => {
      const spec = minimalValid();
      spec.components.web.persistentStorage.sizeGb = 0;
      expectValidationError(spec, 'mounts');
    });

    it('rejects crossComponentMounts on a stateless component', () => {
      const spec = minimalValid();
      spec.components.web.persistentStorage = {
        sizeGb: 0,
        mounts: {},
        crossComponentMounts: { '/shared': { sourceComponent: 'db', source: 'data', destination: '/shared' } },
      };
      expectValidationError(spec, 'crossComponentMounts');
    });

    it('rejects sync on a stateless component', () => {
      const spec = minimalValid();
      spec.components.web.persistentStorage = {
        sizeGb: 0,
        mounts: {},
        sync: { mode: 'sync' },
      };
      expectValidationError(spec, 'sync');
    });

    // `mode` is what makes a sync block mean anything, and canonical requires
    // it. Submission requires it too, so an owner who writes an empty sync
    // block gets a validation error naming the field rather than an internal
    // canonical-invariant failure.
    it('rejects sync present without a mode', () => {
      const spec = minimalValid();
      // @ts-expect-error a caller in plain JavaScript can leave out the sync mode
      spec.components.web.persistentStorage.sync = {};
      expectValidationError(spec, 'sync.mode', 'required');
    });

    it('rejects sync carrying only exclude', () => {
      const spec = minimalValid();
      // @ts-expect-error a caller in plain JavaScript can leave out the sync mode
      spec.components.web.persistentStorage.sync = { exclude: ['*.tmp'] };
      expectValidationError(spec, 'sync.mode', 'required');
    });

    it('rejects rootFsGb = 0', () => {
      const spec = minimalValid();
      spec.components.web.rootFsGb = 0;
      expectValidationError(spec, 'rootFsGb');
    });

    it('rejects mount with directory traversal in source', () => {
      const spec = minimalValid();
      spec.components.web.persistentStorage.mounts = {
        '/data': { source: '../escape', destination: '/data' },
      };
      expectValidationError(spec, 'source', 'invalid characters');
    });

    it('rejects mount with directory traversal in destination', () => {
      const spec = minimalValid();
      spec.components.web.persistentStorage.mounts = {
        '/data/../etc/passwd': { source: 'data', destination: '/data/../etc/passwd' },
      };
      expectValidationError(spec, 'destination', 'canonical');
    });

    it('rejects non-canonical destination paths (redundant ., trailing slash, double slash)', () => {
      const cases = [
        { destination: '/data/./logs', because: 'redundant .' },
        { destination: '/data/', because: 'trailing slash' },
        { destination: '/data//logs', because: 'double slash' },
      ];
      for (const { destination } of cases) {
        const spec = minimalValid();
        spec.components.web.persistentStorage.mounts = { [destination]: { source: 'data', destination } };
        expectValidationError(spec, 'destination', 'canonical');
      }
    });

    it('accepts destinations with literal dots in filename (e.g. .htpasswd, foo..bar)', () => {
      const cases = [
        '/etc/nginx/.htpasswd',
        '/foo..bar/baz',
        '/.env',
      ];
      for (const destination of cases) {
        const spec = minimalValid();
        spec.components.web.persistentStorage.mounts = { [destination]: { source: 'data', destination } };
        // Should not throw
        FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
      }
    });

    // A mount is keyed by its destination, so the key and the destination field
    // must agree: otherwise two keys could name one container path.
    /** @param {unknown} spec */
    const mismatchAt = (spec) => {
      try {
        FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        return err.errors.filter((e) => e.code === CODES.KEY_VALUE_MISMATCH).map((e) => e.path.join('.'));
      }
      return expect.fail('should throw validation error');
    };

    it('rejects a mount whose destination is not its key', () => {
      const spec = minimalValid();
      spec.components.web.persistentStorage.mounts = {
        '/a': { source: 'one', destination: '/a' },
        '/b': { source: 'two', destination: '/a' },
      };
      expect(mismatchAt(spec)).to.deep.equal(['components.web.persistentStorage.mounts./b.destination']);
    });

    it('rejects a cross-component mount whose destination is not its key', () => {
      const spec = minimalValid();
      spec.components.web.persistentStorage.mounts = { '/data': { source: 'data', destination: '/data' } };
      spec.components['api'] = {
        name: 'api', image: 'nginx:latest', cpu: 0.5, memory: 100, rootFsGb: 2,
        persistentStorage: {
          sizeGb: 5, sync: null,
          mounts: { '/local': { source: 'local', destination: '/local' } },
          crossComponentMounts: { '/shared': { sourceComponent: 'web', source: 'data', destination: '/local' } },
        },
      };
      expect(mismatchAt(spec)).to.deep.equal(['components.api.persistentStorage.crossComponentMounts./shared.destination']);
    });

    it('rejects duplicate mount sources', () => {
      const spec = minimalValid();
      spec.components.web.persistentStorage.mounts = {
        '/a': { source: 'data', destination: '/a' },
        '/b': { source: 'data', destination: '/b' },
      };
      expectValidationError(spec, 'source', 'duplicate');
    });

    it('rejects reserved source name "backup"', () => {
      const spec = minimalValid();
      spec.components.web.persistentStorage.mounts = {
        '/data': { source: 'backup', destination: '/data' },
      };
      expectValidationError(spec, 'source', 'reserved');
    });

    it('rejects every platform entry, and the earlier per-operation staging shape, as a source name', () => {
      const platform = [
        '.stfolder', '.stignore', 'lost+found', '.flux-op', 'io.runonflux',
        '.flux-op-0f1e2d3c-4b5a-4978-8877-66554433aabb',
      ];
      for (const source of platform) {
        const spec = minimalValid();
        spec.components.web.persistentStorage.mounts = {
          '/data': { source, destination: '/data' },
        };
        expectValidationError(spec, 'source', 'reserved');
      }
    });

    it('accepts "backups" and a name that merely starts with the staging prefix', () => {
      // Neither has ever been a platform directory.
      for (const source of ['backups', '.flux-op-backups']) {
        const spec = minimalValid();
        spec.components.web.persistentStorage.mounts = {
          '/data': { source, destination: '/data' },
        };
        FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
      }
    });

    it('accepts dot-prefixed source names (legitimate dotfiles)', () => {
      const cases = ['.htpasswd', '.env', '.gitignore'];
      for (const source of cases) {
        const spec = minimalValid();
        spec.components.web.persistentStorage.mounts = {
          '/etc/app/config': { source, destination: '/etc/app/config' },
        };
        // Should not throw — dotfiles are legitimate
        FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
      }
    });

    it('rejects source with slash', () => {
      const spec = minimalValid();
      spec.components.web.persistentStorage.mounts = {
        '/data': { source: 'data/sub', destination: '/data' },
      };
      expectValidationError(spec, 'source', 'invalid characters');
    });
  });

  // ── contentRef ──────────────────────────────────────────────────

  describe('contentRef on mounts', () => {
    it('rejects contentRef on a directory mount', () => {
      const spec = minimalValid();
      spec.components.web.persistentStorage.mounts = {
        '/data': {
          source: 'data',
          destination: '/data',
          type: 'directory',
          contentRef: { hash: 'sha256:' + 'a'.repeat(64) },
        },
      };
      expectValidationError(spec, 'contentRef');
    });

    it('accepts contentRef on a file mount', () => {
      const spec = minimalValid();
      spec.components.web.persistentStorage.mounts = {
        '/etc/app/config.yaml': {
          source: 'config.yaml',
          destination: '/etc/app/config.yaml',
          type: 'file',
          contentRef: { hash: 'sha256:' + 'a'.repeat(64) },
        },
      };
      FluxAppSpecV9.fromPrivateSubmission(spec, { chain: Chain.MAIN });
    });

    it('validateSemantics({ encrypted: false }) rejects content (contentRef forces encryption)', () => {
      const spec = minimalValid();
      spec.components.web.persistentStorage.mounts = {
        '/etc/app/config.yaml': {
          source: 'config.yaml',
          destination: '/etc/app/config.yaml',
          type: 'file',
          contentRef: { hash: 'sha256:' + 'a'.repeat(64) },
        },
      };
      const inst = FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN, ...INSPECTED });
      const forced = inst.validateSemantics({ encrypted: false })
        .filter((e) => at(e, 'components', 'web', 'persistentStorage', 'mounts', '/etc/app/config.yaml', 'contentRef'));
      expect(forced).to.have.length(1);
      expect(forced[0]?.code).to.equal(CODES.ENCRYPTION_REQUIRED);
      expect(forced[0]?.message).to.match(/requires an encrypted spec/);
    });

    it('validateSemantics({ encrypted: true }) accepts content', () => {
      const spec = minimalValid();
      spec.components.web.persistentStorage.mounts = {
        '/etc/app/config.yaml': {
          source: 'config.yaml',
          destination: '/etc/app/config.yaml',
          type: 'file',
          contentRef: { hash: 'sha256:' + 'a'.repeat(64) },
        },
      };
      const inst = FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN, ...INSPECTED });
      expect(inst.validateSemantics({ encrypted: true })
        .filter((e) => touches(e, 'contentRef'))).to.have.length(0);
    });

    it('accepts mount without contentRef (defaults to null)', () => {
      const spec = minimalValid();
      spec.components.web.persistentStorage.mounts = {
        '/data': { source: 'data', destination: '/data' },
      };
      const instance = FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
      const canonical = instance.toCanonical();
      expect(canonical.components['web']?.persistentStorage.mounts['/data']?.contentRef).to.be.null;
    });

    it('rejects contentRef with bad hash format', () => {
      const spec = minimalValid();
      spec.components.web.persistentStorage.mounts = {
        '/etc/app/config.yaml': {
          source: 'config.yaml',
          destination: '/etc/app/config.yaml',
          type: 'file',
          contentRef: { hash: 'md5:abc123' },
        },
      };
      expectValidationError(spec, 'contentRef');
    });

    it('omits null contentRef in sparse serialization', () => {
      const spec = minimalValid();
      spec.components.web.persistentStorage.mounts = {
        '/data': { source: 'data', destination: '/data' },
      };
      const instance = FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
      const sparse = instance.serialize();
      const mount = sparse.components['web']?.persistentStorage?.mounts?.['/data'];
      expect(mount).to.not.have.property('contentRef');
    });

    it('includes contentRef in sparse serialization when non-null', () => {
      const spec = minimalValid();
      spec.components.web.persistentStorage.mounts = {
        '/etc/app/config.yaml': {
          source: 'config.yaml',
          destination: '/etc/app/config.yaml',
          type: 'file',
          contentRef: { hash: 'sha256:' + 'b'.repeat(64) },
        },
      };
      const instance = FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN, ...INSPECTED });
      const sparse = instance.serialize();
      const mount = sparse.components['web']?.persistentStorage?.mounts?.['/etc/app/config.yaml'];
      expect(mount?.contentRef).to.deep.equal({ hash: 'sha256:' + 'b'.repeat(64) });
    });
  });

  // ── marketplace.templateId UUID format ─────────────────────────

  describe('marketplace templateId UUID format', () => {
    it('accepts a valid lowercase RFC 4122 UUID', () => {
      const spec = minimalValid();
      spec.marketplace = {
        templateId: 'e96eccbb-6cf3-4631-aac4-4edfcacedcda',
        templateVersion: 1,
      };
      FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN }); // should not throw
    });

    it('rejects uppercase UUID', () => {
      const spec = minimalValid();
      spec.marketplace = {
        templateId: 'E96ECCBB-6CF3-4631-AAC4-4EDFCACEDCDA',
        templateVersion: 1,
      };
      expectValidationError(spec, 'templateId', 'pattern');
    });

    it('rejects mixed-case UUID', () => {
      const spec = minimalValid();
      spec.marketplace = {
        templateId: 'E96eccbb-6cf3-4631-aac4-4edfcacedcda',
        templateVersion: 1,
      };
      expectValidationError(spec, 'templateId', 'pattern');
    });

    it('rejects a slug instead of UUID', () => {
      const spec = minimalValid();
      spec.marketplace = {
        templateId: 'ravennode',
        templateVersion: 1,
      };
      expectValidationError(spec, 'templateId', 'pattern');
    });

    it('rejects truncated UUID', () => {
      const spec = minimalValid();
      spec.marketplace = {
        templateId: 'e96eccbb-6cf3-4631-aac4-4edfcacedcd',
        templateVersion: 1,
      };
      expectValidationError(spec, 'templateId', 'pattern');
    });

    it('rejects UUID with extra characters', () => {
      const spec = minimalValid();
      spec.marketplace = {
        templateId: 'e96eccbb-6cf3-4631-aac4-4edfcacedcdaa',
        templateVersion: 1,
      };
      expectValidationError(spec, 'templateId', 'pattern');
    });

    it('rejects empty string', () => {
      const spec = minimalValid();
      spec.marketplace = {
        templateId: '',
        templateVersion: 1,
      };
      expectValidationError(spec, 'templateId');
    });

    // templateVersion is bounded: above 2^53-1 a JSON number does not survive a
    // round trip (9007199254740993 reads back as ...992) and above 1e21 it
    // serialises in exponential form, so two implementations canonicalise the
    // same document to different bytes and hash it differently.
    it('accepts templateVersion at the 1000000 max', () => {
      const spec = minimalValid();
      spec.marketplace = {
        templateId: 'e96eccbb-6cf3-4631-aac4-4edfcacedcda',
        templateVersion: 1000000,
      };
      FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN }); // should not throw
    });

    it('rejects templateVersion one past the max', () => {
      const spec = minimalValid();
      spec.marketplace = {
        templateId: 'e96eccbb-6cf3-4631-aac4-4edfcacedcda',
        templateVersion: 1000001,
      };
      expectValidationError(spec, 'templateVersion');
    });

    it('rejects a templateVersion that canonicalises to exponential notation', () => {
      const spec = minimalValid();
      spec.marketplace = {
        templateId: 'e96eccbb-6cf3-4631-aac4-4edfcacedcda',
        templateVersion: 1e30,
      };
      // 1e30 is an integer to JSON Schema, so `minimum: 1` alone does not bound it.
      expect(Number.isInteger(1e30)).to.equal(true);
      expect(JSON.stringify(1e30)).to.equal('1e+30');
      const errors = validateSchema(spec, submissionSchema, []);
      expect(errors.some((e) => e.path.includes('templateVersion'))).to.equal(true);
      expectValidationError(spec, 'templateVersion');
    });

    it('rejects a templateVersion past the point JSON round-trips exactly', () => {
      const spec = minimalValid();
      spec.marketplace = {
        templateId: 'e96eccbb-6cf3-4631-aac4-4edfcacedcda',
        templateVersion: Number.MAX_SAFE_INTEGER + 2,
      };
      expectValidationError(spec, 'templateVersion');
    });

    it('rejects missing templateVersion when marketplace is set', () => {
      const spec = minimalValid();
      // @ts-expect-error a caller in plain JavaScript can leave out the template version
      spec.marketplace = { templateId: 'e96eccbb-6cf3-4631-aac4-4edfcacedcda' };
      expectValidationError(spec, 'templateVersion');
    });
  });

  // ── Shutdown pipeline field bounds ─────────────────────────────

  describe('shutdown / preStop / drain field bounds', () => {
    it('accepts shutdown.gracefulTimeout at the 21600 max (6 hours)', () => {
      const spec = minimalValid();
      spec.components.web.shutdown = { gracefulTimeout: 21600 };
      FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN }); // should not throw
    });

    it('accepts shutdown.gracefulTimeout at a mid-range value', () => {
      const spec = minimalValid();
      spec.components.web.shutdown = { gracefulTimeout: 3600 };
      FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN }); // should not throw
    });

    it('rejects shutdown.gracefulTimeout above 21600', () => {
      const spec = minimalValid();
      spec.components.web.shutdown = { gracefulTimeout: 21601 };
      expectValidationError(spec, 'gracefulTimeout');
    });

    it('accepts drain.timeout at the 1800 max (30 minutes)', () => {
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.loadBalancing = {
        http: {
          provider: 'haproxy',
          mode: 'http',
          drain: { timeout: 1800, waitForConnections: true },
        },
      };
      FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN }); // should not throw
    });

    it('rejects drain.timeout above 1800', () => {
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.loadBalancing = {
        http: {
          provider: 'haproxy',
          mode: 'http',
          drain: { timeout: 1801, waitForConnections: true },
        },
      };
      expectValidationError(spec, 'drain.timeout');
    });
  });

  // ── Per-app graceful-shutdown budget (validateSemantics) ───────

  describe('app-wide shutdown budget', () => {
    it('accepts a single component consuming the full 6-hour budget on gracefulTimeout alone', () => {
      // drain 0 + preStop 0 + gracefulTimeout 21600 = 21600s
      // equals shutdownBudgetAppWideS exactly. The canonical
      // "customer database with 6h clean-shutdown" case.
      const spec = minimalValid();
      spec.components.web.shutdown = { gracefulTimeout: 21600 };
      FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN }); // should not throw
    });

    it('accepts a single component that maxes drain + preStop + a reduced graceful', () => {
      // drain 1800 + preStop 600 + gracefulTimeout 19200 = 21600s
      // fits exactly at the cap.
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.loadBalancing = {
        http: {
          provider: 'haproxy',
          mode: 'http',
          drain: { timeout: 1800, waitForConnections: true },
        },
      };
      spec.components.web.preStop = { type: 'exec', cmd: ['/bin/true'], timeout: 600 };
      spec.components.web.shutdown = { gracefulTimeout: 19200 };
      FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN }); // should not throw
    });

    it('rejects a single component summing to just over the cap (21601)', () => {
      // drain 1800 + preStop 600 + gracefulTimeout 19201 = 21601s
      // exceeds the cap by 1 second.
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.loadBalancing = {
        http: {
          provider: 'haproxy',
          mode: 'http',
          drain: { timeout: 1800, waitForConnections: true },
        },
      };
      spec.components.web.preStop = { type: 'exec', cmd: ['/bin/true'], timeout: 600 };
      spec.components.web.shutdown = { gracefulTimeout: 19201 };
      expectValidationError(spec, 'components', 'graceful-shutdown budget');
    });

    it('accepts an app where every component has null shutdown/preStop/drain', () => {
      // Each component contributes the Docker default of 10s via the
      // `?? 10` fallback in componentShutdownBudget. Many components of
      // this shape still fit under the cap.
      const spec = minimalValid();
      // web defaults: shutdown null → 10s. Sum = 10 ≤ 21600 ✓
      FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN }); // should not throw
    });

    it('rejects a single component that maxes every field (sum exceeds cap)', () => {
      // drain 1800 + preStop 600 + gracefulTimeout 21600 = 24000 > 21600
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.loadBalancing = {
        http: {
          provider: 'haproxy',
          mode: 'http',
          drain: { timeout: 1800, waitForConnections: true },
        },
      };
      spec.components.web.preStop = { type: 'exec', cmd: ['/bin/true'], timeout: 600 };
      spec.components.web.shutdown = { gracefulTimeout: 21600 };
      expectValidationError(spec, 'components', 'graceful-shutdown budget');
    });

    it('rejects two components each wanting the full 6-hour budget', () => {
      // Two components each with gracefulTimeout 21600 = 43200 > 21600
      const spec = minimalValid();
      spec.components.web.shutdown = { gracefulTimeout: 21600 };
      spec.components['api'] = {
        name: 'api',
        image: 'nginx:latest',
        cpu: 0.5,
        memory: 300,
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 5,
          mounts: { '/data': { source: 'data', destination: '/data' } },
          sync: null,
        },
        ports: { http: { containerPort: 80, hostPort: 31001 } },
        loadBalancing: null,
        preStop: null,
        shutdown: { gracefulTimeout: 21600 },
      };
      expectValidationError(spec, 'components', 'graceful-shutdown budget');
    });

    it('accepts a three-component app with modest budgets that sum under the cap', () => {
      // 3 × (drain 900 + preStop 300 + graceful 3600 = 4800) = 14400 <= 21600
      const spec = minimalValid();
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.loadBalancing = {
        http: {
          provider: 'haproxy',
          mode: 'http',
          drain: { timeout: 900, waitForConnections: true },
        },
      };
      spec.components.web.preStop = { type: 'exec', cmd: ['/bin/true'], timeout: 300 };
      spec.components.web.shutdown = { gracefulTimeout: 3600 };
      spec.components['api'] = {
        name: 'api',
        image: 'nginx:latest',
        cpu: 0.5,
        memory: 300,
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 5,
          mounts: { '/data': { source: 'data', destination: '/data' } },
          sync: null,
        },
        ports: { http: { containerPort: 80, hostPort: 31001 } },
        loadBalancing: {
          http: {
            provider: 'haproxy',
            mode: 'http',
            drain: { timeout: 900, waitForConnections: true },
          },
        },
        preStop: { type: 'exec', cmd: ['/bin/true'], timeout: 300 },
        shutdown: { gracefulTimeout: 3600 },
      };
      spec.components['db'] = {
        name: 'db',
        image: 'postgres:latest',
        cpu: 0.5,
        memory: 300,
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 5,
          mounts: { '/var/lib/postgresql': { source: 'data', destination: '/var/lib/postgresql' } },
          sync: null,
        },
        preStop: { type: 'exec', cmd: ['/bin/true'], timeout: 300 },
        shutdown: { gracefulTimeout: 3600 },
      };
      FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN }); // should not throw
    });
  });

  // ── Per-app replicaOverrides budget (validateSemantics) ────────
  //
  // Every other limit in v9 applies once per component. This one multiplies:
  // bounded per replica, and there may be 100 replicas across 10 components.
  // Without an aggregate budget the per-field limits admit ~17.8 MB of
  // schema-valid spec against a 2 MB maxSerializedBytes, and the byte cap is
  // what the sender collides with instead.

  describe('app-wide replicaOverrides budget', () => {
    const BUDGET = SpecConstraintsV9.replicaOverrideBudgetAppWideBytes;

    // An override's only sizeable surface is its env, and each replica's
    // effective env is separately capped, so bytes have to be spread across
    // replicas rather than piled into one.
    const CHUNK_KEYS = 8;
    const CHUNK_VALUE = 1500;
    const TAIL_SLOTS = 10;

    const chunk = () => ({
      env: Object.fromEntries(
        Array.from({ length: CHUNK_KEYS }, (_, k) => [`V${k}`, 'x'.repeat(CHUNK_VALUE)]),
      ),
    });

    /**
     * An overrides map serializing to exactly `targetBytes`.
     * @param {number} targetBytes
     * @param {string[]} names
     */
    function overridesOfSize(targetBytes, names) {
      /** @type {Record<string, {env: Record<string, string>}>} */
      const overrides = {};
      let i = 0;
      while (i < names.length - 1) {
        const name = names[i];
        if (name === undefined) break;
        const trial = { ...overrides, [name]: chunk() };
        if (JSON.stringify(trial).length > targetBytes) break;
        overrides[name] = chunk();
        i += 1;
      }
      // The next replica is the adjustable remainder: fixed key count, values
      // grown from empty, so every byte added lands one for one.
      const tail = names[i];
      if (tail === undefined) throw new Error('overridesOfSize ran out of replica names');
      const remainder = {
        env: Object.fromEntries(Array.from({ length: TAIL_SLOTS }, (_, k) => [`V${k}`, ''])),
      };
      overrides[tail] = remainder;
      let deficit = targetBytes - JSON.stringify(overrides).length;
      if (deficit < 0 || deficit > TAIL_SLOTS * CHUNK_VALUE) {
        throw new Error(`overridesOfSize cannot reach ${targetBytes} (deficit ${deficit})`);
      }
      let k = 0;
      while (deficit > 0) {
        const take = Math.min(deficit, CHUNK_VALUE);
        remainder.env[`V${k}`] = 'x'.repeat(take);
        deficit -= take;
        k += 1;
      }
      if (JSON.stringify(overrides).length !== targetBytes) {
        throw new Error('overridesOfSize missed its target');
      }
      return overrides;
    }

    const REPLICAS = Array.from({ length: 60 }, (_, i) => `r${String(i).padStart(2, '0')}`);

    /**
     * A pinned spec carrying `sizes[i]` bytes of overrides on component i.
     * @param {[number, ...number[]]} sizes
     */
    function pinnedSpec(sizes) {
      const spec = minimalValid();
      spec.instances = REPLICAS.length;
      spec.assignment = { targetIps: { '1.2.3.4:16127': [...REPLICAS] } };
      const [first, ...rest] = sizes;
      spec.components.web.replicaOverrides = overridesOfSize(first, REPLICAS);
      for (const [index, size] of rest.entries()) {
        const c = index + 1;
        spec.components[`c${c}`] = {
          name: `c${c}`,
          image: 'nginx:latest',
          cpu: 0.5,
          memory: 300,
          rootFsGb: 2,
          persistentStorage: {
            sizeGb: 5,
            mounts: { '/data': { source: 'data', destination: '/data' } },
            sync: null,
          },
          replicaOverrides: overridesOfSize(size, REPLICAS),
        };
      }
      return spec;
    }

    it('accepts overrides landing exactly on the budget', () => {
      FluxAppSpecV9.fromSubmission(pinnedSpec([BUDGET]), { chain: Chain.MAIN }); // should not throw
    });

    it('rejects overrides one byte over the budget', () => {
      expectValidationError(pinnedSpec([BUDGET + 1]), 'components', 'replicaOverrides');
    });

    it('rejects two components that each fit but together do not', () => {
      // This is the whole point of an app-wide budget: neither component is
      // individually remarkable, and a per-component limit would pass both.
      const half = Math.floor(BUDGET * 0.6);
      expect(half).to.be.lessThan(BUDGET);
      expect(half * 2).to.be.greaterThan(BUDGET);
      expectValidationError(pinnedSpec([half, half]), 'components', 'replicaOverrides');
    });

    it('reports the total and the budget it broke', () => {
      const spec = pinnedSpec([BUDGET + 1]);
      const built = (() => {
        try { return FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN }); } catch { return null; }
      })();
      expect(built, 'spec should have been rejected').to.equal(null);
      try {
        FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        const entry = err.errors.find((e) => e.meta?.['resource'] === 'replicaOverrideBytes');
        assert.isDefined(entry, 'no replicaOverrideBytes entry');
        expect(entry?.code).to.equal(CODES.RESOURCE_TOTAL_EXCEEDED);
        expect(at(entry, 'components')).to.equal(true);
        expect(entry?.meta?.['total']).to.equal(BUDGET + 1);
        expect(entry?.meta?.['max']).to.equal(BUDGET);
      }
    });

    it('counts nothing for a component that overrides no replica', () => {
      const spec = pinnedSpec([BUDGET]);
      spec.components['plain'] = {
        name: 'plain',
        image: 'nginx:latest',
        cpu: 0.5,
        memory: 300,
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 5,
          mounts: { '/data': { source: 'data', destination: '/data' } },
          sync: null,
        },
      };
      FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN }); // should not throw
    });
  });


  // ── Syncthing exclude pattern validation ──────────────────────
  //
  // exclude patterns get written into a .stignore file that the Flux
  // node's syncthing daemon parses, so a malicious spec can attack our
  // syncthing instance via this field. These tests cover both the
  // schema-level (character) checks and the validateSemantics
  // (structural) checks.

  describe('persistentStorage.sync.exclude pattern validation', () => {
    /** @param {string[]} patterns */
    function withExclude(patterns) {
      const spec = minimalValid();
      spec.components.web.persistentStorage.sync = {
        mode: 'activeStandby',
        exclude: patterns,
      };
      return spec;
    }

    // ── schema-level rejections ──────────────────────────────────

    it('rejects #include directive (would let syncthing read host files)', () => {
      expectValidationError(withExclude(['#include /etc/passwd']), 'exclude');
    });

    it('rejects newline injection (would bypass per-entry filtering)', () => {
      expectValidationError(withExclude(['*.log\n#include /etc/shadow']), 'exclude');
    });

    it('rejects carriage return injection', () => {
      expectValidationError(withExclude(['*.log\r#include /etc/shadow']), 'exclude');
    });

    it('rejects tab characters', () => {
      expectValidationError(withExclude(['foo\tbar']), 'exclude');
    });

    it('rejects null byte', () => {
      expectValidationError(withExclude(['foo\u0000bar']), 'exclude');
    });

    it('rejects empty string', () => {
      expectValidationError(withExclude(['']), 'exclude');
    });

    it('rejects whitespace-only', () => {
      expectValidationError(withExclude(['   ']), 'exclude');
    });

    // ── validateSemantics-level rejections ───────────────────────

    it('rejects (?d) delete-on-receiver flag', () => {
      expectValidationError(withExclude(['(?d)*.tmp']), 'exclude', 'flags');
    });

    it('rejects (?i) case-insensitive flag — all flags blocked', () => {
      expectValidationError(withExclude(['(?i)README.md']), 'exclude', 'flags');
    });

    it('rejects combined flags (?d)(?i)', () => {
      expectValidationError(withExclude(['(?d)(?i)*.bak']), 'exclude', 'flags');
    });

    it('rejects negated flag !(?d)', () => {
      expectValidationError(withExclude(['!(?d)*.log']), 'exclude', 'flags');
    });

    it('rejects parent-directory traversal "../"', () => {
      expectValidationError(withExclude(['../../../etc/passwd']), 'exclude', 'parent-directory');
    });

    it('rejects ".." segment in middle of path', () => {
      expectValidationError(withExclude(['foo/../bar']), 'exclude', 'parent-directory');
    });

    it('rejects reference to .stfolder', () => {
      expectValidationError(withExclude(['.stfolder/marker']), 'exclude', 'syncthing internal');
    });

    it('rejects reference to .stignore', () => {
      expectValidationError(withExclude(['!.stignore']), 'exclude', 'syncthing internal');
    });

    it('rejects reference to .stversions', () => {
      expectValidationError(withExclude(['.stversions/old']), 'exclude', 'syncthing internal');
    });

    it('rejects reference to .sttmp', () => {
      expectValidationError(withExclude(['.sttmp']), 'exclude', 'syncthing internal');
    });

    it('reports the offending array index in the error path', () => {
      const spec = withExclude(['*.log', '*.tmp', '#include /etc/passwd', '*.bak']);
      try {
        FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        // Both producers — the schema pass and validateSemantics — address
        // the entry by segments, and an array index is a NUMBER segment, so
        // one assertion covers whichever rejected it.
        const offending = err.errors.find((e) =>
          e.path.includes('exclude') && e.path.includes(2),
        );
        assert.exists(offending, `Expected error mentioning exclude index 2, got: ${JSON.stringify(err.errors)}`);
      }
    });

    // ── acceptances ──────────────────────────────────────────────

    it('accepts a plain glob pattern', () => {
      FluxAppSpecV9.fromSubmission(withExclude(['*.log']), { chain: Chain.MAIN });
    });

    it('accepts a recursive glob pattern', () => {
      FluxAppSpecV9.fromSubmission(withExclude(['**/cache']), { chain: Chain.MAIN });
    });

    it('accepts a directory pattern with trailing slash', () => {
      FluxAppSpecV9.fromSubmission(withExclude(['node_modules/']), { chain: Chain.MAIN });
    });

    it('accepts a plain negation (no flag)', () => {
      FluxAppSpecV9.fromSubmission(withExclude(['!important.log']), { chain: Chain.MAIN });
    });

    it('accepts a share-root anchored pattern', () => {
      FluxAppSpecV9.fromSubmission(withExclude(['/backup']), { chain: Chain.MAIN });
    });

    it('accepts a unicode filename', () => {
      FluxAppSpecV9.fromSubmission(withExclude(['日本語.txt']), { chain: Chain.MAIN });
    });

    it('accepts a syncthing line comment', () => {
      FluxAppSpecV9.fromSubmission(withExclude(['// this is a comment']), { chain: Chain.MAIN });
    });

    it('accepts a literal name with two leading dots (not a traversal segment)', () => {
      FluxAppSpecV9.fromSubmission(withExclude(['..foo']), { chain: Chain.MAIN });
    });

    it('accepts a name that contains but does not equal a reserved name', () => {
      FluxAppSpecV9.fromSubmission(withExclude(['foo/.stfolderish/bar']), { chain: Chain.MAIN });
    });

    it('accepts uppercase variant of reserved name (Linux is case-sensitive)', () => {
      FluxAppSpecV9.fromSubmission(withExclude(['.STFOLDER']), { chain: Chain.MAIN });
    });

    it('accepts the maximum 50 patterns', () => {
      const patterns = Array.from({ length: 50 }, (_, i) => `pattern-${i}.log`);
      FluxAppSpecV9.fromSubmission(withExclude(patterns), { chain: Chain.MAIN });
    });

    it('rejects 51 patterns (maxItems exceeded)', () => {
      const patterns = Array.from({ length: 51 }, (_, i) => `pattern-${i}.log`);
      expectValidationError(withExclude(patterns), 'exclude');
    });
  });

  // ── telemetry ──────────────────────────────────────────────────

  describe('telemetry field', () => {
    it('rejects telemetry with unknown provider', () => {
      const spec = minimalValid();
      // @ts-expect-error a caller in plain JavaScript can name an unknown provider
      spec.telemetry = { provider: 'newrelic', apiKey: 'nr-test' };
      expectValidationError(spec, 'telemetry');
    });

    it('rejects telemetry without provider', () => {
      const spec = minimalValid();
      // @ts-expect-error a caller in plain JavaScript can leave out the provider
      spec.telemetry = { apiKey: 'dd-test' };
      expectValidationError(spec, 'telemetry');
    });

    it('rejects datadog telemetry without apiKey', () => {
      const spec = minimalValid();
      // @ts-expect-error a caller in plain JavaScript can leave out the api key
      spec.telemetry = { provider: 'datadog' };
      expectValidationError(spec, 'telemetry');
    });

    it('rejects datadog telemetry with an unknown site', () => {
      const spec = minimalValid();
      spec.telemetry = {
        provider: 'datadog',
        // @ts-expect-error a caller in plain JavaScript can name an unknown site
        site: 'datadog.example.com',
        apiKey: 'dd-test',
      };
      expectValidationError(spec, 'telemetry');
    });

    it('rejects datadog telemetry with additional unknown fields', () => {
      const spec = minimalValid();
      spec.telemetry = {
        provider: 'datadog',
        apiKey: 'dd-test',
        // @ts-expect-error a caller in plain JavaScript can add an undeclared field
        unknownField: 'value',
      };
      expectValidationError(spec, 'telemetry');
    });

    it('rejects empty apiKey', () => {
      const spec = minimalValid();
      spec.telemetry = { provider: 'datadog', apiKey: '' };
      expectValidationError(spec, 'telemetry');
    });

    it('rejects validateSemantics when encrypted=false and datadog telemetry is populated', () => {
      const spec = minimalValid();
      spec.telemetry = { provider: 'datadog', apiKey: 'dd-test' };
      const built = FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN, ...INSPECTED });
      const errors = built.validateSemantics({ encrypted: false });
      const telemetryErrors = errors.filter((e) => at(e, 'telemetry'));
      expect(telemetryErrors).to.have.length(1);
      expect(telemetryErrors[0]?.code).to.equal(CODES.ENCRYPTION_REQUIRED);
      expect(telemetryErrors[0]?.message).to.match(/encrypted spec/);
    });

    it('accepts validateSemantics when encrypted=false and otlp telemetry is populated (no credential)', () => {
      const spec = minimalValid();
      spec.telemetry = { provider: 'otlp', component: 'web' };
      const built = FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
      expect(built.validateSemantics({ encrypted: false })
        .filter((e) => at(e, 'telemetry'))).to.have.length(0);
    });

    it('rejects otlp telemetry without component', () => {
      const spec = minimalValid();
      // @ts-expect-error a caller in plain JavaScript can leave out the component
      spec.telemetry = { provider: 'otlp' };
      expectValidationError(spec, 'telemetry');
    });

    it('rejects otlp telemetry whose component does not exist in the spec (at construction)', () => {
      const spec = minimalValid();
      spec.telemetry = { provider: 'otlp', component: 'no-such-agent' };
      expectValidationError(spec, 'telemetry.component', 'does not match any declared component');
    });

    it('rejects otlp telemetry with an out-of-range port', () => {
      for (const port of [0, 65536, -1]) {
        const spec = minimalValid();
        spec.telemetry = { provider: 'otlp', component: 'web', port };
        expectValidationError(spec, 'telemetry');
      }
    });

    it('rejects otlp telemetry with a non-integer port', () => {
      const spec = minimalValid();
      spec.telemetry = { provider: 'otlp', component: 'web', port: 4318.5 };
      expectValidationError(spec, 'telemetry');
    });

    it('rejects otlp telemetry with an apiKey (foreign field)', () => {
      const spec = minimalValid();
      // @ts-expect-error a caller in plain JavaScript can add a field another provider declares
      spec.telemetry = { provider: 'otlp', component: 'web', apiKey: 'dd-test' };
      expectValidationError(spec, 'telemetry');
    });

    it('rejects otlp telemetry with additional unknown fields', () => {
      const spec = minimalValid();
      // @ts-expect-error a caller in plain JavaScript can add an undeclared field
      spec.telemetry = { provider: 'otlp', component: 'web', endpoint: 'http://x:4318' };
      expectValidationError(spec, 'telemetry');
    });

    it('rejects otlp telemetry with an invalid component name shape', () => {
      const spec = minimalValid();
      spec.telemetry = { provider: 'otlp', component: 'Not_A_Component!' };
      expectValidationError(spec, 'telemetry');
    });

    it('rejects an inter-app collector whose app is not a dependency', () => {
      const spec = minimalValid();
      spec.telemetry = { provider: 'otlp', app: 'logstack', component: 'collector' };
      expectValidationError(spec, 'telemetry.app', 'is not a network: true dependency');
    });

    it('rejects an inter-app collector when the dependencies name a different app', () => {
      const spec = minimalValid();
      spec.dependencies = { otherapp: { network: true, onRemove: 'detach' } };
      spec.telemetry = { provider: 'otlp', app: 'logstack', component: 'collector' };
      expectValidationError(spec, 'telemetry.app', 'is not a network: true dependency');
    });

    it('rejects an inter-app collector whose dependency edge does not share a network', () => {
      // The edge exists but network: false — the collector is unreachable, so
      // reachability (not mere dependency) is what the rule demands.
      const spec = minimalValid();
      spec.dependencies = { logstack: { onRemove: 'cascade' } };
      spec.telemetry = { provider: 'otlp', app: 'logstack', component: 'collector' };
      expectValidationError(spec, 'telemetry.app', 'is not a network: true dependency');
    });

    it('does not check component against this spec when app routes to a dependency app', () => {
      // The target app's component is a runtime concern (FluxOS resolves it) —
      // same posture as the edges' own owner/co-location rules.
      const spec = minimalValid();
      spec.dependencies = { logstack: { network: true, onRemove: 'detach' } };
      spec.telemetry = { provider: 'otlp', app: 'logstack', component: 'no-such-local' };
      const built = FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
      expect(built.validateSemantics().filter((e) => touches(e, 'telemetry'))).to.have.length(0);
    });

    it('rejects a components entry that does not match any declared component', () => {
      const spec = minimalValid();
      spec.telemetry = { provider: 'otlp', component: 'web', components: ['web', 'no-such'] };
      expectValidationError(spec, 'telemetry.components', 'does not match any declared component');
      try {
        FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
        expect.fail('should throw');
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        const bad = err.errors.filter((e) => e.message.includes('does not match any declared component'));
        expect(bad).to.have.length(1);
        // Indexed: the send set is a list and only one entry is unknown.
        expect(bad[0]?.path).to.deep.equal(['telemetry', 'components', 1]);
        expect(bad[0]?.code).to.equal(CODES.UNKNOWN_REFERENCE);
      }
    });

    it('rejects a components entry against the local spec even when the collector is inter-app', () => {
      const spec = minimalValid();
      spec.dependencies = { logstack: { network: true, onRemove: 'detach' } };
      spec.telemetry = {
        provider: 'otlp', app: 'logstack', component: 'collector', components: ['no-such'],
      };
      expectValidationError(spec, 'telemetry.components', 'does not match any declared component');
    });

    it('rejects an empty components array (schema minItems)', () => {
      const spec = minimalValid();
      spec.telemetry = { provider: 'otlp', component: 'web', components: [] };
      expectValidationError(spec, 'telemetry');
    });

    it('rejects duplicate components entries (schema uniqueItems)', () => {
      const spec = minimalValid();
      spec.telemetry = { provider: 'otlp', component: 'web', components: ['web', 'web'] };
      expectValidationError(spec, 'telemetry');
    });

    it('rejects an invalid app name shape', () => {
      const spec = minimalValid();
      spec.dependencies = { logstack: { network: true, onRemove: 'detach' } };
      spec.telemetry = { provider: 'otlp', app: 'Not_An_App!', component: 'collector' };
      expectValidationError(spec, 'telemetry');
    });
  });

  // ── No unknown key survives anywhere in the spec ──────────────────
  //
  // An accepted-but-unmodelled key is a channel: it rides through validation
  // into whatever stores or renders the spec, and nothing downstream has a
  // reason to look at it. The schema is what closes that channel, so this
  // covers every object an owner can reach rather than the ones that happened
  // to get a test when they were written.
  //
  // Each case proves it is not passing for the wrong reason: the baseline is
  // asserted valid first, so the rejection can only be caused by the injected
  // key.
  describe('unknown keys', () => {
    const UNKNOWN = 'notAFieldWeDeclare';

    /**
     * Plant `field` on an haproxy load balancer of the given mode and hand back
     * the nested object, so each sub-object gets its own case.
     * @template {Record<string, unknown>} T
     * @param {MinimalSubmission} spec
     * @param {'http' | 'tcp'} mode
     * @param {string} field
     * @param {T} value
     * @returns {T}
     */
    function haproxyEntry(spec, mode, field, value) {
      spec.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
      spec.components.web.loadBalancing = {
        http: mode === 'http'
          ? { provider: 'haproxy', mode, [field]: value }
          : { provider: 'haproxy', mode, [field]: value },
      };
      return value;
    }
    /**
     * @template {Record<string, unknown>} T
     * @param {MinimalSubmission} s
     * @param {string} f
     * @param {T} v
     */
    const haproxyHttp = (s, f, v) => haproxyEntry(s, 'http', f, v);
    /**
     * @template {Record<string, unknown>} T
     * @param {MinimalSubmission} s
     * @param {string} f
     * @param {T} v
     */
    const haproxyTcp = (s, f, v) => haproxyEntry(s, 'tcp', f, v);

    // Every object reachable from a submission, with a mutator that plants an
    // unknown key on it. Objects keyed by owner-chosen names (components,
    // ports, mounts) are covered at the entry, which is where the modelled
    // fields live.
    /** @type {Record<string, (s: MinimalSubmission) => Record<string, unknown>>} */
    const locations = {
      root: (s) => s,
      component: (s) => s.components.web,
      persistentStorage: (s) => s.components.web.persistentStorage,
      mount: (s) => {
        const mount = s.components.web.persistentStorage.mounts?.['/data'];
        assert.exists(mount);
        return mount;
      },
      'persistentStorage.sync': (s) => {
        /** @type {{mode: 'sync'}} */
        const sync = { mode: 'sync' };
        s.components.web.persistentStorage.sync = sync;
        return sync;
      },
      portEntry: (s) => {
        const http = { containerPort: 80, hostPort: 31000 };
        s.components.web.ports = { http };
        return http;
      },
      'loadBalancing (haproxy http)': (s) => {
        s.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
        /** @type {import('../../src/v9Types.js').HAProxyHttpWire} */
        const http = { provider: 'haproxy', mode: 'http' };
        s.components.web.loadBalancing = { http };
        return http;
      },
      'loadBalancing (haproxy tcp)': (s) => {
        s.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
        /** @type {import('../../src/v9Types.js').HAProxyTcpWire} */
        const http = { provider: 'haproxy', mode: 'tcp' };
        s.components.web.loadBalancing = { http };
        return http;
      },
      'loadBalancing (powerdns)': (s) => {
        s.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
        /** @type {import('../../src/v9Types.js').PowerDnsWire} */
        const http = { provider: 'powerdns' };
        s.components.web.loadBalancing = { http };
        return http;
      },
      dependsOnEntry: (s) => {
        s.components['api'] = {
          name: 'api',
          image: 'api:latest',
          cpu: 0.5,
          memory: 300,
          rootFsGb: 2,
          persistentStorage: { sizeGb: 5, mounts: {}, sync: null },
        };
        /** @type {{condition: 'started'}} */
        const api = { condition: 'started' };
        s.components.web.dependsOn = { api };
        return api;
      },
      contacts: (s) => s.contacts,
      network: (s) => {
        /** @type {import('../../src/v9Types.js').V9NetworkWire} */
        const network = { mode: 'isolated', mesh: false };
        s.network = network;
        return network;
      },
      dependencyEdge: (s) => {
        /** @type {import('../../src/v9Types.js').DependencyEdgeWire} */
        const helper = { network: true, onRemove: 'detach' };
        s.dependencies = { helper };
        return helper;
      },
      placement: (s) => {
        const placement = { staticIp: false, dataCenter: false };
        s.placement = placement;
        return placement;
      },
      marketplace: (s) => {
        const marketplace = {
          templateId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
          templateVersion: 1,
        };
        s.marketplace = marketplace;
        return marketplace;
      },
      activation: (s) => {
        const activation = { standalone: true, stopWhenUnneeded: false };
        s.activation = activation;
        return activation;
      },
      shutdown: (s) => {
        const shutdown = { gracefulTimeout: 300 };
        s.components.web.shutdown = shutdown;
        return shutdown;
      },
      preStop: (s) => {
        /** @type {import('../../src/v9Types.js').PreStopHookWire} */
        const preStop = { type: 'exec', cmd: ['/bye'], timeout: 30 };
        s.components.web.preStop = preStop;
        return preStop;
      },
      livenessProbe: (s) => {
        const livenessProbe = { cmd: ['/health'] };
        s.components.web.livenessProbe = livenessProbe;
        return livenessProbe;
      },
      assignment: (s) => {
        const assignment = { targetIps: {}, targetOutpoints: {} };
        s.assignment = assignment;
        return assignment;
      },
      geoEntry: (s) => {
        /** @type {import('../../src/v9Types.js').GeoEntry} */
        const entry = { continent: 'EU' };
        s.placement = { geoAllow: [entry] };
        return entry;
      },
      'mount.contentRef': (s) => {
        const m = s.components.web.persistentStorage.mounts?.['/data'];
        assert.exists(m);
        const contentRef = { hash: `sha256:${'a'.repeat(64)}` };
        m.type = 'file';
        m.contentRef = contentRef;
        return contentRef;
      },
      'mount.onUpdate': (s) => {
        const m = s.components.web.persistentStorage.mounts?.['/data'];
        assert.exists(m);
        /** @type {{action: 'restart'}} */
        const onUpdate = { action: 'restart' };
        m.type = 'file';
        m.contentSlot = 'app-config';
        m.onUpdate = onUpdate;
        return onUpdate;
      },
      crossComponentMount: (s) => {
        s.components['api'] = {
          name: 'api',
          image: 'api:latest',
          cpu: 0.5,
          memory: 300,
          rootFsGb: 2,
          persistentStorage: {
            sizeGb: 5,
            mounts: { '/shared': { source: 'shared', destination: '/shared' } },
            sync: null,
          },
        };
        const fromApi = { sourceComponent: 'api', source: 'shared', destination: '/from-api' };
        s.components.web.persistentStorage.crossComponentMounts = { '/from-api': fromApi };
        return fromApi;
      },
      // Replica names are declared by assignment rather than on the component,
      // and instances must equal the total replica count — one pinned replica
      // here, so one instance.
      'replicaOverrides entry': (s) => {
        s.instances = 1;
        s.assignment = { targetIps: { '1.2.3.4:16127': ['alpha'] } };
        const alpha = { env: { A: '1' } };
        s.components.web.replicaOverrides = { alpha };
        return alpha;
      },
      'replicaOverrides port entry': (s) => {
        s.instances = 1;
        s.assignment = { targetIps: { '1.2.3.4:16127': ['alpha'] } };
        s.components.web.ports = { http: { containerPort: 80, hostPort: 31000 } };
        const http = { hostPort: 31005 };
        s.components.web.replicaOverrides = { alpha: { ports: { http } } };
        return http;
      },
      // Every nested object on the two HAProxy branches. These carry the
      // request-path tunables, so they are the densest owner-controlled
      // surface in the spec.
      'haproxyHttp.stickySessions': (s) => haproxyHttp(s, 'stickySessions', { cookieName: 'SRV' }),
      'haproxyHttp.healthCheck': (s) => haproxyHttp(s, 'healthCheck', { path: '/health' }),
      'haproxyHttp.timeouts': (s) => haproxyHttp(s, 'timeouts', { connect: '5s' }),
      'haproxyHttp.retries': (s) => haproxyHttp(s, 'retries', { count: 2 }),
      'haproxyHttp.backendTls': (s) => haproxyHttp(s, 'backendTls', { verify: 'none' }),
      // verify:required, because a reload instruction under verify:none is
      // itself rejected — and this test's baseline has to be valid or the
      // unknown-key rejection below proves nothing.
      'haproxyHttp.backendTls.reload': (s) => haproxyHttp(
        s, 'backendTls', { verify: 'required', reload: { action: 'signal', signal: 'SIGHUP' } },
      ).reload,
      'haproxyHttp.drain': (s) => haproxyHttp(s, 'drain', { timeout: 300 }),
      'haproxyTcp.stickySessions': (s) => haproxyTcp(s, 'stickySessions', { expire: '30m' }),
      'haproxyTcp.healthCheck': (s) => haproxyTcp(s, 'healthCheck', { interval: '5s' }),
      'haproxyTcp.healthCheck.probe': (s) => haproxyTcp(
        s, 'healthCheck', { probe: { send: 'PING\r\n', expect: 'PONG' } },
      ).probe,
      'haproxyTcp.timeouts': (s) => haproxyTcp(s, 'timeouts', { connect: '5s' }),
      'haproxyTcp.retries': (s) => haproxyTcp(s, 'retries', { count: 2 }),
      'haproxyTcp.drain': (s) => haproxyTcp(s, 'drain', { timeout: 300 }),
    };

    for (const [label, locate] of Object.entries(locations)) {
      it(`rejects an unknown key on ${label}`, () => {
        // Baseline must be valid, or the rejection below proves nothing.
        const baseline = minimalValid();
        locate(baseline);
        FluxAppSpecV9.fromPrivateSubmission(baseline, { chain: Chain.MAIN });

        const spec = minimalValid();
        locate(spec)[UNKNOWN] = 'x';
        expect(() => FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN })).to.throw();
      });
    }

    // dependsOn is keyed by component name but declares no propertyNames
    // pattern, so an arbitrary key is structurally accepted. What stops it is
    // the semantic rule that every key must name a real component.
    it('rejects a dependsOn key that names no component', () => {
      const spec = minimalValid();
      spec.components.web.dependsOn = { nosuchcomponent: { condition: 'started' } };
      expectValidationError(spec, 'dependsOn');
    });

    // The cases above cover what exists today. This covers what gets added
    // next: an object introduced without closing itself would pass every test
    // above, because none of them knows to look at it.
    //
    // Three shapes are legitimate. A closed object, `additionalProperties:
    // false`. A typed map keyed by owner-chosen names, where
    // `additionalProperties` is itself a schema, so values are still
    // constrained. And a conditional subschema inside a discriminated union —
    // an `if` that closed would match no object carrying the branch's own
    // fields, so those must stay open, and the branches they select do the
    // closing.
    //
    // Anything else is a hole, including an object that declares neither
    // `properties` nor `additionalProperties` and so accepts absolutely
    // anything. That class has no legitimate use here and is asserted at zero.
    describe('schema closure', () => {
      /**
       * @param {unknown} value
       * @returns {value is Record<string, unknown>}
       */
      const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

      /** @param {unknown} schema */
      function survey(schema) {
        /** @type {string[]} */
        const open = [];
        /** @type {string[]} */
        const anything = [];
        /**
         * @param {unknown} node
         * @param {string} path
         */
        function walk(node, path) {
          if (Array.isArray(node)) {
            node.forEach((n, i) => walk(n, `${path}[${i}]`));
            return;
          }
          if (!isRecord(node)) return;
          if ([node['type']].flat().includes('object') || node['properties']) {
            const ap = node['additionalProperties'];
            const typedMap = ap && typeof ap === 'object';
            // `maxProperties: 0` admits no key at all, which is the most closed
            // an object can be. A conditional consequence says exactly that —
            // "this map must be empty" — and has no `properties` of its own to
            // close, so it is closed already.
            const empty = node['maxProperties'] === 0;
            if (ap !== false && !typedMap && !empty) {
              (node['properties'] ? open : anything).push(path);
            }
          }
          for (const [k, v] of Object.entries(node)) walk(v, `${path}.${k}`);
        }
        walk(schema, '');
        return { open, anything };
      }

      // The dispatcher root plus the conditional subschemas that select a
      // branch from it. Listed rather than pattern-matched so that adding an
      // open object anywhere — including under this def — trips the test.
      //
      // An `if` is a condition selector, never a constraint: it matches or it
      // does not, and closing it would make an unrelated sibling key change
      // which branch applies. A `then` carrying only `required`/`not` is a
      // coupling between fields the enclosing object already closes.
      const permittedOpen = [
        '.$defs.loadBalancingEntry',
        '.$defs.loadBalancingEntry.allOf[0].if',
        '.$defs.loadBalancingEntry.allOf[0].then',
        '.$defs.loadBalancingEntry.allOf[1].if',
        '.$defs.loadBalancingEntry.allOf[2].if',
        '.$defs.loadBalancingEntry.allOf[3].if',
        // signal iff action is "signal", on both reaction objects
        '.$defs.mount.properties.onUpdate.oneOf[1].allOf[0].if',
        '.$defs.mount.properties.onUpdate.oneOf[1].allOf[1].if',
        '.$defs.haproxyHttp.properties.backendTls.oneOf[1].properties.reload.oneOf[1].allOf[0].if',
        '.$defs.haproxyHttp.properties.backendTls.oneOf[1].properties.reload.oneOf[1].allOf[1].if',
        // reload must be null when verify is "none"
        '.$defs.haproxyHttp.properties.backendTls.oneOf[1].allOf[0].if',
        '.$defs.haproxyHttp.properties.backendTls.oneOf[1].allOf[0].then',
        // content is file-only, and contentRef/contentSlot are exclusive
        '.$defs.mount.allOf[0].if.anyOf[1]',
        '.$defs.mount.allOf[0].then',
        '.$defs.mount.allOf[1].not.allOf[0]',
        '.$defs.mount.allOf[1].not.allOf[1]',
        // onUpdate and atomic are meaningful only with a contentSlot, and a
        // self-watching slot must be delivered atomically
        '.$defs.mount.allOf[2].if',
        '.$defs.mount.allOf[2].then',
        '.$defs.mount.allOf[3].if',
        '.$defs.mount.allOf[3].then',
        '.$defs.mount.allOf[4].if.allOf[0]',
        '.$defs.mount.allOf[4].if.allOf[1].anyOf[1]',
        '.$defs.mount.allOf[4].then',
        // exactly one of email / storageRef
        '.properties.contacts.not.anyOf[0]',
        '.properties.contacts.not.anyOf[1]',
        // an atomic slot lives under the reserved content namespace, and
        // nothing else does
        '.$defs.mount.allOf[5].if',
        '.$defs.mount.allOf[5].then',
        '.$defs.mount.allOf[6].if.anyOf[1]',
        '.$defs.mount.allOf[6].then',
        // a component with no volume carries nothing that lives on one
        '.$defs.persistentStorage.allOf[0].if',
        '.$defs.persistentStorage.allOf[0].then',
        // the overlay's instance cap and its one-replica-per-node rule
        '.allOf[0].if',
        '.allOf[0].if.properties.network',
        '.allOf[0].then',
        '.allOf[0].then.properties.assignment.anyOf[1]',
        // mesh ports exist only inside a mesh. The condition is at the root
        // because JSON Schema cannot ask about the app from inside a component
        '.allOf[1].if.not',
        '.allOf[1].if.not.properties.network',
        '.allOf[1].then',
        '.allOf[1].then.properties.components.additionalProperties',
        // an operator key cannot pin a named replica
        '.allOf[2].if',
        '.allOf[2].if.properties.assignment.allOf[1].not',
        '.allOf[2].then',
        '.allOf[2].then.properties.placement',
      ];

      // The dependency edge's strength×onRemove/after couplings and the
      // condition-gate rule. The submission variant guards its `if`s with
      // `required` where the discriminating field is defaulted (an absent
      // field must not select a branch), and states the onRemove-required and condition-gate rules as
      // `if.not`; the canonical variant sees every field materialized and
      // needs neither, so the two surveys legitimately differ here. The
      // condition gate is on when `after` is stated true or the edge is
      // boundTo with `after` unstated, which is the `anyOf` under its `if.not`.
      const permittedOpenBySchema = {
        submission: [
          ...permittedOpen,
          '.$defs.dependencyEdge.allOf[0].if.not',
          '.$defs.dependencyEdge.allOf[1].if',
          '.$defs.dependencyEdge.allOf[1].then',
          '.$defs.dependencyEdge.allOf[2].if',
          '.$defs.dependencyEdge.allOf[2].then',
          '.$defs.dependencyEdge.allOf[3].if.not.anyOf[0]',
          '.$defs.dependencyEdge.allOf[3].if.not.anyOf[1].allOf[1]',
          '.$defs.dependencyEdge.allOf[3].then',
        ],
        canonical: [
          ...permittedOpen,
          '.$defs.dependencyEdge.allOf[0].if',
          '.$defs.dependencyEdge.allOf[0].then',
          '.$defs.dependencyEdge.allOf[1].if',
          '.$defs.dependencyEdge.allOf[1].then',
          '.$defs.dependencyEdge.allOf[2].if',
          '.$defs.dependencyEdge.allOf[2].then',
        ],
      };

      /** @type {[keyof typeof permittedOpenBySchema, object][]} */
      const schemas = [
        ['submission', submissionSchema],
        ['canonical', canonicalSchema],
      ];
      for (const [name, schema] of schemas) {
        it(`${name}: every object is closed, a typed map, or a documented discriminator`, () => {
          const { open } = survey(schema);
          expect(open.sort()).to.deep.equal([...permittedOpenBySchema[name]].sort());
        });

        it(`${name}: no object accepts arbitrary keys`, () => {
          const { anything } = survey(schema);
          expect(anything).to.deep.equal([]);
        });
      }
    });
  });
});


describe('argv fields reject characters that would make argv lie', () => {
  // Built at runtime, never typed literally: a control character pasted into a
  // source file is invisible in review — the reason the schema refuses them in
  // argv.
  const NUL = String.fromCharCode(0);
  const ESC = String.fromCharCode(27);
  const C1 = String.fromCharCode(0x85);

  /** @param {Partial<AppComponentV9Wire>} patch */
  const withComponent = (patch) => {
    const blob = minimalValid();
    Object.assign(blob.components.web, patch);
    return blob;
  };

  /**
   * @param {Partial<AppComponentV9Wire>} patch
   * @param {string} expectedCode
   * @param {...PathSegment} segments
   */
  const expectArgvRejection = (patch, expectedCode, ...segments) => {
    try {
      FluxAppSpecV9.fromSubmission(withComponent(patch), { chain: Chain.MAIN });
      expect.fail('an argv element with a control character should not validate');
      return null;
    } catch (err) {
      assert.instanceOf(err, ValidationError);
      const entry = err.errors.find((e) => at(e, ...segments));
      assert.exists(entry, `no entry at ${JSON.stringify(segments)} in ${JSON.stringify(err.errors.map((e) => e.field))}`);
      expect(entry?.code).to.equal(expectedCode);
      return entry;
    }
  };

  // A NUL truncates the argument in C, so the spec a reviewer reads and the
  // argv the container receives stop being the same thing.
  it('rejects a NUL in cmd', () => {
    expectArgvRejection({ cmd: ['/bin/sh', '-c', `safe${NUL}--dangerous`] }, CODES.INVALID_VALUE,
      'components', 'web', 'cmd', 2);
  });

  it('rejects an escape sequence in entrypoint', () => {
    expectArgvRejection({ entrypoint: [`/init${ESC}[2K`] }, CODES.INVALID_VALUE,
      'components', 'web', 'entrypoint', 0);
  });

  it('rejects a C1 control character too, not just C0', () => {
    expectArgvRejection({ cmd: [`ok${C1}`] }, CODES.INVALID_VALUE, 'components', 'web', 'cmd', 0);
  });

  it('bounds preStop.cmd, which carried no character limits at all', () => {
    expectArgvRejection(
      { preStop: { type: 'exec', cmd: [`flush${NUL}`], timeout: 5 } }, CODES.INVALID_VALUE,
      'components', 'web', 'preStop', 'cmd', 0,
    );
  });

  it('rejects an argv longer than the cap', () => {
    expectArgvRejection({ cmd: Array.from({ length: 65 }, () => 'x') }, CODES.OUT_OF_RANGE,
      'components', 'web', 'cmd');
  });

  it('accepts an ordinary shell command', () => {
    const spec = FluxAppSpecV9.fromSubmission(
      withComponent({ cmd: ['/bin/sh', '-c', 'echo hello && exec /app'] }), { chain: Chain.MAIN },
    );
    expect(spec.components['web']?.cmd).to.deep.equal(['/bin/sh', '-c', 'echo hello && exec /app']);
  });

  // A tab or a newline neither truncates an argument nor rewrites a terminal, and
  // a multi-line script passed as one `sh -c` argument carries both.
  it('accepts a multi-line script with tabs as one argument', () => {
    const script = 'set -e\nif true; then\n\techo ready\nfi';
    const spec = FluxAppSpecV9.fromSubmission(withComponent({ cmd: ['/bin/sh', '-ec', script] }), { chain: Chain.MAIN });
    expect(spec.components['web']?.cmd[2]).to.equal(script);
  });

  it('rejects a carriage return, which rewrites the line a terminal shows', () => {
    expectArgvRejection({ cmd: ['/bin/sh', '-c', 'shown\rhidden'] }, CODES.INVALID_VALUE,
      'components', 'web', 'cmd', 2);
  });

  it('accepts one argument as long as its command allows', () => {
    const script = `echo ${'x'.repeat(2500)}`;
    const spec = FluxAppSpecV9.fromSubmission(withComponent({ cmd: ['/bin/sh', '-c', script] }), { chain: Chain.MAIN });
    expect(spec.components['web']?.cmd[2]).to.have.length(2505);
  });

  it('rejects a liveness probe command over the command cap', () => {
    expectArgvRejection(
      { livenessProbe: { cmd: ['/bin/sh', '-c', 'x'.repeat(SpecConstraintsV9.maxCmdSizeBytes)] } },
      CODES.OUT_OF_RANGE, 'components', 'web', 'livenessProbe', 'cmd',
    );
  });
});

describe('a variable name', () => {
  /** Whether the spec is refused for its component's env, holding exactly these names. */
  /** @param {string[]} names */
  const refusesEnv = (names) => {
    const blob = minimalValid();
    blob.components.web.env = Object.fromEntries(names.map((name) => [name, 'v']));
    try {
      FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN });
      return false;
    } catch (err) {
      assert.instanceOf(err, ValidationError);
      return err.errors.some((e) => at(e, 'components', 'web', 'env'));
    }
  };

  it('takes dots and hyphens after its first character, as Kubernetes names one', () => {
    expect(refusesEnv(['discovery.type', 'my-setting', '_x.y-z'])).to.equal(false);
  });

  for (const name of ['.leading', '-leading', '9digit', 'a=b', 'a$b', 'a b']) {
    it(`refuses ${JSON.stringify(name)}`, () => {
      expect(refusesEnv([name])).to.equal(true);
    });
  }
});

describe('a description carries no character that rewrites what prints it', () => {
  const ESC = String.fromCharCode(27);

  /** @param {string} description */
  const refusedAt = (description) => {
    const blob = minimalValid();
    blob.description = description;
    try {
      FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN });
    } catch (err) {
      assert.instanceOf(err, ValidationError);
      return err.errors.filter((e) => at(e, 'description')).map((e) => e.code);
    }
    return [];
  };

  it('rejects an escape sequence', () => {
    expect(refusedAt(`shop${ESC}[2J`)).to.deep.equal([CODES.INVALID_VALUE]);
  });

  it('rejects a carriage return', () => {
    expect(refusedAt('shown\rhidden')).to.deep.equal([CODES.INVALID_VALUE]);
  });

  it('accepts several lines and tabs', () => {
    expect(refusedAt('A shop.\n\tOpen all week.')).to.deep.equal([]);
  });

  it('accepts ordinary text', () => {
    expect(refusedAt('A shop, with café & 50% off')).to.deep.equal([]);
  });

  it('is the canonical form\'s rule too', () => {
    const canonical = FluxAppSpecV9.fromSubmission(minimalValid(), { chain: Chain.MAIN }).toCanonical();
    expect(validateSchema(canonical, canonicalSchema, [])).to.deep.equal([]);
    const errors = validateSchema({ ...canonical, description: `shop${ESC}[2J` }, canonicalSchema, []);
    expect(errors.map((e) => e.path.join('.'))).to.deep.equal(['description']);
  });

  describe('on a component', () => {
    /** @param {string} description */
    const componentRefusedAt = (description) => {
      const blob = minimalValid();
      blob.components.web.description = description;
      try {
        FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN });
      } catch (err) {
        assert.instanceOf(err, ValidationError);
        return err.errors.filter((e) => at(e, 'components', 'web', 'description')).map((e) => e.code);
      }
      return [];
    };

    it('rejects an escape sequence', () => {
      expect(componentRefusedAt(`web${ESC}[2J`)).to.deep.equal([CODES.INVALID_VALUE]);
    });

    it('rejects a carriage return', () => {
      expect(componentRefusedAt('shown\rhidden')).to.deep.equal([CODES.INVALID_VALUE]);
    });

    it('rejects a C1 control character', () => {
      expect(componentRefusedAt(`web${String.fromCharCode(0x9b)}2J`)).to.deep.equal([CODES.INVALID_VALUE]);
    });

    it('accepts several lines and tabs', () => {
      expect(componentRefusedAt('The web tier.\n\tServes the shop.')).to.deep.equal([]);
    });

    it('is the canonical form\'s rule too', () => {
      const canonical = FluxAppSpecV9.fromSubmission(minimalValid(), { chain: Chain.MAIN }).toCanonical();
      const errors = validateSchema({
        ...canonical,
        components: { ...canonical.components, web: { ...canonical.components['web'], description: `web${ESC}[2J` } },
      }, canonicalSchema, []);
      expect(errors.map((e) => e.path.join('.'))).to.deep.equal(['components.web.description']);
    });
  });
});
