import {
  Placement, isExpiredByHeight, remainingSecondsByHeight, remainingSecondsAtTime, subscriptionSeconds, brandClass, expiryByHeight, termEndTimeByHeight, DomainObject,
  requireChain, VIEW_MECHANISM,
} from '@runonflux/flux-spec';

export { VIEW_MECHANISM };

/** @import { Chain, TermExpiry } from '@runonflux/flux-spec' */
/** @import { CryptoProvider } from '@runonflux/flux-spec' */
/** @import { SealedMetadata } from './types.js' */
/** @import { CryptoProviderFactory } from './types.js' */
/** @import { ViewMechanism } from './types.js' */
/** @import { ChainClock, ExpiryClock, TermEndClock } from '@runonflux/flux-spec' */

/**
 * Abstract base for encrypted app specs.
 *
 * v8 and v9 encrypted specs have fundamentally different shapes — different
 * algorithms, cleartext metadata, encrypted payloads, and decrypt paths.
 * This base provides the common interface; version-specific subclasses
 * handle the differences.
 *
 * An encrypted spec is a sealed container. Cleartext metadata (name, owner,
 * instances, placement, etc.) is accessible without decryption — the spawner
 * and network-level operations use these. The encrypted payload contains
 * the sensitive fields (components/compose, contacts, etc.).
 *
 * No hash or height — those are event/state metadata that belong on
 * AppEvent and RegisteredSpec, not on the spec itself.
 *
 * Decrypt via an injected crypto provider:
 *   decrypt(provider) → OpenedSpec holding a real spec instance
 *
 * @template {SealedMetadata} [M=SealedMetadata] - the version's cleartext metadata
 */
export class SealedSpecBase extends DomainObject {
  /** Encrypted spec — always true. Cleartext specs use FluxAppSpecBase, whose
   * own getter answers false. */
  get isEncrypted() { return true; }

  /**
   * Contents are still ciphertext — unreadable until decrypt(). See
   * FluxAppSpecBase.sealed for the sealed-vs-isEncrypted vocabulary.
   *
   * A getter, not a field: `sealed` is what a guard asks before reading, so a
   * writable one would let a holder answer "go ahead" for a spec that is still
   * ciphertext. Declared here, so every subclass has it whether or not it
   * freezes itself.
   * @returns {true}
   */
  get sealed() { return true; }

  /** @type {Readonly<M>} */
  #metadata;

  /** @type {?Chain} */
  #chain;

  /** @type {typeof SealedSpecBase} the version class this spec was built as */
  #class;

  /**
   * @param {M} metadata - Cleartext fields (name, version, owner, etc.)
   * @param {?Chain} [chain] - the chain the spec
   *   was checked against; v8 supplies it, v9 needs none
   */
  constructor(metadata, chain = null) {
    super();
    this.#chain = chain === null ? null : requireChain(chain, this.constructor.name);
    if (new.target === SealedSpecBase) {
      throw new Error('SealedSpecBase is abstract — use SealedSpecV8 or SealedSpecV9');
    }
    this.#class = new.target;
    this.#metadata = Object.freeze({ ...metadata });
  }

