import { deepFreeze } from '../deepFreeze.js';
import { deepEqual } from '../compare.js';
import { brandClass } from '../identity.js';
import { nodeAddressesMatch } from '../nodeAddress.js';
import { DomainObject } from '../DomainObject.js';

/** @typedef {'none'|'candidate'|'pinned'} PlacementMode */

/**
 * One geographic rule: a continent, narrowed to a country, narrowed to a region.
 * @typedef {Object} GeoEntry
 * @property {'EU'|'NA'|'SA'|'AS'|'AF'|'OC'|'AN'} continent
 * @property {string} [country] - ISO 3166-1 alpha-2
 * @property {string} [region] - ISO 3166-2, its country's code first
 */

/**
 * Where a node is, as far as is known: a region or country it cannot be
 * proven to be in is absent.
 * @typedef {{continent: string, country?: string, region?: string}} GeoLocation
 */

/**
 * The placement's canonical form: every field present.
 * @typedef {Object} PlacementData
 * @property {boolean} staticIp
 * @property {boolean} dataCenter
 * @property {GeoEntry[]|null} geoAllow - null for no allow list; empty allows nowhere
 * @property {GeoEntry[]|null} geoDeny - null for no deny list
 * @property {string[]} targetIps - ip (or ip:port) identities
 * @property {string[]} targetOutpoints - txid:vout identities
 * @property {string[]} targetOperators - operator pubkeys (candidate only)
 * @property {PlacementMode} mode
 */

/**
 * The placement's canonical form as an instance gives it: its arrays frozen.
 * @typedef {Object} FrozenPlacementData
 * @property {boolean} staticIp
 * @property {boolean} dataCenter
 * @property {readonly GeoEntry[]|null} geoAllow
 * @property {readonly GeoEntry[]|null} geoDeny
 * @property {readonly string[]} targetIps
 * @property {readonly string[]} targetOutpoints
 * @property {readonly string[]} targetOperators
 * @property {PlacementMode} mode
 */

/**
 * The identities a node is known by; each absent when unknown.
 * @typedef {Object} NodeIdentity
 * @property {string} [ip] - Node IP or socket address
 * @property {string} [outpoint] - Collateral outpoint (txid:vout)
 * @property {string} [operator] - Operator public key
 */

/**
 * Placement — the cleartext node-selection constraints for app deployment.
 *
 * Immutable after construction. For an encrypted app this is the cleartext
 * half of placement: it carries node identities and derived, owner-signed
 * summaries, but never the identifiable replica names — those live in the
 * sealed `Assignment` (see Assignment.js). A node decides "run here?" from the
 * cleartext identity set without decrypting.
 *
 * Geographic restrictions are expressed as two independent fields:
 *   geoAllow — whitelist (null = no whitelist, all locations eligible;
 *              an EMPTY list is a whitelist no location satisfies, so the app
 *              is placeable nowhere — the opposite of null, not a synonym)
 *   geoDeny  — blacklist (null = no blacklist)
 * Both null = no geographic restrictions.
 *
 * Geo vocabulary, shared with the published iplocation table that nodes
 * resolve locations from: two-letter geonames continent codes (EU, NA, ...),
 * ISO 3166-1 alpha-2 countries (FR, US), full ISO 3166-2 regions (US-CA,
 * CZ-10). Never ip-api regionName strings — those are display names, not
 * codes, and match nothing.
 *
 * The three targeting fields are arrays of typed node identity:
 *   targetIps       — ip or ip:port
 *   targetOutpoints — txid:vout
 *   targetOperators — operator pubkey
 * They are the identity SET only. Whether the app is pinned or candidate is
 * carried by `mode`, a derived, materialized summary — the identity arrays
 * alone cannot distinguish the two (that is the point: the names that would
 * distinguish them are sealed). `mode`:
 *   'none'      — no targeting entries (run anywhere; `instances` required)
 *   'candidate' — the identities are loose candidates; the network arranges
 *                 which `instances` of them run the app (`instances` required)
 *   'pinned'    — named replicas are pinned to these identities; the names and
 *                 the assignment live in the sealed `Assignment` (`instances`
 *                 derived from the assignment)
 * `mode`, the identity set (for a pinned app), and `instances` are all derived
 * from the `Assignment` at submission and enforced consistent by
 * `validateSemantics`. Operator targeting is candidate-only — an operator key
 * backs arbitrarily many nodes, so it cannot pin.
 */
