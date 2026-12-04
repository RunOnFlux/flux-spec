import { deepFreeze } from '../deepFreeze.js';
import { deepEqual } from '../compare.js';
import { brandClass } from '../identity.js';
import { nodeAddressesMatch } from '../nodeAddress.js';
import { DomainObject } from '../DomainObject.js';
import { given } from '../given.js';

/** @import { AssignmentData } from '../v9Types.js' */
/** @import { AssignmentWire } from '../v9Types.js' */

/**
 * An assignment as `toCanonical()` answers it: frozen throughout.
 * @typedef {Readonly<{targetIps: Readonly<Record<string, readonly string[]>>,
 *   targetOutpoints: Readonly<Record<string, readonly string[]>>}>} FrozenAssignmentData
 */

/**
 * Assignment — the name→node map for pinned (named-replica) placement.
 *
 * The single source of truth for which named replicas run on which node.
 * For an encrypted app it rides inside the encrypted payload, sealed; the
 * cleartext `Placement` carries only derived, owner-signed projections of it
 * (the identity set, the instance count, and the `pinned` mode). This is the
 * split that hides the identifiable replica names from outside observers while
 * still letting a node decide "run here?" from the cleartext identity set
 * without decrypting.
 *
 * Shape: `targetIps` / `targetOutpoints` are maps of typed node identity →
 * `[replicaNames]`. Operators cannot pin — one operator key backs arbitrarily
 * many nodes — so there is no `targetOperators` here; operator targeting is
 * candidate-only and lives on `Placement`.
 *
 * Immutable after construction.
 */
export class Assignment extends DomainObject {
  /**
   * Default values. Single source of truth — both `withDefaults` and
   * `serialize` consume this. Deeply frozen, allocated once at module load.
   * @type {Readonly<import('../v9Types.js').AssignmentData>}
   */
  static DEFAULTS = deepFreeze({
    targetIps: {},
    targetOutpoints: {},
  });

  /**
   * An assignment with each absent field at its default; an empty assignment for
   * none.
   * @param {AssignmentWire|null} [wire]
   * @returns {AssignmentData}
   */
  static withDefaults(wire) {
    const d = Assignment.DEFAULTS;
    return {
      ...wire,
      targetIps: given(wire?.targetIps, { ...d.targetIps }),
      targetOutpoints: given(wire?.targetOutpoints, { ...d.targetOutpoints }),
    };
  }

  /** @type {Readonly<Record<string, readonly string[]>>} */
  #targetIps;
  /** @type {Readonly<Record<string, readonly string[]>>} */
  #targetOutpoints;

  /**
   * @param {AssignmentData|FrozenAssignmentData} opts
   */
  constructor({ targetIps, targetOutpoints }) {
    super();
    // The name->node maps ride the signed content hash, so the maps and their
    // replica-name arrays must be frozen too — freezing `this` alone leaves
    // every one of them writable through the getters.
    this.#targetIps = deepFreeze(targetIps);
    this.#targetOutpoints = deepFreeze(targetOutpoints);
    Object.freeze(this);
  }

  /**
   * Empty assignment — no named replicas. Equivalent to `Assignment.from(null)`.
   * @returns {Assignment}
   */
  static none() {
    return new Assignment({ targetIps: {}, targetOutpoints: {} });
  }

  /**
   * Construct from a plain object. Missing maps fall back to DEFAULTS.
   * @param {Partial<AssignmentData>|Partial<FrozenAssignmentData>|null|undefined} blob
   * @returns {Assignment}
   */
  static from(blob) {
    if (!blob) return Assignment.none();
    const d = Assignment.DEFAULTS;
    return new Assignment({
      targetIps: blob.targetIps ?? { ...d.targetIps },
      targetOutpoints: blob.targetOutpoints ?? { ...d.targetOutpoints },
    });
  }

  // ── Getters ────────────────────────────────────────────────────────────

