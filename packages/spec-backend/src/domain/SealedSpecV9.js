import {
  canonicalJson,
  assertWireBounds,
  SpecConstraintsV9,
  Placement,
  storedResourceTotals,
  resourceTotalsFromStored,
  resourceTotalsMismatch,
  STORED_RESOURCE_KEYS,
  featureSummaryMismatch,
  featureSummaryShapeError,
  PricingModel,
  isExpiredByTtl,
  expiryByTtl,
  remainingSecondsByTtl,
  termEndTimeByTtl,
  ValidationError,
  validateSchema,
  requireChain,
} from '@runonflux/flux-spec';
import { v9FieldsSchema } from '@runonflux/flux-spec/internal';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { SealedSpecBase, VIEW_MECHANISM } from './SealedSpecBase.js';
import { CryptoProvider, FluxAppSpecV9, OpenedSpec } from '@runonflux/flux-spec';

/** @import { SpecBlob, TermExpiry } from '@runonflux/flux-spec' */
/** @import { StoredResourceTotals } from '@runonflux/flux-spec' */
/** @import { FeatureSummary } from '@runonflux/flux-spec' */
/** @import { SealedV9Metadata } from './types.js' */
/** @import { SealedV9Payload } from './types.js' */
/** @import { FrozenFeatureSummary } from './types.js' */
/** @import { Chain, ChainClock, ExpiryClock } from '@runonflux/flux-spec' */

/**
 * The closed cleartext-metadata set — the AAD surface. fromSpec seals exactly
 * these fields and deserialize accepts exactly these; anything else on a doc
 * is a caller bug and must fail loudly here, not as an opaque GCM failure.
 */
export const METADATA_KEYS = Object.freeze(/** @type {const} */ ([
  'version', 'name', 'description', 'owner', 'instances', 'ttl', 'placement',
  // Which owner generation records the spec stands on, by role. In the clear
  // because committees are drawn from every node and only an Arcane node opens
  // the payload; it holds hashes of records gossiped in the clear, so it
  // discloses nothing.
  'grants',
]));

/**
 * The sealed set — everything the ciphertext carries.
 *
 * Together with METADATA_KEYS this must cover every top-level v9 field. A field
 * in neither set is dropped at encryption and returns null on decrypt, which
 * moves the content hash and makes the app fail verification on every node.
 * One list rather than a field list repeated at each of the three call sites,
 * so a v9 field can only be added here once.
 */
export const PAYLOAD_KEYS = Object.freeze(/** @type {const} */ ([
  'components', 'contacts', 'marketplace', 'referral', 'telemetry', 'network',
  // Which content manifest the spec stands on: the content feature's app-level
  // part, sealed with the slots it covers.
  'content',
  // The name→node map is sealed so replica names never appear in the clear;
  // the cleartext placement identity-set and instances are its derived, signed
  // projections.
  'assignment',
  // Sealed for the same reason: activation only has meaning against the
  // dependency edges, which are themselves sealed, and it states that this app
  // is a dependency of another app the same owner runs — the linkage the
  // sealed set exists to hide. Every reader is a node holding the plaintext or
  // able to fetch it; nothing schedules against it undecrypted.
  'activation',
  // The dependency graph itself. An edge names another of the owner's apps and
  // how tightly this one is coupled to it — exactly the topology the sealed
  // set exists to hide. A sealed spec therefore reports no dependencies until
  // the node that committed to installing it decrypts it.
  'dependencies',
]));

/**
 * The cleartext metadata, each field held to the v9 submission schema's rule for
 * it; a sealed record always states its instance count.
 */
const METADATA_SCHEMA = v9FieldsSchema(METADATA_KEYS, ['version', 'name', 'description', 'owner', 'instances', 'ttl']);

/**
 * Check a wire document's cleartext metadata before anything reads it: every node
 * schedules, prices and expires the app on it without decrypting.
 *
 * @param {object} value - the document's metadata fields, and only those
 * @returns {asserts value is SealedV9Metadata}
 * @throws {ValidationError} when a field is missing or outside its rule
 */
