import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

/**
 * The owner generation record: the app owner's signed statement that re-rolls
 * the committee refereeing a role, "for my app, this role, generation N, as of
 * block H, as the owner from block F". Signed by the owner's key, the one that
 * signs every registration and update; nodes relay and verify it and none may
 * mint it.
 *
 * The record names the app by its identity, so one signed for an app is never
 * valid for a later app registered under the same name, and it carries the
 * height at which its signer took the app (`ownedFrom`), which every node
 * checks against the chain: records rank by that height first and by
 * generation within it, so what a later owner signs outranks whatever an
 * earlier owner signed, however large its generation.
 */

/**
 * An owner generation record.
 * @typedef {object} OwnerGenerationRecord
 * @property {string} identity - the app's identity: a v1-v8 app's name, or a v9 app's minted identity
 * @property {string} role - the role whose committee it re-rolls
 * @property {number} generation - from 1
 * @property {number} height - the draw height
 * @property {number} at - when it was signed
 * @property {number} ownedFrom - the height at which its signer took the app
 */

export const GENERATION_RECORD_DOMAIN = 'fluxgrantgeneration';
const FIELD_SEPARATOR = '|';
/** @type {ReadonlyArray<keyof OwnerGenerationRecord>} */
const FIELDS = ['identity', 'role', 'generation', 'height', 'at', 'ownedFrom'];

/** An app identity: a v1-v8 app's name, or a v9 app's minted identity. */
const RECORD_IDENTITY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const ROLE_PATTERN = /^[a-zA-Z0-9-]{1,64}$/;

/** The roles the network reads. An owner may sign a record for any role name. */
export const GENERATION_ROLES = Object.freeze({ MASTER: 'master', FOUNDER: 'founder' });

/**
 * The exact text the owner signs, or null when a field would corrupt the
 * framing.
 *
 * @param {OwnerGenerationRecord} record
 * @returns {?string}
 */
export function generationRecordText(record) {
  const texts = [];
  for (const field of FIELDS) {
    const part = record?.[field];
    if (typeof part !== 'string' && typeof part !== 'number') return null;
    const text = String(part);
    if (text.includes(FIELD_SEPARATOR)) return null;
    texts.push(text);
  }
  return `${GENERATION_RECORD_DOMAIN}:${texts.join(FIELD_SEPARATOR)}`;
}

/**
 * The hash a spec's `grants` block names a record by: SHA-256 of the signed
 * text, as `sha256:<64 hex>`. Null when the record has no signable text.
 *
 * @param {OwnerGenerationRecord} record
 * @returns {?string}
 */
export function generationRecordHash(record) {
  const text = generationRecordText(record);
  if (text === null) return null;
  return `sha256:${bytesToHex(sha256(utf8ToBytes(text)))}`;
}

/**
 * Shape validation, shared by every intake: an identity, a role, a generation
 * from 1 (generation 0 is the registration itself and has no record), the
 * draw height and the signing time as safe integers, and an ownership height
 * from 1: a record is signed by an owner the chain already lists.
 *
 * @param {any} record - any value; its shape is what this checks
 * @returns {record is OwnerGenerationRecord}
 */
export function generationRecordWellFormed(record) {
  return Boolean(
    record
    && typeof record.identity === 'string' && RECORD_IDENTITY_PATTERN.test(record.identity)
    && typeof record.role === 'string' && ROLE_PATTERN.test(record.role)
    && Number.isSafeInteger(record.generation) && record.generation >= 1
    && Number.isSafeInteger(record.height) && record.height >= 1
    && Number.isSafeInteger(record.at)
    && Number.isSafeInteger(record.ownedFrom) && record.ownedFrom >= 1,
  );
}