export class Placement extends DomainObject {
  /**
   * Default values for placement fields. Single source of truth — both
   * `fillDefaults` and `serialize` consume this. Deeply frozen, allocated
   * once at module load. Any change here must be matched by the walkers.
   * @type {Readonly<PlacementData>}
   */
  static DEFAULTS = deepFreeze({
    staticIp: false,
    dataCenter: false,
    geoAllow: null,
    geoDeny: null,
    targetIps: [],
    targetOutpoints: [],
    targetOperators: [],
    mode: 'none',
  });

  /**
   * Fill missing placement fields with their defaults. Mutates `blob` in
   * place, returns it. If called with `undefined`/`null`, produces a fresh
   * mutable all-default object (not a reference to the frozen DEFAULTS).
   *
   * `mode` is NOT filled here — it is a derived summary of the assignment,
   * materialized by `FluxAppSpecV9.derive` (the submission-time derive step),
   * not a static default. Leaving it absent lets `derive` distinguish
   * "author omitted mode" (compute it) from "author stated it" (verify it).
   *
   * @param {Partial<PlacementData>|null} [blob]
   * @returns {Omit<PlacementData, 'mode'> & {mode?: PlacementMode}} `blob`, filled, or a fresh object
   */
  static fillDefaults(blob) {
    const d = Placement.DEFAULTS;
    if (blob === undefined || blob === null) {
      return {
        staticIp: d.staticIp,
        dataCenter: d.dataCenter,
        geoAllow: d.geoAllow,
        geoDeny: d.geoDeny,
        targetIps: [],
        targetOutpoints: [],
        targetOperators: [],
      };
    }
    if (blob.staticIp === undefined) blob.staticIp = d.staticIp;
    if (blob.dataCenter === undefined) blob.dataCenter = d.dataCenter;
    if (blob.geoAllow === undefined) blob.geoAllow = d.geoAllow;
    if (blob.geoDeny === undefined) blob.geoDeny = d.geoDeny;
    if (blob.targetIps === undefined) blob.targetIps = [...d.targetIps];
    if (blob.targetOutpoints === undefined) blob.targetOutpoints = [...d.targetOutpoints];
    if (blob.targetOperators === undefined) blob.targetOperators = [...d.targetOperators];
    return /** @type {Omit<PlacementData, 'mode'> & {mode?: PlacementMode}} */ (blob);
  }

  #staticIp;
  #dataCenter;
  #geoAllow;
  #geoDeny;
  #targetIps;
  #targetOutpoints;
  #targetOperators;
  #mode;

  /**
   * @param {Object} opts
   * @param {boolean} opts.staticIp
   * @param {boolean} opts.dataCenter
   * @param {GeoEntry[]|null} opts.geoAllow
   * @param {GeoEntry[]|null} opts.geoDeny
   * @param {string[]} opts.targetIps - ip (or ip:port) identities
   * @param {string[]} opts.targetOutpoints - txid:vout identities
   * @param {string[]} opts.targetOperators - operator pubkeys (candidate only)
   * @param {PlacementMode} opts.mode
   * @throws {TypeError} when a targeting field is present and not an array
   */
  constructor({
    staticIp, dataCenter, geoAllow, geoDeny, targetIps, targetOutpoints, targetOperators, mode,
  }) {
    super();
    // The three targeting fields must be ARRAYS, and this refuses anything else
    // rather than storing it.
    //
    // Every predicate below reads `.length` and `.includes`. Given a map — the
    // shape `assignment.targetIps` uses, identity -> replicaNames — none of them
    // throws: `hasTargets()` silently reports false, `isPinnedTo()` false for the
    // very node it is pinned to, and `matchesTarget()` TRUE for a node it is not.
    // A Placement that lies is worse than one that will not build, because the
    // lie is that the app has no placement constraints at all.
    for (const [field, value] of [
      ['targetIps', targetIps],
      ['targetOutpoints', targetOutpoints],
      ['targetOperators', targetOperators],
    ]) {
      if (value !== undefined && !Array.isArray(value)) {
        throw new TypeError(
          `Placement: ${field} must be an array of node identities, got ${
            value === null ? 'null' : typeof value
          } — a map is the assignment shape, not the placement shape`,
        );
      }
    }
    this.#staticIp = staticIp;
    this.#dataCenter = dataCenter;
    // Freezing `this` locks the instance but not the arrays behind it, and the
    // arrays are what a caller reaches through the getters. Everything the
    // content hash covers has to be frozen, not just the container holding it.
    this.#geoAllow = deepFreeze(geoAllow);
    this.#geoDeny = deepFreeze(geoDeny);
    this.#targetIps = deepFreeze(targetIps);
    this.#targetOutpoints = deepFreeze(targetOutpoints);
    this.#targetOperators = deepFreeze(targetOperators);
    this.#mode = mode;
    Object.freeze(this);
  }