function assertWireMetadata(value) {
  const errors = validateSchema(value, METADATA_SCHEMA);
  if (errors.length > 0) throw new ValidationError(errors);
}

/**
 * Copy `keys` from `source`, skipping absent ones. The wire form is sparse, so
 * a field at its default is simply not there and must stay not there.
 *
 * @param {object} source
 * @param {readonly string[]} keys
 * @returns {Record<string, unknown>}
 */
function pick(source, keys) {
  return Object.fromEntries(keys.filter((key) => Object.hasOwn(source, key)).map((key) => [key, Reflect.get(source, key)]));
}


/**
 * The one cipher a v9 container may name, and the exact set of fields its sealed
 * half carries.
 *
 * `algorithm` selects the payload format. It travels in the open beside the
 * ciphertext, so a container may name only the one value below. A sealing provider
 * returns exactly the four keys below.
 */
const ENCRYPTION_ALGORITHM = 'AES-256-GCM';

const ENCRYPTED_KEYS = Object.freeze(/** @type {const} */ (['algorithm', 'ciphertext', 'nonce', 'tag']));

/**
 * Check the sealed half of a wire document before anything holds it.
 *
 * Strict on both sides, exactly like the metadata and resource key sets: a field that
 * is neither known nor refused is a field two readers will disagree about.
 *
 * @param {unknown} value
 * @returns {asserts value is SealedV9Payload}
 * @throws {Error} when the shape or the algorithm is not one this version accepts
 */
function assertWireEncrypted(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('SealedSpecV9.deserialize: encrypted must be an object');
  }
  const unknown = Object.keys(value).filter((key) => !ENCRYPTED_KEYS.some((known) => known === key));
  if (unknown.length > 0) {
    throw new Error(`SealedSpecV9.deserialize: unexpected fields on encrypted: ${unknown.join(', ')}`);
  }
  for (const key of ENCRYPTED_KEYS) {
    const field = Reflect.get(value, key);
    if (typeof field !== 'string' || field.length === 0) {
      throw new Error(
        `SealedSpecV9.deserialize: encrypted.${key} must be a non-empty string, got ${JSON.stringify(field)}`,
      );
    }
  }
  const algorithm = Reflect.get(value, 'algorithm');
  if (algorithm !== ENCRYPTION_ALGORITHM) {
    throw new Error(
      `SealedSpecV9.deserialize: encrypted.algorithm must be ${ENCRYPTION_ALGORITHM}, got ${JSON.stringify(algorithm)}`,
    );
  }
}

/**
 * A provider's seal, or a refusal if it used a cipher this version does not name.
 *
 * The AAD is computed with ENCRYPTION_ALGORITHM before the provider is asked, so a
 * provider that sealed with something else would produce a container whose tag covers
 * a label the document does not carry — an unseal failure much later, naming nothing.
 *
 * @param {import('@runonflux/flux-spec').EncryptedPayload} encrypted - what the provider returned
 * @returns {SealedV9Payload} its fields, the algorithm the one that was bound
 * @throws {Error} when the provider's algorithm is not the one that was bound, or it
 *   returned no nonce or no tag
 */
function assertSealedWithExpectedAlgorithm(encrypted) {
  const algorithm = encrypted?.algorithm;
  if (!encrypted || algorithm !== ENCRYPTION_ALGORITHM) {
    throw new Error(
      `SealedSpecV9: crypto provider sealed with ${JSON.stringify(algorithm)}, expected ${ENCRYPTION_ALGORITHM}`,
    );
  }
  const { ciphertext, nonce, tag } = encrypted;
  if (typeof nonce !== 'string' || typeof tag !== 'string') {
    throw new Error(`SealedSpecV9: crypto provider sealed with ${ENCRYPTION_ALGORITHM} but returned no nonce or no tag`);
  }
  return { algorithm, ciphertext, nonce, tag };
}

