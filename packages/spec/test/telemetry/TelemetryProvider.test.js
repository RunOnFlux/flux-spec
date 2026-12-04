import { expect } from 'chai';
import { telemetryWithDefaults } from '../../src/telemetry/variants.js';
import { TelemetryProvider } from '../../src/telemetry/TelemetryProvider.js';
// Side-effect import — register Datadog variant with the factory
import '../../src/telemetry/DatadogTelemetry.js';

describe('TelemetryProvider (base + factory)', () => {
  describe('factory', () => {
    it('resolves datadog variant', () => {
      const t = TelemetryProvider.from({
        provider: 'datadog',
        site: 'datadoghq.com',
        apiKey: 'dd-test-key',
      });
      expect(t.provider).to.equal('datadog');
    });

    it('returns null for null entry (the top-level toggle)', () => {
      expect(TelemetryProvider.from(null)).to.be.null;
    });

    it('returns null for undefined entry', () => {
      expect(TelemetryProvider.from(undefined)).to.be.null;
    });

    it('throws for unknown provider', () => {
      expect(() =>
        TelemetryProvider.from({ provider: 'newrelic', apiKey: 'x' }),
      ).to.throw('unknown variant');
    });

    it('throws for missing provider field on a non-null entry', () => {
      expect(() => TelemetryProvider.from({ apiKey: 'x' })).to.throw(
        'missing provider',
      );
    });
  });

  describe('abstract base', () => {
    it('cannot be instantiated directly', () => {
      expect(() => new TelemetryProvider({ provider: 'x' })).to.throw('abstract');
    });
  });

  describe('withDefaults dispatch', () => {
    it('passes null through unchanged', () => {
      expect(telemetryWithDefaults(null)).to.be.null;
    });

    it('passes undefined through as null', () => {
      expect(telemetryWithDefaults(undefined)).to.be.null;
    });

    it('dispatches to datadog variant and materializes site default', () => {
      const filled = telemetryWithDefaults({
        provider: 'datadog',
        apiKey: 'dd-test-key',
      });
      expect(filled.site).to.equal('datadoghq.com');
      expect(filled.apiKey).to.equal('dd-test-key');
      expect(filled.provider).to.equal('datadog');
    });

    it('leaves a non-default site untouched', () => {
      const filled = telemetryWithDefaults({
        provider: 'datadog',
        site: 'datadoghq.eu',
        apiKey: 'dd-test-key',
      });
      expect(filled.site).to.equal('datadoghq.eu');
    });

  });

  describe('registration', () => {
    it('exposes registered variants via getVariantClass', () => {
      const Cls = TelemetryProvider.getVariantClass('datadog');
      expect(Cls).to.exist;
      expect(Cls.name).to.equal('DatadogTelemetry');
    });

    it('returns undefined for unknown provider names', () => {
      expect(TelemetryProvider.getVariantClass('nonexistent')).to.be.undefined;
    });
  });
});
