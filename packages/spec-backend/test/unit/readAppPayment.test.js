import { assert, expect } from 'chai';
import { Chain } from '@runonflux/flux-spec';
import { readAppPayment, PAYMENT_FIELDS } from '../../src/index.js';

// Outputs carry the scripts fluxd really reports: every payment output has an
// `asm`, so a reader that takes the first output with a script, or skips
// outputs without an OP_RETURN, reads a different message than a node does.
const MULTISIG = 't3aGJvdtd8NR6GrnqnRuVEzH6MbrXuJFLUX';
const MULTISIG_B = 't3NryfAQLGeFs9jEoeqsxmBN2QLRaRKFLUX';
const HASH = '4f7c'.repeat(16);
const P2PKH_ASM = 'OP_DUP OP_HASH160 0e8b4d4b2b1f0b0a8f6e1c2d3b4a59687766554e OP_EQUALVERIFY OP_CHECKSIG';
const P2SH_ASM = 'OP_HASH160 55cba7d6b4c2e1f0a9b8c7d6e5f40312a1b2c3d4 OP_EQUAL';
const CARDS = Object.freeze([{ height: -1, minPrice: 1 }, { height: 1500000, minPrice: 0.01 }]);

/** @param {string} text */
const opReturn = (text) => ({ valueSat: 0, scriptPubKey: { asm: `OP_RETURN ${Buffer.from(text, 'ascii').toString('hex')}` } });
/**
 * @param {string} address
 * @param {number} valueSat
 */
const pay = (address, valueSat) => ({ valueSat, scriptPubKey: { addresses: [address], asm: P2SH_ASM } });
/** @param {number} valueSat */
const change = (valueSat) => ({ valueSat, scriptPubKey: { addresses: ['t1owner'], asm: P2PKH_ASM } });

const block = {
  chain: Chain.MAIN, height: 2000000, txIndex: 3, blockTime: 1760000000, priceCards: CARDS,
};
/**
 * @param {import('../../src/domain/types.js').VerboseTransaction['vout']} vout
 * @param {number} [version]
 */
const tx = (vout, version = 4) => ({ txid: 'ab'.repeat(32), version, vout });

