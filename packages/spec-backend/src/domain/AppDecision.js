import { fromKeys } from '@runonflux/flux-spec/internal';
import {
  readRecord, required, orNull, isString, isText, isInteger,
} from '../provider/fieldChecks.js';

/**
 * The fields of a decision, in its stored order.
 */
export const DECISION_FIELDS = Object.freeze(/** @type {const} */ ([
  'hash', 'name', 'height', 'txIndex', 'txid', 'valueSat', 'blockTime', 'type',
  'decision', 'reason', 'fee', 'uuid', 'identity', 'termStart', 'ruleVersion',
]));

/** @import { AppDecisionFields } from './types.js' */
/** @import { FieldChecks } from '../provider/fieldChecks.js' */

/** @param {unknown} value @returns {value is number} */
const isFinite = (value) => Number.isFinite(value);
/** @param {unknown} value @returns {value is 'registration'|'update'} */
const isType = (value) => value === 'registration' || value === 'update';
/** @param {unknown} value @returns {value is 'applied'|'refused'} */
const isDecision = (value) => value === 'applied' || value === 'refused';
const isTextOrNull = orNull(isText);
const isFiniteOrNull = orNull(isFinite);

/**
 * The check for each field of a decision's stored form. A stored decision
 * holds every field; the constructor judges how they fit together.
 * @type {FieldChecks<AppDecisionFields>}
 */
export const DECISION_CHECKS = Object.freeze({
  hash: required(isText),
  name: required(isString),
  height: required(isInteger),
  txIndex: required(isInteger),
  txid: required(isText),
  valueSat: required(isFinite),
  blockTime: required(isFiniteOrNull),
  type: required(isType),
  decision: required(isDecision),
  reason: required(orNull(isString)),
  fee: required(isTextOrNull),
  uuid: required(orNull(isString)),
  identity: required(orNull(isString)),
  termStart: required(isFiniteOrNull),
  ruleVersion: required(isInteger),
});

/**
 * The network's verdict on one paid app message: applied, carrying the app it
 * belongs to and the term it starts, or refused with its reason. Made by
 * decideName under a rule version, at the message's chain position.
 *
 *   hash, name          the message, and the name it is decided under, lower-cased;
 *                       the empty name for a message whose spec states none it can read
 *   height, txIndex,    the payment's chain position and transaction
 *   txid, valueSat,
 *   blockTime           its block's time in seconds, null when the scan has none
 *   type                registration or update
 *   decision            applied or refused
 *   reason              why a refused message was refused; null when applied
 *   fee                 the fee in satoshis it was judged against, as a decimal
 *                       string; null where none was reached
 *   uuid, identity      the app an applied message belongs to; null when refused
 *   termStart           the time an applied message's term starts; null for a
 *                       v1-v8 term, which is counted in heights
 *   ruleVersion         the rule version it was made under
 */
export class AppDecision {
  /** @type {Readonly<AppDecisionFields>} */
  #fields;

  /**
   * The decision a stored form holds.
   * @param {object} doc
   * @returns {AppDecision}
   */
  static deserialize(doc) {
    if (!doc || typeof doc !== 'object') throw new Error('AppDecision: a decision is an object');
    const hash = Reflect.get(doc, 'hash');
    return new AppDecision(readRecord(doc, DECISION_CHECKS, typeof hash === 'string' ? `AppDecision ${hash}` : 'AppDecision'));
  }

  /**
   * @param {AppDecisionFields} fields - every field in DECISION_FIELDS
   */
  constructor(fields) {
    const f = fromKeys(DECISION_FIELDS, (field) => fields?.[field] ?? null);
    const at = isText(f.hash) ? `AppDecision ${f.hash}` : 'AppDecision';
    if (!isText(f.hash)) throw new Error(`${at}: a decision names its message's hash`);
    if (typeof f.name !== 'string' || f.name !== f.name.toLowerCase()) throw new Error(`${at}: the name is lower-cased`);
    if (!isInteger(f.height) || !isInteger(f.txIndex)) throw new Error(`${at}: a decision has its chain position`);
    if (!isText(f.txid) || !isFinite(f.valueSat)) throw new Error(`${at}: a decision has its payment`);
    if (!isFiniteOrNull(f.blockTime)) throw new Error(`${at}: blockTime is a time or null`);
    if (!isType(f.type)) throw new Error(`${at}: type is registration or update`);
    if (!isDecision(f.decision)) throw new Error(`${at}: a decision is applied or refused`);
    if (!isTextOrNull(f.fee) || (f.fee !== null && !/^\d+$/.test(f.fee))) throw new Error(`${at}: fee is a decimal string or null`);
    if (!isInteger(f.ruleVersion)) throw new Error(`${at}: a decision states its rule version`);
    if (!isFiniteOrNull(f.termStart)) throw new Error(`${at}: termStart is a time or null`);
    if (f.decision === 'applied') {
      if (f.reason !== null) throw new Error(`${at}: an applied decision has no reason`);
      if (!isText(f.uuid) || !isText(f.identity)) throw new Error(`${at}: an applied decision names its app`);
    } else {
      if (!isText(f.reason)) throw new Error(`${at}: a refused decision states its reason`);
      if (f.uuid !== null || f.identity !== null || f.termStart !== null) {
        throw new Error(`${at}: a refused decision names no app and starts no term`);
      }
    }
    this.#fields = Object.freeze({
      hash: f.hash,
      name: f.name,
      height: f.height,
      txIndex: f.txIndex,
      txid: f.txid,
      valueSat: f.valueSat,
      blockTime: f.blockTime,
      type: f.type,
      decision: f.decision,
      reason: f.reason,
      fee: f.fee,
      uuid: f.uuid,
      identity: f.identity,
      termStart: f.termStart,
      ruleVersion: f.ruleVersion,
    });
    Object.freeze(this);
  }

  get hash() { return this.#fields.hash; }

  get name() { return this.#fields.name; }

  get height() { return this.#fields.height; }

  get txIndex() { return this.#fields.txIndex; }

  get txid() { return this.#fields.txid; }

  get valueSat() { return this.#fields.valueSat; }

  get blockTime() { return this.#fields.blockTime; }

  get type() { return this.#fields.type; }

  get decision() { return this.#fields.decision; }

  get reason() { return this.#fields.reason; }

  get fee() { return this.#fields.fee; }

  get uuid() { return this.#fields.uuid; }

  get identity() { return this.#fields.identity; }

  get termStart() { return this.#fields.termStart; }

  get ruleVersion() { return this.#fields.ruleVersion; }

  /** @returns {boolean} */
  get isApplied() { return this.#fields.decision === 'applied'; }

  /**
   * The stored form: every field, in DECISION_FIELDS order.
   * @returns {AppDecisionFields}
   */
  serialize() {
    return { ...this.#fields };
  }
}
