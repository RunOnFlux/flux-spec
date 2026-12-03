// The types this area's public API hands out, declared here so the package entry
// re-exports them whole and a consumer can name them.

/**
 * A Datadog telemetry entry; `site` is absent from a sparse one.
 * @typedef {{provider: string, apiKey: string, site?: string}} DatadogEntry
 */

/**
 * An OTLP telemetry entry; `port` is absent from a sparse one, and `app` and
 * `components` are absent when unset.
 * @typedef {{provider: string, component: string, app?: string, components?: string[], port?: number}} OtlpEntry
 */

/**
 * A telemetry entry as the spec carries it: the `provider` discriminator beside
 * the fields of that provider's variant.
 * @typedef {{provider: string, [field: string]: unknown}} TelemetryEntry
 */

export {};