describe('readAppPayment', () => {
  it('reads a payment to the current address with the hash last', () => {
    expect(readAppPayment(tx([pay(MULTISIG_B, 1000000), change(5000), opReturn(HASH)]), block)).to.deep.equal({
      txid: 'ab'.repeat(32), height: 2000000, txIndex: 3, hash: HASH, value: 1000000, blockTime: 1760000000,
    });
  });

  it('returns only fields a message record\'s payment half holds', () => {
    const payment = readAppPayment(tx([pay(MULTISIG_B, 1000000), opReturn(HASH)]), block);
    assert.exists(payment);
    expect(Object.keys(payment).every((field) => PAYMENT_FIELDS.some((name) => name === field) || field === 'hash')).to.equal(true);
  });

  it('reads no hash when an output with a script follows the OP_RETURN', () => {
    expect(readAppPayment(tx([pay(MULTISIG_B, 1000000), opReturn(HASH), change(5000)]), block)).to.equal(null);
  });

  it('reads the last OP_RETURN when it is the last output', () => {
    const other = 'b'.repeat(64);
    expect(readAppPayment(tx([pay(MULTISIG_B, 1000000), opReturn(other), opReturn(HASH)]), block)?.hash).to.equal(HASH);
  });

  it('adds up every output to an address in force', () => {
    const vout = [pay(MULTISIG_B, 600000), pay('t1LUs6quf7TB2zVZmexqPQdnqmrFMGZGjV6', 400000), change(1), opReturn(HASH)];
    expect(readAppPayment(tx(vout), block)?.value).to.equal(1000000);
  });

  it('counts an address only from its height', () => {
    const before = { ...block, height: 1669999 };
    expect(readAppPayment(tx([pay(MULTISIG_B, 1000000), opReturn(HASH)]), before)).to.equal(null);
    expect(readAppPayment(tx([pay(MULTISIG_B, 1000000), opReturn(HASH)]), { ...block, height: 1670000 })?.value).to.equal(1000000);
  });

  it('counts nothing paid to any other address', () => {
    expect(readAppPayment(tx([change(1000000), opReturn(HASH)]), block)).to.equal(null);
  });

  it('is no payment when nothing reaches an app address, even at a minimum price of 0', () => {
    const free = { ...block, priceCards: [{ height: -1, minPrice: 0 }] };
    expect(readAppPayment(tx([change(1000000), opReturn(HASH)]), free)).to.equal(null);
  });

  it('needs at least the minimum price of the card in force below its height', () => {
    expect(readAppPayment(tx([pay(MULTISIG_B, 999999), opReturn(HASH)]), block)).to.equal(null);
    expect(readAppPayment(tx([pay(MULTISIG_B, 1000000), opReturn(HASH)]), block)?.value).to.equal(1000000);
    // The card at a height is in force only above it.
    const atCard = { ...block, height: 1500000 };
    expect(readAppPayment(tx([pay(MULTISIG, 99999999), opReturn(HASH)]), atCard)).to.equal(null);
    expect(readAppPayment(tx([pay(MULTISIG, 100000000), opReturn(HASH)]), atCard)?.value).to.equal(100000000);
  });

  it('needs a 64-character message', () => {
    expect(readAppPayment(tx([pay(MULTISIG_B, 1000000), opReturn(HASH.slice(1))]), block)).to.equal(null);
    expect(readAppPayment(tx([pay(MULTISIG_B, 1000000), opReturn(`${HASH}a`)]), block)).to.equal(null);
  });

  it('reads the message up to its first zero byte', () => {
    const asm = `OP_RETURN ${Buffer.from(HASH, 'ascii').toString('hex')}00${Buffer.from('tail', 'ascii').toString('hex')}`;
    const vout = [pay(MULTISIG_B, 1000000), { valueSat: 0, scriptPubKey: { asm } }];
    expect(readAppPayment(tx(vout), block)?.hash).to.equal(HASH);
  });

  it('reads transaction versions 1 to 4 only', () => {
    const vout = [pay(MULTISIG_B, 1000000), opReturn(HASH)];
    expect(readAppPayment(tx(vout, 1), block)).to.not.equal(null);
    expect(readAppPayment(tx(vout, 0), block)).to.equal(null);
    expect(readAppPayment(tx(vout, 5), block)).to.equal(null);
  });

  it('counts nothing before app payments count', () => {
    const vout = [pay('t1LUs6quf7TB2zVZmexqPQdnqmrFMGZGjV6', 100000000), opReturn(HASH)];
    expect(readAppPayment(tx(vout), { ...block, height: 693999 })).to.equal(null);
    expect(readAppPayment(tx(vout), { ...block, height: 694000 })).to.not.equal(null);
  });

  it('reads labnet\'s address on labnet', () => {
    const vout = [pay('tmRj9rspfGbyuhVZvupXNttvP4j9YmzWbkv', 100000000), opReturn(HASH)];
    expect(readAppPayment(tx(vout), { ...block, chain: Chain.LABNET, height: 1 })?.value).to.equal(100000000);
    expect(readAppPayment(tx([pay(MULTISIG_B, 100000000), opReturn(HASH)]), { ...block, chain: Chain.LABNET })).to.equal(null);
  });

  it('refuses a height with no card in force', () => {
    expect(() => readAppPayment(tx([pay(MULTISIG_B, 1000000), opReturn(HASH)]), { ...block, priceCards: [{ height: 3000000, minPrice: 1 }] }))
      .to.throw(/no rate card is in force at height 2000000/);
  });

  it('needs a chain and a whole height', () => {
    const vout = [pay(MULTISIG_B, 1000000), opReturn(HASH)];
    // @ts-expect-error a caller in plain JavaScript can leave the chain out
    expect(() => readAppPayment(tx(vout), { ...block, chain: undefined })).to.throw(TypeError, /a chain is required/);
    expect(() => readAppPayment(tx(vout), { ...block, height: 1.5 })).to.throw(TypeError, /height must be/);
  });
});
