import { expect } from 'chai';
import { loadBalancingWithDefaults } from '../../src/lb/variants.js';
import canonical from '../../schemas/v9/canonical.schema.js';
import { LoadBalancerProvider } from '../../src/lb/LoadBalancerProvider.js';
import '../../src/lb/HAProxyHttpLoadBalancer.js';
import '../../src/lb/HAProxyTcpLoadBalancer.js';

/**
 * `{}` is the toggle-on wire form — a sub-object serializes as an empty object
 * when the feature is enabled with all-default inners, so `healthCheck: {}`
 * means "on with defaults" and an absent key means "off". Whatever a caller
 * omits, withDefaults must supply, or the result cannot pass canonical
 * validation and the app cannot be registered.
 *
 * The required set is read from the schema rather than hand-written here, so a
 * new sub-object or a new required field is covered without adding a case.
 */
describe('withDefaults satisfies the canonical required set', () => {
  const SUB_OBJECTS = ['timeouts', 'retries', 'stickySessions', 'healthCheck', 'backendTls'];

  const VARIANTS = [
    { mode: 'http', schemaDef: 'haproxyHttp' },
    { mode: 'tcp', schemaDef: 'haproxyTcp' },
  ];

  /**
   * The `required` list of a sub-object, or null if it has none.
   *
   * Handles both shapes: a toggle is `oneOf: [null, {object}]`, a tunable is
   * the object directly (it is never null). Reading only the toggle shape
   * would silently skip every tunable rather than fail.
   */
  function requiredFields(schemaDef, subObject) {
    const property = canonical.$defs[schemaDef]?.properties?.[subObject];
    if (!property) return null;
    const objectBranch = property.oneOf
      ? property.oneOf.find((branch) => branch.type === 'object')
      : property;
    return objectBranch?.required ?? null;
  }

  VARIANTS.forEach(({ mode, schemaDef }) => {
    describe(`(haproxy, ${mode})`, () => {
      SUB_OBJECTS.forEach((subObject) => {
        const required = requiredFields(schemaDef, subObject);
        // Variants legitimately omit sub-objects the other has — tcp has no
        // backendTls, for instance.
        if (!required || required.length === 0) return;

        it(`fills every required field of \`${subObject}\` when enabled as {}`, () => {
          const filled = loadBalancingWithDefaults({
            provider: 'haproxy',
            mode,
            [subObject]: {},
          });

          expect(filled[subObject], `${subObject} must survive withDefaults`).to.be.an('object');
          const missing = required.filter((field) => filled[subObject][field] === undefined);
          expect(missing, `${subObject} missing required field(s): ${missing.join(', ')}`).to.deep.equal([]);
        });
      });
    });
  });

  it('keeps a caller-supplied value rather than overwriting it with the default', () => {
    const filled = loadBalancingWithDefaults({
      provider: 'haproxy',
      mode: 'tcp',
      retries: { count: 7 },
    });
    expect(filled.retries.count).to.equal(7);
  });

  it('round-trips a non-default retry count through serialize (tcp)', () => {
    const lb = LoadBalancerProvider.from({
      provider: 'haproxy',
      mode: 'tcp',
      ...loadBalancingWithDefaults({
        provider: 'haproxy',
        mode: 'tcp',
        retries: { count: 7 },
      }),
    });
    expect(lb.serialize().retries).to.deep.equal({ count: 7 });
  });

  it('omits a tunable from the sparse form entirely when it is all-default (tcp)', () => {
    const lb = LoadBalancerProvider.from({
      provider: 'haproxy',
      mode: 'tcp',
      ...loadBalancingWithDefaults({
        provider: 'haproxy',
        mode: 'tcp',
        retries: {},
      }),
    });
    // A tunable at its default is absent, not `{}` — `{}` is the toggle-on
    // form, and a tunable has no off state to distinguish.
    expect(lb.serialize()).to.not.have.property('retries');
  });
});
