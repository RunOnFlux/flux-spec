import { assert, expect } from 'chai';
import { FluxAppSpecV9 } from '../../src/spec/FluxAppSpecV9.js';
import { ValidationPurpose } from '../../src/ValidationPurpose.js';
import { ValidationError } from '../../src/ValidationError.js';
import { Chain } from '../../src/Chain.js';

// ── Helpers ──────────────────────────────────────────────────────────────

/** @typedef {import('../../src/v9Types.js').V9Submission} V9Submission */
/** @typedef {import('../../src/v9Types.js').AppComponentV9Wire} AppComponentV9Wire */

/**
 * @param {Partial<Omit<V9Submission, 'components'>>} [overrides]
 * @returns {V9Submission & {components: {web: AppComponentV9Wire}}}
 */
function minimalSpec(overrides = {}) {
  return {
    version: 9,
    name: 'my-app',
    description: 'Test app',
    owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
    instances: 3,
    ttl: 2592000,
    contacts: { email: ['admin@example.com'] },
    components: {
      web: {
        name: 'web',
        description: 'Web server',
        image: 'nginx:latest',
        cpu: 0.5,
        memory: 300,
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 10,
          mounts: { '/data': { source: 'data', destination: '/data' } },
        },
        ports: {
          http: { containerPort: 80, hostPort: 31000 },
        },
      },
    },
    ...overrides,
  };
}

/**
 * @param {unknown} blob
 * @param {import('../../src/spec/types.js').ValidationContext} [context]
 */
function messagesOf(blob, context) {
  try {
    FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN, ...context });
    return '';
  } catch (e) {
    if (!(e instanceof ValidationError)) throw e;
    return e.errors.map((err) => err.message).join('\n');
  }
}

// A validation purpose states WHICH question the caller is asking. A
// registration must say how many copies and where; a session is one copy on
// one node, so the placement family of requirements does not apply — but
// every rule about the spec's own shape still does.
describe('FluxAppSpecV9 validation purpose', () => {
  it('the purpose enum is frozen and closed', () => {
    expect(Object.isFrozen(ValidationPurpose)).to.equal(true);
    expect(ValidationPurpose.REGISTRATION).to.equal('registration');
    expect(ValidationPurpose.SESSION).to.equal('session');
  });

  it('a session spec that leaves out instances runs one copy', () => {
    const blob = minimalSpec();
    delete blob.instances;
    const spec = FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN, purpose: ValidationPurpose.SESSION });
    expect(spec.instances).to.equal(1);
  });

  it('a session spec has a canonical form, stating its instance count', () => {
    const blob = minimalSpec();
    delete blob.instances;
    const spec = FluxAppSpecV9.fromSubmission(blob, { chain: Chain.MAIN, purpose: ValidationPurpose.SESSION });
    expect(spec.toCanonical().instances).to.equal(1);
    expect(spec.contentHash()).to.be.a('string');
    expect(FluxAppSpecV9.fromSubmission(minimalSpec({ instances: 2 }), { chain: Chain.MAIN, purpose: ValidationPurpose.SESSION }).toCanonical().instances).to.equal(2);
  });

  it('registration purpose still requires instances, stated or defaulted', () => {
    const blob = minimalSpec();
    delete blob.instances;
    expect(messagesOf(blob, { purpose: ValidationPurpose.REGISTRATION })).to.include('instances is required');
    expect(messagesOf(blob), 'no purpose means registration').to.include('instances is required');
  });

  it('an unknown purpose is refused loudly, never treated as a weaker question', () => {
    /** @type {Record<string, (purpose: string) => unknown>} */
    const doors = {
      fromSubmission: (purpose) => FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN, purpose }),
      fromCanonical: (purpose) => FluxAppSpecV9.fromCanonical(
        FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN }).toCanonical(),
        { chain: Chain.MAIN, purpose },
      ),
      validateSemantics: (purpose) => FluxAppSpecV9.fromSubmission(minimalSpec(), { chain: Chain.MAIN }).validateSemantics({ purpose }),
    };
    for (const [door, call] of Object.entries(doors)) {
      expect(() => call(ValidationPurpose.INSPECTION), `${door} with a known purpose`).to.not.throw();
      for (const purpose of ['debug', 'Registration', 42, null]) {
        let code;
        // @ts-expect-error a caller in plain JavaScript can pass a purpose that is not a string
        try { call(purpose); } catch (error) { assert.instanceOf(error, ValidationError); code = error.errors?.[0]?.code; }
        expect(code, `${door} with ${JSON.stringify(purpose)}`).to.equal('UNKNOWN_VALIDATION_PURPOSE');
      }
    }
  });

  it('a stated instances passes through under session purpose', () => {
    const spec = FluxAppSpecV9.fromSubmission(minimalSpec({ instances: 2 }), { chain: Chain.MAIN, purpose: ValidationPurpose.SESSION });
    expect(spec.instances).to.equal(2);
  });

  it('session purpose weakens nothing about the spec itself', () => {
    const blob = minimalSpec();
    delete blob.instances;
    blob.components.web.name = 'notweb';
    expect(messagesOf(blob, { purpose: ValidationPurpose.SESSION }))
      .to.include('Must match component key');
  });
});
