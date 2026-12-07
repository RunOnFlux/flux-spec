import { expect } from 'chai';
import { FluxAppSpecV9 } from '@runonflux/flux-spec';
import { FluxAppSpecV7, FluxAppSpecV8, OpenedSpec } from '../../src/index.js';

/**
 * The wrapper answers everything the spec it holds would.
 *
 * `OpenedSpec` holds a decrypted spec and hands out nothing
 * underneath it, so a member it cannot answer is a dead end rather than an
 * inconvenience — there is no route past the wrapper to the instance. The
 * surface therefore has to be complete, and this is what holds it complete: a
 * new member on any spec class fails here until it is either delegated or named
 * in WITHHELD with its reason.
 *
 * Pinned against v8 and v9 because those are the only two that can be inside
 * it. Encryption is whole-spec from v8 on, and a wrapper is built in exactly
 * two places: SealedSpecV8.decrypt, which makes a FluxAppSpecV8, and
 * SealedSpecV9.decrypt, which makes a v9.
 *
 * v7 is pinned too and cannot occur. It has no sealed form — `enterprise` is
 * undefined on it — and what it calls secrets are individual encrypted fields
 * inside an otherwise cleartext spec. The row costs a few delegated getters and
 * is what would be needed first if that ever changed.
 */

/**
 * Public members, excluding `_`-prefixed internals which are never delegated.
 * @param {Function} Class
 * @returns {Set<string>}
 */
function publicMembers(Class) {
  /** @type {Set<string>} */
  const found = new Set();
  let proto = Class.prototype;
  while (proto && proto !== Object.prototype) {
    for (const key of Object.getOwnPropertyNames(proto)) {
      if (key !== 'constructor' && !key.startsWith('_')) found.add(key);
    }
    proto = Object.getPrototypeOf(proto);
  }
  return found;
}

/**
 * Members the wrapper withholds on purpose, each with the reason.
 *
 * The two serialisers are the point of the class: a decrypted spec has no wire
 * form. `allSerializations()` matters as much as `serialize()` and is easier to
 * miss — it builds the same bytes under a different name, so blocking only
 * `serialize` leaves the rule half-enforced.
 *
 * The validators are replaced rather than withheld: `validateContents()` runs
 * the same rules on the inner spec without handing back a blob.
 */
const WITHHELD = new Map([
  ['serialize', 'a decrypted spec has no wire form'],
  ['allSerializations', 'builds wire forms too — the same rule, a different name'],
  ['validateSemantics', 'replaced by validateContents()'],
  ['validateCapacity', 'replaced by validateContents()'],
  ['validateRestrictions', 'replaced by validateContents()'],
]);

describe('OpenedSpec is a complete stand-in for what it holds', () => {
  const wrapper = publicMembers(OpenedSpec);

  /** @type {Array<[string, Function]>} */
  const classes = [
    ['FluxAppSpecV9', FluxAppSpecV9],
    ['FluxAppSpecV8', FluxAppSpecV8],
    ['FluxAppSpecV7', FluxAppSpecV7],
  ];
  for (const [name, Class] of classes) {
    it(`delegates every public member of ${name}, or withholds it on purpose`, () => {
      const missing = [...publicMembers(Class)]
        .filter((m) => !wrapper.has(m) && !WITHHELD.has(m))
        .sort();
      expect(missing, `${name} member(s) the wrapper cannot answer. Each one is a reason `
        + 'for a caller to reach for `.spec`. Delegate it, or add it to WITHHELD with '
        + `its reason.\n  ${missing.join('\n  ')}\n`).to.deep.equal([]);
    });
  }

  it('withholds exactly what it means to, and nothing it means to withhold is delegated', () => {
    // The other direction: if `serialize` were delegated by accident the test
    // above would still pass, because it only looks for gaps.
    const wrongly = [...WITHHELD.keys()].filter((m) => wrapper.has(m));
    expect(wrongly, `delegated despite being withheld: ${wrongly.join(', ')}`).to.deep.equal([]);
  });

  it('every withheld member is real on at least one spec class', () => {
    // Stops the list rotting into a set of names nothing has any more, which
    // would silently widen what the first test accepts as missing.
    const all = new Set([
      ...publicMembers(FluxAppSpecV9),
      ...publicMembers(FluxAppSpecV8),
      ...publicMembers(FluxAppSpecV7),
    ]);
    const stale = [...WITHHELD.keys()].filter((m) => !all.has(m));
    expect(stale, `withheld but no longer exists: ${stale.join(', ')}`).to.deep.equal([]);
  });
});
