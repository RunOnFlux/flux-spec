import { TelemetryProvider } from './TelemetryProvider.js';
import { deepFreeze } from '../deepFreeze.js';
import { deepEqual } from '../compare.js';
import { given } from '../given.js';

/** @import { DatadogEntry } from '../v9Types.js' */
/** @import { DatadogWire } from '../v9Types.js' */

/**
 * Datadog telemetry provider.
 *
 * The node ships container metrics to Datadog's /api/v2/series endpoint. The `apiKey` field is encrypted-spec-only —
 * cleartext specs with a populated `telemetry` block are rejected at
 * submission time (see FluxAppSpecV9.validateSemantics, the mirror of
 * the `imageAuth` constraint).
 *
 * Schema branch: `$defs/telemetryDatadog` in
 * v9/{submission,canonical}.schema.js.
 *
 * @extends {TelemetryProvider<DatadogEntry>}
 */
export class DatadogTelemetry extends TelemetryProvider {
  /**
   * Default values for the Datadog entry. Single source of truth —
   * both `withDefaults` and `serialize` consume this. Deeply frozen,
   * allocated once at module load.
   *
   * `site` is a tunable (materialized to "datadoghq.com" when unset).
   * `apiKey` has no default — it is required when telemetry is
   * populated, and enforced via the encrypted-spec constraint.
   * @type {Readonly<Pick<DatadogEntry, 'site'>>}
   */
  static DEFAULTS = deepFreeze({
    site: 'datadoghq.com',
  });

  // ── Datadog-specific field getters ───────────────────────────────────

  /**
   * Datadog regional intake hostname suffix.
   * @returns {DatadogEntry['site']}
   */
  get site() { return this._field('site'); }

  /**
   * Customer's Datadog API key. Only populated in encrypted specs —
   * cleartext specs with this field set are rejected by
   * FluxAppSpecV9.validateSemantics.
   * @returns {string}
   */
  get apiKey() { return this._field('apiKey'); }

  // ── Defaults ─────────────────────────────────────────────────────────

  /**
   * A Datadog entry with `site` at its default when absent.
   *
   * @param {DatadogWire} wire
   * @returns {DatadogEntry}
   */
  static withDefaults(wire) {
    return { ...wire, site: given(wire.site, DatadogTelemetry.DEFAULTS.site) };
  }

  // ── Sparse serialization ────────────────────────────────────────────

  /**
   * Returns the sparse plain object — `site` is omitted when equal to
   * its default. `provider` and `apiKey` are always emitted (the
   * discriminator and the required credential).
   *
   * @returns {DatadogWire}
   * @override
   */
  serialize() {
    const d = DatadogTelemetry.DEFAULTS;
    /** @type {DatadogWire} */
    const out = {
      provider: 'datadog',
      apiKey: this._field('apiKey'),
    };
    if (!deepEqual(this.site, d.site)) out.site = this.site;
    return out;
  }
}

TelemetryProvider.registerVariant('datadog', DatadogTelemetry);
