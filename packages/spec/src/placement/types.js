// The types placement's public API hands out, declared here so a package entry
// re-exports them whole and a consumer can name them.

/**
 * One geographic rule: a continent, narrowed to a country, narrowed to a region.
 * @typedef {Object} GeoEntry
 * @property {'EU'|'NA'|'SA'|'AS'|'AF'|'OC'|'AN'} continent
 * @property {string} [country] - ISO 3166-1 alpha-2
 * @property {string} [region] - ISO 3166-2, its country's code first
 */

export {};
