import { validateContentManifest } from '@runonflux/flux-spec';
import { ConfirmedAppEvent } from '../event/ConfirmedAppEvent.js';
import { ConfirmedAppEventLegacy } from '../event/ConfirmedAppEventLegacy.js';
import { SignedAppEvent } from '../event/SignedAppEvent.js';

/**
 * The payment half of a message record: the chain scan's facts about the
 * hash's first payment, the sync state that rides on it and the chain's
 * verdicts on it. Present only on a paid hash.
 */
export const PAYMENT_FIELDS = Object.freeze(/** @type {const} */ ([
  'txid', 'height', 'txIndex', 'value', 'blockTime',
  'syncAttempts', 'nextRetryHeight', 'retryFromHeight', 'messageNotFound',
  'notOnChain', 'voided', 'replaced',
]));

/**
 * The contents half: a signed event as it was signed. Present only once a
 * route has verified the contents.
 */
export const CONTENTS_FIELDS = Object.freeze(/** @type {const} */ ([
  'type', 'version', 'appSpecifications', 'contentHash', 'timestamp', 'extend',
  'signature', 'arcaneAttestation', 'contentManifest',
]));

/**
 * The temporary pool's facts about contents the chain has not paid: when they
 * arrived, until when a payment counts, and the height the window was seen
 * closed at; and the admission they were taken under: the client tag the
 * admitting node read, the height it read it at, the cap a submitter range
 * granted, that node's signature over the admitted message (`origin`) and its
 * key. Present only on an unpaid record that holds contents.
 */
export const POOL_FIELDS = Object.freeze(/** @type {const} */ ([
  'receivedAt', 'payableUntil', 'windowClosedAt',
  'clientTag', 'clientTagHeight', 'clientTagCap', 'origin', 'originKey',
]));

/** The admission fields an unpaid sender is counted by. */
export const ADMISSION_SENDER_FIELDS = Object.freeze(/** @type {const} */ (['clientTag', 'originKey']));

/** @import { AppMessagePayment } from './types.js' */
/** @import { AppMessageContents } from './types.js' */
/** @import { AppMessagePool } from './types.js' */
/** @import { AppMessageFields } from './types.js' */
/** @import { AppMessageRecord } from './types.js' */
/** @import { StoredAppMessage } from './types.js' */

/**
 * @param {Record<string, unknown>} doc
 * @param {readonly string[]} fields
 * @returns {Record<string, unknown>} the fields `doc` defines
 */
function pick(doc, fields) {
  return Object.fromEntries(fields.filter((field) => doc[field] !== undefined).map((field) => [field, doc[field]]));
}

/**
 * A stored field of the type its record declares: absent passes, anything else
 * of another type refuses the record.
 * @template T
 * @param {Record<string, unknown>} doc
 * @param {string} field
 * @param {(value: unknown) => value is T} is
 * @param {string} hash - the record, for the message
 * @returns {T|undefined}
 */
function optionalField(doc, field, is, hash) {
  const value = doc[field];
  if (value === undefined) return undefined;
  if (!is(value)) throw new Error(`AppMessage: the record of ${hash} stores ${field} of the wrong type`);
  return value;
}

/**
 * @template T
 * @param {Record<string, unknown>} doc
 * @param {string} field
 * @param {(value: unknown) => value is T} is
 * @param {string} hash
 * @returns {T}
 */
function requiredField(doc, field, is, hash) {
  const value = optionalField(doc, field, is, hash);
  if (value === undefined) throw new Error(`AppMessage: the record of ${hash} stores no ${field}`);
  return value;
}

/** @param {unknown} v @returns {v is string} */
const isString = (v) => typeof v === 'string';
/** @param {unknown} v @returns {v is number} */
const isNumber = (v) => typeof v === 'number';
/** @param {unknown} v @returns {v is boolean} */
const isBoolean = (v) => typeof v === 'boolean';
/** @param {unknown} v @returns {v is ?number} */
const isNumberOrNull = (v) => v === null || typeof v === 'number';
/** @param {unknown} v @returns {v is ?string} */
const isStringOrNull = (v) => v === null || typeof v === 'string';
/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** @param {unknown} v @returns {v is import('@runonflux/flux-spec').ContentManifest} */
const isManifest = (v) => isObject(v) && validateContentManifest(v).length === 0;
/** @param {unknown} v @returns {v is 'fluxappregister'|'fluxappupdate'|'zelappregister'|'zelappupdate'} */
const isEventType = (v) => v === 'fluxappregister' || v === 'fluxappupdate' || v === 'zelappregister' || v === 'zelappupdate';
/** @param {unknown} v @returns {v is 1|2} */
const isEnvelopeVersion = (v) => v === 1 || v === 2;

/**
 * A stored payment half, each field checked, in PAYMENT_FIELDS order.
 * @param {Record<string, unknown>} doc
 * @param {string} hash
 * @returns {AppMessagePayment}
 */
