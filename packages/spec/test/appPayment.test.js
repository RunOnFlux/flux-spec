import { expect } from 'chai';
import {
  APP_PAYMENT_ADDRESSES, APP_PAYMENTS_FROM, appPaymentAddress, appPaymentOutputs,
} from '../src/appPayment.js';
import { Chain } from '../src/Chain.js';

// Every mainnet address and height below is a pinned literal: which payments a
// mainnet node counts must not move.
const MAIN = Chain.MAIN;
const HASH = 'a'.repeat(64);

describe('APP_PAYMENT_ADDRESSES', () => {
  it('adds each mainnet address at its height and keeps the ones before it', () => {
    expect(APP_PAYMENT_ADDRESSES.at(MAIN, 1299999)).to.deep.equal(['t1LUs6quf7TB2zVZmexqPQdnqmrFMGZGjV6']);
    expect(APP_PAYMENT_ADDRESSES.at(MAIN, 1300000)).to.deep.equal([
      't1LUs6quf7TB2zVZmexqPQdnqmrFMGZGjV6', 't3aGJvdtd8NR6GrnqnRuVEzH6MbrXuJFLUX',
    ]);
    expect(APP_PAYMENT_ADDRESSES.at(MAIN, 1669999)).to.have.length(2);
    expect(APP_PAYMENT_ADDRESSES.at(MAIN, 1670000)).to.deep.equal([
      't1LUs6quf7TB2zVZmexqPQdnqmrFMGZGjV6', 't3aGJvdtd8NR6GrnqnRuVEzH6MbrXuJFLUX', 't3NryfAQLGeFs9jEoeqsxmBN2QLRaRKFLUX',
    ]);
  });

  it('gives labnet its one address from genesis, and the harness mainnet\'s', () => {
    expect(APP_PAYMENT_ADDRESSES.at(Chain.LABNET, 0)).to.deep.equal(['tmRj9rspfGbyuhVZvupXNttvP4j9YmzWbkv']);
    expect(APP_PAYMENT_ADDRESSES.at(Chain.HARNESS, 2000000)).to.deep.equal(APP_PAYMENT_ADDRESSES.at(MAIN, 2000000));
  });

  it('cannot be changed by a caller', () => {
    expect(() => APP_PAYMENT_ADDRESSES.at(MAIN, 2000000).push('t1x')).to.throw(TypeError);
  });
});

describe('APP_PAYMENTS_FROM', () => {
  it('starts at 694000 on mainnet and 1 on labnet', () => {
    expect(APP_PAYMENTS_FROM.heightOn(MAIN)).to.equal(694000);
    expect(APP_PAYMENTS_FROM.heightOn(Chain.LABNET)).to.equal(1);
  });
});

describe('appPaymentAddress', () => {
  it('is the newest address in force', () => {
    expect(appPaymentAddress(MAIN, 1299999)).to.equal('t1LUs6quf7TB2zVZmexqPQdnqmrFMGZGjV6');
    expect(appPaymentAddress(MAIN, 1300000)).to.equal('t3aGJvdtd8NR6GrnqnRuVEzH6MbrXuJFLUX');
    expect(appPaymentAddress(MAIN, 1670000)).to.equal('t3NryfAQLGeFs9jEoeqsxmBN2QLRaRKFLUX');
    expect(appPaymentAddress(Chain.LABNET, 5)).to.equal('tmRj9rspfGbyuhVZvupXNttvP4j9YmzWbkv');
  });

  it('needs a chain', () => {
    expect(() => appPaymentAddress(undefined, 2000000)).to.throw(TypeError, /a chain is required/);
  });
});

describe('appPaymentOutputs', () => {
  const params = {
    chain: MAIN, height: 2000000, hash: HASH, valueSat: 100000000,
  };

  it('pays the current address and puts the hash last', () => {
    expect(appPaymentOutputs(params)).to.deep.equal([
      { address: 't3NryfAQLGeFs9jEoeqsxmBN2QLRaRKFLUX', valueSat: 100000000 },
      { opReturn: HASH },
    ]);
  });

  it('puts change before the hash', () => {
    const outputs = appPaymentOutputs({ ...params, change: { address: 't1owner', valueSat: 5000 } });
    expect(outputs).to.deep.equal([
      { address: 't3NryfAQLGeFs9jEoeqsxmBN2QLRaRKFLUX', valueSat: 100000000 },
      { address: 't1owner', valueSat: 5000 },
      { opReturn: HASH },
    ]);
  });

  it('refuses a hash that is not 64 lowercase hex characters', () => {
    for (const hash of ['a'.repeat(63), 'a'.repeat(65), 'A'.repeat(64), 'g'.repeat(64), 64]) {
      expect(() => appPaymentOutputs({ ...params, hash }), String(hash)).to.throw(TypeError, /hash must be/);
    }
  });

  it('refuses an amount that is not a positive whole number of satoshis', () => {
    for (const valueSat of [0, -1, 1.5, '100']) {
      expect(() => appPaymentOutputs({ ...params, valueSat }), String(valueSat)).to.throw(TypeError, /valueSat must be/);
    }
  });

  it('refuses change without an address or a positive whole amount', () => {
    for (const change of [{ valueSat: 5 }, { address: 't1owner', valueSat: 0 }, { address: 't1owner', valueSat: 0.5 }, {}]) {
      expect(() => appPaymentOutputs({ ...params, change }), JSON.stringify(change)).to.throw(TypeError, /change must be/);
    }
  });

  it('refuses a height before app payments count', () => {
    expect(() => appPaymentOutputs({ ...params, height: 693999 })).to.throw(/count from height 694000/);
    expect(appPaymentOutputs({ ...params, height: 694000 })[0]?.address).to.equal('t1LUs6quf7TB2zVZmexqPQdnqmrFMGZGjV6');
  });

  it('needs a chain', () => {
    expect(() => appPaymentOutputs({ ...params, chain: undefined })).to.throw(TypeError, /a chain is required/);
  });
});
