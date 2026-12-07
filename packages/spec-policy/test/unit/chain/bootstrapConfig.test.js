import { expect } from 'chai';
import { readFileSync } from 'node:fs';
import { validateBootstrapConfig } from '../../../src/chain/bootstrapConfig.js';
import { MIN_STANDARD_PERIOD_SECONDS } from '../../../src/pricing/PricingEngine.js';

describe('validateBootstrapConfig', () => {
  it('accepts an empty config', () => {
    const r = validateBootstrapConfig({});
    expect(r.valid).to.equal(true);
    expect(r.errors).to.deep.equal([]);
  });

  const LAUNCH_CONFIGS = ['bootstrap.json'];

  /** @param {string} f */
  function launchConfig(f) {
    return JSON.parse(readFileSync(new URL(`../../../config/${f}`, import.meta.url), 'utf8'));
  }

  // The committed configs are the calibration baseline you encode FROM, not policy
  // that anything reads at runtime. They are structurally complete — rates, oracle
  // key, modifier, group grants — and deliberately unusable as they stand, because
  // who a launch grants to is not a decision anyone should inherit from a
  // checked-in file.
  it('accepts the committed launch configs once membership is supplied', () => {
    for (const f of LAUNCH_CONFIGS) {
      const cfg = launchConfig(f);
      for (const g of cfg.groups) {
        if (Array.isArray(g.fluxids)) g.fluxids = ['1EXAMPLEfluxidSuppliedByTheCaller'];
      }
      expect(validateBootstrapConfig(cfg).valid, f).to.equal(true);
    }
  });

  // The forcing function. Encoding a launch config without saying who it grants to
  // must fail here rather than succeed quietly and broadcast a group entitling
  // nobody — or worse, whoever a placeholder happened to name.
  it('rejects a committed launch config while its membership is still empty', () => {
    for (const f of LAUNCH_CONFIGS) {
      const r = validateBootstrapConfig(launchConfig(f));
      expect(r.valid, f).to.equal(false);
      expect(r.errors.join(' '), f).to.contain('fluxids');
    }
  });

  // Group 0 is everyone and carries no membership list at all, so the rule above
  // must not force one onto it.
  it('permits a group that declares no membership at all', () => {
    const r = validateBootstrapConfig({ groups: [{ groupId: 0, grants: {}, action: 'upsert' }] });
    expect(r.valid).to.equal(true);
  });

  it('rejects an unknown top-level field (additionalProperties:false)', () => {
    const r = validateBootstrapConfig({ price: { cpuRate: 142857 }, bogusSection: {} });
    expect(r.valid).to.equal(false);
    expect(r.errors.length).to.be.above(0);
  });

  it('rejects a wrong-typed rate value', () => {
    const r = validateBootstrapConfig({ price: { cpuRate: 'not-a-number' } });
    expect(r.valid).to.equal(false);
  });

  // Every rate may be zero — that is "not priced". standardPeriodSeconds may not: it
  // is the divisor the engine scales by, so the schema refuses a zero before it can be
  // encoded.
  it('rejects a zero standardPeriodSeconds', () => {
    const r = validateBootstrapConfig({ price: { standardPeriodSeconds: 0 } });
    expect(r.valid).to.equal(false);
    expect(r.errors.join(' ')).to.contain('standardPeriodSeconds');
  });

  // The schema is JSON and cannot import the bound, so it holds the only second copy
  // of it. This is what keeps that copy honest.
  it('bounds the period exactly where the code does', () => {
    const schema = JSON.parse(
      readFileSync(new URL('../../../config/bootstrap-schema.json', import.meta.url), 'utf8'),
    );
    const ref = schema.properties.price.properties.standardPeriodSeconds.$ref;
    const def = schema.$defs[ref.split('/').pop()];
    expect(def.minimum).to.equal(MIN_STANDARD_PERIOD_SECONDS);
  });
});
