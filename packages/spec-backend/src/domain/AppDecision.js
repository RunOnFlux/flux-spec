/**
 * The fields of a decision, in its stored order.
 */
export const DECISION_FIELDS = Object.freeze(/** @type {const} */ ([
  'hash', 'name', 'height', 'txIndex', 'txid', 'valueSat', 'blockTime', 'type',
  'decision', 'reason', 'fee', 'uuid', 'identity', 'termStart', 'ruleVersion',
]));

/** @typedef {import('./types.js').AppDecisionFields} AppDecisionFields */

/** @type {ReadonlySet<unknown>} */
const DECISIONS = new Set(['applied', 'refused']);
/** @type {ReadonlySet<unknown>} */
const TYPES = new Set(['registration', 'update']);

/** @param {unknown} value @returns {value is string} */
const isText = (value) => typeof value === 'string' && value.length > 0;
/** @param {unknown} value @returns {value is ?string} */
const isTextOrNull = (value) => value === null || isText(value);
/** @param {unknown} value @returns {value is ?number} */
const isNumberOrNull = (value) => value === null || Number.isFinite(value);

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
    const stored = /** @type {Record<string, unknown>} */ (doc);
    const fields = Object.fromEntries(DECISION_FIELDS.map((field) => [field, stored[field] ?? null]));
    return new AppDecision(/** @type {AppDecisionFields} */ (fields));
  }

  /**
   * @param {AppDecisionFields} fields - every field in DECISION_FIELDS
   */
  constructor(fields) {
    /** @type {Record<string, unknown>} */
    const f = Object.fromEntries(DECISION_FIELDS.map((field) => [field, fields?.[field] ?? null]));
    const at = isText(f.hash) ? `AppDecision ${f.hash}` : 'AppDecision';
    if (!isText(f.hash)) throw new Error(`${at}: a decision names its message's hash`);
    if (typeof f.name !== 'string' || f.name !== f.name.toLowerCase()) throw new Error(`${at}: the name is lower-cased`);
    if (!Number.isInteger(f.height) || !Number.isInteger(f.txIndex)) throw new Error(`${at}: a decision has its chain position`);
    if (!isText(f.txid) || !Number.isFinite(f.valueSat)) throw new Error(`${at}: a decision has its payment`);
    if (!isNumberOrNull(f.blockTime)) throw new Error(`${at}: blockTime is a time or null`);
    if (!TYPES.has(f.type)) throw new Error(`${at}: type is registration or update`);
    if (!DECISIONS.has(f.decision)) throw new Error(`${at}: a decision is applied or refused`);
    if (!isTextOrNull(f.fee) || (f.fee !== null && !/^\d+$/.test(f.fee))) throw new Error(`${at}: fee is a decimal string or null`);
    if (!Number.isInteger(f.ruleVersion)) throw new Error(`${at}: a decision states its rule version`);
    if (!isNumberOrNull(f.termStart)) throw new Error(`${at}: termStart is a time or null`);
    if (f.decision === 'applied') {
      if (f.reason !== null) throw new Error(`${at}: an applied decision has no reason`);
      if (!isText(f.uuid) || !isText(f.identity)) throw new Error(`${at}: an applied decision names its app`);
    } else {
      if (!isText(f.reason)) throw new Error(`${at}: a refused decision states its reason`);
      if (f.uuid !== null || f.identity !== null || f.termStart !== null) {
        throw new Error(`${at}: a refused decision names no app and starts no term`);
      }
    }
    this.#fields = Object.freeze(/** @type {AppDecisionFields} */ (f));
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
