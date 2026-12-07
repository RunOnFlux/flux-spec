import {
  CODES,
  Placement,
  ValidationError,
  requireChain,
  SealedSpecBase,
  CryptoProvider,
  OpenedSpec,
  isExpiredByHeight,
  expiryByHeight,
  subscriptionSeconds,
  remainingSecondsByHeight,
} from '@runonflux/flux-spec';
import { FluxAppSpecV8 } from '../spec/FluxAppSpecV8.js';
import { convertGeolocation } from '../conversion/geolocation.js';
import { convertNodes } from '../conversion/nodes.js';
import {
  assertLegacyWireBounds,
  validateOwnerIdentity,
  rejectUnknownKeys,
  LEGACY_MAX_WIRE_BYTES,
} from '../validation/documentValidator.js';
import { parseLegacyHeader } from '../validation/legacyDocument.js';

/** @import { Chain, ChainClock, ExpiryClock, TermExpiry } from '@runonflux/flux-spec' */
/** @import { SpecBlob, SpecDocument } from '@runonflux/flux-spec' */
/** @import { EncryptedPayload } from '@runonflux/flux-spec' */
/** @import { SealedV8Metadata } from './types.js' */

/**
 * A sealed v8 wire document once its cleartext fields are checked.
 * @typedef {SpecBlob & import('../validation/documentValidator.js').CommonDocumentFields & {instances: number, version: 8,
 *   contacts: string[], geolocation: string[], expire: number, nodes: string[], staticip: boolean, datacenter?: boolean,
 *   enterprise: string}} SealedV8Wire
 */

/**
 * SealedSpecV8 — sealed container for v8 enterprise-encrypted apps.
 *
 * v8 encrypted shape:
 *   - Cleartext metadata stored as raw v8 fields: name, version, description,
 *     owner, instances, staticip, datacenter, geolocation, expire, nodes
 *   - Encrypted payload: { algorithm: "AES-256-GCM", ciphertext: "<base64 blob>" }
 *     containing compose and contacts
 *
 * The `ciphertext` value of a spec read from the chain is the full on-chain
 * `enterprise` blob — a single base64 string that concatenates, in order:
 *   [0..256)   RSA-OAEP-wrapped AES session key (256 bytes)
 *   [256..268) AES-GCM nonce (12 bytes)
 *   [268..-16) AES-GCM ciphertext (variable length)
 *   [-16..]    AES-GCM auth tag (16 bytes)
 *
 * Decryption unwraps the session key with the RSA private key, then decrypts
 * with AES-256-GCM; a CryptoProvider does both. The `algorithm` label describes
 * the inner cipher; the RSA key wrap is payload framing the provider handles.
 *
 * The class never reads inside `ciphertext`: it hands the bytes to a provider
 * to open and stores what a provider seals, verbatim. So the framing is the
 * provider's, per channel. A spec re-sealed toward a viewer who already holds
 * the session key (`reencryptFrom`) carries `nonce || ciphertext || tag` and
 * no wrapped key, which is the view the network has always served.
 *
 * This format is frozen — v8 encryption will not change. v9 uses a different
 * envelope; see SealedSpecV9.
 *
 * This is the encrypted counterpart of FluxAppSpecV8. Consumers dispatch
 * at deserialize time: wire form with a non-empty `enterprise` string →
 * SealedSpecV8, otherwise → FluxAppSpecV8. A v8 spec is never in both
 * states simultaneously — mirrors v9's (FluxAppSpecV9 ↔ SealedSpecV9)
 * split.
 */
/**
 * The v8 fields whose declared type a decrypted payload can arrive contradicting,
 * with the shape production coerces them to.
 */
const DECRYPTED_ARRAY_FIELDS = ['ports', 'domains', 'environmentParameters', 'commands', 'containerPorts'];
const DECRYPTED_NUMBER_FIELDS = ['cpu', 'ram', 'hdd'];

/**
 * `serviceHelper.ensureObject` for the case that reaches here: text spelling JSON.
 * @param {unknown} value
 * @param {'array'|'number'} want
 * @returns {unknown}
 */
