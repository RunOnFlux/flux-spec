import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

/**
 * The texts signed for each FluxDrive write: a blob upload, a manifest put and a
 * keep list.
 * The owner signs the bare digest from their own key at submission; the node
 * signs the digest under a per-kind domain, so a signature minted for one write cannot verify as another. Every digest names
 * the app's identity, never its name: a name is a lease, and a blob or manifest
 * outlives the app that held it.
 *
 * A manifest put names the ownership it was signed in and the hash of the
 * sorted slot locators it keeps, so no node can rank it differently or send a
 * different list under the owner's signature: FluxDrive marks the identity's
 * other slot blobs for deletion when it stores the manifest. A manifest a spec
 * update carries names the update's message hash, so FluxDrive can hold it
 * pending and ask the nodes whether that update applied.
 *
 * A keep list names the content-ref blobs a spec update leaves the app: the
 * hash of their sorted locators, the ownership it was signed in and the update's
 * message hash. Once the nodes answer that the update applied, FluxDrive marks
 * the identity's other content-ref blobs for deletion.
 */

const sha256Hex = (/** @type {string} */ text) => bytesToHex(sha256(utf8ToBytes(text)));

export const FLUXDRIVE_ARCANE_DOMAINS = Object.freeze({
  upload: 'FLUX_BLOB_UPLOAD_v1:',
  manifest: 'FLUX_BLOB_MANIFEST_v1:',
  keep: 'FLUX_BLOB_KEEP_v1:',
});

/**
 * @param {string} name - the field's name, for the message
 * @param {unknown} value
 * @returns {string} the value as it is written into a digest
 * @throws {Error} for a value that is not a string or number, or would corrupt the framing
 */
function field(name, value) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new Error(`fluxDriveWrites: ${name} must be a string or a number`);
  }
  const text = String(value);
  if (text === '' || text.includes(':') || text.includes('\n')) {
    throw new Error(`fluxDriveWrites: ${name} must be non-empty and carry no ':' or newline`);
  }
  return text;
}

/**
 * The digest both signatures of a blob upload are over.
 *
 * @param {{locator: string, identity: string, timestamp: number}} params - `identity`: the app's identity
 * @returns {string} lowercase hex SHA-256
 */
export function blobUploadDigest({ locator, identity, timestamp }) {
  return sha256Hex(`${field('locator', locator)}:${field('identity', identity)}:${field('timestamp', timestamp)}`);
}

/**
 * The hash of the locators a manifest keeps: sorted, each once, one per line.
 *
 * @param {string[]} locators
 * @returns {string} lowercase hex SHA-256
 */
export function keptLocatorsHash(locators) {
  if (!Array.isArray(locators)) throw new Error('fluxDriveWrites: keptLocators must be an array');
  const kept = [...new Set(locators.map((l) => field('locator', l)))].sort();
  return sha256Hex(kept.join('\n'));
}

/**
 * The digest both signatures of a manifest put are over:
 * `identity:ownedFrom:version:timestamp:keptLocatorsHash:pendingMessageHash`.
 * `ownedFrom` is the height the signer took the app, 0 for a registration's
 * manifest; `keptLocators` are the slot locators the manifest keeps;
 * `pendingMessageHash` names the spec update the manifest is carried by, and is
 * absent for a content update with no spec change.
 *
 * @param {{identity: string, ownedFrom: number, version: number, timestamp: number,
 *   keptLocators: string[], pendingMessageHash?: string|null|undefined}} params
 * @returns {string} lowercase hex SHA-256
 */
export function manifestPutDigest({
  identity, ownedFrom, version, timestamp, keptLocators, pendingMessageHash = null,
}) {
  const pending = pendingMessageHash === null ? '' : field('pendingMessageHash', pendingMessageHash);
  return sha256Hex(`${field('identity', identity)}:${field('ownedFrom', ownedFrom)}:${field('version', version)}:${field('timestamp', timestamp)}:${keptLocatorsHash(keptLocators)}:${pending}`);
}

/**
 * The digest both signatures of a keep list are over:
 * `identity:ownedFrom:timestamp:keptLocatorsHash:pendingMessageHash`.
 * `ownedFrom` is the height the signer took the app; `keptLocators` are the
 * content-ref locators the spec update leaves the app, none when it drops every
 * file; `pendingMessageHash` names that update.
 *
 * @param {{identity: string, ownedFrom: number, timestamp: number, keptLocators: string[],
 *   pendingMessageHash: string}} params
 * @returns {string} lowercase hex SHA-256
 */
export function blobKeepDigest({
  identity, ownedFrom, timestamp, keptLocators, pendingMessageHash,
}) {
  return sha256Hex(`${field('identity', identity)}:${field('ownedFrom', ownedFrom)}:${field('timestamp', timestamp)}:${keptLocatorsHash(keptLocators)}:${field('pendingMessageHash', pendingMessageHash)}`);
}

/**
 * The message the node's signature is verified over: the kind's domain and the digest.
 *
 * @param {keyof typeof FLUXDRIVE_ARCANE_DOMAINS} kind
 * @param {string} digest
 * @returns {string}
 * @throws {Error} for an unknown kind
 */
export function arcaneSignedMessage(kind, digest) {
  const domain = Object.hasOwn(FLUXDRIVE_ARCANE_DOMAINS, kind) ? FLUXDRIVE_ARCANE_DOMAINS[kind] : undefined;
  if (!domain) throw new Error(`fluxDriveWrites: unknown write kind '${kind}'`);
  return `${domain}${digest}`;
}
