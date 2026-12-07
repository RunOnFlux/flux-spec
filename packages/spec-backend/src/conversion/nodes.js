/**
 * Convert the v5-v8 `nodes` array (mixed node identities in one list) to the
 * v9 typed targeting ARRAYS a Placement is built from.
 *
 * v8 `nodes` entries could be an IP (`ip` or `ip:port`), a collateral outpoint
 * (`txid:vout`), or an operator public key — consumers pattern-sniffed each
 * entry. v9 splits them into typed fields (`targetIps` / `targetOutpoints` /
 * `targetOperators`), so this conversion boundary is the ONE place that
 * classification legitimately lives.
 *
 * Entries that are neither an IP nor an outpoint are classified as operator
 * keys — the historical catch-all the legacy matcher gave them.
 *
 * ARRAYS, not maps: the result is spread straight into a Placement, whose
 * targeting fields are flat identity arrays (an identity map is the shape of
 * v9's `assignment`), and Placement refuses anything else.
 *
 * `mode` comes with them, because a Placement carrying identities but no mode
 * is the same half-built object by another route. Legacy targeting is loose
 * candidacy by definition — v9's named-replica pinning has no v8 equivalent —
 * so entries mean 'candidate', and none means 'none'.
 *
 * This is a DERIVED VIEW. The v1-v8 wire and canonical forms carry `nodes` and
 * are untouched by this, so no stored spec's hash or signature moves.
 *
 * @param {string[]|undefined|null} nodes - The legacy `nodes` array.
 * @returns {{ targetIps: string[], targetOutpoints: string[], targetOperators: string[],
 *   mode: import('@runonflux/flux-spec').PlacementMode }}
 */
export function convertNodes(nodes) {
  /** @type {string[]} */
  const targetIps = [];
  /** @type {string[]} */
  const targetOutpoints = [];
  /** @type {string[]} */
  const targetOperators = [];

  for (const entry of nodes || []) {
    if (!entry || typeof entry !== 'string') continue;
    if (IP_RE.test(entry)) targetIps.push(entry);
    // Case-folded before the outpoint test, and stored folded: OUTPOINT_RE is
    // lowercase-only, as the v9 schema is, so an uppercase txid would otherwise
    // be classed as an operator key and match nothing.
    //
    // Only outpoints can contain letters: an IP cannot, and an operator pubkey
    // is a different length, so folding cannot reclassify either.
    else if (OUTPOINT_RE.test(entry.toLowerCase())) targetOutpoints.push(entry.toLowerCase());
    else targetOperators.push(entry);
  }

  const total = targetIps.length + targetOutpoints.length + targetOperators.length;
  return {
    targetIps, targetOutpoints, targetOperators, mode: total > 0 ? 'candidate' : 'none',
  };
}

// Same families the v9 schemas enforce per field (submission.schema.js
// placement propertyNames): dotted-quad IPv4 with optional :port, and
// 64-hex txid : vout.
const IP_RE = /^(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?$/;
const OUTPOINT_RE = /^[0-9a-f]{64}:\d{1,5}$/;