function asDeclared(value, want) {
  if (typeof value !== 'string') return value;
  if (want === 'number') {
    const n = Number(value);
    return Number.isNaN(n) ? value : n;
  }
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : value;
  } catch {
    return value;
  }
}

/**
 * A decrypted v8 payload, with the field types production would have given it.
 *
 * An encrypted payload is the only input on chain that production's
 * `specificationFormatter` never ran over: a cleartext spec is coerced field by
 * field before it is signed, but a sealed one is opaque at submission, so
 * whatever the owner's client put in the blob is what stays there: a field
 * declared as an array or a number can arrive as text.
 *
 * Production reads them through `serviceHelper.ensureObject` and `ensureNumber`
 * — a `JSON.parse` and a `Number()` — before requiring the declared type. This
 * is that step, and only that step: text that does not parse to the declared
 * shape passes through to be refused by the validation that follows, rather
 * than repaired into something the owner never wrote.
 *
 * The sealed payload alone needs it. The cleartext door is untouched, and
 * `fromSubmission` refuses every one of these shapes: a new app cannot be
 * registered this way, and the existing ones stay readable.
 *
 * @param {SpecBlob} fields - the decrypted payload
 * @returns {{compose: unknown, contacts: unknown}}
 */
function readDecryptedFields(fields) {
  const compose = Array.isArray(fields.compose)
    ? fields.compose.map((/** @type {unknown} */ component) => {
      if (!component || typeof component !== 'object') return component;
      /** @type {Record<string, unknown>} */
      const out = { ...component };
      for (const field of DECRYPTED_ARRAY_FIELDS) {
        if (field in out) out[field] = asDeclared(out[field], 'array');
      }
      for (const field of DECRYPTED_NUMBER_FIELDS) {
        if (field in out) out[field] = asDeclared(out[field], 'number');
      }
      return out;
    })
    : fields.compose;

  return { compose, contacts: asDeclared(fields.contacts, 'array') };
}

/**
 * Every check both doors of a sealed v8 container apply to a wire document.
 *
 * One battery, written once and called from both: a rule that lives on one
 * path is a rule the other path lacks. Only checks that must stay on one door
 * do; see `fromSubmission`.
 *
 * Every check here must pass every enterprise spec already on chain:
 * `deserialize` runs over all of them, and a refusal there forks the node off
 * the network.
 *
 * @param {unknown} doc - the raw wire document
 * @returns {asserts doc is SealedV8Wire}
 * @throws {ValidationError}
 */
function validateWireDocument(doc) {
  assertLegacyWireBounds(doc);
  parseLegacyHeader(doc, 8);
  if (typeof doc.enterprise !== 'string' || doc.enterprise === '') {
    throw new ValidationError([{
      path: ['enterprise'],
      code: CODES.ENTERPRISE_BLOB_REQUIRED,
      message: 'SealedSpecV8 requires a non-empty enterprise blob',
      // Safe to echo: the guard only fires on a non-string or the empty
      // string, so this can never be a real ciphertext.
      value: doc.enterprise,
    }]);
  }
}

/** @extends {SealedSpecBase<SealedV8Metadata>} */
export class SealedSpecV8 extends SealedSpecBase {
  /** @override */
  // eslint-disable-next-line class-methods-use-this
  _versionClass() { return FluxAppSpecV8; }

  /** @type {Readonly<EncryptedPayload>} */
  #encrypted;

  // The top-level v8 fields that appear on the wire (cleartext + sentinels
  // + enterprise blob). Used by fromSubmission / deserialize for unknown-key
  // rejection.
  /** @type {Set<string>} */
  static knownKeys = new Set([
    'version', 'name', 'description', 'owner', 'compose', 'instances',
    'contacts', 'geolocation', 'expire', 'nodes', 'staticip',
    'datacenter', 'enterprise',
  ]);

  /**
   * Whether a wire-form doc looks like an encrypted v8 spec. Used by
   * `deserializeSpec()` to dispatch.
   *
   * @param {SpecBlob} doc
   * @returns {boolean}
   */
  static matchesWire(doc) {
    return doc
      && doc.version === 8
      && typeof doc.enterprise === 'string'
      && doc.enterprise !== '';
  }