/**
 * The Additional Authenticated Data bound to the ciphertext.
 *
 * Covers every cleartext part of the container: the metadata, the resources
 * summary, and the algorithm label. `resources` is the one field a node is meant
 * to read *without* decrypting — judging whether it can host the app from the
 * sealed form is its entire purpose — which makes it exactly the field a relayer
 * must not be able to rewrite. It sits outside the owner's signature too, because
 * the content hash covers the decrypted canonical spec; unbound here, an
 * understated summary wins scheduling slots the app cannot honour and no node can
 * tell.
 *
 * The algorithm is bound for the same reason and buys nothing yet: with one
 * supported cipher, a rewritten label is refused by `assertWireEncrypted` before
 * this is consulted. It is here because what the tag covers cannot be changed once
 * anything has been sealed, and the day a second cipher is legitimate both labels
 * are valid and only the binding tells them apart.
 *
 * One definition, used by encrypt, decrypt and re-encrypt. An AAD computed two
 * ways is an AAD that eventually disagrees with itself, and the failure mode is
 * an AEAD error that names nothing.
 *
 * @param {SealedV9Metadata} metadata - the cleartext metadata set
 * @param {?StoredResourceTotals} resources - the cleartext resource summary, or null
 * @param {?FrozenFeatureSummary} features - the cleartext feature summary, or null
 * @param {string} algorithm - the cipher label the container carries
 * @returns {Buffer}
 */
function computeAad(metadata, resources, features, algorithm) {
  return Buffer.from(
    canonicalJson({
      algorithm, metadata, resources: resources ?? null, features: features ?? null,
    }),
    'utf8',
  );
}

/**
 * The name the sealed payload carries its own copy of the AAD digest under.
 *
 * `$` cannot begin a v9 field: PAYLOAD_KEYS is a closed list and the open path
 * takes only those keys, so this can neither collide with a spec field nor reach
 * one. It exists inside the ciphertext rather than beside it because a value
 * outside the seal is a value a relayer can edit.
 */
export const AAD_DIGEST_KEY = '$aad';

/**
 * The digest sealed under AAD_DIGEST_KEY.
 * @param {Buffer} aad
 * @returns {string}
 */
const aadDigest = (aad) => bytesToHex(sha256(aad));

/**
 * The bytes a container seals: the payload fields, plus this container's own
 * binding to its cleartext half.
 *
 * One definition, used by both seal sites, for the reason `computeAad` is one:
 * a payload built two ways is a payload that eventually disagrees with itself,
 * and here the disagreement would be a container that refuses to open.
 *
 * @param {object} doc - the sparse serialized spec
 * @param {Buffer} aad - the AAD this container is sealed under
 * @returns {Buffer<ArrayBuffer>}
 */
function sealedPlaintext(doc, aad) {
  return Buffer.from(JSON.stringify({
    ...pick(doc, PAYLOAD_KEYS),
    [AAD_DIGEST_KEY]: aadDigest(aad),
  }), 'utf8');
}

/**
 * Refuse a container whose sealed digest does not describe its cleartext half.
 *
 * GCM already authenticates the AAD — when the provider binds it. That is the
 * whole of the guarantee and it is not ours to give: `CryptoProvider.encrypt`
 * takes `aad` as an argument, and an implementation that drops it produces a
 * container that opens perfectly on any node running the same implementation.
 *
 * So the binding is also sealed, where nothing outside the ciphertext can reach
 * it and no provider has to be trusted to have honoured anything. A rewritten
 * name, owner, ttl, placement or resource summary fails here even if every layer
 * of the crypto plumbing ignored the AAD entirely.
 *
 * It says which half is wrong, too. An AAD mismatch inside GCM is an unseal
 * failure that names nothing — the same opaque error as a wrong key, a truncated
 * ciphertext or a corrupted tag.
 *
 * @param {?Record<string, unknown>} decryptedFields - the opened payload
 * @param {Buffer} aad - the AAD this container's cleartext half produces now
 * @returns {asserts decryptedFields is Record<string, unknown>}
 * @throws {Error} when the seal describes different cleartext
 */
