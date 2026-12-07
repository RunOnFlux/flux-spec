import { assert, expect } from 'chai';
import { telemetryFrom, telemetryWithDefaults } from '../../src/telemetry/variants.js';
import { TelemetryProvider } from '../../src/telemetry/TelemetryProvider.js';

describe('TelemetryProvider (base + factory)', () => {
  describe('factory', () => {
    it('resolves datadog variant', () => {
      const t = telemetryFrom({
        provider: 'datadog',
        site: 'datadoghq.com',
        apiKey: 'dd-test-key',
      });
      expect(t?.provider).to.equal('datadog');
    });

    it('returns null for null entry (the top-level toggle)', () => {
      expect(telemetryFrom(null)).to.be.null;
    });

    it('returns null for undefined entry', () => {
      expect(telemetryFrom(undefined)).to.be.null;
    });

    it('throws for unknown provider', () => {
      expect(() =>
        // @ts-expect-error a caller in plain JavaScript can name an unknown provider
        telemetryFrom({ provider: 'newrelic', apiKey: 'x' }),
      ).to.throw('unknown variant');
    });

    it('throws for missing provider field on a non-null entry', () => {
      // @ts-expect-error a caller in plain JavaScript can leave out the provider
      expect(() => telemetryFrom({ apiKey: 'x' })).to.throw(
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
      assert(filled?.provider === 'datadog');
      expect(filled?.site).to.equal('datadoghq.com');
      expect(filled?.apiKey).to.equal('dd-test-key');
      expect(filled?.provider).to.equal('datadog');
    });

    it('leaves a non-default site untouched', () => {
      const filled = telemetryWithDefaults({
        provider: 'datadog',
        site: 'datadoghq.eu',
        apiKey: 'dd-test-key',
      });
      assert(filled?.provider === 'datadog');
      expect(filled?.site).to.equal('datadoghq.eu');
    });

  });
});