  /**
   * Default placement — no constraints. Equivalent to `Placement.from(null)`.
   * @returns {Placement}
   */
  static none() {
    return Placement.from(null);
  }

  /**
   * Construct from a plain object (spec or submission). Missing fields fall
   * back to DEFAULTS — never to hardcoded literals.
   * @param {Partial<PlacementData>|null|undefined} blob
   * @returns {Placement}
   */
  static from(blob) {
    const d = Placement.DEFAULTS;
    if (!blob) {
      return new Placement({
        staticIp: d.staticIp,
        dataCenter: d.dataCenter,
        geoAllow: d.geoAllow,
        geoDeny: d.geoDeny,
        targetIps: [],
        targetOutpoints: [],
        targetOperators: [],
        mode: d.mode,
      });
    }
    return new Placement({
      staticIp: blob.staticIp ?? d.staticIp,
      dataCenter: blob.dataCenter ?? d.dataCenter,
      geoAllow: blob.geoAllow ?? d.geoAllow,
      geoDeny: blob.geoDeny ?? d.geoDeny,
      targetIps: blob.targetIps ?? [...d.targetIps],
      targetOutpoints: blob.targetOutpoints ?? [...d.targetOutpoints],
      targetOperators: blob.targetOperators ?? [...d.targetOperators],
      mode: blob.mode ?? d.mode,
    });
  }

  // ── Getters ────────────────────────────────────────────────────────────

