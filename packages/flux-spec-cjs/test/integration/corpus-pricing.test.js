'use strict';

/**
 * Every permanent message on chain, priced — not every live app.
 *
 * NO NODE NEEDED. A node prices a register message to put the app in its
 * registry, so a message this library cannot price is an app the network
 * disagrees about.
 *
 * The rate card is pinned rather than collected: the question is whether a
 * price can be produced, not whether it matches the network's.
 *
 *   FLUX_SPEC_INTEGRATION=1 npx mocha --timeout 600000 --exit \
 *     test/integration/corpus-pricing.test.js
 */

const { expect } = require('chai');
const fs = require('fs');
const path = require('path');
const { load } = require('../../src/index.cjs');

const CORPUS = process.env.FLUX_SPEC_CORPUS
  || path.join(__dirname, '..', '..', '..', 'spec-backend', 'test', 'fixtures', 'all-messages.json');
const ENABLED = process.env.FLUX_SPEC_INTEGRATION === '1';

/** The chain's own card. No `minUSDPrice` — the chain's cards do not carry one. */
const CHAIN_RATES = [{
  height: 0, cpu: 0.03, ram: 0.0006, hdd: 0.0015, port: 2, scope: 4, staticip: 3, minPrice: 0.01,
}];
const USD_RATES = {
  ...CHAIN_RATES[0], minUSDPrice: 0.99, multiplier: 1, fluxmultiplier: 1,
};

/**
 * Counts, pinned: they move when the corpus is refetched, and they stop this
 * file passing over an empty list.
 */
const EXPECTED = {
  messages: 82952,
  cleartext: 67747,
  encrypted: 15205,
  // Messages whose mount DSL this library cannot read. They price regardless:
  // `sizeGb` is the component's `hdd` and never came from the parse. The
  // submission door refuses this shape; the chain door cannot.
  unreadableLayout: 1441,
};

(ENABLED ? describe : describe.skip)('the whole corpus prices', function corpusPricing() {
  this.timeout(600000);

  let counts;

  before(async () => {
    if (!fs.existsSync(CORPUS)) {
      throw new Error(`corpus fixture not found at ${CORPUS} — run `
        + '`npm run fetch-fixtures` in packages/spec-backend');
    }
    const spec = await load();
    const messages = JSON.parse(fs.readFileSync(CORPUS, 'utf8'));
    const engine = new spec.LegacyPricingEngine({
      chainRates: CHAIN_RATES, usdRates: USD_RATES, fluxUsdRate: 0.5,
    });

    counts = {
      messages: messages.length,
      cleartext: 0,
      encrypted: 0,
      unreadableLayout: 0,
      priced: 0,
      quoted: 0,
      failures: [],
    };

    for (const message of messages) {
      const doc = message.appSpecifications || message.zelAppSpecifications;
      if (!doc) continue;

      let instance;
      try {
        instance = spec.deserializeSpec(doc, { chain: spec.Chain.MAIN });
      } catch (error) {
        counts.failures.push({ stage: 'deserialize', height: message.height });
        continue;
      }

      if (instance.isEncrypted) { counts.encrypted += 1; continue; }
      counts.cleartext += 1;

      try {
        for (const component of Object.values(instance.components)) {
          void component.persistentStorage.mounts;
        }
      } catch {
        counts.unreadableLayout += 1;
      }

      try {
        // Satoshis, as a BigInt.
        const fee = engine.registrationFee(instance, message.height);
        if (typeof fee !== 'bigint' || fee < 0n) {
          throw new TypeError(`registrationFee answered ${typeof fee}`);
        }
        counts.priced += 1;
      } catch (error) {
        // The class only: a message's own content does not go in a log.
        counts.failures.push({ stage: 'price', height: message.height, error: error.constructor.name });
      }

      try {
        // The display path: the chain floor and the owner's quote, which read
        // the sync mode for the standby discount and must never need the layout.
        const floor = engine.chainFloorPrice(instance, { height: message.height });
        const quote = engine.quote(instance, { height: message.height });
        if (!Number.isFinite(Number(floor)) || !Number.isFinite(quote.usd)) {
          throw new TypeError('the display path answered a non-number');
        }
        counts.quoted += 1;
      } catch (error) {
        counts.failures.push({ stage: 'quote', height: message.height, error: error.constructor.name });
      }
    }
  });

  it('reads the corpus it claims to cover', () => {
    expect(counts.messages).to.equal(EXPECTED.messages);
    expect(counts.cleartext).to.equal(EXPECTED.cleartext);
    expect(counts.encrypted).to.equal(EXPECTED.encrypted);
  });

  it('prices every cleartext message', () => {
    // Asserted as a count, not as "no failures": zero failures over an empty
    // walk is the same green as a walk that priced everything.
    expect(counts.priced).to.equal(EXPECTED.cleartext);
    expect(counts.failures.map((f) => `${f.stage}@${f.height}`)).to.deep.equal([]);
  });

  it('quotes every cleartext message on the display path', () => {
    expect(counts.quoted).to.equal(EXPECTED.cleartext);
  });

  it('prices the messages whose mount layout it cannot read', () => {
    // The size never depends on the layout.
    expect(counts.unreadableLayout).to.equal(EXPECTED.unreadableLayout);
    expect(counts.unreadableLayout).to.be.greaterThan(0);
  });
});
