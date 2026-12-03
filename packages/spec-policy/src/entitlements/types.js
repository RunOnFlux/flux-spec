// The types this area's public API hands out, declared here so the package entry
// re-exports them whole and a consumer can name them.

/**
 * Whether a fluxid may use the features a spec references, and what it lacks.
 * @typedef {{ allowed: true } | { allowed: false, missing: string[], reason: string }} EntitlementCheckResult
 */

/**
 * The grants a set of used features needs: every gated feature and its strict
 * ancestors, and for each multi-mode feature the hosts one of which must be granted.
 * @typedef {object} RequiredGrants
 * @property {Set<string>} required
 * @property {Array<{feature: string, hosts: readonly string[]}>} anyOfGroups
 */

export {};
