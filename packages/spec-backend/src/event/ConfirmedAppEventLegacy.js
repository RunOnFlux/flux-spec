import { SignedAppEventLegacy, signedLegacyFields } from './SignedAppEventLegacy.js';
import { assertLegacyMessageBounds } from './eventBounds.js';

/** @typedef {import('../spec/types.js').LegacyReadContext} LegacyReadContext */
/** @typedef {import('./types.js').StoredLegacyMessage} StoredLegacyMessage */
/** @typedef {import('./types.js').ConfirmedLegacyMessage} ConfirmedLegacyMessage */
/** @typedef {import('./types.js').ConfirmedLegacyFields} ConfirmedLegacyFields */
/** @typedef {import('./types.js').RegistrationFields} RegistrationFields */

/**
 * ConfirmedAppEventLegacy — a v1-v8 message whose payment the chain confirmed:
 * the signed message plus the transaction that paid for it, its height and
 * its value. This is what is stored permanently and replayed to rebuild app
 * state. Frozen and read-only.
 */
export class ConfirmedAppEventLegacy extends SignedAppEventLegacy {
  /** @type {string} */
  #txid;
  /** @type {number} */
  #height;
  /** @type {number} */
  #valueSat;

  /**
   * Construct from a permanent message document. The spec is judged at the
   * message's own height, on the chain given.
   *
   * @param {StoredLegacyMessage & {txid: string, height: number, valueSat: number}} doc - the
   *   message document with its txid, height and valueSat
   * @param {LegacyReadContext} [context] - the chain the message is on, required
   * @returns {ConfirmedAppEventLegacy}
   */
  static deserialize(doc, context = {}) {
    assertLegacyMessageBounds(doc);
    return new ConfirmedAppEventLegacy({
      ...signedLegacyFields(doc, context),
      txid: doc.txid,
      height: doc.height,
      valueSat: doc.valueSat,
    });
  }

  /** @param {ConfirmedLegacyFields} fields */
  constructor({ txid, height, valueSat, ...signed }) {
    super(signed);
    this.#txid = txid;
    this.#height = height;
    this.#valueSat = valueSat;
    Object.freeze(this);
  }

  get txid() { return this.#txid; }
  get height() { return this.#height; }
  get valueSat() { return this.#valueSat; }

  /**
   * Project to a RegisteredSpec (the "current state" of this app).
   * Used when replaying events to rebuild globalAppsInformation.
   *
   * @returns {RegistrationFields}
   */
  toRegisteredSpec() {
    return {
      spec: this.spec,
      hash: this.hash,
      height: this.#height,
    };
  }

  /**
   * The message with the chain facts of its payment, for permanent storage.
   * @returns {ConfirmedLegacyMessage}
   */
  serialize() {
    return {
      ...super.serialize(),
      txid: this.#txid,
      height: this.#height,
      valueSat: this.#valueSat,
    };
  }
}
