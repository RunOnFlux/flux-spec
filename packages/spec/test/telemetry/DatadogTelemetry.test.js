import { telemetryFrom } from '../../src/telemetry/variants.js';
import { assert, expect } from 'chai';
import { TelemetryProvider } from '../../src/telemetry/TelemetryProvider.js';
import { DatadogTelemetry } from '../../src/telemetry/DatadogTelemetry.js';

describe('DatadogTelemetry', () => {
  describe('DEFAULTS', () => {
    it('defaults site to datadoghq.com', () => {
      expect(DatadogTelemetry.DEFAULTS.site).to.equal('datadoghq.com');
    });

    it('has no apiKey default (apiKey is required)', () => {
      expect(DatadogTelemetry.DEFAULTS).to.not.have.property('apiKey');
    });

    it('is deeply frozen', () => {
      expect(Object.isFrozen(DatadogTelemetry.DEFAULTS)).to.be.true;
    });
  });

  describe('withDefaults', () => {
    it('materializes site when absent', () => {
      const filled = DatadogTelemetry.withDefaults({
        provider: 'datadog',
        apiKey: 'dd-test',
      });
      expect(filled).to.deep.equal({
        provider: 'datadog',
        site: 'datadoghq.com',
        apiKey: 'dd-test',
      });
    });

    it('preserves a user-supplied site', () => {
      const filled = DatadogTelemetry.withDefaults({
        provider: 'datadog',
        site: 'datadoghq.eu',
        apiKey: 'dd-test',
      });
      expect(filled.site).to.equal('datadoghq.eu');
    });

    it('does not mutate the input object', () => {
      /** @type {import('../../src/v9Types.js').DatadogWire} */
      const input = { provider: 'datadog', apiKey: 'dd-test' };
      DatadogTelemetry.withDefaults(input);
      expect(input).to.not.have.property('site');
    });
  });

  describe('getters', () => {
    it('exposes provider, site, and apiKey via the base _field accessor', () => {
      /** @type {import('../../src/v9Types.js').DatadogEntry} */
      const entry = {
        provider: 'datadog',
        site: 'datadoghq.eu',
        apiKey: 'dd-test',
      };
      const t = telemetryFrom(entry);
      assert.instanceOf(t, DatadogTelemetry);
      expect(t?.provider).to.equal('datadog');
      expect(t?.site).to.equal('datadoghq.eu');
      expect(t?.apiKey).to.equal('dd-test');
    });
  });

  describe('toCanonical', () => {
    it('emits the fully populated entry', () => {
      const t = telemetryFrom({
        provider: 'datadog',
        site: 'datadoghq.com',
        apiKey: 'dd-test',
      });
      expect(t?.toCanonical()).to.deep.equal({
        provider: 'datadog',
        site: 'datadoghq.com',
        apiKey: 'dd-test',
      });
    });
  });

  describe('serialize', () => {
    it('omits site when equal to the default', () => {
      const t = telemetryFrom({
        provider: 'datadog',
        site: 'datadoghq.com',
        apiKey: 'dd-test',
      });
      expect(t?.serialize()).to.deep.equal({
        provider: 'datadog',
        apiKey: 'dd-test',
      });
    });

    it('emits site when non-default', () => {
      const t = telemetryFrom({
        provider: 'datadog',
        site: 'datadoghq.eu',
        apiKey: 'dd-test',
      });
      expect(t?.serialize()).to.deep.equal({
        provider: 'datadog',
        site: 'datadoghq.eu',
        apiKey: 'dd-test',
      });
    });

    it('always emits provider and apiKey', () => {
      const t = telemetryFrom({
        provider: 'datadog',
        site: 'datadoghq.com',
        apiKey: 'dd-test',
      });
      assert.instanceOf(t, DatadogTelemetry);
      const s = t.serialize();
      expect(s).to.have.property('provider', 'datadog');
      expect(s).to.have.property('apiKey', 'dd-test');
    });
  });
});
