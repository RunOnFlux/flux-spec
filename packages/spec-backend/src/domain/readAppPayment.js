import { APP_PAYMENT_ADDRESSES, APP_PAYMENTS_FROM, requireChain } from '@runonflux/flux-spec';

/**
 * The text an output's script carries after `OP_RETURN`: each hex byte as a
 * character, up to the first zero byte. Empty for a script with no OP_RETURN.
 *
 * @param {string} asm
 * @returns {string}
 */
function scriptMessage(asm) {
  const parts = asm.split('OP_RETURN ', 2);
  let message = '';
  if (parts[1]) {
    const hex = parts[1];
    for (let k = 0; k < hex.length && hex.slice(k, k + 2) !== '00'; k += 2) {
      message += String.fromCharCode(parseInt(hex.slice(k, k + 2), 16));
    }
  }
  return message;
}

/**
 * The app payment a mined transaction makes, as a message record's payment half
 * holds it (`PAYMENT_FIELDS`), or null when it makes none.
 *
 * A transaction pays for an app message when its version is 1 to 4, its
 * outputs to the app payment addresses in force at its height add up to at
 * least the minimum price of the rate card in force there, its last output that
 * has a script is an OP_RETURN carrying a 64-character message hash, and it is
 * mined at or after the height app payments count from. Whether the amount
 * covers that message's price, and whether an earlier payment of the same hash
 * stands, are judged elsewhere.
 *
 * @param {import('./types.js').VerboseTransaction} tx - a verbose transaction: `txid`, `version`, and `vout`
 *   entries with `valueSat` and `scriptPubKey` (`addresses`, `asm`)
 * @param {object} block
 * @param {import('@runonflux/flux-spec').Chain} block.chain
 * @param {number} block.height - the height the transaction is mined at
 * @param {number} block.txIndex - its position in that block
 * @param {?number} block.blockTime - that block's time, in seconds
 * @param {ReadonlyArray<{height: number, minPrice: number}>} block.priceCards - the v1-v8
 *   rate cards, oldest first; the card in force is the last one below the height
 * @returns {?Required<Omit<import('./types.js').ScannedPayment, 'voided'>>}
 */
export function readAppPayment(tx, {
  chain, height, txIndex, blockTime, priceCards,
}) {
  requireChain(chain, 'readAppPayment');
  if (!Number.isSafeInteger(height) || height < 0) {
    throw new TypeError(`readAppPayment: height must be a non-negative integer, got ${height}`);
  }
  if (!(tx.version > 0 && tx.version < 5)) return null;

  const receivers = APP_PAYMENT_ADDRESSES.at(chain, height);
  let value = 0;
  let hash = '';
  for (const output of tx.vout) {
    const script = output.scriptPubKey;
    const [address] = script.addresses ?? [];
    if (address !== undefined && receivers.includes(address)) value += output.valueSat;
    // consensus: app-payment-hash-last-output
    if (script.asm) hash = scriptMessage(script.asm);
  }
  if (value === 0) return null;

  const card = priceCards.filter((entry) => entry.height < height).at(-1);
  if (!card) throw new Error(`readAppPayment: no rate card is in force at height ${height}`);
  if (value < card.minPrice * 1e8 || hash.length !== 64 || !APP_PAYMENTS_FROM.isActive(chain, height)) return null;

  return {
    txid: tx.txid, height, txIndex, hash, value, blockTime,
  };
}