function assertSealedAadMatches(decryptedFields, aad) {
  const sealed = decryptedFields?.[AAD_DIGEST_KEY];
  if (typeof sealed !== 'string' || sealed.length === 0) {
    throw new Error(
      `SealedSpecV9.decrypt: the sealed payload carries no ${AAD_DIGEST_KEY} — `
      + 'it was sealed by something that does not bind its cleartext half',
    );
  }
  if (sealed !== aadDigest(aad)) {
    throw new Error(
      'SealedSpecV9.decrypt: the cleartext metadata or a cleartext summary is not '
      + 'the one this payload was sealed against',
    );
  }
}

/**
 * Check a wire-form resource summary before anything reads it.
 *
 * This is the one field a node acts on *without* decrypting, so it is also the
 * one field no reader can cross-check. The AAD proves the owner wrote it; it
 * says nothing about whether it is a number. Unchecked, `cpu: "999"` reaches a
 * scheduling comparison as a string and `hostDiskGb` becomes concatenation.
 *
 * Strict on both sides — exactly STORED_RESOURCE_KEYS, no more and no fewer —
 * for the same reason the metadata key set is strict: a field that is neither
 * rejected nor understood is one that fails later, somewhere less obvious.
 *
 * @param {object} value - the raw `resources` member of a wire doc, not null
 * @returns {asserts value is StoredResourceTotals}
 * @throws {Error} if it is not a well-formed summary
 */
function assertWireResources(value) {
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('SealedSpecV9.deserialize: resources must be an object');
  }
  const unknown = Object.keys(value).filter((key) => !STORED_RESOURCE_KEYS.some((known) => known === key));
  if (unknown.length > 0) {
    throw new Error(`SealedSpecV9.deserialize: unexpected fields on resources: ${unknown.join(', ')}`);
  }

  for (const key of STORED_RESOURCE_KEYS) {
    const total = Reflect.get(value, key);
    // Number.isFinite rejects strings, null, NaN and both infinities in one
    // question — every one of which survives a bare `typeof === 'number'` or a
    // `> 0` comparison and reaches the scheduler as a usable-looking total.
    if (typeof total !== 'number' || !Number.isFinite(total) || total < 0) {
      throw new Error(
        `SealedSpecV9.deserialize: resources.${key} must be a non-negative finite number, got ${JSON.stringify(total)}`,
      );
    }
  }
}

/**
 * Refuse a `features` member that is not a well-formed feature summary.
 *
 * Every node prices and gates a sealed app on this without decrypting it, so
 * it is checked at the boundary as strictly as the resource summary: exactly
 * the summary's keys, whole non-negative counts, and the flags in their one
 * canonical order, so one app has one encoding.
 *
 * @param {unknown} features - the raw `features` member of a wire doc
 * @returns {asserts features is FeatureSummary}
 * @throws {Error} if it is not a well-formed summary
 */
function assertWireFeatures(features) {
  const problem = featureSummaryShapeError(features);
  if (problem !== null) {
    throw new Error(`SealedSpecV9.deserialize: features ${problem}`);
  }
}

/**
 * SealedSpecV9 — sealed container for v9 encrypted apps.
 *
 * v9 encrypted shape:
 *   - Cleartext: name, version, description, owner, instances, ttl,
 *     placement (identity set + mode, names stripped), resources
 *   - Encrypted payload: { algorithm: "AES-256-GCM", ciphertext, nonce, tag }
 *     containing components, contacts, marketplace, referral, telemetry, network,
 *     assignment (the name→node map — sealed so replica names never appear
 *     in the clear; placement/instances are its derived, signed projections),
 *     activation (the dependency-lifecycle dials), and dependencies (the
 *     edge map — the owner's app topology stays sealed)
 *
 * Between them the two sets cover every top-level v9 field. A field in neither
 * is dropped at encryption and comes back null, which moves the content hash
 * and makes the app fail verification on every node — so adding a v9 field
 * means adding it here too.
 *   - AAD: the canonicalized metadata, resources, features and algorithm (GCM
 *     binds them to the ciphertext, so none can be rewritten in transit)
 *
 * The resources field carries aggregate totals in cleartext, computed from the
 * spec before encryption, so any node can judge whether it can host the app
 * without decrypting. That is precisely why it rides the AAD: a reader that
 * cannot decrypt also cannot cross-check it. It is stored in the shared
 * ResourceTotals field names (see resourceTotals.js) rather than a shape of its
 * own, so the sealed and readable vantages answer in one shape.
 *
 * The features field is the same kind of summary for what the app uses beyond
 * its resources — port counts, domains, certificates and the features charged
 * by presence (see featureSummary.js). With the two summaries, instances and
 * placement, every node prices the app, gates its features and grades its
 * updates without decrypting it, and all of them reach the same answer.
 */
