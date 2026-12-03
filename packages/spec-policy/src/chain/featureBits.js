import {
  buildFeatureBitMap,
  buildFeatureParentMap,
  buildFeatureRequiresAnyMap,
  buildUngatedFeatures,
} from '../features/registry.js';

/**
 * Feature bit positions for the 32-bit grant bitmap.
 *
 * Shared by PolicyGroupMessage (group definition bitmaps) and
 * FeatureEntitlements (resolution and checking). The bit positions and the
 * gating tree are projected from the feature registry (features/registry.js),
 * the single definition; FEATURE_BIT / FEATURE_PARENT / FEATURE_REQUIRES_ANY
 * below are derived views of it.
 *
 * Gating is orthogonal to pricing. FEATURE_BIT controls gating only —
 * whether a fluxid needs membership in a policy group whose bitmap sets
 * the bit. Pricing lives in TAG_BY_NAME (chain/PriceMessage.js) and is
 * entirely separate: a feature can be priced without being gated
 * (encryptedSpec, geoRestrict, sync all have fee tags but no FEATURE_BIT
 * entry), gated without being priced (fee tag currently zero), both, or
 * neither.
 *
 * Gating doctrine — a feature gets a bit when it has a plausible
 * off-switch: a lever to stage its rollout, ration scarce infrastructure,
 * hand-pick early adopters, or hold it back until its runtime is ready.
 * Gates are the launch-scope control surface — the foundation grants the
 * ready features and withholds the rest, flipping each on later by opening
 * its bit in a group. A feature expected to be gated is allocated a bit
 * before activation, when bits are free; after activation they are permanent.
 *
 * A few genuinely-core features stay UNGATED (no bit): geoRestrict,
 * encryptedSpec, sync. They are always-on with no plausible off-switch, so
 * a gate would add nothing but a failure mode — every app would need an
 * explicit group-0 grant, and a bootstrap slip would mass-reject them.
 *
 * A group's bitmap is closed under this tree: a child bit is granted with
 * its parent (and one of its hosts) in the same group. A definition binds
 * every future member of the group, and a member holding the child alone
 * holds nothing, so the encoder refuses a definition that is not closed.
 * Access is the union of a fluxid's groups, but a group is never granted
 * on the strength of what another group holds.
 *
 * Features form a TREE. A feature may have a strict parent (FEATURE_PARENT):
 * using the child requires the parent granted too (AND up the chain), so a
 * parent gated off disables its whole subtree. A multi-mode feature — valid
 * under more than one parent — instead lists FEATURE_REQUIRES_ANY and needs
 * at least one of its hosts granted. Sub-features are first-class (own bit,
 * own grant) and additionally structured by their parent/requires edges.
 *
 * Bitmap layout: 32 bits, little-endian on the wire, allocated upward from
 * bit 8 (the load-balancing cluster first). The authority is
 * PERMANENT_FEATURE_BITS in featureConsistency.test.js, which pins every bit
 * independently of the registry; a new feature takes the bit above the
 * highest allocated there.
 *
 * Bit numbers are PERMANENT once any on-chain message carrying them is
 * published. Until activation the table may be renumbered for hygiene;
 * post-activation it may only grow — never renumber or remove entries.
 */

/**
 * Individual-feature grant bit positions in the 32-bit bitmap.
 *
 * @type {Readonly<Record<string, number>>}
 */
export const FEATURE_BIT = buildFeatureBitMap();

/**
 * Strict single-parent edges. Using the child feature requires its parent
 * (and the parent's parent, recursively) to be granted as well. A parent
 * gated off therefore disables its entire subtree.
 *
 * @type {Readonly<Record<string, string>>}
 */
export const FEATURE_PARENT = buildFeatureParentMap();