  /**
   * @param {Object} opts
   * @param {SealedV8Metadata} opts.metadata - Raw v8 cleartext fields (staticip, geolocation, etc.)
   * @param {EncryptedPayload} opts.encrypted - { algorithm: "AES-256-GCM", ciphertext }
   * @param {Chain} opts.chain - the network the spec is on
   */
  constructor({ metadata, encrypted, chain }) {
    super(metadata, chain);
    this.#encrypted = Object.freeze({ ...encrypted });
    Object.freeze(this);
  }

  /** @override */
  get encrypted() { return this.#encrypted; }

  /** The subscription length in blocks, cleartext on v8 so a node can price and expire the app. */
  get expire() { return this.metadata.expire; }

  /**
   * A v8 term is `expire` blocks from the height the spec was mined at.
   *
   * @param {{registeredAt: ?number, height: number}} state
   * @param {ExpiryClock} clock
   * @returns {boolean}
   * @override
   */
  isExpired(state, clock) {
    return isExpiredByHeight({
      height: state.height, expire: this.expire, currentHeight: clock.currentHeight, chain: this.chain,
    });
  }

  /**
   * @param {{registeredAt: ?number, height: number}} state
   * @returns {TermExpiry}
   * @override
   */
  expiresAt(state) {
    return expiryByHeight({ height: state.height, expire: this.expire, chain: this.chain });
  }

  /**
   * `expire` blocks in seconds, across every block-rate change.
   *
   * @param {{height: number}} state
   * @returns {number}
   * @override
   */
  termSeconds(state) {
    return subscriptionSeconds({ height: state.height, expire: this.expire, chain: this.chain });
  }

  /**
   * @param {{registeredAt: ?number, height: number}} state
   * @param {ChainClock} clock
   * @returns {number}
   * @override
   */
  remainingSeconds(state, clock) {
    return remainingSecondsByHeight({
      height: state.height, expire: this.expire, currentHeight: clock.currentHeight, chain: this.chain,
    });
  }

  /**
   * Derive Placement from raw v8 fields — same as FluxAppSpecV8.placement
   * @override
   */
  get placement() {
    const m = this.metadata;
    const { geoAllow, geoDeny } = convertGeolocation(m.geolocation);
    return new Placement({
      staticIp: m.staticip || false,
      dataCenter: m.datacenter || false,
      geoAllow,
      geoDeny,
      ...convertNodes(m.nodes),
    });
  }

  // ── Construction ─────────────────────────────────────────────────────

  /**
   * Validate and construct from a user-submitted encrypted v8 wire blob.
   * Mirrors FluxAppSpecV8.fromSubmission for the encrypted path.
   *
   * Requires:
   *   - all v8 cleartext metadata fields (version=8, name, owner, instances, etc.)
   *   - `enterprise`: non-empty base64 string
   *   - `compose`: empty array (sentinel)
   *   - `contacts`: empty array (sentinel)
   *
   * @param {SpecBlob} blob
   * @param {{chain: Chain}} context - the chain the spec is on
   * @returns {SealedSpecV8}
   * @throws {ValidationError}
   */
  static fromSubmission(blob, context) {
    const chain = requireChain(context?.chain, 'SealedSpecV8.fromSubmission');
    validateWireDocument(blob);
    // Submission-only, on the line the cleartext twin draws. A document on chain
    // carries whatever it was accepted with and must keep parsing on every
    // replay; a new one does not get to introduce a field nobody reads, an owner
    // nobody holds the key to, or a sentinel contradicting the blob beside it.
    rejectUnknownKeys(blob, this.knownKeys);
    // The owner is the key to the app. Registration hides an unsignable one,
    // because there it doubles as the verification key and simply fails to
    // verify; an UPDATE checks the owner already on record and never the
    // incoming one, so an owner nobody can sign for would leave the app
    // unmanageable by anyone, its own owner included.
    validateOwnerIdentity(blob.owner);

    if (!Array.isArray(blob.compose) || blob.compose.length !== 0) {
      throw new ValidationError([{
        path: ['compose'],
        code: CODES.ENCRYPTED_SENTINEL_NOT_EMPTY,
        message: 'encrypted v8 spec must have empty compose array',
        value: blob.compose,
      }]);
    }
    if (!Array.isArray(blob.contacts) || blob.contacts.length !== 0) {
      throw new ValidationError([{
        path: ['contacts'],
        code: CODES.ENCRYPTED_SENTINEL_NOT_EMPTY,
        message: 'encrypted v8 spec must have empty contacts array',
        value: blob.contacts,
      }]);
    }

    return new SealedSpecV8({
      metadata: buildMetadata(blob),
      encrypted: { algorithm: 'AES-256-GCM', ciphertext: blob.enterprise },
      chain,
    });
  }

  /**
   * Maximum size of a v8 enterprise wire document (bytes). 1 MB.
   *
   * The legacy cap, not a number of this class's own: a sealed container is the
   * same legacy wire document with its compose moved inside a base64 string, so
   * there is one question and one answer. The evidence for the value is with
   * the constant.
   */
  static get maxWireBytes() {
    return LEGACY_MAX_WIRE_BYTES;
  }

  /**
   * Construct from a plain object that has the v8 encrypted wire shape.
   *
   * Reached by every read — a stored record, a gossiped message, a chain
   * replay — so it builds from the fields it owns and ignores any other, where
   * `fromSubmission` refuses an unknown field. That is the only difference
   * between the two doors: the metadata is held to the same battery either side,
   * because a container whose expiry is the word "never" is malformed whatever
   * carried it.
   *
   * @param {SpecBlob} doc
   * @param {{chain: Chain}} context - the chain the spec is on
   * @returns {SealedSpecV8}
   */
  static deserialize(doc, context) {
    const chain = requireChain(context?.chain, 'SealedSpecV8.deserialize');
    validateWireDocument(doc);

    return new SealedSpecV8({
      metadata: buildMetadata(doc),
      encrypted: { algorithm: 'AES-256-GCM', ciphertext: doc.enterprise },
      chain,
    });
  }

  /**
   * Encrypt a cleartext FluxAppSpecV8 into a SealedSpecV8. Mirrors
   * SealedSpecV9.fromSpec — the initial encryption path, called when
   * a backend seals a cleartext v8 spec for broadcast.
   *
   * @param {import('../spec/FluxAppSpecV8.js').FluxAppSpecV8} spec
   * @param {CryptoProvider} cryptoProvider
   * @returns {Promise<SealedSpecV8>}
   * @override
   */
  static async fromSpec(spec, cryptoProvider) {
    if (!(cryptoProvider instanceof CryptoProvider)) {
      throw new Error('fromSpec requires a CryptoProvider instance');
    }

    const doc = spec.serialize();
    const plaintext = Buffer.from(JSON.stringify({
      compose: doc.compose,
      contacts: doc.contacts,
    }), 'utf8');
    const encrypted = await cryptoProvider.encrypt(plaintext);

    /** @type {SealedV8Metadata} */
    const metadata = {
      version: doc.version,
      name: doc.name,
      description: doc.description,
      owner: doc.owner,
      instances: doc.instances,
      geolocation: doc.geolocation,
      expire: doc.expire,
      nodes: doc.nodes,
      staticip: doc.staticip,
    };
    if (doc.datacenter !== undefined) metadata.datacenter = doc.datacenter;

    return new SealedSpecV8({ metadata, encrypted, chain: spec.chain });
  }

  // ── Decrypt ──────────────────────────────────────────────────────────

  /**
   * Decrypt to an OpenedSpec holding a cleartext FluxAppSpecV8.
   *
   * Merges raw v8 metadata + decrypted compose/contacts into a full v8 blob
   * and passes to FluxAppSpecV8.deserialize() — no shape conversion needed
   * because metadata stores raw v8 fields.
   *
   * @param {CryptoProvider} cryptoProvider
   * @returns {Promise<OpenedSpec>}
   * @override
   */
  async decrypt(cryptoProvider) {
    if (!(cryptoProvider instanceof CryptoProvider)) {
      throw new Error('decrypt requires a CryptoProvider instance');
    }
    const plaintext = await cryptoProvider.decrypt(this.#encrypted);
    const decryptedFields = JSON.parse(new TextDecoder().decode(plaintext));

    // Merge metadata + decrypted fields — both are raw v8 shape
    const asDeclaredTypes = readDecryptedFields(decryptedFields);
    const fullBlob = {
      ...this.metadata,
      compose: asDeclaredTypes.compose,
      contacts: asDeclaredTypes.contacts,
    };

    const spec = FluxAppSpecV8.deserialize(fullBlob, { chain: this.chain });

    return new OpenedSpec({
      spec,
      sealedSpec: this,
    });
  }

  // ── Serialization ────────────────────────────────────────────────────

  /**
   * Produce the exact on-chain / signable v8 wire form. Field insertion
   * order is byte-identical to the legacy `specificationFormatter` output
   * for encrypted apps — this governs JSON.stringify bytes and therefore
   * signature validity. Do not change the order without a coordinated
   * consensus change.
   *
   * @returns {SpecDocument}
   * @override
   */
  serialize() {
    const m = this.metadata;
    /** @type {SpecDocument} */
    const doc = {
      version: m.version,
      name: m.name,
      description: m.description,
      owner: m.owner,
      compose: [],
      instances: m.instances,
      contacts: [],
      geolocation: m.geolocation,
      expire: m.expire,
      nodes: m.nodes,
      staticip: m.staticip,
    };
    if (m.datacenter !== undefined) doc.datacenter = m.datacenter;
    doc.enterprise = this.#encrypted.ciphertext;
    return doc;
  }

  /**
   * v8 uses explicit insertion order — canonical form IS the serialized form.
   * @returns {SpecDocument}
   * @override
   */
  toCanonical() {
    return this.serialize();
  }

  // ── Re-encryption ──────────────────────────────────────────────────

  /**
   * Re-encrypt from a decrypted FluxAppSpecV8 instance, preserving the
   * original metadata. Called from OpenedSpec.seal.
   *
   * The provider frames the ciphertext for its own channel and the result
   * carries that framing verbatim: a view sealed for a viewer is not an
   * on-chain blob and is not opened by the storage provider.
   *
   * @param {import('../spec/FluxAppSpecV8.js').FluxAppSpecV8} spec
   * @param {CryptoProvider} cryptoProvider
   * @param {SpecBlob} [doc] - the spec's wire form
   * @returns {Promise<SealedSpecV8>}
   * @override
   */
  async reencryptFrom(spec, cryptoProvider, doc = spec.serialize()) {
    if (!(cryptoProvider instanceof CryptoProvider)) {
      throw new Error('reencryptFrom requires a CryptoProvider instance');
    }
    const plaintext = Buffer.from(JSON.stringify({
      compose: doc.compose,
      contacts: doc.contacts,
    }), 'utf8');

    const encrypted = await cryptoProvider.encrypt(plaintext);

    return new SealedSpecV8({
      metadata: this.metadata,
      encrypted,
      chain: this.chain,
    });
  }
}

/**
 * Extract the v8 cleartext metadata from a wire-form blob/doc into the
 * exact field order expected by the metadata contract. Ignores every field
 * outside that contract.
 *
 * @param {SealedV8Wire} source - a wire document validateWireDocument accepted
 * @returns {SealedV8Metadata}
 */
function buildMetadata(source) {
  /** @type {SealedV8Metadata} */
  const metadata = {
    version: source.version,
    name: source.name,
    description: source.description || '',
    owner: source.owner,
    instances: source.instances,
    geolocation: source.geolocation || [],
    expire: source.expire,
    nodes: source.nodes || [],
    staticip: source.staticip || false,
  };
  const { datacenter } = source;
  if (typeof datacenter === 'boolean') metadata.datacenter = datacenter;
  return metadata;
}
