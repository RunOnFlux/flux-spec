import { brandClass } from '../identity.js';
import { X25519_PUBKEY_BYTES } from './constants.js';

/**
 * Who a transport seal may go to: a key some trusted party has vouched for.
 *
 * A seal toward a public key is only as private as the key is genuine. So
 * `TransportCryptoProvider.seal` takes a `TransportRecipient`, never key bytes,
 * and a recipient exists only once its voucher has verified:
 *
 *   - `AttestedTransportKey` — a node's per-app key, attested by the network's
 *     `default` attestation key (verifyTransportPubkeyAttestation). A client
 *     seals a submission to it.
 *   - `OwnerAuthorizedViewerKey` — a viewer's ephemeral key, signed by the app's
 *     owner (authorizeViewerKey). A node seals the app's cleartext view to it.
 *
 * Constructed only inside this package's verifying functions: the minting
 * functions below are not part of the package's exports.
 */
const MINT = Symbol('flux-spec transport recipient');

export class TransportRecipient {
  #publicKey;

  constructor(token, publicKey) {
    if (token !== MINT) {
      throw new Error('TransportRecipient: obtained only by verifying its voucher (verifyTransportPubkeyAttestation, authorizeViewerKey)');
    }
    this.#publicKey = Uint8Array.from(publicKey);
  }

  /** @returns {Uint8Array} the 32-byte X25519 key, a fresh copy */
  get publicKey() { return Uint8Array.from(this.#publicKey); }
}

export class AttestedTransportKey extends TransportRecipient {
  #appName;
  #fluxID;
  #timestamp;

  constructor(token, { publicKey, appName, fluxID, timestamp }) {
    super(token, publicKey);
    this.#appName = appName;
    this.#fluxID = fluxID;
    this.#timestamp = timestamp;
    Object.freeze(this);
  }

  get appName() { return this.#appName; }
  get fluxID() { return this.#fluxID; }
  /** Unix seconds at which the network attested it. */
  get timestamp() { return this.#timestamp; }
}

export class OwnerAuthorizedViewerKey extends TransportRecipient {
  #appName;
  #owner;
  #timestamp;

  constructor(token, { publicKey, appName, owner, timestamp }) {
    super(token, publicKey);
    this.#appName = appName;
    this.#owner = owner;
    this.#timestamp = timestamp;
    Object.freeze(this);
  }

  get appName() { return this.#appName; }
  get owner() { return this.#owner; }
  /** Unix seconds at which the owner signed it. */
  get timestamp() { return this.#timestamp; }
}

brandClass(TransportRecipient, 'TransportRecipient');
brandClass(AttestedTransportKey, 'AttestedTransportKey');
brandClass(OwnerAuthorizedViewerKey, 'OwnerAuthorizedViewerKey');

function assertKey(publicKey) {
  if (!(publicKey instanceof Uint8Array) || publicKey.length !== X25519_PUBKEY_BYTES) {
    throw new Error(`transport recipient: publicKey must be a ${X25519_PUBKEY_BYTES}-byte Uint8Array`);
  }
}

/** @returns {AttestedTransportKey} for verifyTransportPubkeyAttestation alone */
export function mintAttestedTransportKey(fields) {
  assertKey(fields.publicKey);
  return new AttestedTransportKey(MINT, fields);
}

/** @returns {OwnerAuthorizedViewerKey} for authorizeViewerKey alone */
export function mintOwnerAuthorizedViewerKey(fields) {
  assertKey(fields.publicKey);
  return new OwnerAuthorizedViewerKey(MINT, fields);
}
