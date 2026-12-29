import { isAppEventType, LEGACY_APP_EVENT_TYPE } from '@runonflux/flux-spec';
import {
  readFields, required, optional, orNull, isString, isNumber, isBoolean, isDate, isObject,
} from '../provider/fieldChecks.js';
import { ConfirmedAppEvent } from '../event/ConfirmedAppEvent.js';
import { ConfirmedAppEventLegacy } from '../event/ConfirmedAppEventLegacy.js';
import { SignedAppEvent } from '../event/SignedAppEvent.js';
import { isContentManifestDocument } from './StoredContentManifest.js';
import { isSignedEnvelope } from './signedEnvelope.js';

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

/** The payment fields every payment holds. */
export const PAYMENT_REQUIRED = Object.freeze(/** @type {const} */ (['txid', 'height', 'value']));

/** The contents fields every contents hold. */
export const CONTENTS_REQUIRED = Object.freeze(/** @type {const} */ (['type', 'version', 'appSpecifications', 'timestamp', 'signature']));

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
/** @import { AdmissionOrigin } from './types.js' */
/** @import { FieldChecks } from '../provider/types.js' */

const isManifest = isContentManifestDocument;
/** @param {unknown} v @returns {v is 'fluxappregister'|'fluxappupdate'|'zelappregister'|'zelappupdate'} */
const isEventType = (v) => isAppEventType(v) || v === LEGACY_APP_EVENT_TYPE.REGISTER || v === LEGACY_APP_EVENT_TYPE.UPDATE;
/** @param {unknown} v @returns {v is 1|2} */
const isEnvelopeVersion = (v) => v === 1 || v === 2;
/** @param {unknown} v @returns {v is AdmissionOrigin} */
const isOrigin = (v) => isSignedEnvelope(v) && !Object.values(v).includes('');

/**
 * The check for each field of a message's stored form. Every half is optional
 * here; which fields a half requires once it is present, its reader says.
 * @type {FieldChecks<AppMessageRecord>}
 */
export const MESSAGE_CHECKS = Object.freeze({
  hash: required(isString),
  txid: optional(isString),
  height: optional(isNumber),
  txIndex: optional(isNumber),
  value: optional(isNumber),
  blockTime: optional(orNull(isNumber)),
  syncAttempts: optional(isNumber),
  nextRetryHeight: optional(isNumber),
  retryFromHeight: optional(isNumber),
  messageNotFound: optional(isBoolean),
  notOnChain: optional(isBoolean),
  voided: optional(isBoolean),
  replaced: optional(isNumber),
  type: optional(isEventType),
  version: optional(isEnvelopeVersion),
  appSpecifications: optional(isObject),
  contentHash: optional(isString),
  timestamp: optional(isNumber),
  extend: optional(isBoolean),
  signature: optional(isString),
  arcaneAttestation: optional(orNull(isString)),
  contentManifest: optional(isManifest),
  receivedAt: optional(isDate),
  payableUntil: optional(isDate),
  windowClosedAt: optional(isNumber),
  clientTag: optional(isString),
  clientTagHeight: optional(isNumber),
  clientTagCap: optional(isNumber),
  origin: optional(isOrigin),
  originKey: optional(isString),
});

/**
 * A field a present half requires.
 * @template T
 * @param {T|undefined} value
 * @param {string} field
 * @param {string} what
 * @returns {T}
 */
function need(value, field, what) {
  if (value === undefined) throw new Error(`${what} stores no ${field}`);
  return value;
}

/**
 * A stored payment half, each field checked, in PAYMENT_FIELDS order.
 * @param {object} doc
 * @param {string} what
 * @returns {AppMessagePayment}
 */
function readPayment(doc, what) {
  const payment = readFields(doc, MESSAGE_CHECKS, PAYMENT_FIELDS, what);
  return {
    ...payment,
    txid: need(payment.txid, 'txid', what),
    height: need(payment.height, 'height', what),
    value: need(payment.value, 'value', what),
  };
}

/**
 * A stored contents half, each field checked, in CONTENTS_FIELDS order.
 * @param {object} doc
 * @param {string} what
 * @returns {AppMessageContents}
 */
function readContents(doc, what) {
  const contents = readFields(doc, MESSAGE_CHECKS, CONTENTS_FIELDS, what);
  return {
    ...contents,
    type: need(contents.type, 'type', what),
    version: need(contents.version, 'version', what),
    appSpecifications: need(contents.appSpecifications, 'appSpecifications', what),
    timestamp: need(contents.timestamp, 'timestamp', what),
    signature: need(contents.signature, 'signature', what),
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
    const hash = Reflect.get(stored, 'hash');
    if (typeof hash !== 'string' || hash.length === 0) {
      throw new Error('AppMessage: a record names its hash');
    }
    const what = `AppMessage: the record of ${hash}`;
    const payment = Reflect.get(stored, 'txid') === undefined ? null : readPayment(stored, what);
    const contents = Reflect.get(stored, 'signature') === undefined ? null : readContents(stored, what);
    const pool = contents !== null && Reflect.get(stored, 'receivedAt') !== undefined
      ? readFields(stored, MESSAGE_CHECKS, POOL_FIELDS, what)
      : null;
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
   * @param {{chain: import('@runonflux/flux-spec').Chain}} context - the chain
   *   the message is on, which its spec is built with
   * @returns {ConfirmedAppEvent|ConfirmedAppEventLegacy}
   */
  event(context) {
    const chain = context?.chain;
    const { payment: paid, contents } = this.#confirmedHalves();
    const payment = { txid: paid.txid, height: paid.height, valueSat: paid.value };
    if (contents.version === 2) {
      const registeredAt = paid.blockTime;
      if (typeof registeredAt !== 'number' || !Number.isFinite(registeredAt) || registeredAt <= 0) {
        throw new Error(`AppMessage ${this.#hash}: no confirming block time at height ${paid.height}`);
      }
      return ConfirmedAppEvent.deserialize({
        ...this.#v2Contents(contents), ...payment, registeredAt,
      }, { chain });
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
   * @param {{chain: import('@runonflux/flux-spec').Chain}} context - the chain
   *   the message is on, which its spec is built with
   * @returns {SignedAppEvent}
   */
  signedEvent(context) {
    return SignedAppEvent.deserialize(this.#v2Contents(this.#heldContents()), { chain: context?.chain });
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
