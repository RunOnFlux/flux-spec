import { expect } from 'chai';
import { Chain, Placement } from '@runonflux/flux-spec';
import {
  checkLegacyFreeUpdate,
  FREE_UPDATE_WINDOWS,
} from '../../../src/pricing/LegacyPricingEngine.js';

/** @typedef {import('../../../src/pricing/types.js').LegacyComponent} LegacyComponent */

/**
 * A v8 spec answering what the free-update rule asks: one component, three
 * instances, and the pinned nodes given.
 * @param {number} expire
 * @param {{targetIps?: string[], targetOperators?: string[]}} [targets]
 * @returns {import('../../../src/pricing/types.js').ReadableLegacySpec}
 */
function legacySpecOf(expire, targets = {}) {
  /** @type {LegacyComponent} */
  const component = { name: 'c', cpu: 1, memory: 1000, hostPorts: () => [] };
  return {
    name: 'legacy-app',
    version: 8,
    expire,
    instances: 3,
    isEncrypted: false,
    pricesFlatPerApp: false,
    chain: Chain.MAIN,
    placement: Placement.from({
      staticIp: false, targetIps: [], targetOutpoints: [], targetOperators: [], ...targets,
    }),
    resourceTotals: () => ({
      cpu: 1, memoryMb: 1000, storageGb: 10, rootFsGb: 0, swapGb: 0, hostDiskGb: 10, componentCount: 1,
    }),
    hostPorts: () => component.hostPorts(),
    componentEntries: () => [['c', component]],
    getComponent: () => ({ ...component }),
  };
}

/**
 * The free-update rate limit, held to the block counts the network enforces.
 *
 * A price comparison cannot reach this rule: `/apps/calculateprice` prices a
 * spec, while whether an update is free is decided from the app's own message
 * history.
 *
 * Stated in blocks, as the network enforces them (3600 / 1440 / 720), so every
 * node answers an owner the same way.
 */
describe('checkLegacyFreeUpdate — the windows the network enforces', () => {
  /**
   * Released `appSpecHelpers.checkFreeAppUpdate`, transcribed. It nests its
   * filters where we loop, which is the same verdict because the windows are
   * nested; only the counts can differ, and those are the point.
   */
  /**
   * @param {number[]} recentEvents
   * @param {number} height
   */
  function releasedIsFree(recentEvents, height) {
    let inWindow = recentEvents.filter((h) => h > height - 3600);
    if (inWindow.length === 0) return true;
    if (inWindow.length < 11) {
      inWindow = inWindow.filter((h) => h > height - 1440);
      if (inWindow.length < 9) {
        inWindow = inWindow.filter((h) => h > height - 720);
        if (inWindow.length < 6) return true;
      }
    }
    return false;
  }

  /** A spec pair answering what the rule asks, and nothing else. */
  const specOf = legacySpecOf;

  const HEIGHT = 2_900_000;
  const PREV_HEIGHT = HEIGHT - 10_000;
  const oldSpec = specOf(88_000);
  // Same expiry height, so the update extends nothing.
  const newSpec = specOf(88_000 - (HEIGHT - PREV_HEIGHT));
  const expiresAtHeight = PREV_HEIGHT + 88_000;

  /**
   * @param {number[]} recentEvents
   * @param {number} [height]
   */
  const ours = (recentEvents, height = HEIGHT) => checkLegacyFreeUpdate({
    oldSpec, newSpec, expiresAtHeight, recentEvents, height,
  });

  it('states the windows in blocks, matching the released filters', () => {
    // Pinned as literals rather than derived: an expectation computed the way
    // the subject computes it agrees with whatever the subject does.
    expect(FREE_UPDATE_WINDOWS.map((w) => [w.blocks, w.max]))
      .to.deep.equal([[3600, 10], [1440, 8], [720, 5]]);
  });

  it('is free with no history — the preconditions are met', () => {
    // Without this the cases below could be refused for a reason that has
    // nothing to do with the rate limit, and prove nothing about it.
    expect(ours([])).to.deep.equal({ free: true, reason: 'within rate limits' });
  });

  it('grants the updates the network grants', () => {
    // Six updates 1500-2500 blocks back: outside 1440, so the network counts
    // none of them against the 5-update limit.
    const recent = [1500, 1700, 1900, 2100, 2300, 2500].map((d) => HEIGHT - d);
    expect(releasedIsFree(recent, HEIGHT)).to.equal(true);
    expect(ours(recent).free).to.equal(true);
  });

  it('refuses what the network refuses', () => {
    // Six inside 720 blocks breaks the tightest limit on both sides.
    const recent = [100, 200, 300, 400, 500, 600].map((d) => HEIGHT - d);
    expect(releasedIsFree(recent, HEIGHT)).to.equal(false);
    expect(ours(recent).free).to.equal(false);
  });

  it('agrees with the network across every boundary, at both block rates', () => {
    const heights = [1_900_000, HEIGHT]; // pre-fork and post-fork
    const offsets = [1, 100, 719, 720, 721, 1439, 1440, 1441, 3599, 3600, 3601, 5000];

    for (const height of heights) {
      for (const count of [1, 5, 6, 8, 9, 10, 11, 12]) {
        for (const offset of offsets) {
          // `count` updates bunched just inside the same offset.
          const recent = Array.from({ length: count }, (unused, i) => height - offset + i);
          expect(ours(recent, height).free, `${count} updates ${offset} blocks back at ${height}`)
            .to.equal(releasedIsFree(recent, height));
        }
      }
    }
  });
});

