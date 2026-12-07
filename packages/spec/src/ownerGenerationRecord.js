import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { DomainObject } from './DomainObject.js';
import { ValidationError } from './ValidationError.js';
import { CODES } from './errorCodes.js';
import { brandClass } from './identity.js';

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

/** @import { OwnerGenerationRecordFields } from './types.js' */

export const GENERATION_RECORD_DOMAIN = 'fluxgrantgeneration';
const FIELD_SEPARATOR = '|';
/** @type {ReadonlyArray<keyof OwnerGenerationRecordFields>} */
const FIELDS = ['identity', 'role', 'generation', 'height', 'at', 'ownedFrom'];

/** An app identity: a v1-v8 app's name, or a v9 app's minted identity. */
const RECORD_IDENTITY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const ROLE_PATTERN = /^[a-zA-Z0-9-]{1,64}$/;

/** The roles the network reads. An owner may sign a record for any role name. */
export const GENERATION_ROLES = Object.freeze({ MASTER: 'master', FOUNDER: 'founder' });

/**
 * A generation record as its owner signs it, read through `from`: every field
 * of its type, so its signed text and hash are defined. Immutable.
 */
export class OwnerGenerationRecord extends DomainObject {
  /**
   * Read a record, refusing one any field of which is not of its type.
   *
   * @param {unknown} data - a record as relayed or stored; fields beyond the six are not read
   * @returns {OwnerGenerationRecord}
   * @throws {ValidationError} naming each field that is not of its type
   */
  static from(data) {
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      throw new ValidationError([{
        path: [], code: CODES.WRONG_TYPE, message: 'a generation record is an object', value: data,
      }]);
    }
    /** @type {import('./types.js').ErrorEntryInput[]} */
    const errors = [];
    /**
     * @param {string} field
     * @param {boolean} ok
     * @param {string} rule
     */
    const check = (field, ok, rule) => {
      if (!ok) errors.push({ path: [field], code: CODES.INVALID_VALUE, message: `${field} ${rule}`, value: Reflect.get(data, field) });
    };
    const field = (/** @type {string} */ name) => Reflect.get(data, name);
    const identity = field('identity');
    const role = field('role');
    check('identity', typeof identity === 'string' && RECORD_IDENTITY_PATTERN.test(identity), 'is an app identity');
    check('role', typeof role === 'string' && ROLE_PATTERN.test(role), 'is a role name');
    check('generation', isIntegerFrom(field('generation'), 1), 'is an integer from 1');
    check('height', isIntegerFrom(field('height'), 1), 'is a height from 1');
    check('at', Number.isSafeInteger(field('at')), 'is an integer time');
    check('ownedFrom', isIntegerFrom(field('ownedFrom'), 1), 'is a height from 1');
    if (errors.length > 0) throw new ValidationError(errors);
    return new OwnerGenerationRecord(/** @type {OwnerGenerationRecordFields} */ (data));
  }

  /** @type {OwnerGenerationRecordFields} */
  #fields;

  /** @param {OwnerGenerationRecordFields} fields - as `from` has read them */
  constructor(fields) {
    super();
    this.#fields = Object.freeze({
      identity: fields.identity,
      role: fields.role,
      generation: fields.generation,
      height: fields.height,
      at: fields.at,
      ownedFrom: fields.ownedFrom,
    });
    Object.freeze(this);
  }

  /** @returns {string} the app's identity: a v1-v8 app's name, or a v9 app's minted identity */
  get identity() { return this.#fields.identity; }

  /** @returns {string} the role whose committee it re-rolls */
  get role() { return this.#fields.role; }

  /** @returns {number} from 1 */
  get generation() { return this.#fields.generation; }

  /** @returns {number} the draw height */
  get height() { return this.#fields.height; }

  /** @returns {number} when it was signed */
  get at() { return this.#fields.at; }

  /** @returns {number} the height at which its signer took the app */
  get ownedFrom() { return this.#fields.ownedFrom; }

  /** @returns {string} the exact text the owner signs */
  get text() {
    return `${GENERATION_RECORD_DOMAIN}:${FIELDS.map((name) => String(this.#fields[name])).join(FIELD_SEPARATOR)}`;
  }

  /** @returns {string} what a spec's `grants` block names it by: SHA-256 of `text`, as `sha256:<64 hex>` */
  get hash() {
    return `sha256:${bytesToHex(sha256(utf8ToBytes(this.text)))}`;
  }

  /** @returns {OwnerGenerationRecordFields} the six fields */
  toCanonical() { return { ...this.#fields }; }

  /** @returns {OwnerGenerationRecordFields} the six fields */
  serialize() { return { ...this.#fields }; }

  /**
   * @param {OwnerGenerationRecord} other
   * @returns {boolean}
   */
  equals(other) {
    return other instanceof OwnerGenerationRecord && this.text === other.text;
  }
}

/**
 * @param {unknown} value
 * @param {number} least
 * @returns {boolean}
 */
function isIntegerFrom(value, least) {
  return Number.isSafeInteger(value) && /** @type {number} */ (value) >= least;
}

brandClass(OwnerGenerationRecord, 'OwnerGenerationRecord');
