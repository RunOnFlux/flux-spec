'use strict';

/**
 * The early-update credit, over every legacy update on chain.
 *
 * An update is credited the unused share of the term it replaces. The awkward
 * cases cannot be invented: an app registered before the PON fork and updated
 * after it is where block arithmetic and time arithmetic part, and only real
 * history holds enough of them.
 *
 *   FLUX_SPEC_INTEGRATION=1 npx mocha --timeout 600000 --exit \
 *     test/integration/update-credit.test.js
 */

const { expect } = require('chai');
const fs = require('fs');
const path = require('path');
const { specTransitions } = require('@runonflux/flux-spec-backend/testing');
const { load } = require('../../src/index.cjs');

const CORPUS = process.env.FLUX_SPEC_CORPUS
  || path.join(__dirname, '..', '..', '..', 'spec-backend', 'test', 'fixtures', 'all-messages.json');
const ENABLED = process.env.FLUX_SPEC_INTEGRATION === '1';

/** Mainnet's Proof of Node height, where the block time fell from 120 to 30 seconds. */
const MAINNET_PON_HEIGHT = 2_020_000;

(ENABLED ? describe : describe.skip)('the early-update credit, over every legacy update on chain', function updateCredit() {
  this.timeout(600000);

  let spec;
  let rows;

  before(async () => {
    if (!fs.existsSync(CORPUS)) {
      throw new Error(`corpus fixture not found at ${CORPUS} — run `
        + '`npm run fetch-fixtures` in packages/spec-backend');
    }
    spec = await load();
    const messages = JSON.parse(fs.readFileSync(CORPUS, 'utf8'));
    rows = specTransitions(messages)
      .filter((t) => t.to.version < 9)
      .map((t) => ({ prevHeight: t.from.height, prevExpire: t.from.expire, updateHeight: t.to.height }));
  });

  const credit = (row, expire) => spec.unusedSubscriptionFraction(spec.Chain.MAIN, row.prevHeight, expire, row.updateHeight);

  // A v1-v5 spec carries no expire; pricing substitutes the default for the
  // height it was registered at.
  const expireOf = (row) => row.prevExpire ?? spec.legacyDefaultExpire(spec.Chain.MAIN, row.prevHeight);

  const expiresAt = (row) => spec.expiresAtHeightFor({ height: row.prevHeight, expire: expireOf(row), chain: spec.Chain.MAIN });

  it('reads the updates it claims to cover', () => {
    expect(rows.length).to.be.above(10_000);
  });

  it('never reports a credit above the whole subscription', () => {
    const bad = rows.filter((r) => credit(r, expireOf(r)) > 1);
    expect(bad.length, `${bad.length} rows claim more time than was bought`).to.equal(0);
  });

  it('never reports a credit that is not a number', () => {
    const bad = rows.filter((r) => !Number.isFinite(credit(r, expireOf(r))));
    expect(bad.length, `${bad.length} rows compute to NaN or Infinity`).to.equal(0);
  });

  it('credits every update that lands before its expiry height', () => {
    const bad = rows.filter((r) => r.updateHeight < expiresAt(r) && credit(r, expireOf(r)) <= 0);
    expect(bad.length, `${bad.length} rows had time left and got nothing`).to.equal(0);
  });

  it('credits nothing to an update that lands at or after its expiry height', () => {
    const bad = rows.filter((r) => r.updateHeight >= expiresAt(r) && credit(r, expireOf(r)) > 0);
    expect(bad.length, `${bad.length} spent rows were still credited`).to.equal(0);
  });

  it('credits the updates that cross the PON fork with time left', () => {
    const crossing = rows.filter((r) => r.prevHeight < MAINNET_PON_HEIGHT && r.updateHeight >= MAINNET_PON_HEIGHT);
    const withTimeLeft = crossing.filter((r) => r.updateHeight < expiresAt(r));
    expect(withTimeLeft.length, 'the corpus holds fork-crossing updates with time left').to.be.above(0);

    const uncredited = withTimeLeft.filter((r) => credit(r, expireOf(r)) <= 0);
    expect(uncredited.length, `${uncredited.length} of ${withTimeLeft.length} crossing rows got nothing`).to.equal(0);
  });
});
