// The types this area's public API hands out, declared here so the package entry
// re-exports them whole and a consumer can name them.

/**
 * A telemetry entry as the spec carries it: the `provider` discriminator beside
 * the fields of that provider's variant.
 * @typedef {{provider: string, [field: string]: unknown}} TelemetryEntry
 */

/**
 * A registered variant: the class for one provider, built from that provider's
 * canonical entry.
 * @typedef {{new (entry: never): import('./TelemetryProvider.js').TelemetryProvider}} TelemetryVariantClass
 */

export {};
