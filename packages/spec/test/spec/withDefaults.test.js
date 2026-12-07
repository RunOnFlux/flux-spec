import { assert, expect } from 'chai';
import { createRequire } from 'module';
import { FluxAppSpecV9 } from '../../src/spec/FluxAppSpecV9.js';
import { Assignment } from '../../src/placement/Assignment.js';
import { deepFreeze } from '../../src/deepFreeze.js';
import { loadBalancingWithDefaults } from '../../src/lb/variants.js';
import { telemetryFrom, telemetryWithDefaults } from '../../src/telemetry/variants.js';
import { DatadogTelemetry } from '../../src/telemetry/DatadogTelemetry.js';
import { OtlpTelemetry } from '../../src/telemetry/OtlpTelemetry.js';
import { validateSchema } from '../../src/schema.js';
import submissionSchema from '../../schemas/v9/submission.schema.js';
import { Chain } from '../../src/Chain.js';

const require = createRequire(import.meta.url);
const synthetic = require('../fixtures/synthetic-v9-specs.json');

/**
 * Holds a fixture to the submission schema, which is what makes it a submission.
 * @param {unknown} doc
 * @returns {asserts doc is import('../../src/v9Types.js').V9Submission}
 */
function assertSubmission(doc) {
  assert.deepEqual(validateSchema(doc, submissionSchema), [], 'a fixture the submission schema accepts');
}

describe('withDefaults builds the defaulted spec as a new value', () => {
  it('changes nothing it is given: a frozen submission is defaulted without a write to it', () => {
    for (const [name, spec] of Object.entries(synthetic)) {
      const given = deepFreeze(structuredClone(spec));
      assertSubmission(given);
      const before = structuredClone(given);
      expect(() => FluxAppSpecV9.withDefaults(given), name).to.not.throw();
      expect(given, name).to.deep.equal(before);
    }
  });

  it('gives an edge the defaults of its strength', () => {
    const minimal = structuredClone(synthetic.minimal);
    assertSubmission(minimal);
    const { dependencies } = FluxAppSpecV9.withDefaults({
      ...minimal,
      dependencies: { a: { strength: 'wants' }, b: { strength: 'boundTo' }, c: { onRemove: 'detach' } },
    });
    expect(dependencies).to.deep.equal({
      a: { strength: 'wants', onRemove: 'detach', after: false, condition: 'started', network: false },
      b: { strength: 'boundTo', onRemove: 'cascade', after: true, condition: 'started', network: false },
      c: { strength: 'requires', onRemove: 'detach', after: false, condition: 'started', network: false },
    });
  });

  it('refuses an edge that waits for health without starting after, which the submission schema refuses first', () => {
    const minimal = structuredClone(synthetic.minimal);
    assertSubmission(minimal);
    expect(() => FluxAppSpecV9.withDefaults({
      ...minimal,
      dependencies: { a: { strength: 'wants', condition: 'healthy' } },
    })).to.throw(/waits for started/);
  });

  it('gives an absent assignment and a null one the empty assignment', () => {
    expect(Assignment.withDefaults(null)).to.deep.equal({ targetIps: {}, targetOutpoints: {} });
    expect(Assignment.withDefaults(undefined)).to.deep.equal({ targetIps: {}, targetOutpoints: {} });
    expect(Assignment.withDefaults({ targetIps: { '1.2.3.4': ['a'] } }))
      .to.deep.equal({ targetIps: { '1.2.3.4': ['a'] }, targetOutpoints: {} });
  });
});

describe('a v9 spec hands out its canonical form as the caller\'s own copy', () => {
  it('a change to the canonical form reaches neither the spec nor the next canonical form', () => {
    const pinned = FluxAppSpecV9.fromSubmission({
      ...structuredClone(synthetic.minimal),
      instances: undefined,
      assignment: { targetIps: { '1.2.3.4': ['r1'] } },
    }, { chain: Chain.MAIN });
    const canonical = pinned.toCanonical();
    canonical.placement.targetIps.push('9.9.9.9');
    canonical.assignment?.targetIps['1.2.3.4']?.push('r2');
    expect(pinned.toCanonical().placement.targetIps).to.deep.equal(['1.2.3.4']);
    expect(pinned.toCanonical().assignment).to.deep.equal({ targetIps: { '1.2.3.4': ['r1'] }, targetOutpoints: {} });
  });
});

describe('the variant dispatch', () => {
  it('defaults a load-balancing entry by its provider and mode', () => {
    expect(loadBalancingWithDefaults({ provider: 'powerdns' })).to.deep.equal({
      provider: 'powerdns', mode: 'dns', strategy: 'failover', ttl: 60,
    });
    const http = loadBalancingWithDefaults({ provider: 'haproxy', mode: 'http' });
    assert(http.provider === 'haproxy' && http.mode === 'http');
    expect(http.scheme).to.equal('httpsRedirect');
    expect(loadBalancingWithDefaults({ provider: 'haproxy', mode: 'tcp' })).to.not.have.property('scheme');
  });

  it('defaults a telemetry entry by its provider, null for none', () => {
    expect(telemetryWithDefaults(null)).to.equal(null);
    expect(telemetryWithDefaults(undefined)).to.equal(null);
    expect(telemetryWithDefaults({ provider: 'otlp', component: 'collector' }))
      .to.deep.equal({ provider: 'otlp', component: 'collector', port: 4318 });
  });

  it('builds the telemetry variant a canonical entry names', () => {
    expect(telemetryFrom(null)).to.equal(null);
    expect(telemetryFrom({ provider: 'datadog', apiKey: 'k', site: 'datadoghq.com' })).to.be.an.instanceOf(DatadogTelemetry);
    expect(telemetryFrom({ provider: 'otlp', component: 'collector', port: 4318 })).to.be.an.instanceOf(OtlpTelemetry);
  });
});