  /** @returns {boolean} */
  get staticIp() { return this.#staticIp; }

  /** @returns {boolean} */
  get dataCenter() { return this.#dataCenter; }

  /** @returns {Readonly<GeoEntry[]>|null} frozen; null for no allow list */
  get geoAllow() {
    return this.#geoAllow;
  }

  /** @returns {Readonly<GeoEntry[]>|null} frozen; null for no deny list */
  get geoDeny() {
    return this.#geoDeny;
  }

  /** @returns {readonly string[]} frozen */
  get targetIps() { return this.#targetIps; }

  /** @returns {readonly string[]} frozen */
  get targetOutpoints() { return this.#targetOutpoints; }

  /** @returns {readonly string[]} frozen */
  get targetOperators() { return this.#targetOperators; }


  // ── Geo predicates ─────────────────────────────────────────────────────

  /** @returns {boolean} True if any geographic constraints are set. */
  hasGeoRestrictions() {
    return this.#geoAllow !== null || this.#geoDeny !== null;
  }

  /**
   * Whether an allow list is set. An empty list is one: it is the list no
   * location satisfies, which `isAllowedIn` and `matches` both read as the app
   * being placeable nowhere. Counting it as absent would report the most
   * restrictive allow list there is as no restriction at all, and disagree
   * with the two methods that decide placement.
   * @returns {boolean}
   */
  hasGeoAllow() {
    return this.#geoAllow !== null;
  }

  /** @returns {boolean} True if a geo deny list is set. */
  hasGeoDeny() {
    return this.#geoDeny !== null && this.#geoDeny.length > 0;
  }

  /**
   * Would this location pass the allow list?
   * Returns true if no allow list is set (all locations eligible).
   * @param {GeoLocation} location
   * @returns {boolean}
   */
  isAllowedIn(location) {
    if (this.#geoAllow === null) return true;
    return this.#geoAllow.some((entry) => this.#entryMatches(entry, location));
  }

  /**
   * Would this location be blocked by the deny list?
   * Returns false if no deny list is set.
   * @param {GeoLocation} location
   * @returns {boolean}
   */
  isDeniedIn(location) {
    if (this.#geoDeny === null) return false;
    return this.#geoDeny.some((entry) => this.#entryMatches(entry, location));
  }

  // ── Target predicates ───────────────────────────────────────────────────

  /**
   * Targeting mode — the derived, materialized summary. See the class doc for
   * the value semantics. Carried in the clear so a node can distinguish a
   * pinned app (declarative) from a candidate one without decrypting.
   * @returns {PlacementMode}
   */
  mode() {
    return this.#mode;
  }

  /** @returns {boolean} True if any targeting constraints are set. */
  hasTargets() {
    return this.#targetIps.length > 0
        || this.#targetOutpoints.length > 0
        || this.#targetOperators.length > 0;
  }

  /**
   * Check if a node matches the targeting constraints. Returns true if no
   * targets are set (run anywhere) or if the node's identity appears in any
   * targeting array. Mode-agnostic — a candidate and a pinned identity both
   * target the node; which named replicas run there is `Assignment.replicasFor`'s
   * question.
   *
   * @param {NodeIdentity} nodeInfo
   * @returns {boolean}
   */
  matchesTarget(nodeInfo) {
    if (!this.hasTargets()) return true;

    if (nodeInfo.ip && this.#targetIps.some((ip) => nodeAddressesMatch(ip, nodeInfo.ip))) {
      return true;
    }
    if (nodeInfo.outpoint && this.#targetOutpoints.includes(nodeInfo.outpoint)) {
      return true;
    }
    if (nodeInfo.operator && this.#targetOperators.includes(nodeInfo.operator)) {
      return true;
    }
    return false;
  }

  /**
   * Check if the spec explicitly targets this node: targets are set AND the
   * node matches one. Distinct from matchesTarget's eligibility question —
   * matchesTarget is vacuously true for an untargeted spec (run anywhere),
   * which must never read as "targeted".
   *
   * @param {NodeIdentity} nodeInfo
   * @returns {boolean}
   */
  isPinnedTo(nodeInfo) {
    return this.hasTargets() && this.matchesTarget(nodeInfo);
  }

  // ── Matching ───────────────────────────────────────────────────────────

  /**
   * Check if a node satisfies these placement constraints.
   *
   * @param {Object} nodeInfo
   * @param {boolean} nodeInfo.hasStaticIp
   * @param {boolean} nodeInfo.isDataCenter
   * @param {GeoLocation} [nodeInfo.location] - absent when unknown, which no geo rule admits
   * @returns {boolean}
   */
  matches(nodeInfo) {
    if (this.#staticIp && !nodeInfo.hasStaticIp) return false;
    if (this.#dataCenter && !nodeInfo.isDataCenter) return false;

    // Geographic checks. Guarded here as well as on the getters: this reads the
    // private fields directly rather than going through isAllowedIn/isDeniedIn,
    // so a guard on those alone would leave the one method the spawner actually
    // calls answering from a geo rule it knows is incomplete.
    if (this.#geoAllow !== null || this.#geoDeny !== null) {
      if (!nodeInfo.location) return false;

      // Deny first — if node matches ANY deny entry, rejected
      if (this.#geoDeny !== null) {
        for (const entry of this.#geoDeny) {
          if (this.#entryMatches(entry, nodeInfo.location)) return false;
        }
      }

      // If allow is set, node must match at least one allow entry
      if (this.#geoAllow !== null) {
        if (!this.#geoAllow.some((entry) => this.#entryMatches(entry, /** @type {GeoLocation} */ (nodeInfo.location)))) {
          return false;
        }
      }
    }

    return true;
  }

  /**
   * Check if a single geo entry matches a node location.
   * Matching is hierarchical — { continent: "EU" } matches all EU nodes.
   *
   * Region granularity is matched on proof, in both directions. Region data
   * comes from the iplocation table and is not present for every node, so an
   * entry's region may be unprovable against a location. A region pin is a
   * promise: an allow entry matches only a node whose region is known to
   * equal it — an unknown region would deliver "the country, probably"
   * against a spec that bought the region. A deny entry likewise matches
   * only on proof — a ban that cannot be proven must not widen to the whole
   * country.
   *
   * @param {GeoEntry} entry
   * @param {GeoLocation} nodeLocation
   * @returns {boolean}
   */
  #entryMatches(entry, nodeLocation) {
    if (entry.continent !== nodeLocation.continent) return false;
    if (entry.country && entry.country !== nodeLocation.country) return false;
    if (entry.region) return nodeLocation.region === entry.region;
    return true;
  }

  // ── Serialization ──────────────────────────────────────────────────────

  /**
   * Returns the canonical plain object — every field present.
   * Used for signing and contentHash computation.
   * @returns {FrozenPlacementData}
   */
  toCanonical() {
    return {
      staticIp: this.#staticIp,
      dataCenter: this.#dataCenter,
      geoAllow: this.#geoAllow,
      geoDeny: this.#geoDeny,
      targetIps: this.#targetIps,
      targetOutpoints: this.#targetOutpoints,
      targetOperators: this.#targetOperators,
      mode: this.#mode,
    };
  }

  /**
   * Returns the sparse plain object — fields equal to their default are
   * omitted. Inverse of `fillDefaults` (plus `derive` for `mode`). Used for
   * wire/storage representation. May return an empty object if every field is
   * at its default; callers can use `isDefault()` to decide whether to omit
   * the entire placement field from their own sparse output.
   * @returns {Partial<FrozenPlacementData>}
   */
  serialize() {
    // The wire/storage form, for the same reason as toCanonical().
    const d = Placement.DEFAULTS;
    const out = /** @type {Partial<FrozenPlacementData>} */ ({});
    if (!deepEqual(this.#staticIp, d.staticIp)) out.staticIp = this.#staticIp;
    if (!deepEqual(this.#dataCenter, d.dataCenter)) out.dataCenter = this.#dataCenter;
    if (!deepEqual(this.#geoAllow, d.geoAllow)) out.geoAllow = this.#geoAllow;
    if (!deepEqual(this.#geoDeny, d.geoDeny)) out.geoDeny = this.#geoDeny;
    if (!deepEqual(this.#targetIps, d.targetIps)) out.targetIps = this.#targetIps;
    if (!deepEqual(this.#targetOutpoints, d.targetOutpoints)) out.targetOutpoints = this.#targetOutpoints;
    if (!deepEqual(this.#targetOperators, d.targetOperators)) out.targetOperators = this.#targetOperators;
    if (!deepEqual(this.#mode, d.mode)) out.mode = this.#mode;
    return out;
  }

  /**
   * True if every field equals its default. Callers that own the
   * parent structure use this to decide whether to omit the entire
   * `placement` field from their own sparse output.
   * @returns {boolean}
   */
  isDefault() {
    // Callers omit the whole placement field when this is true, so an
    // incomplete geo rule could erase itself here rather than merely shrink.
    const d = Placement.DEFAULTS;
    return deepEqual(this.#staticIp, d.staticIp)
        && deepEqual(this.#dataCenter, d.dataCenter)
        && deepEqual(this.#geoAllow, d.geoAllow)
        && deepEqual(this.#geoDeny, d.geoDeny)
        && deepEqual(this.#targetIps, d.targetIps)
        && deepEqual(this.#targetOutpoints, d.targetOutpoints)
        && deepEqual(this.#targetOperators, d.targetOperators)
        && deepEqual(this.#mode, d.mode);
  }

  /**
   * Structural equality.
   * @param {unknown} other
   * @returns {boolean}
   */
  equals(other) {
    if (!(other instanceof Placement)) return false;
    return deepEqual(this.toCanonical(), other.toCanonical());
  }
}

brandClass(Placement, 'Placement');
