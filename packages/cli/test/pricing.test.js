import { expect } from 'chai';
import { createRequire } from 'module';
import { call, callJson, fixtureFile } from './helpers/callHandler.js';
import { Chain } from '@runonflux/flux-spec';
import { PricingEngine } from '@runonflux/flux-spec-policy';
import {
  policyPrice, policyPriceUpdate, policyInputs, policyDecode, policyEncodePrice,
} from '../src/commands/policy.js';
import {
  formatUsd, formatFlux, loadV9Spec, EXAMPLE_RATES, EXAMPLE_FEES,
} from '../src/policyHelpers.js';

const require = createRequire(import.meta.url);
const v9 = require('../../spec/test/fixtures/synthetic-v9-specs.json');

describe('pricing output', () => {
  const rich = fixtureFile(v9.allOptionalFields);

  // The engine prices in microdollars and converts only `total` to FLUX satoshis, so
  // every other figure is USD and must display as USD.
  describe('units', () => {
    it('formatUsd reads microdollars, formatFlux reads satoshis', () => {
      expect(formatUsd(30000000)).to.equal('$30.00');
      expect(formatUsd(1000000)).to.equal('$1.00');
      expect(formatFlux(100000000)).to.equal('1.00000000');
    });

    it('shows commodity and feature money as USD, not FLUX', async () => {
      const { status, stdout } = await call(policyPrice, rich, { height: '0' });
      expect(status).to.equal(0);
      expect(stdout, 'commodity subtotals are USD').to.match(/cpu:\s+\d+ units × \$/);
      expect(stdout).to.match(/subtotal:\s+\$/);
    });
  });

  // The display is derived from the breakdown, so every registry feature appears.
  describe('feature coverage', () => {
    it('lists every feature the engine priced, grouped', async () => {
      const { stdout } = await call(policyPrice, rich, { height: '0' });
      for (const key of ['httpLb', 'tcpLb', 'dnsLb', 'customDomains', 'managedCerts',
        'backendTls', 'stickySessions', 'dataCenter', 'geoRestrict', 'namedReplicas',
        'encryptedSpec', 'gracefulShutdown', 'preStop', 'telemetry', 'mesh',
        'contentBlobs', 'networkSharing', 'contentSlots', 'sync']) {
        expect(stdout, `feature "${key}" missing from the breakdown`).to.include(key);
      }
      for (const group of ['loadBalancing', 'placement', 'security', 'lifecycle', 'platform', 'storage']) {
        expect(stdout, `group "${group}" missing`).to.include(group);
      }
    });
  });

  describe('the FLUX total', () => {
    // Without an oracle rate the engine falls back to the minPriceFluxSats backstop,
    // which the example rates set to zero — printing "0.00000000 FLUX" would read as a
    // free app rather than as a missing input.
    it('says the rate is missing rather than printing a zero total', async () => {
      const { stdout } = await call(policyPrice, rich, { height: '0' });
      expect(stdout).to.match(/--flux-usd-price-e4/);
      expect(stdout).to.not.match(/total:\s+0\.00000000 FLUX/);
    });

    it('converts to FLUX when given a rate', async () => {
      const { stdout } = await call(policyPrice, rich, { height: '0', fluxUsdPriceE4: '387' });
      expect(stdout).to.match(/FLUX\/USD:\s+387/);
      expect(stdout).to.match(/total:\s+[\d]+\.\d{8} FLUX/);
    });
  });

  // extractPricingInputs rejects a call that omits isEncrypted rather than guessing,
  // because encryption carries its own fee.
  describe('policy inputs', () => {
    it('runs, and reports the encryption state pricing depends on', async () => {
      const { status, json } = await callJson(policyInputs, rich, { json: true });
      expect(status).to.equal(0);
      expect(json).to.have.property('cpuUnits');
      expect(json.isEncrypted, 'cleartext fixture').to.not.equal(true);
    });

    it('counts a named replica\'s port in the tier its override moves it to', async () => {
      const doc = structuredClone(v9.componentParts);
      doc.components.store.replicaOverrides = { p2: { ports: { api: { hostPort: 443 } } } };
      const { status, json } = await callJson(policyInputs, fixtureFile(doc), { json: true });
      expect(status).to.equal(0);
      expect(json).to.include({ stdPortCount: 14, premPortCount: 1 });
    });
  });

  // A real oracle message from the chain, so the scale is pinned to what is actually
  // published rather than to this tool's own help text: 387 => $0.0387 per FLUX.
  describe('a real on-chain rate message', () => {
    const ORACLE_RATE_PAYLOAD = '036a684e6b00000183';

    it('decodes to the published rate and scale', async () => {
      const { status, stdout } = await call(policyDecode, ORACLE_RATE_PAYLOAD, {});
      expect(status).to.equal(0);
      expect(stdout).to.match(/rate/);
      expect(stdout).to.include('387');
      expect(stdout, 'fluxUsdPriceE4 is USD x 10000').to.include('$0.0387');
    });
  });
});

