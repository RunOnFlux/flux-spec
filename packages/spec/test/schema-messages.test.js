import { assert, expect } from 'chai';
import { SCHEMA_MESSAGES } from '../schemas/v9/messages.js';
import { SCHEMA_CODES } from '../schemas/v9/codes.js';
import { CODES } from '../src/errorCodes.js';
import submissionSchema from '../schemas/v9/submission.schema.js';
import canonicalSchema from '../schemas/v9/canonical.schema.js';
import { FluxAppSpecV9 } from '../src/spec/FluxAppSpecV9.js';
import { ValidationError } from '../src/ValidationError.js';
import { Chain } from '../src/Chain.js';

/**
 * Messages and codes live outside the schemas, keyed by where the rule sits in
 * the schema. That buys a portable schema, with one gap: a key can outlive the
 * rule it speaks for, and an unreachable entry is invisible.
 *
 * So every key is resolved against the live schema here. An entry for a rule
 * that no longer exists fails the build.
 */

/** @type {Record<string, object>} */
const SCHEMAS = {
  [submissionSchema.$id]: submissionSchema,
  [canonicalSchema.$id]: canonicalSchema,
};

/**
 * Walk a `#/a/b/c` schemaPath, minus its final keyword segment.
 * @param {unknown} schema
 * @param {string} schemaPath
 * @returns {unknown}
 */
