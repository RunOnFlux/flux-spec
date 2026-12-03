import { deepFreeze } from '../deepFreeze.js';
import { DomainObject } from '../DomainObject.js';
import { deepEqual } from '../compare.js';
/**
 * Abstract base for telemetry providers.
 *
 * Each provider has its own concrete subclass — e.g.
 *   DatadogTelemetry → provider "datadog"
 *
 * The base class only knows about the discriminator (`provider`) and
 * exposes a provider-agnostic interface. Each subclass implements its
 * own provider-specific field set.
 *
 * Schema and class are kept in 1:1 correspondence — each oneOf branch
 * in the schema's `telemetryEntry` has a matching subclass.
 *
 * Construction: subclasses store the entry directly (no nested config).
 * The entry IS the config — the discriminator (`provider`) lives
 * alongside the provider-specific fields.
 *
 * Unlike LoadBalancerProvider (which is per-component, per-port),
 * telemetry is a single spec-level field. Only one instance (or null)
 * exists per spec.
 */

/**
 * A telemetry entry as the spec carries it: the `provider` discriminator beside
 * the fields of that provider's variant.
 * @typedef {{provider: string, [field: string]: unknown}} TelemetryEntry
 */

/** @type {Map<string, typeof TelemetryProvider>} */
const variants = new Map();

export class TelemetryProvider extends DomainObject {
  /** @type {Readonly<TelemetryEntry>} */
  #entry;

  /**
   * @param {TelemetryEntry} entry - The full telemetry entry (includes provider and provider-specific fields)
   */
  constructor(entry) {
    super();
    if (new.target === TelemetryProvider) {
      throw new Error('TelemetryProvider is abstract — use a provider subclass');
    }
    // The entry is the provider's whole signed configuration; freezing only
    // `this` would leave every nested value inside it writable.
    this.#entry = deepFreeze(entry);
    Object.freeze(this);
  }

  // ── Discriminator (the only field the base knows about) ────────────

  /** @returns {string} Provider name (e.g. "datadog") */
  get provider() { return this.#entry.provider; }

  // ── Variant traits ──────────────────────────────────────────────────

  /**
   * Whether this variant carries a secret that must never ride a cleartext
   * broadcast. Drives the per-variant encryption-forcing rule in
   * FluxAppSpecV9 (ENCRYPTION_FORCING_FIELDS). Defaults to true so a new
   * variant is force-encrypted unless it consciously opts out.
   * @returns {boolean}
   */
  get carriesCredentials() { return true; }

  // ── Internal field access for subclasses ────────────────────────────

  /**
   * Read a field from the underlying entry. Subclasses use this in
   * their own getters. Not part of the public interface.
   * @template [T=unknown]
   * @param {string} name
   * @returns {T} the field's value; the calling getter names its type
   */
  _field(name) { return /** @type {T} */ (/** @type {Record<string, unknown>} */ (this.#entry)[name]); }

  // ── Serialization ───────────────────────────────────────────────────
  //
  // Two emission formats, like the spec classes:
  //
  //   toCanonical() — full canonical entry, every field present.
  //                   Used when signing / hashing the parent spec.
  //
  //   serialize()   — sparse wire form, fields equal to their default
  //                   are omitted. Inverse of the variant's fillDefaults.

  /**
   * Serialize to canonical form for signing/storage. Every field present.
   * Subclasses may override for field-ordering or filtering concerns.
   * @returns {TelemetryEntry}
   */
  toCanonical() {
    return { ...this.#entry };
  }
  /**
   * The same canonical entry, its provider included, which names the variant.
   * The entry is data, so its canonical forms are compared as data.
   *
   * @param {unknown} other
   * @returns {boolean}
   */
  equals(other) {
    if (!(other instanceof TelemetryProvider)) return false;
    return deepEqual(this.toCanonical(), other.toCanonical());
  }


  /**
   * Returns the sparse plain object — fields equal to their default are
   * omitted. Inverse of the variant's `fillDefaults`. Each provider
   * variant implements its own projection.
   *
   * @returns {TelemetryEntry}
   */
  serialize() {
    throw new Error('Not implemented: serialize — each telemetry provider variant must override');
  }

  // ── Factory + variant registry ──────────────────────────────────────

  /**
   * Register a provider variant class.
   * @param {string} provider
   * @param {typeof TelemetryProvider} VariantClass
   */
  static registerVariant(provider, VariantClass) {
    variants.set(provider, VariantClass);
  }

  /**
   * Get the variant class for a provider name.
   * @param {string} provider
   * @returns {typeof TelemetryProvider | undefined}
   */
  static getVariantClass(provider) {
    return variants.get(provider);
  }

  /**
   * Dispatch fillDefaults to the matching variant. Returns a new entry
   * with all defaults filled. Called by FluxAppSpecV9.fillDefaults
   * before instances are constructed.
   *
   * Accepts null/undefined (pass-through — the top-level toggle).
   *
   * @param {TelemetryEntry|null|undefined} entry
   * @returns {TelemetryEntry|null}
   */
  static fillDefaults(entry) {
    if (entry === null || entry === undefined) return null;
    if (!entry.provider) return entry; // schema validation will reject
    const VariantClass = variants.get(entry.provider);
    if (!VariantClass || typeof VariantClass.fillDefaults !== 'function') return entry;
    return VariantClass.fillDefaults(entry);
  }

  /**
   * Construct the appropriate variant from a telemetry entry. Returns
   * null when the spec has no telemetry (the top-level toggle).
   *
   * @param {TelemetryEntry|null|undefined} entry
   * @returns {TelemetryProvider|null}
   */
  static from(entry) {
    if (entry === null || entry === undefined) return null;
    if (!entry.provider) {
      throw new Error('TelemetryProvider: missing provider field');
    }
    const VariantClass = variants.get(entry.provider);
    if (!VariantClass) {
      throw new Error(
        `TelemetryProvider: unknown variant (provider="${entry.provider}")`,
      );
    }
    return new VariantClass(entry);
  }
}