  /** @returns {Readonly<Record<string, readonly string[]>>} ip (or ip:port) → [replicaNames], frozen */
  get targetIps() { return this.#targetIps; }

  /** @returns {Readonly<Record<string, readonly string[]>>} txid:vout → [replicaNames], frozen */
  get targetOutpoints() { return this.#targetOutpoints; }

  // ── Replica model ──────────────────────────────────────────────────────

  /**
   * True if this assignment names any replicas — i.e. the app is pinned.
   * An empty assignment means candidate/untargeted placement (no names).
   * @returns {boolean}
   */
  hasAssignments() {
    return Object.keys(this.#targetIps).length > 0
        || Object.keys(this.#targetOutpoints).length > 0;
  }

  /**
   * Every named entry across the assignment maps, with its target and node key —
   * the iteration surface for validation (name uniqueness, per-node port
   * checks) and the runtime.
   * @returns {Array<{target: 'targetIps'|'targetOutpoints', nodeKey: string, names: readonly string[]}>}
   *   `target` is one path SEGMENT ('targetIps' | 'targetOutpoints'). It is not
   *   called `field` because that name is reserved on a validation entry for
   *   the rendered path, which callers must never supply.
   */
  namedEntries() {
    /** @type {Array<{target: 'targetIps'|'targetOutpoints', nodeKey: string, names: readonly string[]}>} */
    const out = [];
    /** @type {Array<['targetIps'|'targetOutpoints', Readonly<Record<string, readonly string[]>>]>} */
    const fields = [
      ['targetIps', this.#targetIps],
      ['targetOutpoints', this.#targetOutpoints],
    ];
    for (const [target, map] of fields) {
      for (const [nodeKey, names] of Object.entries(map)) {
        out.push({ target, nodeKey, names });
      }
    }
    return out;
  }

  /**
   * All declared replica names, in map order across the assignment fields.
   * @returns {string[]}
   */
  replicaNames() {
    return this.namedEntries().flatMap((e) => e.names);
  }

  /**
   * Total declared replica count. 0 for an empty (candidate/none) assignment.
   * @returns {number}
   */
  replicaCount() {
    return this.replicaNames().length;
  }

  /**
   * The replica names this node runs: the union of named entries matching the
   * node's identity — its socket address under `targetIps`, its collateral
   * outpoint under `targetOutpoints`. One physical node addressed through both
   * forms (undetectable spec-side) unions both entries; the caller enforces
   * its per-node capability on the union (fail loud, not silent subset). Empty
   * array = this node runs no named replica.
   *
   * @param {Object} nodeInfo
   * @param {string} [nodeInfo.ip] - Node IP or socket address
   * @param {string} [nodeInfo.outpoint] - Collateral outpoint (txid:vout)
   * @returns {string[]}
   */
  replicasFor(nodeInfo) {
    /** @type {string[]} */
    const names = [];
    for (const { target, nodeKey, names: entryNames } of this.namedEntries()) {
      if (target === 'targetIps' && nodeAddressesMatch(nodeKey, nodeInfo.ip)) {
        names.push(...entryNames);
      } else if (target === 'targetOutpoints' && nodeInfo.outpoint === nodeKey) {
        names.push(...entryNames);
      }
    }
    return names;
  }

  // ── Projections into the cleartext Placement ───────────────────────────

  /**
   * The cleartext identity set derived from this assignment — the node
   * identities, names stripped. This is what `Placement` carries in the clear
   * so a node can self-select without decrypting. `targetOperators` is always
   * empty (operators cannot pin).
   * Keys are sorted so the derived cleartext identity set is canonically
   * ordered — a well-formed spec's `placement.target*` array equals this
   * exactly (order included), which keeps the signed contentHash deterministic.
   * @returns {{ targetIps: string[], targetOutpoints: string[], targetOperators: string[] }}
   */
  identitySet() {
    return {
      targetIps: Object.keys(this.#targetIps).sort(),
      targetOutpoints: Object.keys(this.#targetOutpoints).sort(),
      targetOperators: [],
    };
  }

  /**
   * The derived instance count — the total replica count. This is what the
   * cleartext `instances` field carries for a pinned app.
   * @returns {number}
   */
  instanceCount() {
    return this.replicaCount();
  }

  // ── Serialization ──────────────────────────────────────────────────────

  /**
   * The canonical plain object, every field present, the caller's own copy.
   * Used for signing and contentHash computation.
   * @returns {AssignmentData}
   */
  toCanonical() {
    /** @param {Readonly<Record<string, readonly string[]>>} map */
    const copy = (map) => Object.fromEntries(Object.entries(map).map(([key, names]) => [key, [...names]]));
    return { targetIps: copy(this.#targetIps), targetOutpoints: copy(this.#targetOutpoints) };
  }

  /**
   * Returns the sparse plain object — maps equal to their default (empty) are
   * omitted. May return an empty object; callers use `isDefault()` to decide
   * whether to omit the entire `assignment` field from their sparse output.
   * @returns {{targetIps?: Readonly<Record<string, readonly string[]>>,
   *   targetOutpoints?: Readonly<Record<string, readonly string[]>>}} its maps frozen
   */
  serialize() {
    const d = Assignment.DEFAULTS;
    /** @type {{targetIps?: Readonly<Record<string, readonly string[]>>,
      targetOutpoints?: Readonly<Record<string, readonly string[]>>}} */
    const out = {};
    if (!deepEqual(this.#targetIps, d.targetIps)) out.targetIps = this.#targetIps;
    if (!deepEqual(this.#targetOutpoints, d.targetOutpoints)) out.targetOutpoints = this.#targetOutpoints;
    return out;
  }

  /**
   * True if the assignment is empty (no named replicas). Callers that own the
   * parent structure use this to decide whether to omit the entire
   * `assignment` field from their sparse output.
   * @returns {boolean}
   */
  isDefault() {
    return !this.hasAssignments();
  }

  /**
   * Structural equality.
   * @param {unknown} other
   * @returns {boolean}
   */
  equals(other) {
    if (!(other instanceof Assignment)) return false;
    return deepEqual(this.toCanonical(), other.toCanonical());
  }
}

brandClass(Assignment, 'Assignment');
