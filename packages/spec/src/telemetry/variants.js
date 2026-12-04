import { DatadogTelemetry } from './DatadogTelemetry.js';
import { OtlpTelemetry } from './OtlpTelemetry.js';

/** @import { DatadogWire, OtlpWire, DatadogEntry, OtlpEntry } from '../v9Types.js' */

/**
 * A telemetry entry with each absent field at its variant's default; null for none.
 *
 * @param {DatadogWire|OtlpWire|null} [entry]
 * @returns {DatadogEntry|OtlpEntry|null}
 */
export function telemetryWithDefaults(entry) {
  if (entry === null || entry === undefined) return null;
  return entry.provider === 'datadog' ? DatadogTelemetry.withDefaults(entry) : OtlpTelemetry.withDefaults(entry);
}

/**
 * The telemetry provider a canonical entry describes; null for none.
 *
 * @param {DatadogEntry|OtlpEntry|null} entry
 * @returns {DatadogTelemetry|OtlpTelemetry|null}
 */
export function telemetryFrom(entry) {
  if (entry === null) return null;
  return entry.provider === 'datadog' ? new DatadogTelemetry(entry) : new OtlpTelemetry(entry);
}
