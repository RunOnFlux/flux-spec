import { ConfirmedAppEvent } from '../event/ConfirmedAppEvent.js';
import { ConfirmedAppEventLegacy } from '../event/ConfirmedAppEventLegacy.js';
import { SignedAppEvent } from '../event/SignedAppEvent.js';

/**
 * The payment half of a message record: the chain scan's facts about the
 * hash's first payment, the sync state that rides on it and the chain's
 * verdicts on it. Present only on a paid hash.
 */
export const PAYMENT_FIELDS = Object.freeze([
  'txid', 'height', 'txIndex', 'value', 'blockTime',
  'syncAttempts', 'nextRetryHeight', 'retryFromHeight', 'messageNotFound',
  'notOnChain', 'voided', 'replaced',
]);

/**
 * The contents half: a signed event as it was signed. Present only once a
 * route has verified the contents.
 */
export const CONTENTS_FIELDS = Object.freeze([
  'type', 'version', 'appSpecifications', 'contentHash', 'timestamp', 'extend',
  'signature', 'arcaneAttestation', 'contentManifest',
]);

/**
 * The temporary pool's facts about contents the chain has not paid: when they
 * arrived, until when a payment counts, and the height the window was seen
 * closed at; and the admission they were taken under: the client tag the
 * admitting node read, the height it read it at, the cap a submitter range
 * granted, that node's signature over the admitted message (`origin`) and its
 * key. Present only on an unpaid record that holds contents.
 */
export const POOL_FIELDS = Object.freeze([
  'receivedAt', 'payableUntil', 'windowClosedAt',
  'clientTag', 'clientTagHeight', 'clientTagCap', 'origin', 'originKey',
]);

/** The admission fields an unpaid sender is counted by. */
export const ADMISSION_SENDER_FIELDS = Object.freeze(['clientTag', 'originKey']);

function pick(doc, fields) {
  const out = {};
  for (const field of fields) if (doc[field] !== undefined) out[field] = doc[field];
  return out;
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
  #hash;
  #payment;
  #contents;
  #pool;

  /**
   * The record a stored form holds. A payment is present when the form names
   * a transaction; contents when it carries a signature.
   * @param {Object} doc
   * @returns {AppMessage}
   */
  static deserialize(doc) {
    if (!doc || typeof doc.hash !== 'string' || doc.hash.length === 0) {
      throw new Error('AppMessage: a record names its hash');
    }
    const payment = typeof doc.txid === 'string' ? pick(doc, PAYMENT_FIELDS) : null;
    const contents = typeof doc.signature === 'string' ? pick(doc, CONTENTS_FIELDS) : null;
    const pool = contents !== null && doc.receivedAt !== undefined ? pick(doc, POOL_FIELDS) : null;
    return new AppMessage({
      hash: doc.hash, payment, contents, pool,
    });
  }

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

  /** @returns {Object|null} the payment half, as stored */
  get payment() { return this.#payment === null ? null : { ...this.#payment }; }

  /** @returns {Object|null} the contents half, as signed */
  get contents() { return this.#contents === null ? null : { ...this.#contents }; }

  /** @returns {Object|null} the pool's facts about unpaid contents */
  get pool() { return this.#pool === null ? null : { ...this.#pool }; }

  /** Whether the chain holds a payment for the hash. */
  get isPaid() { return this.#payment !== null && this.#payment.notOnChain !== true; }

  /** Whether this node holds the contents. */
  get isHeld() { return this.#contents !== null; }

  /** A paid hash whose contents are held: the only state a decision reads. */
  get isConfirmed() { return this.isPaid && this.isHeld; }

  /** @returns {string|null} the name the contents carry */
  get name() { return this.#contents?.appSpecifications?.name ?? null; }

  /**
   * The confirmed event: a ConfirmedAppEvent for a v2 message, an
   * ConfirmedAppEventLegacy for a v1 one. Throws for a record that is not confirmed and
   * for a legacy message whose spec this library cannot read.
   * @param {{chain: import('@runonflux/flux-spec').Chain}} context - the chain
   *   the message is on; a legacy message's spec is judged on it
   * @returns {ConfirmedAppEvent|ConfirmedAppEventLegacy}
   */
  event({ chain } = {}) {
    if (!this.isConfirmed) throw new Error(`AppMessage ${this.#hash}: not a confirmed message`);
    const payment = { txid: this.#payment.txid, height: this.#payment.height, valueSat: this.#payment.value };
    if (this.#contents.version === 2) {
      const registeredAt = this.#payment.blockTime;
      if (!Number.isFinite(registeredAt) || registeredAt <= 0) {
        throw new Error(`AppMessage ${this.#hash}: no confirming block time at height ${this.#payment.height}`);
      }
      return ConfirmedAppEvent.deserialize({
        ...this.#v2Contents(), ...payment, registeredAt,
      });
    }
    return ConfirmedAppEventLegacy.deserialize({ ...this.#contents, hash: this.#hash, ...payment }, { chain });
  }

  /**
   * The signed event a v2 message's contents are, paid or not.
   * @returns {SignedAppEvent}
   */
  signedEvent() {
    if (!this.isHeld) throw new Error(`AppMessage ${this.#hash}: no contents held`);
    return SignedAppEvent.deserialize(this.#v2Contents());
  }

  #v2Contents() {
    return {
      ...this.#contents,
      hash: this.#hash,
      extend: this.#contents.extend === undefined ? false : this.#contents.extend,
      arcaneAttestation: this.#contents.arcaneAttestation ?? null,
    };
  }

  /**
   * The permanent message as the v1 routes serve it: the contents and the
   * chain facts under their event names.
   * @returns {Object}
   */
  permanentForm() {
    if (!this.isConfirmed) throw new Error(`AppMessage ${this.#hash}: not a confirmed message`);
    const chain = { txid: this.#payment.txid, height: this.#payment.height, valueSat: this.#payment.value };
    if (this.#contents.version === 2) {
      const contents = this.#v2Contents();
      return {
        ...contents, ...chain, registeredAt: this.#payment.blockTime ?? null, contentManifest: contents.contentManifest ?? null,
      };
    }
    return { ...this.#contents, hash: this.#hash, ...chain };
  }

  /**
   * The temporary message as the v1 route serves it: the contents and the
   * pool's facts.
   * @returns {Object}
   */
  temporaryForm() {
    if (!this.isHeld) throw new Error(`AppMessage ${this.#hash}: no contents held`);
    return { ...this.#contents, hash: this.#hash, ...(this.#pool ?? {}) };
  }

  /** The stored form: the hash and whichever halves the record holds. */
  serialize() {
    return {
      hash: this.#hash,
      ...(this.#payment ?? {}),
      ...(this.#contents ?? {}),
      ...(this.#pool ?? {}),
    };
  }
}