/**
 * Pinned nodes, as the network counts them: one total, whatever kind of
 * identity names each node. The list only says where the app may run; the
 * fee for being pinned is flat, so changing the kind at the same count is
 * not asking for anything more.
 */
describe('checkLegacyFreeUpdate — pinned nodes are one count', () => {
  const HEIGHT = 2_900_000;
  const PREV_HEIGHT = HEIGHT - 10_000;
  const expiresAtHeight = PREV_HEIGHT + 88_000;

  const specOf = legacySpecOf;

  /**
   * @param {{targetIps?: string[], targetOperators?: string[]}} oldTargets
   * @param {{targetIps?: string[], targetOperators?: string[]}} newTargets
   */
  const verdict = (oldTargets, newTargets) => checkLegacyFreeUpdate({
    oldSpec: specOf(88_000, oldTargets),
    newSpec: specOf(88_000 - (HEIGHT - PREV_HEIGHT), newTargets),
    expiresAtHeight,
    recentEvents: [],
    height: HEIGHT,
  });

  it('is free when one kind of pinned node is swapped for another at the same count', () => {
    const before = { targetIps: ['203.0.113.7'], targetOperators: ['operator-key'] };
    const after = { targetIps: ['203.0.113.7', '203.0.113.8'] };
    expect(verdict(before, after).free).to.equal(true);
  });

  it('is not free when the count of pinned nodes changes', () => {
    const before = { targetIps: ['203.0.113.7'] };
    const after = { targetIps: ['203.0.113.7', '203.0.113.8'] };
    expect(verdict(before, after).free).to.equal(false);
  });

  it('is not free when an app becomes pinned, or stops being', () => {
    expect(verdict({}, { targetIps: ['203.0.113.7'] }).free).to.equal(false);
    expect(verdict({ targetIps: ['203.0.113.7'] }, {}).free).to.equal(false);
  });
});

describe('checkLegacyFreeUpdate — components', () => {
  const HEIGHT = 2_900_000;
  const PREV_HEIGHT = HEIGHT - 10_000;
  const expiresAtHeight = PREV_HEIGHT + 88_000;

  /**
   * A v8 spec of the named components, each as one component of legacySpecOf.
   * @param {number} expire
   * @param {string[]} names
   * @returns {import('../../../src/pricing/types.js').ReadableLegacySpec}
   */
  const specOf = (expire, names) => {
    const base = legacySpecOf(expire);
    /** @type {Map<string, LegacyComponent>} */
    const components = new Map(names.map((name) => [name, { name, cpu: 1, memory: 1000, hostPorts: () => [] }]));
    return {
      ...base,
      componentEntries: () => [...components.entries()],
      getComponent: (/** @type {string} */ name) => components.get(name),
    };
  };

  /**
   * @param {string[]} before
   * @param {string[]} after
   */
  const verdict = (before, after) => checkLegacyFreeUpdate({
    oldSpec: specOf(88_000, before),
    newSpec: specOf(88_000 - (HEIGHT - PREV_HEIGHT), after),
    expiresAtHeight,
    recentEvents: [],
    height: HEIGHT,
  });

  it('is free when a component is removed', () => {
    expect(verdict(['web', 'db'], ['web']).free).to.equal(true);
  });

  it('is not free when a component is added', () => {
    expect(verdict(['web'], ['web', 'db']).free).to.equal(false);
  });
});