  /**
   * The chain this spec was checked against: its heights are positions on it.
   * Null for a version whose rules read no height.
   *
   * @returns {?Chain}
   */
  get chain() { return this.#chain; }

  // ── Cleartext metadata (accessible without decryption) ──────────────

  /** @returns {M['name']} */
  get name() { return this.#metadata.name; }
  /** @returns {M['version']} */
  get version() { return this.#metadata.version; }

  /**
   * The version class of the spec it seals, for the statics it answers.
   * @returns {import('@runonflux/flux-spec').AppSpecClass}
   */
  // eslint-disable-next-line class-methods-use-this
  _versionClass() { throw new Error('Not implemented: _versionClass'); }
  /** @returns {M['owner']} */
  get owner() { return this.#metadata.owner; }
  /** @returns {M['description']} */
  get description() { return this.#metadata.description; }
  /** @returns {M['instances']} */
  get instances() { return this.#metadata.instances; }
  /**
   * The owner generation records the spec stands on, by role, or null: in the
   * clear on a sealed v9 spec so that every node, Arcane or not, reads which
   * record each role's committee is drawn from.
   * @returns {?import('@runonflux/flux-spec').V9Grants}
   */
  get grants() { return this.#metadata.grants ?? null; }

  /**
   * The term the v1-v8 rules below read: `expire` blocks, or none.
   * @returns {?number}
   */
  #heightTerm() { return this.#metadata.expire ?? null; }

  /**
   * The chain the v1-v8 rules below read heights against, which every v1-v8
   * spec is constructed with.
   * @returns {Chain}
   */
  #heightChain() { return requireChain(this.#chain, this.constructor.name); }

  /**
   * Sealed specs answer expiry from cleartext metadata alone — a node that
   * cannot decrypt an app is still responsible for expiring its registration.
   * Default is the v1-v8 block-based rule; SealedSpecV9 overrides it.
   *
   * @param {{registeredAt: ?number, height: number}} state
   * @param {ExpiryClock} clock
   * @returns {boolean}
   */
  isExpired(state, clock) {
    return isExpiredByHeight({
      height: state.height, expire: this.#heightTerm(), currentHeight: clock.currentHeight, chain: this.#heightChain(),
    });
  }

  /**
   * Where this app's paid term ends, as a value a store can hold and compare:
   * `{ height }` or `{ time }`, the end `isExpired` measures against.
   *
   * @param {{registeredAt: ?number, height: number}} state
   * @returns {TermExpiry}
   */
  expiresAt(state) {
    return expiryByHeight({ height: state.height, expire: this.#heightTerm(), chain: this.#heightChain() });
  }

  /**
   * When this app's paid term ends, in block time (seconds), from cleartext
   * metadata alone: the block time of its end height once mined, projected from
   * the tip before. v9 overrides it with its time-based term.
   *
   * @param {{registeredAt: ?number, height: number}} state
   * @param {TermEndClock} clock
   * @returns {number|Promise<number>}
   */
  termEndTime(state, clock) {
    return termEndTimeByHeight({ height: state.height, expire: this.#heightTerm(), chain: this.#heightChain() }, clock);
  }

  /**
   * The length of this app's paid term in seconds, from the height it was
   * mined at. Every version answers in seconds, so a caller never reads
   * `expire` or `ttl` itself. The default is v1-v8's: `expire` blocks, or the
   * default lifetime, across every block-rate change; v9 overrides it.
   *
   * @param {{registeredAt?: ?number, height: number}} state
   * @returns {number}
   */
  termSeconds(state) {
    return subscriptionSeconds({ height: state.height, expire: this.#heightTerm(), chain: this.#heightChain() });
  }

  /**
   * Seconds of this app's paid term left at a chain position; 0 once it has
   * expired. The default is v1-v8's block-based rule; v9 overrides it.
   *
   * @param {{registeredAt: ?number, height: number}} state
   * @param {ChainClock} clock
   * @returns {number}
   */
  remainingSeconds(state, clock) {
    return remainingSecondsByHeight({
      height: state.height, expire: this.#heightTerm(), currentHeight: clock.currentHeight, chain: this.#heightChain(),
    });
  }

  /**
   * Seconds of this app's paid term left at `time`, the term read as its start
   * (`state.registeredAt`) plus `termSeconds`: what an update priced at `time`
   * is credited. Every version answers alike, so a v1-v8 term replaced by a v9
   * update is credited by the same rule as a v9 term.
   *
   * @param {{registeredAt: number, height: number}} state
   * @param {number} time - seconds
   * @returns {number}
   */
  remainingSecondsAt(state, time) {
    return remainingSecondsAtTime({ registeredAt: state.registeredAt, termSeconds: this.termSeconds(state), time });
  }

  /**
   * All cleartext metadata as a frozen object
   * @returns {Readonly<M>}
   */
  get metadata() { return this.#metadata; }

  /**
   * How big this app is, without decrypting it.
   *
   * The same question every readable spec answers, asked of a sealed one. Only
   * formats that carry a cleartext summary can answer; v8 has none, so the
   * base returns null and a caller branches on "I cannot tell" rather than on
   * the spec version.
   *
   * @returns {import('@runonflux/flux-spec').ResourceTotals|null}
   */
  // eslint-disable-next-line class-methods-use-this
  resourceTotals() { return null; }

  /**
   * What this app uses beyond its resources, asked of a sealed spec. Only
   * formats that carry a cleartext feature summary can answer; v8 has none,
   * so the base returns null.
   *
   * @returns {import('@runonflux/flux-spec').FeatureSummary|null}
   */
  // eslint-disable-next-line class-methods-use-this
  featureSummary() { return null; }

  /**
   * The host ports the app binds, asked of a sealed spec: they are inside the
   * sealed payload, so it cannot tell.
   *
   * @returns {null}
   */
  // eslint-disable-next-line class-methods-use-this
  hostPorts() { return null; }

  /**
   * The content this spec shows in the clear: none, since a sealed spec shows
   * nothing but its metadata.
   *
   * @returns {import('@runonflux/flux-spec').ErrorEntry[]}
   */
  // eslint-disable-next-line class-methods-use-this
  clearContentErrors() { return []; }

  /**
   * The form the OWNER signs, or null when the owner never signs this container.
   *
   * Sealed v8 answers: the owner encrypted the payload, submitted it, and signed
   * those exact bytes, so the ciphertext IS the signable form and V8 overrides
   * this. Sealed v9 does not: the owner signed the cleartext content hash and the
   * NODE sealed the container afterwards, so the owner never held these bytes.
   *
   * The node does vouch for them — its attestation covers envelopeHash(), a
   * SHA-256 over the canonical wire form (signature/arcaneAttestation.js). That
   * is a different hash for a different signer, and it is kept out of this
   * method on purpose: if toCanonical() answered here, contentHash() would mean
   * two different things on two classes.
   *
   * Null rather than a missing method, for the same reason resourceTotals()
   * returns null above — a caller branches on "I cannot" instead of on the spec
   * version.
   *
   * @returns {?import('@runonflux/flux-spec').SpecBlob}
   */
  // eslint-disable-next-line class-methods-use-this
  toCanonical() { return null; }

  /**
   * The content hash, or null — always null here.
   *
   * Unlike toCanonical this is not version-split, and for a different reason.
   * `contentHash()` is defined once on FluxAppSpecBase as SHA-256 of the
   * canonical form, so every CLEARTEXT spec answers it, v1 through v9. No
   * encrypted container can: the hash is over the cleartext, which is exactly
   * what is sealed. So the split is cleartext-versus-sealed, and it is total.
   *
   * @returns {string|null}
   */
  // eslint-disable-next-line class-methods-use-this
  contentHash() { return null; }

  // ── Subclass-provided getters ──────────────────────────────────────

  /**
   * Placement — derived from version-specific metadata fields.
   * V8 builds from staticip/datacenter, V9 has it directly.
   * @returns {Placement}
   */
  get placement() {
    throw new Error('Not implemented: placement');
  }

  /**
   * The structured encrypted payload.
   * @returns {Readonly<import('@runonflux/flux-spec').EncryptedPayload>}
   */
  get encrypted() {
    throw new Error('Not implemented: encrypted');
  }

  /**
   * How a viewer obtains this container's cleartext from a node that holds
   * the key. A property of how each version was sealed, so each class states
   * its own; a consumer deciding this by version arithmetic was carrying
   * knowledge that belongs here.
   *
   * @returns {ViewMechanism}
   */
  get viewMechanism() {
    throw new Error('Not implemented: viewMechanism');
  }

  /**
   * The wire/storage form: the cleartext metadata and the sealed payload.
   * @returns {import('@runonflux/flux-spec').SpecBlob}
   */
  serialize() {
    throw new Error('Not implemented: serialize');
  }

  // ── Provider factory ────────────────────────────────────────────────

  /** @type {?CryptoProviderFactory} */
  static _providerFactory = null;

  /**
   * @param {CryptoProviderFactory} factory
   */
  static registerProvider(factory) {
    this._providerFactory = factory;
  }

  /**
   * @returns {Promise<CryptoProvider>}
   */
  async createProvider() {
    const factory = this.#class._providerFactory;
    if (!factory) {
      throw new Error(`No CryptoProvider registered for ${this.constructor.name}. Call ${this.constructor.name}.registerProvider() at startup.`);
    }
    return factory(this.name, this.owner);
  }

  /**
   * Static counterpart to createProvider — build a provider from the same
   * registered factory without an instance. Used by the encrypt (seal) direction,
   * so encrypt and decrypt draw their provider from the identical source.
   *
   * @param {string} name - app name
   * @param {string} owner - app owner
   * @returns {ReturnType<CryptoProviderFactory>}
   */
  static createProviderFor(name, owner) {
    const factory = this._providerFactory;
    if (!factory) {
      throw new Error(`No CryptoProvider registered for ${this.name}. Call ${this.name}.registerProvider() at startup.`);
    }
    return factory(name, owner);
  }

  // ── Abstract ────────────────────────────────────────────────────────

  /**
   * Decrypt the encrypted payload using the provided crypto provider.
   *
   * @param {CryptoProvider} cryptoProvider - Version-specific decrypt interface
   * @returns {Promise<import('@runonflux/flux-spec').OpenedSpec>}
   */
  async decrypt(cryptoProvider) {
    throw new Error('Not implemented: decrypt');
  }

  /**
   * Re-encrypt from a decrypted spec instance. Called by
   * OpenedSpec.seal() — the version-specific encryption
   * logic lives here, not in OpenedSpec.
   *
   * @param {import('@runonflux/flux-spec').FluxAppSpecBase} spec - The decrypted spec instance
   * @param {CryptoProvider} cryptoProvider - Version-specific encrypt interface
   * @returns {Promise<SealedSpecBase>}
   */
  async reencryptFrom(spec, cryptoProvider) {
    throw new Error('Not implemented: reencryptFrom');
  }
}

brandClass(SealedSpecBase, 'SealedSpecBase');

/**
 * What an OpenedSpec's `seal()` produced, as the sealed spec this package
 * defines: the spec package seals through the form registered here and can
 * name only its shape.
 *
 * @param {unknown} sealed
 * @param {string} where - the caller, for the refusal
 * @returns {SealedSpecBase}
 */
export function asSealedSpec(sealed, where) {
  if (!(sealed instanceof SealedSpecBase)) {
    throw new TypeError(`${where}: sealing produced no SealedSpec of @runonflux/flux-spec-backend`);
  }
  return sealed;
}
