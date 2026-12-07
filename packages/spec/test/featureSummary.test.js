import { expect } from 'chai';
import { createRequire } from 'module';
import {
  FluxAppSpecV9,
  featureSummary,
  featureSummaryMismatch,
  featureSummaryShapeError,
  FEATURE_FLAGS,
  CODES,
} from '../src/index.js';
import { ValidationPurpose } from '../src/ValidationPurpose.js';
import { Chain } from '../src/Chain.js';

const require = createRequire(import.meta.url);
const synthetic = require('./fixtures/synthetic-v9-specs.json');

const component = (fields = {}) => ({
  name: 'web',
  image: 'example/web:v1',
  cpu: 1,
  memory: 500,
  ...fields,
});

/** A constructed spec from a submission; `encrypted` admits what only a sealed spec may carry. */
const app = (fields = {}, context = {}) => FluxAppSpecV9.fromSubmission({
  version: 9,
  name: 'summaryapp',
  description: 'feature summary',
  owner: '0xfa14cce22dbcf645f2c9d54517578fb775eae123',
  instances: 1,
  ttl: 2592000,
  contacts: { email: ['ops@example.com'] },
  components: { web: component() },
  ...fields,
}, { chain: Chain.MAIN, ...context });

const NOTHING = {
  stdPortCount: 0, premPortCount: 0, customDomainCount: 0, managedCertCount: 0, flags: [],
};

