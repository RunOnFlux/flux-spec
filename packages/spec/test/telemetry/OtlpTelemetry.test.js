import { assert, expect } from 'chai';
import { telemetryFrom, telemetryWithDefaults } from '../../src/telemetry/variants.js';
import { TelemetryProvider } from '../../src/telemetry/TelemetryProvider.js';
import { OtlpTelemetry } from '../../src/telemetry/OtlpTelemetry.js';
import { DatadogTelemetry } from '../../src/telemetry/DatadogTelemetry.js';

describe('OtlpTelemetry', () => {
  describe('DEFAULTS', () => {
    it('defaults port to 4318 (standard OTLP/HTTP receiver port)', () => {
      expect(OtlpTelemetry.DEFAULTS.port).to.equal(4318);
    });

    it('has no component default (component is required)', () => {
      expect(OtlpTelemetry.DEFAULTS).to.not.have.property('component');
    });

    it('is deeply frozen', () => {
      expect(Object.isFrozen(OtlpTelemetry.DEFAULTS)).to.be.true;
    });
  });

  describe('withDefaults', () => {
    it('materializes port when absent', () => {
      const filled = OtlpTelemetry.withDefaults({
        provider: 'otlp',
        component: 'otelagent',
      });
      expect(filled).to.deep.equal({
        provider: 'otlp',
        component: 'otelagent',
        port: 4318,
      });
    });

    it('preserves a user-supplied port', () => {
      const filled = OtlpTelemetry.withDefaults({
        provider: 'otlp',
        component: 'otelagent',
        port: 4317,
      });
      expect(filled.port).to.equal(4317);
    });

    it('does not mutate the input object', () => {
      /** @type {import('../../src/v9Types.js').OtlpWire} */
      const input = { provider: 'otlp', component: 'otelagent' };
      OtlpTelemetry.withDefaults(input);
      expect(input).to.not.have.property('port');
    });
  });

  describe('getters', () => {
    it('exposes provider, component, and port via the base _field accessor', () => {
      const t = telemetryFrom({
        provider: 'otlp',
        component: 'otelagent',
        port: 4318,
      });
      assert.instanceOf(t, OtlpTelemetry);
      expect(t?.provider).to.equal('otlp');
      expect(t?.component).to.equal('otelagent');
      expect(t?.port).to.equal(4318);
    });

    it('exposes app and components when present, undefined when absent', () => {
      const routed = telemetryFrom({
        provider: 'otlp',
        app: 'logstack',
        component: 'collector',
        components: ['web', 'worker'],
        port: 4318,
      });
      assert.instanceOf(routed, OtlpTelemetry);
      expect(routed?.app).to.equal('logstack');
      expect(routed?.components).to.deep.equal(['web', 'worker']);

      const plain = telemetryFrom({ provider: 'otlp', component: 'otelagent', port: 4318 });
      assert.instanceOf(plain, OtlpTelemetry);
      expect(plain?.app).to.equal(undefined);
      expect(plain?.components).to.equal(undefined);
    });
  });

  describe('carriesCredentials', () => {
    it('is false — no secret rides this variant', () => {
      const t = telemetryFrom({ provider: 'otlp', component: 'otelagent', port: 4318 });
      expect(t?.carriesCredentials).to.equal(false);
    });

    it('datadog carries credentials (the base default)', () => {
      const t = telemetryFrom({ provider: 'datadog', site: 'datadoghq.com', apiKey: 'dd-test' });
      assert.instanceOf(t, DatadogTelemetry);
      expect(t?.carriesCredentials).to.equal(true);
    });
  });

  describe('toCanonical', () => {
    it('emits the fully populated entry', () => {
      const t = telemetryFrom({
        provider: 'otlp',
        component: 'otelagent',
        port: 4318,
      });
      expect(t?.toCanonical()).to.deep.equal({
        provider: 'otlp',
        component: 'otelagent',
        port: 4318,
      });
    });
  });

  describe('serialize', () => {
    it('omits port when equal to the default', () => {
      const t = telemetryFrom({
        provider: 'otlp',
        component: 'otelagent',
        port: 4318,
      });
      expect(t?.serialize()).to.deep.equal({
        provider: 'otlp',
        component: 'otelagent',
      });
    });

    it('emits port when non-default', () => {
      const t = telemetryFrom({
        provider: 'otlp',
        component: 'otelagent',
        port: 14318,
      });
      expect(t?.serialize()).to.deep.equal({
        provider: 'otlp',
        component: 'otelagent',
        port: 14318,
      });
    });

    it('always emits provider and component', () => {
      const t = telemetryFrom({
        provider: 'otlp',
        component: 'otelagent',
        port: 4318,
      });
      assert.instanceOf(t, OtlpTelemetry);
      const s = t.serialize();
      expect(s).to.have.property('provider', 'otlp');
      expect(s).to.have.property('component', 'otelagent');
    });

    it('omits app and components when absent — absence is the meaning', () => {
      const t = telemetryFrom({ provider: 'otlp', component: 'otelagent', port: 4318 });
      assert.instanceOf(t, OtlpTelemetry);
      const s = t.serialize();
      expect(s).to.not.have.property('app');
      expect(s).to.not.have.property('components');
    });

    it('emits app and components when present (fresh array, not a live reference)', () => {
      const t = telemetryFrom({
        provider: 'otlp',
        app: 'logstack',
        component: 'collector',
        components: ['web'],
        port: 4318,
      });
      assert.instanceOf(t, OtlpTelemetry);
      const s = t.serialize();
      expect(s.app).to.equal('logstack');
      expect(s.components).to.deep.equal(['web']);
      assert.exists(s.components);
      s.components.push('mutated');
      expect(t?.components).to.deep.equal(['web']);
    });
  });

  describe('variant registry', () => {
    it('withDefaults dispatches through the base factory', () => {
      const filled = telemetryWithDefaults({ provider: 'otlp', component: 'otelagent' });
      expect(filled).to.deep.equal({ provider: 'otlp', component: 'otelagent', port: 4318 });
    });

    it('withDefaults leaves app and components untouched — they have no value default', () => {
      const filled = telemetryWithDefaults({
        provider: 'otlp', app: 'logstack', component: 'collector', components: ['web'],
      });
      expect(filled).to.deep.equal({
        provider: 'otlp', app: 'logstack', component: 'collector', components: ['web'], port: 4318,
      });
      const bare = telemetryWithDefaults({ provider: 'otlp', component: 'otelagent' });
      expect(bare).to.not.have.property('app');
      expect(bare).to.not.have.property('components');
    });
  });
});