// The modifiers file is what PriceModifierHistory.resolveAt gives at a moment,
// so the CLI's price is the network's when it is given the values in force.
describe('policy price --modifiers', () => {
  // A one-year term over five instances: a duration bucket and an instance tier apply.
  const MODIFIERS = {
    durationBucket1MinSeconds: 7776000,
    durationBucket1DiscountBp: 300,
    durationBucket2MinSeconds: 15552000,
    durationBucket2DiscountBp: 600,
    durationBucket3MinSeconds: 31536000,
    durationBucket3DiscountBp: 1200,
    instanceTier1Breakpoint: 5,
    instanceTier1SurchargeBp: 500,
    instanceTier2Breakpoint: 25,
    instanceTier2SurchargeBp: 1000,
    instanceTier3Breakpoint: 50,
    instanceTier3SurchargeBp: 1500,
    updateDiscountBp: 1000,
    fiatMarkupBp: 500,
  };
  const spec = v9.allOptionalFields;

  it('prices as PricingEngine.at does over the same values', async () => {
    const at = { time: 1_800_000_000, height: 2_000_000 };
    const resolved = (value) => ({ resolveAt: () => value });
    const engine = PricingEngine.at({
      prices: resolved({ ...EXAMPLE_RATES, ...EXAMPLE_FEES }),
      rates: resolved({ fluxUsdPriceE4: 653 }),
      modifiers: resolved(MODIFIERS),
    }, at);
    const file = fixtureFile(spec);
    const loaded = loadV9Spec(file, Chain.named('main'));
    const expected = await engine.price(loaded.spec, {
      height: at.height, duration: spec.ttl, asOf: Date.now(), isEncrypted: loaded.isEncrypted,
    });

    const { status, json } = await callJson(policyPrice, file, {
      json: true,
      height: String(at.height),
      fluxUsdPriceE4: '653',
      rates: fixtureFile({ ...EXAMPLE_RATES, ...EXAMPLE_FEES }, 'rates.json'),
      fees: fixtureFile({ ...EXAMPLE_RATES, ...EXAMPLE_FEES }, 'fees.json'),
      modifiers: fixtureFile(MODIFIERS, 'modifiers.json'),
    });
    expect(status).to.equal(0);
    expect(json.surcharges.map((e) => e.name), 'an instance tier applies').to.deep.equal(['instance-tier-1']);
    expect(json.discounts.map((e) => e.name), 'a duration bucket applies').to.deep.equal(['duration-365d']);
    expect(json).to.deep.equal(JSON.parse(JSON.stringify(expected)));
  });

  it('says when no modifiers were given, for both price commands', async () => {
    const file = fixtureFile(spec);
    const notice = /no price modifiers .* pass --modifiers/;
    expect((await call(policyPrice, file, { height: '0' })).stdout).to.match(notice);
    expect((await call(policyPriceUpdate, file, file, { height: '0', fluxUsdPriceE4: '653' })).stdout).to.match(notice);
    const given = fixtureFile(MODIFIERS, 'modifiers.json');
    expect((await call(policyPrice, file, { height: '0', modifiers: given })).stdout).to.not.match(notice);
  });
});

// The refusal of a zero period comes from the encoder, so every emitter inherits it.
describe('policy encode-price', () => {
  it('refuses a zero standardPeriodSeconds', async () => {
    const { status, stdout } = await call(policyEncodePrice, { standardPeriodSeconds: '0' });
    expect(status).to.not.equal(0);
    expect(stdout).to.not.contain('024800');
  });

  it('encodes a real period', async () => {
    const { status, stdout } = await call(policyEncodePrice, { standardPeriodSeconds: '2640000' });
    expect(status).to.equal(0);
    expect(stdout).to.contain('Payload hex');
  });
});