describe('featureSummary', () => {
  it('summarises an app that uses nothing as nothing', () => {
    expect(featureSummary(app())).to.deep.equal(NOTHING);
  });

  it('is frozen, flags included', () => {
    const summary = featureSummary(app());
    expect(Object.isFrozen(summary) && Object.isFrozen(summary.flags)).to.equal(true);
  });

  describe('ports', () => {
    it('counts each tier, times instances', () => {
      const summary = featureSummary(app({
        instances: 3,
        components: {
          web: component({
            ports: {
              a: { containerPort: 80, hostPort: 31000 },
              b: { containerPort: 81, hostPort: 31001 },
              c: { containerPort: 443, hostPort: 443 },
            },
          }),
        },
      }));
      expect(summary.stdPortCount).to.equal(6);
      expect(summary.premPortCount).to.equal(3);
    });

    it('counts the ports of every component', () => {
      const summary = featureSummary(app({
        components: {
          web: component({ ports: { a: { containerPort: 80, hostPort: 31000 } } }),
          api: component({ name: 'api', ports: { b: { containerPort: 81, hostPort: 31001 } } }),
        },
      }));
      expect(summary.stdPortCount).to.equal(2);
    });
  });

  describe('load balancing', () => {
    /** @param {import('../src/v9Types.js').LoadBalancingEntryWire} entry */
    const lb = (entry) => app({
      components: {
        web: component({ ports: { http: { containerPort: 80, hostPort: 31000 } }, loadBalancing: { http: entry } }),
      },
    });

    it('counts custom domains and managed certificates across entries', () => {
      const summary = featureSummary(app({
        components: {
          web: component({
            ports: {
              a: { containerPort: 80, hostPort: 31000 },
              b: { containerPort: 81, hostPort: 31001 },
            },
            loadBalancing: {
              a: { provider: 'haproxy', mode: 'http', customDomains: ['a.com', 'b.com'], managedCertificates: true },
              b: { provider: 'haproxy', mode: 'http', customDomains: ['c.com'], managedCertificates: false },
            },
          }),
        },
      }));
      expect(summary.customDomainCount).to.equal(3);
      expect(summary.managedCertCount).to.equal(1);
    });

    it('flags each mode and option', () => {
      expect(featureSummary(lb({ provider: 'haproxy', mode: 'http' })).flags).to.deep.equal(['httpLb']);
      expect(featureSummary(lb({ provider: 'haproxy', mode: 'tcp' })).flags).to.deep.equal(['tcpLb']);
      expect(featureSummary(lb({ provider: 'haproxy', mode: 'http', backendTls: { verify: 'required' } })).flags).to.deep.equal(['backendTls', 'httpLb']);
      expect(featureSummary(lb({ provider: 'haproxy', mode: 'http', stickySessions: { cookieName: 'S' } })).flags).to.deep.equal(['httpLb', 'stickySessions']);
    });

    it('reads a PowerDNS entry as DNS load balancing alone', () => {
      const summary = featureSummary(lb({ provider: 'powerdns' }));
      expect(summary).to.deep.equal({ ...NOTHING, stdPortCount: 1, flags: ['dnsLb'] });
    });
  });

  it('flags component lifecycle, storage and content features', () => {
    const summary = featureSummary(app({
      components: {
        web: component({
          shutdown: { gracefulTimeout: 30 },
          preStop: { type: 'exec', cmd: ['true'], timeout: 10 },
          persistentStorage: {
            sizeGb: 1,
            sync: { mode: 'activeStandby' },
            mounts: {
              '/a': { source: 'a', destination: '/a', type: 'file', contentRef: { hash: `sha256:${'a'.repeat(64)}` } },
              '/b': { source: 'b', destination: '/b', type: 'file', contentSlot: 'y', onUpdate: { action: 'signal', signal: 'SIGHUP' } },
            },
          },
        }),
      },
    }, { purpose: ValidationPurpose.INSPECTION }));
    expect(summary.flags).to.deep.equal(['contentBlobs', 'contentSlots', 'gracefulShutdown', 'preStop', 'sync']);
  });

  it('flags app-level features', () => {
    const summary = featureSummary(app({
      telemetry: { provider: 'datadog', apiKey: 'k'.repeat(32) },
      network: { mesh: true },
      dependencies: { other: { strength: 'wants', network: true } },
    }, { purpose: ValidationPurpose.INSPECTION }));
    expect(summary.flags).to.deep.equal(['dependencies', 'mesh', 'networkSharing', 'telemetry']);
  });

  it('does not flag network sharing on a dependency edge that shares no network', () => {
    expect(featureSummary(app({ dependencies: { other: { strength: 'wants', network: false } } })).flags).to.deep.equal(['dependencies']);
  });

  it('lists flags in FEATURE_FLAGS order whatever order they were found in', () => {
    const summary = featureSummary(app({
      telemetry: { provider: 'datadog', apiKey: 'k'.repeat(32) },
      components: {
        web: component({
          shutdown: { gracefulTimeout: 30 },
          ports: { a: { containerPort: 80, hostPort: 31000 } },
          loadBalancing: { a: { provider: 'haproxy', mode: 'http', backendTls: { verify: 'required' } } },
        }),
      },
    }, { purpose: ValidationPurpose.INSPECTION }));
    expect(summary.flags).to.deep.equal(FEATURE_FLAGS.filter((flag) => summary.flags.includes(flag)));
    expect(summary.flags).to.deep.equal(['backendTls', 'gracefulShutdown', 'httpLb', 'telemetry']);
  });

  it('refuses a spec that is not constructed', () => {
    const canonical = FluxAppSpecV9.deserialize(synthetic.minimal, { chain: Chain.MAIN }).toCanonical();
    // @ts-expect-error a caller in plain JavaScript can pass a canonical document instead of a spec
    expect(() => featureSummary(canonical)).to.throw(TypeError, /constructed v9 spec/);
  });

  it('counts a named replica\'s ports from its own view, where an override moves a port across tiers', () => {
    const spec = app({
      instances: undefined,
      assignment: { targetIps: { '203.0.113.20': ['p1'], '203.0.113.21': ['p2'], '203.0.113.22': ['p3'] } },
      components: {
        web: component({
          ports: { a: { containerPort: 80, hostPort: 31000 } },
          replicaOverrides: { p2: { ports: { a: { hostPort: 443 } } } },
        }),
      },
    }, { purpose: ValidationPurpose.INSPECTION });
    expect(featureSummary(spec)).to.include({ stdPortCount: 2, premPortCount: 1 });
  });
});