/** @extends {SealedSpecBase<SealedV9Metadata>} */
export class SealedSpecV9 extends SealedSpecBase {
  /** @override */
  // eslint-disable-next-line class-methods-use-this
  _versionClass() { return FluxAppSpecV9; }

  /** @type {Readonly<SealedV9Payload>} */
  #encrypted;
  /** @type {?Readonly<StoredResourceTotals>} */
  #resources;
  /** @type {?FrozenFeatureSummary} */
  #features;

  /**
   * Whether a wire-form doc is an encrypted v9 spec. Used by `deserializeSpec()`
   * to dispatch.
   *
   * This answers identity, not validity, and the difference decides what it may
   * ask. Answering "no" refuses nothing — it routes the document to the next
   * candidate, and after the encrypted classes that is the cleartext registry. So
   * every condition beyond identity would turn a precise refusal into a misleading
   * cleartext one. The envelope's contents are `deserialize`'s question, and it
   * names the field.
   *
   * Identity is the version and the presence of `encrypted`. Nothing else can carry
   * that key — the cleartext class refuses it as an unknown property — exactly as
   * `enterprise` identifies a v8.
   *
   * Exactly 9, the way v8 asks for exactly 8. A version this class has never heard
   * of is not a v9 with extra fields, it is a document whose rules are written
   * somewhere else; read as a v9 it would silently accept what v10 redefined and
   * drop what v10 added. Falling through is what the caller wants, because the
   * registry names the version nothing handles. `===` settles the type too: `'9' >= 9`
   * is true, since the comparison converts the string, and `'9' === 9` is not.
   *
   * @param {SpecBlob} doc
   * @returns {boolean}
   */
  static matchesWire(doc) {
    return !!doc
      && typeof doc === 'object'
      && doc.version === 9
      && 'encrypted' in doc;
  }

  /**
   * @param {Object} opts
   * @param {SealedV9Metadata} opts.metadata - Cleartext fields (v9 shape with placement object)
   * @param {SealedV9Payload} opts.encrypted - { algorithm: "AES-256-GCM", ciphertext, nonce, tag }
   * @param {?StoredResourceTotals} [opts.resources] - Cleartext resource summary
   * @param {?FeatureSummary} [opts.features] - Cleartext feature summary
   * @param {Chain} opts.chain - the network the spec is on
   */
  constructor({
    metadata, encrypted, resources, features, chain,
  }) {
    super(metadata, chain);
    this.#encrypted = Object.freeze({ ...encrypted });
    this.#resources = resources ? Object.freeze({ ...resources }) : null;
    this.#features = features
      ? Object.freeze({ ...features, flags: Object.freeze([...features.flags]) })
      : null;
    Object.freeze(this);
  }

  /**
   * Seconds the app is paid to live for, from `registeredAt`. Cleartext because
   * expiry has to be readable WITHOUT the key: a node that cannot decrypt an app
   * still has to expire its registration, and `ttl === 0` is how v9 states a
   * cancellation. Missing this delegate, `isExpired` reads undefined, no
   * cancellation is ever seen, and the app runs on after it was cancelled.
   * @returns {number}
   */
  get ttl() { return this.metadata.ttl; }

