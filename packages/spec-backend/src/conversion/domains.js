// A legacy per-port `domains` value packs one or more custom domains into a single
// comma-separated string (e.g. "a.com,b.com"); v9 owners declare them as a proper
// array. This yields the v9 `customDomains` field for a legacy value: null when the
// port has no custom domain, otherwise a non-empty array of individual, trimmed
// domains. Those are the field's only two legal shapes — an empty array is a third
// spelling of "none" that the submission schema rejects and that serializes into the
// signed canonical form instead of being omitted as the default.
//
// Trimming drops incidental whitespace ("a.com, b.com") that would otherwise survive
// into a host-header match and never fire. Lowercasing states the hostname the way
// v9 requires it; a hostname is case-insensitive, so it resolves to the same place.
/**
 * @param {string|null|undefined} domain - one port's legacy `domains` value
 * @returns {string[]|null}
 */
export function customDomainsFromLegacy(domain) {
  if (!domain) return null;
  const domains = String(domain)
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry !== '');
  return domains.length > 0 ? domains : null;
}