describe('featureSummaryShapeError', () => {
  const valid = { ...NOTHING, stdPortCount: 2, flags: ['httpLb', 'mesh'] };

  it('accepts a well-formed summary', () => {
    expect(featureSummaryShapeError(valid)).to.equal(null);
    expect(featureSummaryShapeError(NOTHING)).to.equal(null);
  });

  /** @type {[string, unknown, RegExp][]} */
  const refusals = [
    ['not an object', 'x', /must be an object/],
    ['an array', [], /must be an object/],
    ['an unknown key', { ...valid, cpu: 1 }, /unexpected fields: cpu/],
    ['a missing count', (({ managedCertCount, ...rest }) => rest)(valid), /managedCertCount must be a non-negative integer/],
    ['a negative count', { ...valid, stdPortCount: -1 }, /stdPortCount must be a non-negative integer/],
    ['a fractional count', { ...valid, premPortCount: 1.5 }, /premPortCount must be a non-negative integer/],
    ['a string count', { ...valid, customDomainCount: '1' }, /customDomainCount must be a non-negative integer/],
    ['flags that are not an array', { ...valid, flags: 'mesh' }, /flags must be an array/],
    ['an unknown flag', { ...valid, flags: ['warp'] }, /unknown features: warp/],
    ['a repeated flag', { ...valid, flags: ['mesh', 'mesh'] }, /once each, in FEATURE_FLAGS order/],
    ['flags out of order', { ...valid, flags: ['mesh', 'httpLb'] }, /once each, in FEATURE_FLAGS order/],
  ];
  for (const [what, summary, pattern] of refusals) {
    it(`refuses ${what}`, () => {
      expect(featureSummaryShapeError(summary)).to.match(pattern);
    });
  }
});

describe('featureSummaryMismatch', () => {
  // Built inside each test, so a spec that fails to build fails the test
  // rather than the whole run.
  const subject = () => {
    const spec = app({ components: { web: component({ ports: { a: { containerPort: 80, hostPort: 31000 } } }) } });
    return { spec, honest: featureSummary(spec) };
  };

  it('finds nothing when the summary is the spec\'s own', () => {
    const { spec, honest } = subject();
    expect(featureSummaryMismatch(honest, spec)).to.deep.equal([]);
  });

  it('finds nothing to compare when there is no summary', () => {
    const { spec } = subject();
    expect(featureSummaryMismatch(null, spec)).to.deep.equal([]);
  });

  it('names a count that disagrees, with both numbers', () => {
    const { spec, honest } = subject();
    const entries = featureSummaryMismatch({ ...honest, stdPortCount: 0 }, spec);
    expect(entries).to.have.lengthOf(1);
    expect(entries[0]?.path).to.deep.equal(['features', 'stdPortCount']);
    expect(entries[0]?.code).to.equal(CODES.FEATURE_SUMMARY_MISMATCH);
    expect(entries[0]?.meta).to.deep.equal({ declared: 0, actual: 1 });
  });

  it('names flags that disagree', () => {
    const { spec, honest } = subject();
    const entries = featureSummaryMismatch({ ...honest, flags: ['mesh'] }, spec);
    expect(entries).to.have.lengthOf(1);
    expect(entries[0]?.path).to.deep.equal(['features', 'flags']);
    expect(entries[0]?.meta).to.deep.equal({ declared: ['mesh'], actual: [] });
  });

  it('names every field that disagrees, not just the first', () => {
    const { spec, honest } = subject();
    const entries = featureSummaryMismatch({
      ...honest, stdPortCount: 9, managedCertCount: 1, flags: ['sync'],
    }, spec);
    expect(entries.map((e) => e.path[1])).to.deep.equal(['stdPortCount', 'managedCertCount', 'flags']);
  });
});
