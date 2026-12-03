import { deepFreeze } from '../deepFreeze.js';
import { deepEqual } from '../compare.js';
import { DomainObject } from '../DomainObject.js';
/**
 * Abstract base for load balancer providers.
 *
 * Each (provider, mode) combination has its own concrete subclass — e.g.
 *   HAProxyHttpLoadBalancer  → (haproxy, http)
 *   HAProxyTcpLoadBalancer   → (haproxy, tcp)
 *
 * The base class only knows about the discriminators (provider + mode) and
 * exposes a provider-agnostic interface for cross-cutting checks like
 * `getRoutedDomains()` (used by structural validation for cross-component
 * domain uniqueness). Each subclass implements these methods by extracting
 * from its own provider+mode-specific config shape.
 *
 * Schema and class are kept in 1:1 correspondence — each oneOf branch in
 * the schema's `loadBalancingEntry` has a matching subclass.
 *
 * Construction: subclasses store the entry directly (no nested config).
 * Each LB entry IS the config — the discriminators (provider, mode) live
 * alongside the provider-specific fields.
 */

/**
 * A load-balancing entry's canonical form: every field of its variant present.
 * @typedef {import('./HAProxyHttpLoadBalancer.js').HAProxyHttpEntry
 *   | import('./HAProxyTcpLoadBalancer.js').HAProxyTcpEntry
 *   | import('./PowerDnsLoadBalancer.js').PowerDnsEntry} LoadBalancingEntryData
 */

/**
 * A load-balancing entry's sparse form: its provider and mode, and the fields
 * its variant fills when absent.
 * @typedef {import('./HAProxyHttpLoadBalancer.js').HAProxyHttpWire
 *   | import('./HAProxyTcpLoadBalancer.js').HAProxyTcpWire
 *   | import('./PowerDnsLoadBalancer.js').PowerDnsWire} LoadBalancingEntryWire
 */

/**
 * How long a draining backend keeps its connections before it is stopped.
 * @typedef {Object} LbDrain
 * @property {number} timeout - seconds
 * @property {boolean} waitForConnections - whether the drain ends early once no connection is open
 */

/** @type {Map<string, typeof LoadBalancerProvider>} */
const variants = new Map();

/**
 * @param {string} provider
 * @param {string} mode
 * @returns {string}
 */
function variantKey(provider, mode) {
  return `${provider}/${mode}`;
}

export class LoadBalancerProvider extends DomainObject {
  /** @type {Readonly<LoadBalancingEntryData>} */
  #entry;

  /**
   * @param {LoadBalancingEntryData} entry - The full LB entry (includes provider, mode, and provider+mode-specific fields)
   */
  constructor(entry) {
    super();
    if (new.target === LoadBalancerProvider) {
      throw new Error('LoadBalancerProvider is abstract — use a (provider, mode) subclass');
    }
    // The entry is the provider's whole signed configuration; freezing only
    // `this` would leave every nested value inside it writable.
    this.#entry = deepFreeze(entry);
    Object.freeze(this);
  }

  // ── Discriminators (the only fields the base knows about) ───────────