/**
 * Multi-mode features: valid under more than one parent, so they have no
 * single FEATURE_PARENT. Using one requires at least one of its host modes
 * granted. (customDomains = host-header routing on httpLb, SNI routing on
 * tcpLb; stickySessions = cookie affinity on httpLb, source-IP affinity on
 * tcpLb.) The host mode is also co-detected from the spec, so this makes the
 * "needs a mode" requirement explicit rather than only schema-structural.
 *
 * @type {Readonly<Record<string, readonly string[]>>}
 */
export const FEATURE_REQUIRES_ANY = buildFeatureRequiresAnyMap();

/**
 * The always-on core: features with no gate bit (featureBit == null) — currently
 * geoRestrict, encryptedSpec, sync. Never gated, so they need no group grant and
 * cannot appear in a group bitmap. Exposed so tooling can show the core without
 * re-deriving "not in FEATURE_BIT".
 *
 * @type {readonly string[]}
 */
export const UNGATED_FEATURES = buildUngatedFeatures();

/**
 * Walk the strict-parent chain for a feature, nearest ancestor first.
 * Empty for a top-level feature. Cycle-guarded against a malformed tree.
 *
 * @param {string} feature
 * @returns {string[]} ancestor feature names
 */
export function ancestorsOf(feature) {
  const chain = [];
  const seen = new Set([feature]);
  let parent = parentOf(feature);
  while (parent != null && !seen.has(parent)) {
    chain.push(parent);
    seen.add(parent);
    parent = parentOf(parent);
  }
  return chain;
}

/**
 * @param {string} feature
 * @returns {string|null|undefined} the parent FEATURE_PARENT lists for it; undefined for a name it does not list
 */
function parentOf(feature) {
  return Object.hasOwn(FEATURE_PARENT, feature) ? FEATURE_PARENT[/** @type {keyof typeof FEATURE_PARENT} */ (feature)] : undefined;
}

/**
 * Inverse lookup: bit position → feature name. Built once at module load.
 *
 * @type {ReadonlyMap<number, string>}
 */
const FEATURE_BY_BIT = new Map(Object.entries(FEATURE_BIT).map(([name, bit]) => [bit, name]));

/**
 * Maximum bit position in a 32-bit grant bitmap.
 */
const MAX_BITMAP_BIT = 31;

/**
 * Build a 32-bit grant bitmap from feature names.
 *
 * @param {Object<string, boolean>} grants - feature name → enabled
 * @returns {number} 32-bit unsigned integer
 */
export function encodeGrantBitmap(grants) {
  if (grants === null || typeof grants !== 'object') {
    throw new TypeError('encodeGrantBitmap requires an object');
  }
  let bitmap = 0;
  for (const [name, enabled] of Object.entries(grants)) {
    if (enabled !== true && enabled !== false) {
      throw new TypeError(
        `encodeGrantBitmap: value for "${name}" must be boolean, got ${enabled}`,
      );
    }
    if (!enabled) continue;

    if (!Object.hasOwn(FEATURE_BIT, name)) {
      throw new Error(`encodeGrantBitmap: unknown feature name "${name}"`);
    }
    bitmap |= (1 << /** @type {number} */ (FEATURE_BIT[name]));
  }
  return bitmap >>> 0;
}

/**
 * Expand a 32-bit grant bitmap into feature names.
 *
 * @param {number} bitmap
 * @returns {{ features: Record<string, true>, unknownBits: number[] }}
 */
export function decodeGrantBitmap(bitmap) {
  if (!Number.isInteger(bitmap) || bitmap < 0 || bitmap > 0xffffffff) {
    throw new TypeError(
      `decodeGrantBitmap requires a 32-bit unsigned integer, got ${bitmap}`,
    );
  }
  /** @type {Record<string, true>} */
  const features = {};
  /** @type {number[]} */
  const unknownBits = [];

  for (let bit = 0; bit <= MAX_BITMAP_BIT; bit += 1) {
    if (((bitmap >>> bit) & 1) === 0) continue;

    const name = FEATURE_BY_BIT.get(bit);
    if (name !== undefined) {
      features[name] = true;
    } else {
      unknownBits.push(bit);
    }
  }
  return { features, unknownBits };
}