function resolve(schema, schemaPath) {
  const parts = schemaPath.replace(/^#\//, '').split('/');
  let node = schema;
  for (const part of parts) {
    if (node === undefined || node === null) return undefined;
    const key = part.replace(/~1/g, '/').replace(/~0/g, '~');
    node = Array.isArray(node) ? node[Number(key)] : Reflect.get(Object(node), key);
  }
  return node;
}

describe('schema message table', () => {
  it('covers exactly the two published schemas', () => {
    expect(Object.keys(SCHEMA_MESSAGES).sort()).to.deep.equal(Object.keys(SCHEMAS).sort());
  });

  for (const [id, messages] of Object.entries(SCHEMA_MESSAGES)) {
    const name = id.split('/').pop() ?? id;

    describe(name, () => {
      it('has no message for a path that does not exist', () => {
        const schema = SCHEMAS[id];
        const stale = [];
        for (const key of Object.keys(messages)) {
          // `#/a/b/keyword` — the node is everything but the last segment.
          const nodePath = key.slice(0, key.lastIndexOf('/'));
          const keyword = key.slice(key.lastIndexOf('/') + 1);
          const node = resolve(schema, nodePath);
          if (node === undefined) { stale.push(`${key} (no such node)`); continue; }
          // `/*` covers every keyword at the node, so the node existing is enough.
          if (keyword === '*') continue;
          if (typeof node !== 'object' || node === null || !(keyword in node)) stale.push(`${key} (node has no "${keyword}")`);
        }
        expect(stale, 'messages whose rule no longer exists').to.deep.equal([]);
      });

      it('has a non-empty message for every key', () => {
        const empty = Object.entries(messages).filter(([, v]) => !v || !String(v).trim());
        expect(empty.map(([k]) => k)).to.deep.equal([]);
      });
    });
  }

  describe('code table', () => {
    it('covers exactly the two published schemas', () => {
      expect(Object.keys(SCHEMA_CODES).sort()).to.deep.equal(Object.keys(SCHEMAS).sort());
    });

    for (const [id, codes] of Object.entries(SCHEMA_CODES)) {
      const name = id.split('/').pop() ?? id;

      describe(name, () => {
        it('has no code for a path that does not exist', () => {
          const schema = SCHEMAS[id];
          const stale = [];
          for (const key of Object.keys(codes)) {
            const nodePath = key.slice(0, key.lastIndexOf('/'));
            const keyword = key.slice(key.lastIndexOf('/') + 1);
            const node = resolve(schema, nodePath);
            if (node === undefined) { stale.push(`${key} (no such node)`); continue; }
            if (keyword === '*') continue;
            if (typeof node !== 'object' || node === null || !(keyword in node)) stale.push(`${key} (node has no "${keyword}")`);
          }
          expect(stale, 'codes whose rule no longer exists').to.deep.equal([]);
        });

        it('names a code from the vocabulary', () => {
          /** @param {import('../schemas/v9/codes.js').SchemaCodeEntry} entry */
          const codeOf = (entry) => (typeof entry === 'string' ? entry : entry?.code);
          const unknown = Object.entries(codes).filter(([, v]) => !(codeOf(v) in CODES));
          expect(unknown.map(([k, v]) => `${k} -> ${JSON.stringify(v)}`)).to.deep.equal([]);
        });

        it('carries meta only where a code alone would not separate two rules', () => {
          // Two rules sharing a code AND a path are indistinguishable without it;
          // meta anywhere else is duplicating what the code already says.
          const byCode = new Map();
          for (const [key, entry] of Object.entries(codes)) {
            const code = typeof entry === 'string' ? entry : entry.code;
            byCode.set(code, (byCode.get(code) || 0) + 1);
          }
          const gratuitous = Object.entries(codes)
            .filter(([, entry]) => typeof entry === 'object' && byCode.get(entry.code) === 1);
          expect(gratuitous.map(([k]) => k), 'meta on a code nothing else uses').to.deep.equal([]);
        });
      });
    }
  });
});

describe('a refused value is told the reason it was refused', () => {
  // A field that may be null states its type as a list and its limits beside
  // it, so a value of the right type that breaks a limit reports that limit,
  // and only a value of the wrong type reports the type. Each row is the whole
  // answer: one entry, at the field, with this text.
  /** @returns {import('../src/v9Types.js').V9Submission & {components: {web: import('../src/v9Types.js').AppComponentV9Wire}}} */
  const base = () => ({
    version: 9,
    name: 'msgapp',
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
        persistentStorage: { sizeGb: 5, mounts: { '/data': { source: 'data', destination: '/data' } } },
      },
    },
  });
  /** @param {import('../src/v9Types.js').V9Submission} spec */
  const mount = (spec) => {
    const found = spec.components['web']?.persistentStorage?.mounts?.['/data'];
    assert.exists(found);
    return found;
  };
  /** @type {[string, (s: import('../src/v9Types.js').V9Submission & {components: {web: import('../src/v9Types.js').AppComponentV9Wire}}) => void, string, string][]} */
  const ROWS = [
    ['contacts with both filled', (s) => { s.contacts = { email: ['a@b.co'], storageRef: 'https://storage.runonflux.io/v1/contacts/abc' }; }, 'contacts', 'exactly one of email or storageRef must be non-null'],
    ['contacts with both null', (s) => { s.contacts = { email: null, storageRef: null }; }, 'contacts', 'exactly one of email or storageRef must be non-null'],
    ['contacts empty', (s) => { s.contacts = {}; }, 'contacts', 'exactly one of email or storageRef must be non-null'],
    // @ts-expect-error a caller in plain JavaScript can pass contacts that are not an object
    ['contacts not an object', (s) => { s.contacts = 'a@b.co'; }, 'contacts', 'must be an object with exactly one of email or storageRef'],
    ['an empty email list', (s) => { s.contacts = { email: [] }; }, 'contacts.email', 'Must have at least 1 items'],
    ['a storage link elsewhere', (s) => { s.contacts = { storageRef: 'https://example.com/x' }; }, 'contacts.storageRef', 'must be a Flux Storage link: https://storage.runonflux.io/v1/contacts/<id>'],
    ['a malformed referral code', (s) => { s.referral = 'BAD CODE'; }, 'referral', 'must be a referral code of 4-20 lowercase letters or digits'],
    // @ts-expect-error a caller in plain JavaScript can pass a referral code that is not a string
    ['a referral code of the wrong type', (s) => { s.referral = 42; }, 'referral', 'must be null or a referral code string (4-20 lowercase alphanumeric characters)'],
    ['an empty component description', (s) => { s.components.web.description = ''; }, 'components.web.description', 'Length must be at least 1'],
    ['an empty geoAllow', (s) => { s.placement = { geoAllow: [] }; }, 'placement.geoAllow', 'Must have at least 1 items'],
    ['a negative mount uid', (s) => { mount(s).uid = -1; }, 'components.web.persistentStorage.mounts./data.uid', 'Must be at least 0'],
    // @ts-expect-error a caller in plain JavaScript can pass a uid that is not a number
    ['a mount uid of the wrong type', (s) => { mount(s).uid = 'root'; }, 'components.web.persistentStorage.mounts./data.uid', 'must be null or an integer'],
    ['a mount mode that is not octal', (s) => { mount(s).mode = '999'; }, 'components.web.persistentStorage.mounts./data.mode', 'must be an octal mode of 3 or 4 digits, such as "0755"'],
  ];

  for (const [label, mutate, path, message] of ROWS) {
    it(label, () => {
      const spec = base();
      mutate(spec);
      let errors;
      try { FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN }); } catch (error) { assert.instanceOf(error, ValidationError); ({ errors } = error); }
      expect(errors?.map((e) => [e.path.join('.'), e.message])).to.deep.equal([[path, message]]);
    });
  }
});
