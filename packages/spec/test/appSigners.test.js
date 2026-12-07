import { expect } from 'chai';
import { Chain } from '../src/Chain.js';
import { APP_SUPPORT_SIGNERS, APP_EXTEND_SIGNERS, isLegacyMarketplaceName } from '../src/appSigners.js';
import { APP_PAYMENT_ADDRESSES } from '../src/appPayment.js';
import { V9_ACTIVATION } from '../src/v9Activation.js';

const LAB_SIGNER = '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm';

describe('app signers on mainnet', () => {
  it('names no support address before 1851659, one from it, five from 2951000', () => {
    expect(APP_SUPPORT_SIGNERS.at(Chain.MAIN, 1851658)).to.deep.equal([]);
    expect(APP_SUPPORT_SIGNERS.at(Chain.MAIN, 1851659)).to.deep.equal(['16iJqiVbHptCx87q6XQwNpKdgEZnFtKcyP']);
    expect(APP_SUPPORT_SIGNERS.at(Chain.MAIN, 2950999)).to.have.length(1);
    expect(APP_SUPPORT_SIGNERS.at(Chain.MAIN, 2951000)).to.deep.equal([
      '16iJqiVbHptCx87q6XQwNpKdgEZnFtKcyP',
      '16dNCFf7nR3nx5iwn2RQMBw6KcJXkE3JC1',
      '15c3aH6y9Koq1Dg1rGXE9Ypn5nL2AbSJCu',
      '1NGqYirE4T9wzd1ZcGrw3HjETiuCkt6Sgy',
      '13hNSga7fSDRYiJ1GWvssxPfTStbqP5LWF',
    ]);
  });

  it('names the extension address from the start', () => {
    expect(APP_EXTEND_SIGNERS.at(Chain.MAIN, 0)).to.deep.equal(['1MCBJn6qsy3YRY2YasdYMYdJcdhy1ev8Rd']);
  });

  it('follows mainnet on the harness chain', () => {
    expect(APP_SUPPORT_SIGNERS.at(Chain.HARNESS, 2951000)).to.equal(APP_SUPPORT_SIGNERS.at(Chain.MAIN, 2951000));
  });
});

describe('a deployment supplying a schedule', () => {
  const supplied = { appSupportSigners: [{ from: 0, value: Object.freeze([LAB_SIGNER]) }] };

  it('gives labnet no signers until its deployment supplies them', () => {
    expect(APP_SUPPORT_SIGNERS.at(Chain.LABNET, 10)).to.deep.equal([]);
    expect(APP_EXTEND_SIGNERS.at(Chain.LABNET, 10)).to.deep.equal([]);
  });

  it('gives a chain the values its deployment supplies, the same chain otherwise', () => {
    const chain = Chain.named('labnet').withSchedules(supplied);
    expect(APP_SUPPORT_SIGNERS.at(chain, 10)).to.deep.equal([LAB_SIGNER]);
    expect(APP_EXTEND_SIGNERS.at(chain, 10)).to.deep.equal([]);
    expect(chain.equals(Chain.LABNET)).to.equal(true);
    expect(APP_SUPPORT_SIGNERS.at(Chain.LABNET, 10)).to.deep.equal([]);
  });

  it('keeps the supplied values through the chain\'s other derivations', () => {
    const keys = { app: 'fYkJ9M6NBKnQxnr8HD3FrYakKr8JM8BRo/wF4MA9/Ss=' };
    const chain = Chain.named('labnet').withSchedules(supplied).withAttestationKeys(keys).withActivations([]);
    expect(APP_SUPPORT_SIGNERS.at(chain, 10)).to.deep.equal([LAB_SIGNER]);
    const harness = Chain.HARNESS.withActivations([[V9_ACTIVATION, 10]]);
    expect(harness.suppliedEntries('appSupportSigners')).to.equal(undefined);
  });

  it('refuses values for a network the schedule defines', () => {
    for (const chain of [Chain.MAIN, Chain.HARNESS]) {
      expect(() => chain.withSchedules(supplied), chain.name).to.throw(/defines its own values for "main"/);
    }
  });

  it('refuses a schedule that is not suppliable, an unknown one, and a second supply', () => {
    expect(APP_PAYMENT_ADDRESSES.name).to.equal(null);
    expect(() => Chain.LABNET.withSchedules({ appPaymentAddresses: [{ from: 0, value: [] }] })).to.throw(/not a schedule a deployment can supply/);
    expect(() => Chain.LABNET.withSchedules({ nonsense: [] })).to.throw(/not a schedule a deployment can supply/);
    const once = Chain.LABNET.withSchedules(supplied);
    expect(() => once.withSchedules(supplied)).to.throw(/already carries "appSupportSigners"/);
  });

  it('checks supplied entries as the schedule checks its own', () => {
    const bad = [
      [{ from: 5, value: Object.freeze([LAB_SIGNER]) }],
      [{ from: 0, value: Object.freeze([LAB_SIGNER]) }, { from: 0, value: Object.freeze([]) }],
      [{ from: 0, value: Object.freeze(['not an address']) }],
      [{ from: 0, value: [LAB_SIGNER] }],
      [],
    ];
    for (const entries of bad) {
      expect(() => Chain.LABNET.withSchedules({ appSupportSigners: entries }), JSON.stringify(entries)).to.throw(TypeError);
    }
  });
});

describe('a v1-v8 marketplace name', () => {
  it('holds a run of digits above 2020-01-01 in milliseconds', () => {
    expect(isLegacyMarketplaceName('app1577836800000'), 'exactly 2020-01-01').to.equal(false);
    expect(isLegacyMarketplaceName('app1577836800001')).to.equal(true);
    expect(isLegacyMarketplaceName('a1b1735018430692c')).to.equal(true);
    expect(isLegacyMarketplaceName('myapp')).to.equal(false);
  });
});