function readPayment(doc, hash) {
  const txIndex = optionalField(doc, 'txIndex', isNumber, hash);
  const blockTime = optionalField(doc, 'blockTime', isNumberOrNull, hash);
  const syncAttempts = optionalField(doc, 'syncAttempts', isNumber, hash);
  const nextRetryHeight = optionalField(doc, 'nextRetryHeight', isNumber, hash);
  const retryFromHeight = optionalField(doc, 'retryFromHeight', isNumber, hash);
  const messageNotFound = optionalField(doc, 'messageNotFound', isBoolean, hash);
  const notOnChain = optionalField(doc, 'notOnChain', isBoolean, hash);
  const voided = optionalField(doc, 'voided', isBoolean, hash);
  const replaced = optionalField(doc, 'replaced', isNumber, hash);
  return {
    txid: requiredField(doc, 'txid', isString, hash),
    height: requiredField(doc, 'height', isNumber, hash),
    ...(txIndex === undefined ? {} : { txIndex }),
    value: requiredField(doc, 'value', isNumber, hash),
    ...(blockTime === undefined ? {} : { blockTime }),
    ...(syncAttempts === undefined ? {} : { syncAttempts }),
    ...(nextRetryHeight === undefined ? {} : { nextRetryHeight }),
    ...(retryFromHeight === undefined ? {} : { retryFromHeight }),
    ...(messageNotFound === undefined ? {} : { messageNotFound }),
    ...(notOnChain === undefined ? {} : { notOnChain }),
    ...(voided === undefined ? {} : { voided }),
    ...(replaced === undefined ? {} : { replaced }),
  };
}

/**
 * A stored contents half, each field checked, in CONTENTS_FIELDS order.
 * @param {Record<string, unknown>} doc
 * @param {string} hash
 * @returns {AppMessageContents}
 */
function readContents(doc, hash) {
  const type = requiredField(doc, 'type', isEventType, hash);
  const version = requiredField(doc, 'version', isEnvelopeVersion, hash);
  const appSpecifications = requiredField(doc, 'appSpecifications', isObject, hash);
  const contentHash = optionalField(doc, 'contentHash', isString, hash);
  const timestamp = requiredField(doc, 'timestamp', isNumber, hash);
  const extend = optionalField(doc, 'extend', isBoolean, hash);
  const signature = requiredField(doc, 'signature', isString, hash);
  const arcaneAttestation = optionalField(doc, 'arcaneAttestation', isStringOrNull, hash);
  const contentManifest = optionalField(doc, 'contentManifest', isManifest, hash);
  return {
    type,
    version,
    appSpecifications,
    ...(contentHash === undefined ? {} : { contentHash }),
    timestamp,
    ...(extend === undefined ? {} : { extend }),
    signature,
    ...(arcaneAttestation === undefined ? {} : { arcaneAttestation }),
    ...(contentManifest === undefined ? {} : { contentManifest }),
  };
}

/**
 * One message hash's record: up to two halves, the payment the chain scan
 * recorded and the contents a route verified, and the pool's facts while the
 * contents wait for a payment.
 *
 *   contents only   the temporary pool's row
 *   payment only    a paid hash whose contents this node has not held
 *   both            a confirmed event, the only state a decision reads
 */
export class AppMessage {
  /** @type {string} */
  #hash;
  /** @type {?AppMessagePayment} */
  #payment;
  /** @type {?AppMessageContents} */
  #contents;
  /** @type {?AppMessagePool} */
  #pool;

  /**
   * The record a stored form holds. A payment is present when the form names
   * a transaction; contents when it carries a signature.
   * @param {object} stored
   * @returns {AppMessage}
   */
  static deserialize(stored) {
    if (stored === null || typeof stored !== 'object' || Array.isArray(stored)) {
      throw new Error('AppMessage: a record is an object');
    }
    /** @type {Record<string, unknown>} */
    const doc = { ...stored };
    const { hash } = doc;
    if (typeof hash !== 'string' || hash.length === 0) {
      throw new Error('AppMessage: a record names its hash');
    }
    const payment = typeof doc['txid'] === 'string' ? readPayment(doc, hash) : null;
    const contents = typeof doc['signature'] === 'string' ? readContents(doc, hash) : null;
    const pool = contents !== null && doc['receivedAt'] !== undefined ? pick(doc, POOL_FIELDS) : null;
    return new AppMessage({
      hash, payment, contents, pool,
    });
  }

  /**
   * @param {AppMessageFields} fields
   */
  constructor({
    hash, payment = null, contents = null, pool = null,
  }) {
    if (typeof hash !== 'string' || hash.length === 0) throw new Error('AppMessage: a record names its hash');
    if (payment === null && contents === null) throw new Error(`AppMessage ${hash}: a record holds a payment or contents`);
    if (pool !== null && contents === null) throw new Error(`AppMessage ${hash}: the pool's facts ride on contents`);
    this.#hash = hash;
    this.#payment = payment === null ? null : { ...payment };
    this.#contents = contents === null ? null : { ...contents };
    this.#pool = pool === null ? null : { ...pool };
  }

