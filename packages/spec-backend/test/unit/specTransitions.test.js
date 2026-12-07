import { expect } from 'chai';
import { specTransitions } from '../../src/testing/specTransitions.js';

// The pairing is the whole value of this function, and a wrong one is wrong in
// a quiet way: pairing every message with the app's REGISTRATION is correct for
// an app updated once and plausible everywhere else, so the multi-update case is
// pinned.

const OWNER = '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm';

/**
 * @param {string} name
 * @param {number} height
 * @param {?number} [expire]
 * @param {number} [version]
 * @returns {import('../../src/testing/types.js').PermanentAppMessage}
 */
const message = (name, height, expire = null, version = 8) => ({
  hash: `${name}-${height}`,
  height,
  appSpecifications: expire === null
    ? { name, version, owner: OWNER }
    : { name, version, owner: OWNER, expire },
});

describe('specTransitions', () => {
  it('reports nothing for an app that was only ever registered', () => {
    // A registration replaces nothing, so it is not a transition.
    expect(specTransitions([message('solo', 100)])).to.deep.equal([]);
  });

  it('pairs each update with the spec it replaced, not with the registration', () => {
    // The defect this function exists to hold. Three messages are two
    // transitions, and the second must come FROM the first update — reading the
    // registration instead gives `from.height` 100 twice.
    const rows = specTransitions([
      message('app', 100, 5_000),
      message('app', 200, 6_000),
      message('app', 300, 7_000),
    ]);

    expect(rows).to.have.lengthOf(2);
    expect(rows[0]?.from.height).to.equal(100);
    expect(rows[0]?.to.height).to.equal(200);
    expect(rows[1]?.from.height, 'the second transition comes from the first update').to.equal(200);
    expect(rows[1]?.to.height).to.equal(300);
  });

  it('carries the replaced spec, not just its height', () => {
    const [row] = specTransitions([message('app', 100, 5_000), message('app', 200, 6_000)]);
    expect(row).to.deep.equal({
      name: 'app',
      from: { height: 100, expire: 5_000, version: 8 },
      to: { height: 200, expire: 6_000, version: 8 },
    });
  });

  it('keeps each app to its own succession', () => {
    // Interleaved on chain, so a walk keyed on anything but the name pairs one
    // app's update with another app's spec.
    const rows = specTransitions([
      message('alpha', 100, 1_000),
      message('beta', 150, 2_000),
      message('alpha', 200, 3_000),
      message('beta', 250, 4_000),
    ]);

    expect(rows).to.have.lengthOf(2);
    const alpha = rows.find((r) => r.name === 'alpha');
    const beta = rows.find((r) => r.name === 'beta');
    expect(alpha?.from.expire).to.equal(1_000);
    expect(beta?.from.expire).to.equal(2_000);
  });

  it('orders by height whatever order it is handed', () => {
    // The corpus arrives in whatever order the endpoint returned. Fed backwards,
    // a walk that trusted the input order would pair them the wrong way round.
    const forwards = specTransitions([
      message('app', 100, 1_000), message('app', 200, 2_000), message('app', 300, 3_000),
    ]);
    const backwards = specTransitions([
      message('app', 300, 3_000), message('app', 200, 2_000), message('app', 100, 1_000),
    ]);
    expect(backwards).to.deep.equal(forwards);
  });

  it('orders two messages in one block by their signed timestamp, not their hash', () => {
    // The hash order is the reverse of the timestamp order: the earlier-signed
    // message is the one that was current when the later landed.
    const later = { hash: 'aaa', height: 500, timestamp: 2_000, appSpecifications: { name: 'app', version: 8, owner: OWNER, expire: 2 } };
    const earlier = { hash: 'bbb', height: 500, timestamp: 1_000, appSpecifications: { name: 'app', version: 8, owner: OWNER, expire: 1 } };
    const [row] = specTransitions([later, earlier]);
    expect(row?.from.expire).to.equal(1);
    expect(row?.to.expire).to.equal(2);
  });

  it('is stable for messages sharing a height and a timestamp', () => {
    // The hash keeps the sort total, so two runs over one corpus produce the
    // same list rather than whatever the sort happened to do.
    const a = { hash: 'aaa', height: 500, timestamp: 1_000, appSpecifications: { name: 'app', version: 8, owner: OWNER, expire: 1 } };
    const b = { hash: 'bbb', height: 500, timestamp: 1_000, appSpecifications: { name: 'app', version: 8, owner: OWNER, expire: 2 } };
    expect(specTransitions([a, b])).to.deep.equal(specTransitions([b, a]));
  });

  it('records an absent expire as null rather than omitting it', () => {
    // v1-v5 have no such field. Null keeps one row shape, so a reader cannot
    // mistake absent for zero.
    const [row] = specTransitions([message('app', 100, null, 5), message('app', 200, null, 5)]);
    expect(row?.from).to.have.property('expire', null);
  });

  it('reads the zelAppSpecifications spelling too', () => {
    // The older messages on chain carry it, and skipping them would silently
    // shorten every early app's history.
    /** @param {number} height */
    const zel = (height) => ({ hash: `z${height}`, height, zelAppSpecifications: { name: 'old', version: 1, owner: OWNER } });
    expect(specTransitions([zel(100), zel(200)])).to.have.lengthOf(1);
  });

  it('skips what it cannot place, rather than guessing', () => {
    // A message with no spec or no height cannot be put in the succession at
    // all; including it would invent a pairing.
    const rows = specTransitions([
      message('app', 100, 1_000),
      { hash: 'x', height: 150 },
      // @ts-expect-error a caller in plain JavaScript can pass a message with no height
      { hash: 'y', appSpecifications: { name: 'app', version: 8, owner: OWNER } },
      message('app', 200, 2_000),
    ]);
    expect(rows).to.have.lengthOf(1);
    expect(rows[0]?.from.height).to.equal(100);
    expect(rows[0]?.to.height).to.equal(200);
  });

  it('refuses anything that is not a list of messages', () => {
    for (const bad of [undefined, null, 'x', 42, {}]) {
      // @ts-expect-error a caller in plain JavaScript can pass something that is not a list
      expect(() => specTransitions(bad)).to.throw(/specTransitions: messages must be an array/);
    }
  });
});
