import { Activation, HeightSchedule } from './Activation.js';
import { requireChain } from './Chain.js';
import { present } from './present.js';

const MAIN_FIRST = 't1LUs6quf7TB2zVZmexqPQdnqmrFMGZGjV6';
const MAIN_MULTISIG = 't3aGJvdtd8NR6GrnqnRuVEzH6MbrXuJFLUX';
const MAIN_MULTISIG_B = 't3NryfAQLGeFs9jEoeqsxmBN2QLRaRKFLUX';

/**
 * The addresses an app payment counts toward, on each network. Each address
 * joins the ones before it, and a deployment pays the newest.
 */
export const APP_PAYMENT_ADDRESSES = new HeightSchedule({
  main: [
    { from: 0, value: Object.freeze([MAIN_FIRST]) },
    { from: 1300000, value: Object.freeze([MAIN_FIRST, MAIN_MULTISIG]) },
    // consensus: app-payment-addresses
    { from: 1670000, value: Object.freeze([MAIN_FIRST, MAIN_MULTISIG, MAIN_MULTISIG_B]) },
  ],
  labnet: [{ from: 0, value: Object.freeze(['tmRj9rspfGbyuhVZvupXNttvP4j9YmzWbkv']) }],
});

// consensus: app-payments-from
/** The height app payments count from, on each network. */
export const APP_PAYMENTS_FROM = new Activation({ main: 694000, labnet: 1 });

const MESSAGE_HASH = /^[0-9a-f]{64}$/;

/**
 * The address a deployment pays at a height.
 *
 * @param {import('./Chain.js').Chain} chain
 * @param {number} height
 * @returns {string}
 */
export function appPaymentAddress(chain, height) {
  requireChain(chain, 'appPaymentAddress');
  return present(APP_PAYMENT_ADDRESSES.at(chain, height).at(-1), 'the newest app payment address');
}

/**
 * The outputs of the transaction that pays for an app message, in order.
 *
 * A node reads the message hash from the transaction's last output that has a
 * script, and every payment output has one, so the hash's OP_RETURN is last and
 * change comes before it.
 *
 * @param {object} params
 * @param {import('./Chain.js').Chain} params.chain
 * @param {number} params.height - the height the transaction is built at
 * @param {string} params.hash - the message hash, 64 lowercase hex characters
 * @param {number} params.valueSat - the amount paid, in satoshis
 * @param {{address: string, valueSat: number}|null} [params.change]
 * @returns {Array<{address: string, valueSat: number}|{opReturn: string}>} `opReturn`
 *   is the hash, carried as its ASCII text
 */
export function appPaymentOutputs({
  chain, height, hash, valueSat, change = null,
}) {
  requireChain(chain, 'appPaymentOutputs');
  if (typeof hash !== 'string' || !MESSAGE_HASH.test(hash)) {
    throw new TypeError(`appPaymentOutputs: hash must be 64 lowercase hex characters, got ${hash}`);
  }
  if (!Number.isSafeInteger(valueSat) || valueSat <= 0) {
    throw new TypeError(`appPaymentOutputs: valueSat must be a positive integer, got ${valueSat}`);
  }
  if (height < (APP_PAYMENTS_FROM.heightOn(chain) ?? 0)) {
    throw new Error(`appPaymentOutputs: app payments count from height ${APP_PAYMENTS_FROM.heightOn(chain)}, got ${height}`);
  }
  /** @type {Array<{address: string, valueSat: number}|{opReturn: string}>} */
  const outputs = [{ address: appPaymentAddress(chain, height), valueSat }];
  if (change !== null) {
    if (typeof change?.address !== 'string' || !Number.isSafeInteger(change.valueSat) || change.valueSat <= 0) {
      throw new TypeError('appPaymentOutputs: change must be {address, valueSat} with a positive integer valueSat');
    }
    outputs.push({ address: change.address, valueSat: change.valueSat });
  }
  outputs.push({ opReturn: hash });
  return outputs;
}