  /** @returns {LoadBalancingEntryData['provider']} Provider name (e.g. "haproxy") */
  get provider() { return this.#entry.provider; }

  /** @returns {LoadBalancingEntryData['mode']} Mode (e.g. "http", "tcp") */
  get mode() { return this.#entry.mode; }

  // ── Internal field access for subclasses ────────────────────────────

  /**
   * Read a field from the underlying entry. Subclasses use this in their
   * own getters. Not part of the public interface.
   * @template [T=unknown]
   * @param {string} name
   * @returns {T} the entry's value under that name, undefined when the variant
   *   has no such field; the calling getter names its type
   */
  _field(name) { return /** @type {T} */ (/** @type {Record<string, unknown>} */ (this.#entry)[name]); }

  // ── Shared field getters ────────────────────────────────────────────
  // Fields common to all current (provider, mode) variants. Subclasses
  // add provider+mode-specific getters (e.g. scheme, backendTls for HTTP).

  // A field a variant does not have reads undefined on it.

  /** @returns {string[]|null} frozen; null when the entry routes no custom domain */
  get customDomains() { return this._field('customDomains'); }
  /** @returns {import('./HAProxyHttpLoadBalancer.js').HttpBalancing|undefined} */
  get balancing() { return this._field('balancing'); }
  /**
   * @returns {import('./HAProxyHttpLoadBalancer.js').HttpStickySessions
   *   |import('./HAProxyTcpLoadBalancer.js').TcpStickySessions|null|undefined} null when off
   */
  get stickySessions() { return this._field('stickySessions'); }
  /**
   * @returns {import('./HAProxyHttpLoadBalancer.js').HttpHealthCheck
   *   |import('./HAProxyTcpLoadBalancer.js').TcpHealthCheck|null|undefined} null when off
   */
  get healthCheck() { return this._field('healthCheck'); }
  /** @returns {import('./HAProxyHttpLoadBalancer.js').HttpTimeouts|import('./HAProxyTcpLoadBalancer.js').TcpTimeouts|undefined} */
  get timeouts() { return this._field('timeouts'); }
  /** @returns {import('./HAProxyHttpLoadBalancer.js').HttpRetries|import('./HAProxyTcpLoadBalancer.js').TcpRetries|undefined} */
  get retries() { return this._field('retries'); }
  /** @returns {number|undefined} */
  get maxConnectionsPerServer() { return this._field('maxConnectionsPerServer'); }
  /** @returns {LbDrain|null|undefined} null when off */
  get drain() { return this._field('drain'); }

  // ── Provider-agnostic interface ─────────────────────────────────────

  /**
   * Returns the list of DNS names this LB entry routes traffic for.
   * Uses customDomains which is common to all variants.
   * Used by structural validation for cross-component domain uniqueness.
   *
   * @returns {string[]}
   */
  getRoutedDomains() {
    return this._field('customDomains') || [];
  }

  // ── Serialization ───────────────────────────────────────────────────
  //
  // Two emission formats, like the spec classes:
  //
  //   toCanonical() — full canonical entry, every field present.
  //                   Used when signing / hashing the parent spec.
  //
  //   serialize()   — sparse wire form, fields equal to their default
  //                   are omitted. Inverse of the variant's fillDefaults.
  //
  // The base default for toCanonical returns a shallow copy of the entry
  // since the entry IS the filled canonical form. serialize() is abstract
  // because the sparse projection depends on per-variant defaults.

  /**
   * Serialize to canonical form for signing/storage. Every field present.
   * Subclasses may override for field-ordering or filtering concerns.
   * @returns {LoadBalancingEntryData}
   */
  toCanonical() {
    return { ...this.#entry };
  }

  /**
   * The same canonical entry, its provider and mode included, which name the
   * variant. The entry is data, so its canonical forms are compared as data.
   *
   * @param {unknown} other
   * @returns {boolean}
   */
  equals(other) {
    if (!(other instanceof LoadBalancerProvider)) return false;
    return deepEqual(this.toCanonical(), other.toCanonical());
  }

  /**
   * Returns the sparse plain object — fields equal to their default are
   * omitted. Inverse of the variant's `fillDefaults`. Used for wire/storage.
   *
   * Each (provider, mode) variant implements its own projection using its
   * own DEFAULTS table.
   *
   * @returns {LoadBalancingEntryWire}
   * @throws {Error} always on the base: each variant overrides it
   */
  serialize() {
    throw new Error('Not implemented: serialize — each LB provider variant must override');
  }

  // ── Factory + variant registry ──────────────────────────────────────

  /**
   * Register a (provider, mode) variant class.
   * @param {string} provider
   * @param {string} mode
   * @param {typeof LoadBalancerProvider} VariantClass
   */
  static registerVariant(provider, mode, VariantClass) {
    variants.set(variantKey(provider, mode), VariantClass);
  }

  /**
   * Get the variant class for a (provider, mode) pair.
   * @param {string} provider
   * @param {string} mode
   * @returns {typeof LoadBalancerProvider | undefined}
   */
  static getVariantClass(provider, mode) {
    return variants.get(variantKey(provider, mode));
  }

  /**
   * Dispatch fillDefaults to the matching (provider, mode) variant.
   * Returns a new entry with all defaults filled. Called by
   * FluxAppSpecV9.fillDefaults before instances are constructed.
   *
   * If `mode` is missing and the provider has exactly one registered
   * variant, infer it automatically. This lets single-variant providers
   * (like `powerdns` with only the `dns` mode) omit `mode` in the
   * submission spec; the variant's own fillDefaults then materializes it.
   * Providers with multiple registered modes (like `haproxy`) must
   * supply `mode` explicitly.
   *
   * @param {LoadBalancingEntryWire|null|undefined} entry
   * @returns {LoadBalancingEntryWire|null|undefined} the filled entry; `entry`
   *   itself when it is empty or names no single registered variant
   */
  static fillDefaults(entry) {
    if (!entry || !entry.provider) return entry;

    /** @type {string|undefined} */
    let mode = entry.mode;
    if (!mode) {
      const candidates = [];
      for (const key of variants.keys()) {
        const [p, m] = key.split('/');
        if (p === entry.provider) candidates.push(m);
      }
      if (candidates.length !== 1) return entry;
      mode = candidates[0];
    }

    const VariantClass = variants.get(variantKey(entry.provider, mode));
    if (!VariantClass || typeof VariantClass.fillDefaults !== 'function') return entry;
    return VariantClass.fillDefaults(entry);
  }

  /**
   * Construct the appropriate variant from a loadBalancing entry.
   * @param {LoadBalancingEntryData} entry - its canonical form
   * @returns {LoadBalancerProvider}
   * @throws {Error} when the provider or mode is missing, or names no registered variant
   */
  static from(entry) {
    if (!entry || !entry.provider) {
      throw new Error('LoadBalancerProvider: missing provider field');
    }
    if (!entry.mode) {
      throw new Error('LoadBalancerProvider: missing mode field');
    }
    const VariantClass = variants.get(variantKey(entry.provider, entry.mode));
    if (!VariantClass) {
      throw new Error(
        `LoadBalancerProvider: unknown variant (provider="${entry.provider}", mode="${entry.mode}")`,
      );
    }
    return new VariantClass(entry);
  }
}
