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
 * What a DatadogTelemetry holds: its canonical entry.
 * @typedef {Object} DatadogTelemetryFields
 * @property {string} provider
 * @property {string} apiKey
 * @property {string} site
 */

/**
 * What an OtlpTelemetry holds: its canonical entry, `app` and `components`
 * absent when unset.
 * @typedef {Object} OtlpTelemetryFields
 * @property {string} provider
 * @property {string} component
 * @property {string} [app]
 * @property {string[]} [components]
 * @property {number} port
 */

/**
 * A telemetry entry as the spec carries it: the `provider` discriminator beside
 * the fields of that provider's variant.
 * @typedef {{provider: string, [field: string]: unknown}} TelemetryEntry
 */

/**
 * A registered variant: the class for one provider, built from that provider's
 * canonical entry.
 * @typedef {{new (entry: never): import('./TelemetryProvider.js').TelemetryProvider,
 *   fillDefaults(entry: TelemetryEntry): TelemetryEntry}} TelemetryVariantClass
 */

export {};
