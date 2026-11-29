import { expect } from 'chai';
import { LEGACY_RULE_ROWS, LEGACY_RULE_DIVERGENCES } from '../../src/testing/index.js';

describe('the legacy rule table', () => {
  it('names each rule once, with a verdict and a mutation', () => {
    const names = LEGACY_RULE_ROWS.map((row) => row.rule);
    expect(new Set(names).size).to.equal(names.length);
    for (const row of LEGACY_RULE_ROWS) {
      expect(row.rule, row.rule).to.be.a('string').and.not.equal('');
      expect(['accept', 'refuse'], row.rule).to.include(row.expect);
      expect(row.mutate, row.rule).to.be.a('function');
    }
  });

  it('lists a divergence only for a rule in the table, at a door, with its reason', () => {
    const names = new Set(LEGACY_RULE_ROWS.map((row) => row.rule));
    for (const d of LEGACY_RULE_DIVERGENCES) {
      expect(names.has(d.rule), d.rule).to.equal(true);
      expect(d.doors, d.rule).to.be.an('array').that.is.not.empty;
      for (const door of d.doors) expect(['deserialize', 'fromSubmission'], d.rule).to.include(door);
      expect(d.libraryRefuses, d.rule).to.be.a('boolean');
      expect(d.why, d.rule).to.be.a('string').and.not.equal('');
    }
  });
});
