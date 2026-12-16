'use strict';

/**
 * Every encrypted v8 message on chain is priced exactly as the network prices it.
 *
 * NO NODE NEEDED. The network prices an encrypted v8 spec from its wire form,
 * whose component list is empty, on every node — none decrypts to price. So a
 * node that can decrypt and one that cannot must reach the same fee, and that
 * fee is the network's. The oracle below is the network's own arithmetic
 * (FluxOS `appPricePerMonth` for a v4+ spec, then the promotion's expire
 * multiplier, ceiling and minimum), run over the raw wire document; the engine
 * is run over the deserialized sealed spec it becomes.
 *
 *   FLUX_SPEC_INTEGRATION=1 npx mocha --timeout 600000 --exit \
 *     test/integration/encrypted-v8-pricing.test.js
 */

const { expect } = require('chai');
const fs = require('fs');
const path = require('path');
const { load } = require('../../src/index.cjs');

const CORPUS = process.env.FLUX_SPEC_CORPUS
  || path.join(__dirname, '..', '..', '..', 'spec-backend', 'test', 'fixtures', 'all-messages.json');
const ENABLED = process.env.FLUX_SPEC_INTEGRATION === '1';

/** The chain's price cards, as the network holds them. */
const CHAIN_RATES = [
  { height: -1, cpu: 3, ram: 1, hdd: 0.5, minPrice: 1, port: 2, scope: 6, staticip: 3 },
  { height: 983000, cpu: 0.3, ram: 0.1, hdd: 0.05, minPrice: 0.1, port: 2, scope: 6, staticip: 3 },
  { height: 1004000, cpu: 0.06, ram: 0.02, hdd: 0.01, minPrice: 0.01, port: 2, scope: 6, staticip: 3 },
  { height: 1288000, cpu: 0.15, ram: 0.05, hdd: 0.02, minPrice: 0.01, port: 2, scope: 6, staticip: 3 },
  { height: 1594832, cpu: 0.15, ram: 0.05, hdd: 0.02, minPrice: 0.01, port: 1.5, scope: 6, staticip: 3 },
  {
    height: 1597156, cpu: 0.03, ram: 0.01, hdd: 0.004, minPrice: 0.01, port: 0.4, scope: 0.8, staticip: 0.4,
  },
];
const APPLY_MINIMUM_FOR_EXTRA_INSTANCES = 1890000;
const DAEMON_PON_FORK = 2020000;
const ENTERPRISE_PORTS = ['0-1023', 8080, 8081, 8443, 6667];

function isPortEnterprise(port) {
  return ENTERPRISE_PORTS.some((p) => {
    if (typeof p === 'string') {
      const [a, b] = p.split('-').map(Number);
      return +port >= a && +port <= b;
    }
    return p === +port;
  });
}

/** The network's monthly price for a v4+ wire spec. The chain's cards carry no USD floor. */
function networkMonthlyPrice(doc, height) {
  const card = CHAIN_RATES.filter((c) => c.height < height).at(-1);
  let cpu = 0;
  let ram = 0;
  let hdd = 0;
  let enterprisePorts = 0;
  for (const component of doc.compose) {
    cpu += component.cpu;
    ram += component.ram;
    hdd += component.hdd;
    enterprisePorts += component.ports.filter(isPortEnterprise).length;
  }
  let total = cpu * card.cpu * 10 + (ram * card.ram) / 100 + hdd * card.hdd;
  if ((doc.nodes && doc.nodes.length) || doc.enterprise) total += card.scope;
  if (doc.staticip) total += card.staticip;
  total += enterprisePorts * card.port;
  let price = Number(Math.ceil((total / 3) * 100) / 100);
  const extra = doc.instances - 1;
  if (extra > 0 && height >= APPLY_MINIMUM_FOR_EXTRA_INSTANCES) {
    if (price < 0.50 && extra > 2) price += extra * 0.50;
    else price = (Math.ceil(price * extra * 100) + Math.ceil(price * 100)) / 100;
  }
  return { price, card };
}

/** The network's registration fee in satoshis, as its promotion computes it. */
function networkRegistrationFee(doc, height) {
  const { price, card } = networkMonthlyPrice(doc, height);
  const defaultExpire = height >= DAEMON_PON_FORK ? 88000 : 22000;
  let fee = price * ((doc.expire || defaultExpire) / defaultExpire);
  fee = Math.ceil(fee * 100) / 100;
  if (fee < card.minPrice) fee = card.minPrice;
  return BigInt(Math.round(fee * 1e8));
}

(ENABLED ? describe : describe.skip)('encrypted v8 messages price as the network prices them', function encryptedV8() {
  this.timeout(600000);
  let result;

  before(async () => {
    const spec = await load();
    const engine = new spec.LegacyPricingEngine({ chainRates: CHAIN_RATES });
    const messages = JSON.parse(fs.readFileSync(CORPUS, 'utf8'));
    result = { encrypted: 0, withEmptyCompose: 0, disagreements: [] };

    for (const message of messages) {
      const doc = message.appSpecifications || message.zelAppSpecifications;
      if (!doc || !doc.enterprise) continue;
      const sealed = spec.deserializeSpec(doc, { chain: spec.Chain.MAIN });
      if (!sealed.isEncrypted) continue;
      result.encrypted += 1;
      if (Array.isArray(doc.compose) && doc.compose.length === 0) result.withEmptyCompose += 1;

      const ours = engine.registrationFee(sealed, message.height);
      const network = networkRegistrationFee(doc, message.height);
      if (ours !== network) {
        result.disagreements.push({ height: message.height, ours: String(ours), network: String(network) });
      }
    }
  });

  it('reads every encrypted message, and each carries the empty component list the network prices', () => {
    // The corpus as of 2026-12-16; permanent messages are never removed.
    expect(result.encrypted).to.be.at.least(15205);
    expect(result.withEmptyCompose).to.equal(result.encrypted);
  });

  it('agrees with the network on every registration fee', () => {
    expect(result.disagreements).to.deep.equal([]);
  });
});