  /** @override */
  get encrypted() { return this.#encrypted; }

  /** The node sealed this and the storage key never leaves it; a viewer presents
   * @override
   * a transport public key and receives the cleartext re-sealed toward it. */
  get viewMechanism() { return VIEW_MECHANISM.HPKE_VIEW; }

  /**
   * v9 expiry is time-based, and `ttl` is cleartext metadata precisely so this
   * question can be answered without the key. Overrides the base's block rule.
   *
   * @param {{registeredAt: ?number, height: number}} state
   * @param {ExpiryClock} clock
   * @returns {boolean}
   * @override
   */
  isExpired(state, clock) {
    return isExpiredByTtl({
      registeredAt: state.registeredAt, ttl: this.ttl, tipBlockTime: clock.tipBlockTime,
    });
  }

  /**
   * Where this app's paid term ends, as a value a store can hold and compare:
   * `{ height }` or `{ time }`, the end `isExpired` measures against.
   *
   * @param {{registeredAt: ?number, height: number}} state
   * @returns {TermExpiry}
   * @override
   */
  expiresAt(state) {
    return expiryByTtl({ registeredAt: state.registeredAt, ttl: this.ttl });
  }

  /**
   * When this app's paid term ends, in block time (seconds): `ttl` seconds after
   * the time it was registered or renewed at. Overrides the base's height-based end.
   *
   * @param {{registeredAt: ?number, height: number}} state
   * @returns {number}
   * @override
   */
  termEndTime(state) {
    return termEndTimeByTtl({ registeredAt: state?.registeredAt, ttl: this.ttl });
  }

  /**
   * v9's term is `ttl` seconds. Overrides the base's block-based term.
   *
   * @param {{registeredAt?: ?number, height: number}} state
   * @returns {number}
   * @override
   */
  termSeconds(state) {
    return this.ttl;
  }

  /**
   * v9's remaining term is measured from `registeredAt` against the block time.
   * Overrides the base's block-based rule.
   *
   * @param {{registeredAt: ?number, height: number}} state
   * @param {ChainClock} clock
   * @returns {number}
   * @override
   */
  remainingSeconds(state, clock) {
    return remainingSecondsByTtl({
      registeredAt: state.registeredAt, ttl: this.ttl, tipBlockTime: clock.tipBlockTime,
    });
  }

  /** @returns {?Readonly<StoredResourceTotals>} the cleartext resource summary */
  get resources() { return this.#resources; }

  /**
   * How big this app is, read from the cleartext summary rather than computed.
   *
   * The sealed half of the pair `FluxAppSpecBase.resourceTotals()` answers by
   * summing components — same shape, same units, so a caller holding either
   * vantage asks one question. Null only if the container carries no summary.
   *
   * @returns {import('@runonflux/flux-spec').ResourceTotals|null}
   * @override
   */
  resourceTotals() {
    return resourceTotalsFromStored(this.#resources);
  }

  /** @returns {?FrozenFeatureSummary} the cleartext feature summary */
  get features() { return this.#features; }

  /** Priced under the model its cleartext form states: one unified figure. */
  // eslint-disable-next-line class-methods-use-this
  get pricingModel() { return PricingModel.UNIFIED; }

  /**
   * What this app uses beyond its resources, read from the cleartext summary.
   *
   * The sealed half of the pair `FluxAppSpecV9.featureSummary()` answers from
   * its components — same shape, so the pricer asks one question of either.
   * Null only if the container carries no summary.
   *
   * @returns {import('@runonflux/flux-spec').FeatureSummary|null}
   * @override
   */
  featureSummary() {
    return this.#features ? { ...this.#features, flags: [...this.#features.flags] } : null;
  }

  /**
   * v9 metadata has placement directly — build a Placement instance
   * @override
   */
  get placement() {
    return Placement.from(this.metadata.placement);
  }

  /**
   * The canonical AAD bytes for this container — see computeAad.
   * @returns {Buffer}
   */
  #computeAAD() {
    return computeAad(this.metadata, this.#resources, this.#features, this.#encrypted.algorithm);
  }

  /**
   * Create a SealedSpecV9 from a cleartext FluxAppSpecV9 instance.
   * This is the initial encryption path — called when a node first seals a v9
   * spec for storage and broadcast.
   *
   * @param {import('@runonflux/flux-spec').FluxAppSpecV9} spec - The cleartext spec
   * @param {CryptoProvider} cryptoProvider
   * @returns {Promise<SealedSpecV9>}
   */
  static async fromSpec(spec, cryptoProvider) {
    if (!(cryptoProvider instanceof CryptoProvider)) {
      throw new Error('fromSpec requires a CryptoProvider instance');
    }

    const doc = spec.serialize();

    // Metadata: the closed cleartext set (everything else is encrypted)
    /** @type {SealedV9Metadata} */
    const metadata = {
      version: doc.version,
      name: doc.name,
      description: doc.description,
      owner: doc.owner,
      instances: spec.instances,
      ttl: doc.ttl,
      ...(doc.placement === undefined ? {} : { placement: doc.placement }),
      ...(doc.grants === undefined ? {} : { grants: doc.grants }),
    };

    // Resources: aggregate totals for spawner scheduling without decryption
    const resources = storedResourceTotals(spec.components);
    // Features: what the app uses beyond its resources, for pricing and
    // feature gating without decryption
    const features = spec.featureSummary();

    // Encrypt the sensitive fields with AAD. doc is sparse — unset fields are
    // absent and decrypt restores them via withDefaults.
    const aad = computeAad(metadata, resources, features, ENCRYPTION_ALGORITHM);
    const plaintext = sealedPlaintext(doc, aad);
    const encrypted = assertSealedWithExpectedAlgorithm(
      await cryptoProvider.encrypt(plaintext, aad),
    );

    return new SealedSpecV9({
      metadata, encrypted, resources, features, chain: spec.chain,
    });
  }

  /**
   * Decrypt to an OpenedSpec holding a real FluxAppSpecV9 instance.
   *
   * AAD is recomputed from the stored metadata via canonicalize() — if any
   * cleartext field was tampered, GCM tag verification fails and decryption throws.
   *
   * @param {CryptoProvider} cryptoProvider
   * @returns {Promise<OpenedSpec>}
   * @override
   */
  async decrypt(cryptoProvider) {
    if (!(cryptoProvider instanceof CryptoProvider)) {
      throw new Error('decrypt requires a CryptoProvider instance');
    }
    const aad = this.#computeAAD();

    const plaintext = await cryptoProvider.decrypt(this.#encrypted, aad);
    /** @type {?Record<string, unknown>} */
    const decryptedFields = JSON.parse(new TextDecoder().decode(plaintext));
    assertSealedAadMatches(decryptedFields, aad);

    // Merge metadata + decrypted fields to rebuild a full v9 spec blob
    const fullBlob = { ...this.metadata, ...pick(decryptedFields, PAYLOAD_KEYS) };

    // Build a real FluxAppSpecV9 instance. `deserialize` reads under INSPECTION,
    // which is what this is: the contents of a document that already exists,
    // being opened rather than submitted. No encryption claim is made or needed.
    const spec = FluxAppSpecV9.deserialize(fullBlob, { chain: this.chain });

    // Here this node is the only party that can compare the cleartext summary
    // against what it summarises. Every other node schedules on the summary
    // alone, so an owner who understates it wins slots on hardware that cannot
    // hold the app — authenticated by the AAD, but true only if someone checks.
    //
    // The mismatches arrive as validation entries, so they are thrown as one —
    // a caller that already unions `instanceof ValidationError` sees this
    // failure alongside every other rejected spec, and reads the two numbers
    // out of `meta` rather than back out of the composed English.
    // The feature summary is audited the same way: every node prices and gates
    // the app on it, and only this one can compare it with what it describes.
    const mismatches = [
      ...resourceTotalsMismatch(this.#resources, spec.components),
      ...featureSummaryMismatch(this.#features, spec),
    ];
    if (mismatches.length > 0) {
      throw new ValidationError(mismatches);
    }

    return new OpenedSpec({
      spec,
      sealedSpec: this,
    });
  }

  // ── Serialization ────────────────────────────────────────────────────

  /**
   * Produce a plain object for storage. v9 encrypted shape:
   * metadata fields at top level + encrypted object + resources.
   * @returns {SpecBlob}
   * @override
   */
  serialize() {
    /** @type {SpecBlob & {resources?: StoredResourceTotals, features?: ?FeatureSummary}} */
    const doc = {
      ...this.metadata,
      encrypted: { ...this.#encrypted },
    };
    if (this.#resources) {
      doc.resources = { ...this.#resources };
    }
    if (this.#features) {
      doc.features = this.featureSummary();
    }
    return doc;
  }

  /**
   * Construct from a plain object that has the v9 encrypted shape.
   *
   * @param {SpecBlob} doc - Plain object (e.g. from storage)
   * @param {{chain?: Chain|null|undefined}} [context] - the chain, which this door requires
   * @returns {SealedSpecV9}
   */
  static deserialize(doc, context = {}) {
    const chain = requireChain(context.chain, 'SealedSpecV9.deserialize');
    // The metadata becomes the GCM AAD, which means canonicalizing it — a
    // recursive walk. An over-deep doc would overflow the stack there, well
    // after the key-set check below has declared the shape acceptable. That
    // key-set check is top level; the reserved-key scan is what reaches a name
    // nested inside `encrypted` or `resources`.
    assertWireBounds(doc, SpecConstraintsV9.maxEncryptedSpecBytes, 'encrypted spec');

    const {
      encrypted, resources, features, ...rest
    } = doc;
    // A field this class does not own would leak into the AAD and surface as an
    // undiagnosable GCM failure at unseal time — reject it at the boundary. A
    // stored record reaches here through RegisteredSpec.deserialize, which has
    // already taken its own fields off.
    const unknown = Object.keys(rest).filter((key) => !METADATA_KEYS.some((known) => known === key));
    if (unknown.length > 0) {
      throw new Error(`SealedSpecV9.deserialize: unexpected fields on doc: ${unknown.join(', ')}`);
    }
    assertWireEncrypted(encrypted);
    if (resources !== undefined && resources !== null) assertWireResources(resources);
    if (features !== undefined && features !== null) assertWireFeatures(features);

    assertWireMetadata(rest);
    return new SealedSpecV9({
      metadata: rest,
      encrypted,
      resources: resources ?? null,
      features: features ?? null,
      chain,
    });
  }

  // ── Re-encryption ──────────────────────────────────────────────────

  /**
   * Re-encrypt from a decrypted FluxAppSpecV9 instance.
   * v9: encrypt the PAYLOAD_KEYS fields with canonicalized AAD.
   *
   * @param {import('@runonflux/flux-spec').FluxAppSpecV9} spec
   * @param {CryptoProvider} cryptoProvider
   * @param {object} [doc] - the spec's sparse wire form
   * @returns {Promise<SealedSpecV9>}
   * @override
   */
  async reencryptFrom(spec, cryptoProvider, doc = spec.serialize()) {
    if (!(cryptoProvider instanceof CryptoProvider)) {
      throw new Error('reencryptFrom requires a CryptoProvider instance');
    }

    // Recomputed rather than carried over: decrypt() rejects a container whose
    // summary disagrees with its contents.
    const resources = storedResourceTotals(spec.components);
    const features = spec.featureSummary();

    const aad = computeAad(this.metadata, resources, features, ENCRYPTION_ALGORITHM);
    const plaintext = sealedPlaintext(doc, aad);
    const encrypted = assertSealedWithExpectedAlgorithm(
      await cryptoProvider.encrypt(plaintext, aad),
    );

    return new SealedSpecV9({
      metadata: this.metadata,
      encrypted,
      resources,
      features,
      chain: this.chain,
    });
  }
}

OpenedSpec.registerSealedForm(VIEW_MECHANISM.HPKE_VIEW, SealedSpecV9);