  get hash() { return this.#hash; }

  /** @returns {?AppMessagePayment} the payment half, as stored */
  get payment() { return this.#payment === null ? null : { ...this.#payment }; }

  /** @returns {?AppMessageContents} the contents half, as signed */
  get contents() { return this.#contents === null ? null : { ...this.#contents }; }

  /** @returns {?AppMessagePool} the pool's facts about unpaid contents */
  get pool() { return this.#pool === null ? null : { ...this.#pool }; }

  /** Whether the chain holds a payment for the hash. */
  get isPaid() { return this.#payment !== null && this.#payment.notOnChain !== true; }

  /** Whether this node holds the contents. */
  get isHeld() { return this.#contents !== null; }

  /** A paid hash whose contents are held: the only state a decision reads. */
  get isConfirmed() { return this.isPaid && this.isHeld; }

  /** @returns {string|null} the name the contents carry */
  get name() {
    const name = this.#contents?.appSpecifications['name'];
    return typeof name === 'string' ? name : null;
  }

  /**
   * The confirmed event: a ConfirmedAppEvent for a v2 message, an
   * ConfirmedAppEventLegacy for a v1 one. Throws for a record that is not confirmed and
   * for a legacy message whose spec this library cannot read.
   * @param {{chain?: import('@runonflux/flux-spec').Chain}} [context] - the chain
   *   the message is on; a legacy message's spec is judged on it
   * @returns {ConfirmedAppEvent|ConfirmedAppEventLegacy}
   */
  event({ chain } = {}) {
    const { payment: paid, contents } = this.#confirmedHalves();
    const payment = { txid: paid.txid, height: paid.height, valueSat: paid.value };
    if (contents.version === 2) {
      const registeredAt = paid.blockTime;
      if (typeof registeredAt !== 'number' || !Number.isFinite(registeredAt) || registeredAt <= 0) {
        throw new Error(`AppMessage ${this.#hash}: no confirming block time at height ${paid.height}`);
      }
      return ConfirmedAppEvent.deserialize({
        ...this.#v2Contents(contents), ...payment, registeredAt,
      });
    }
    return ConfirmedAppEventLegacy.deserialize({ ...contents, hash: this.#hash, ...payment }, { chain });
  }

  /**
   * Both halves of a confirmed record; throws for a record that is not confirmed.
   * @returns {{payment: AppMessagePayment, contents: AppMessageContents}}
   */
  #confirmedHalves() {
    if (!this.isConfirmed || this.#payment === null || this.#contents === null) {
      throw new Error(`AppMessage ${this.#hash}: not a confirmed message`);
    }
    return { payment: this.#payment, contents: this.#contents };
  }

  /**
   * The signed event a v2 message's contents are, paid or not.
   * @returns {SignedAppEvent}
   */
  signedEvent() {
    return SignedAppEvent.deserialize(this.#v2Contents(this.#heldContents()));
  }

  /**
   * The contents half; throws for a record that holds none.
   * @returns {AppMessageContents}
   */
  #heldContents() {
    if (this.#contents === null) throw new Error(`AppMessage ${this.#hash}: no contents held`);
    return this.#contents;
  }

  /**
   * A v2 message's contents as its event reads them: a v2 message carries its content hash.
   * @param {AppMessageContents} contents
   * @returns {AppMessageContents & {hash: string, contentHash: string, extend: boolean, arcaneAttestation: ?string}}
   */
  #v2Contents(contents) {
    const { contentHash } = contents;
    if (typeof contentHash !== 'string') throw new Error(`AppMessage: the v2 message ${this.#hash} carries no content hash`);
    return {
      ...contents,
      contentHash,
      hash: this.#hash,
      extend: contents.extend === undefined ? false : contents.extend,
      arcaneAttestation: contents.arcaneAttestation ?? null,
    };
  }

  /**
   * The permanent message as the v1 routes serve it: the contents and the
   * chain facts under their event names.
   * @returns {Record<string, unknown>}
   */
  permanentForm() {
    const { payment, contents: held } = this.#confirmedHalves();
    const chain = { txid: payment.txid, height: payment.height, valueSat: payment.value };
    if (held.version === 2) {
      const contents = this.#v2Contents(held);
      return {
        ...contents, ...chain, registeredAt: payment.blockTime ?? null, contentManifest: contents.contentManifest ?? null,
      };
    }
    return { ...held, hash: this.#hash, ...chain };
  }

  /**
   * The temporary message as the v1 route serves it: the contents and the
   * pool's facts.
   * @returns {Record<string, unknown>}
   */
  temporaryForm() {
    return { ...this.#heldContents(), hash: this.#hash, ...(this.#pool ?? {}) };
  }

  /**
   * The stored form: the hash and whichever halves the record holds.
   * @returns {AppMessageRecord}
   */
  serialize() {
    return {
      hash: this.#hash,
      ...(this.#payment ?? {}),
      ...(this.#contents ?? {}),
      ...(this.#pool ?? {}),
    };
  }
}
