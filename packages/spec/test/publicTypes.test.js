import { assert, expect } from 'chai';
// Imported from the PACKAGE ENTRY, not the module files. That is the whole
// point: a consumer can only reach these through the entry, because the
// exports map is `{ ".": "./src/index.js", "./package.json": ... }` with no
// wildcard — a deep import of src/telemetry/TelemetryProvider.js is blocked.
import {
  FluxAppSpecV9,
  LoadBalancerProvider,
  HAProxyHttpLoadBalancer,
  TelemetryProvider,
  DatadogTelemetry,
  OtlpTelemetry,
} from '../src/index.js';
import { ValidationPurpose } from '../src/ValidationPurpose.js';
import { Chain } from '../src/Chain.js';

// The v9 public API hands back class instances rather than plain objects —
// `spec.telemetry` is documented `TelemetryProvider|null`, and
// `comp.loadBalancing` is `Object<string, LoadBalancerProvider>|null`. A
// consumer that cannot import those classes cannot name the type of a value
// the API just gave it, and there is no second route: no .d.ts, no deep
// imports. So the export is not convenience surface, it is what makes the
// documented return types usable.
//
// These tests assert the exported class IS the one the getter returns. Exporting
// a class that the API never produces would satisfy a grep and help nobody.

/**
 * @param {{component?: Partial<import('../src/v9Types.js').AppComponentV9Wire>,
 *   spec?: Partial<import('../src/v9Types.js').V9Submission>}} [extra]
 */
function specWith(extra = {}) {
  // The exported surface includes types that only exist on the encrypted path
  // (telemetry carries an API key), so the spec is read as a document that
  // already exists. This file is about which classes the getters return.
  return FluxAppSpecV9.fromSubmission({
    version: 9,
    name: 'types-app',
    description: 'public type surface',
    owner: '196GJWyLxzAw3MirTT7Bqs2iGpUQio29GH',
    instances: 3,
    ttl: 2592000,
    contacts: { email: ['admin@example.com'] },
    components: {
      web: {
        name: 'web',
        image: 'nginx:latest',
        cpu: 0.5,
        memory: 300,
        rootFsGb: 2,
        ports: { http: { containerPort: 80, hostPort: 31000 } },
        ...(extra.component || {}),
      },
    },
    ...(extra.spec || {}),
  }, { chain: Chain.MAIN, purpose: ValidationPurpose.INSPECTION });
}

describe('public type surface', () => {
  describe('telemetry', () => {
    it('spec.telemetry is an instance of the exported TelemetryProvider', () => {
      const spec = specWith({
        spec: { telemetry: { provider: 'datadog', apiKey: 'dd-test-key' } },
      });
      assert.instanceOf(spec.telemetry, TelemetryProvider);
    });

    it('narrows to the exported variant class', () => {
      // A consumer asking "is this sink credential-carrying?" narrows to the
      // variant, so the variants have to be reachable too, not just the base.
      const datadog = specWith({
        spec: { telemetry: { provider: 'datadog', apiKey: 'dd-test-key' } },
      });
      assert.instanceOf(datadog.telemetry, DatadogTelemetry);

      // OTLP routes to a component of this app, so it names one that exists.
      const otlp = specWith({
        spec: { telemetry: { provider: 'otlp', component: 'web' } },
      });
      assert.instanceOf(otlp.telemetry, OtlpTelemetry);
    });

    it('exports every variant, each a TelemetryProvider', () => {
      // If a provider is added to the schema and its class is not exported, a
      // consumer can construct a spec whose telemetry type it cannot name.
      assert.instanceOf(DatadogTelemetry.prototype, TelemetryProvider);
      assert.instanceOf(OtlpTelemetry.prototype, TelemetryProvider);
    });
  });

  describe('load balancing — the precedent this follows', () => {
    it('a loadBalancing entry is an instance of the exported LoadBalancerProvider', () => {
      const spec = specWith({
        component: {
          loadBalancing: { http: { provider: 'haproxy', mode: 'http' } },
        },
      });
      const loadBalancing = spec.components['web']?.loadBalancing;
      assert.exists(loadBalancing);
      const [entry] = Object.values(loadBalancing);
      assert.instanceOf(entry, LoadBalancerProvider);
      assert.instanceOf(entry, HAProxyHttpLoadBalancer);
    });
  });
});
