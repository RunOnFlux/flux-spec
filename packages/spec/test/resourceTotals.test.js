import { expect } from 'chai';
import {
  sumResourceTotals,
  storedResourceTotals,
  resourceTotalsFromStored,
  resourceTotalsMismatch,
  hostDiskGb,
  componentHostDiskGb,
  STORED_RESOURCE_KEYS,
} from '../src/resourceTotals.js';
import { CODES } from '../src/errorCodes.js';
import { ValidationError } from '../src/ValidationError.js';

// A spec-shaped component: persistent storage is an object.
const specComponent = (over = {}) => ({
  cpu: 0.5, memory: 500, rootFsGb: 2, swapGb: 1,
  persistentStorage: { sizeGb: 10 },
  ...over,
});

// A deployment-shaped component: the same storage, flattened to a number.
const deployComponent = (over = {}) => ({
  cpu: 0.5, memory: 500, rootFsGb: 2, swapGb: 1, storage: 10, ...over,
});

describe('sumResourceTotals', () => {
  it('sums a component map into the canonical shape', () => {
    expect(sumResourceTotals({ a: specComponent(), b: specComponent({ cpu: 1.5, memory: 1000 }) }))
      .to.deep.equal({
        cpu: 2,
        memoryMb: 1500,
        storageGb: 20,
        rootFsGb: 4,
        swapGb: 2,
        hostDiskGb: 26,
        componentCount: 2,
      });
  });

  it('accepts an array as readily as a map', () => {
    expect(sumResourceTotals([specComponent()]))
      .to.deep.equal(sumResourceTotals({ only: specComponent() }));
  });

  it('reads either storage shape to the same answer', () => {
    expect(sumResourceTotals([specComponent()]))
      .to.deep.equal(sumResourceTotals([deployComponent()]));
  });

  // The two shapes are distinguished by which field is present, so a component
  // that legitimately declares zero persistent storage must not fall through to
  // the other shape's field and pick up a stale number.
  it('a stateless component contributes zero storage, not the other shape', () => {
    const stateless = { ...specComponent(), persistentStorage: { sizeGb: 0 }, storage: 99 };
    expect(sumResourceTotals([stateless]).storageGb).to.equal(0);
  });

  it('an empty collection totals zero rather than throwing', () => {
    expect(sumResourceTotals({})).to.deep.equal({
      cpu: 0,
      memoryMb: 0,
      storageGb: 0,
      rootFsGb: 0,
      swapGb: 0,
      hostDiskGb: 0,
      componentCount: 0,
    });
  });

  it('null and undefined collections total zero', () => {
    expect(sumResourceTotals(null).componentCount).to.equal(0);
    // @ts-expect-error a caller in plain JavaScript can pass no components
    expect(sumResourceTotals(undefined).componentCount).to.equal(0);
  });

  // Coercion belongs at the legacy ingestion boundary, where a v2 spec's string
  // port becomes a number. Every caller here is downstream of that, holding a
  // constructed component. Counting an unreadable field as 0 would be the worst
  // available answer for both jobs this function serves: zero is free to the
  // pricer and fits-on-any-node to the capacity gate.
  describe('strictness', () => {
    const fields = ['cpu', 'memory', 'rootFsGb', 'swapGb'];
    const junk = ['1', null, undefined, NaN, Infinity, {}, true, []];

    it('refuses a non-numeric value in any resource field', () => {
      for (const field of fields) {
        for (const value of junk) {
          const comp = specComponent({ [field]: value });
          expect(() => sumResourceTotals({ web: comp }), `${field}=${JSON.stringify(value)}`)
            .to.throw(TypeError, new RegExp(`component "web" field ${field}`));
        }
      }
    });

    it('refuses a non-numeric persistent size', () => {
      expect(() => sumResourceTotals({ web: specComponent({ persistentStorage: { sizeGb: '10' } }) }))
        .to.throw(TypeError, /field persistentStorage\.sizeGb must be a finite number, got "10"/);
    });

    it('refuses a non-numeric flattened storage', () => {
      expect(() => sumResourceTotals({ web: deployComponent({ storage: '10' }) }))
        .to.throw(TypeError, /field storage must be a finite number/);
    });

    // Without this, a string field turns `+=` into concatenation: a 12 GB app
    // reported a hostDiskGb of "01020", which reads as 1020 in a comparison.
    it('never returns a non-numeric total', () => {
      const totals = sumResourceTotals({ a: specComponent(), b: specComponent() });
      for (const [key, value] of Object.entries(totals)) {
        expect(value, key).to.be.a('number');
        expect(Number.isFinite(value), key).to.equal(true);
      }
    });

    it('names the component, so the caller knows which one is wrong', () => {
      const comps = { good: specComponent(), broken: specComponent({ cpu: 'x' }) };
      expect(() => sumResourceTotals(comps)).to.throw(/component "broken"/);
    });

    it('names an array member by index', () => {
      expect(() => sumResourceTotals([specComponent(), specComponent({ cpu: 'x' })]))
        .to.throw(/component "1"/);
    });

    // AppComponentBase.reservableHostDiskGb() already treats an absent
    // persistentStorage object as zero. Strictness is about a field that is
    // present and unreadable, not about a component that declares no storage.
    it('accepts a component that declares no persistent storage at all', () => {
      const { persistentStorage, ...noStorage } = specComponent();
      expect(sumResourceTotals({ web: noStorage }).storageGb).to.equal(0);
    });
  });

  // Cores are added as whole millionths, not as floating-point decimals: the
  // total is the sum the components spell, whether it sits on the 0.1 grid or
  // not. A rounding step would give 0.3 for the first and 2.3 for the second.
  it('adds cpu exactly: 0.1 + 0.2 is 0.3, and 0.75 three times is 2.25', () => {
    expect(sumResourceTotals([
      specComponent({ cpu: 0.1 }), specComponent({ cpu: 0.2 }),
    ]).cpu).to.equal(0.3);
    expect(sumResourceTotals([
      specComponent({ cpu: 0.75 }), specComponent({ cpu: 0.75 }), specComponent({ cpu: 0.75 }),
    ]).cpu).to.equal(2.25);
  });

  it('hostDiskGb is storage + rootFs + swap', () => {
    const totals = sumResourceTotals([specComponent()]);
    expect(totals.hostDiskGb).to.equal(totals.storageGb + totals.rootFsGb + totals.swapGb);
  });
});

describe('hostDiskGb', () => {
  it('is the sum of the three terms', () => {
    expect(hostDiskGb(10, 2, 1)).to.equal(13);
  });

  it('is the formula sumResourceTotals reports', () => {
    const totals = sumResourceTotals([specComponent(), specComponent()]);
    expect(totals.hostDiskGb)
      .to.equal(hostDiskGb(totals.storageGb, totals.rootFsGb, totals.swapGb));
  });
});

describe('componentHostDiskGb', () => {
  it('reads the spec shape, where storage is an object', () => {
    expect(componentHostDiskGb(specComponent())).to.equal(13);
  });

  it('reads the deployment shape, where storage is flattened', () => {
    expect(componentHostDiskGb(deployComponent())).to.equal(13);
  });

  // Its callers hold whatever they were handed — a decrypted blob, a deepMerge
  // product, a fixture carrying only the fields its test cares about. An
  // unreadable term must read as 0: NaN compares false against every limit, so
  // a check fed one passes by doing nothing.
  it('reads an absent term as zero', () => {
    expect(componentHostDiskGb({})).to.equal(0);
    expect(componentHostDiskGb({ rootFsGb: 5 })).to.equal(5);
    expect(componentHostDiskGb({ persistentStorage: {}, swapGb: 2 })).to.equal(2);
  });

  it('reads a non-numeric term as zero', () => {
    expect(componentHostDiskGb({ storage: '10', rootFsGb: 2, swapGb: 1 })).to.equal(3);
    expect(componentHostDiskGb({ rootFsGb: NaN, swapGb: 1 })).to.equal(1);
  });

  it('never returns a non-numeric total', () => {
    for (const comp of [{}, { rootFsGb: undefined }, { persistentStorage: null }, deployComponent()]) {
      const total = componentHostDiskGb(comp);
      expect(Number.isFinite(total), JSON.stringify(comp)).to.equal(true);
    }
  });

  // Strict and permissive are two readings of one formula, not two formulas.
  it('agrees with the strict path on a well-formed component', () => {
    expect(componentHostDiskGb(specComponent()))
      .to.equal(sumResourceTotals([specComponent()]).hostDiskGb);
  });
});

describe('storedResourceTotals', () => {
  it('emits exactly the stored key set', () => {
    expect(Object.keys(storedResourceTotals([specComponent()])).sort())
      .to.deep.equal([...STORED_RESOURCE_KEYS].sort());
  });

  // hostDiskGb is derived on read rather than stored, so a stored summary has
  // no way to disagree with itself.
  it('does not store the derived field', () => {
    expect(storedResourceTotals([specComponent()])).to.not.have.property('hostDiskGb');
  });

  it('round-trips through resourceTotalsFromStored to the computed totals', () => {
    const components = [specComponent(), specComponent({ cpu: 1.5 })];
    expect(resourceTotalsFromStored(storedResourceTotals(components)))
      .to.deep.equal(sumResourceTotals(components));
  });
});

describe('resourceTotalsFromStored', () => {
  it('is null for an absent summary — "cannot tell", not "zero"', () => {
    expect(resourceTotalsFromStored(null)).to.equal(null);
    // @ts-expect-error a caller in plain JavaScript can pass no stored totals
    expect(resourceTotalsFromStored(undefined)).to.equal(null);
  });

  it('derives hostDiskGb rather than reading it', () => {
    const restored = resourceTotalsFromStored({
      cpu: 1, memoryMb: 100, storageGb: 10, rootFsGb: 2, swapGb: 1, componentCount: 1,
    });
    expect(restored?.hostDiskGb).to.equal(13);
  });

  it('a stored zero survives as zero', () => {
    const restored = resourceTotalsFromStored({
      cpu: 0, memoryMb: 0, storageGb: 0, rootFsGb: 0, swapGb: 0, componentCount: 0,
    });
    expect(restored?.hostDiskGb).to.equal(0);
    expect(restored?.cpu).to.equal(0);
  });
});

describe('resourceTotalsMismatch', () => {
  const components = [specComponent()];
  const honest = storedResourceTotals(components);

  it('reports nothing when the summary tells the truth', () => {
    expect(resourceTotalsMismatch(honest, components)).to.deep.equal([]);
  });

  it('reports nothing when there is no summary to check', () => {
    expect(resourceTotalsMismatch(null, components)).to.deep.equal([]);
  });

  // Understating is the attack: a summary smaller than the components wins a
  // scheduling slot on hardware that cannot hold the app.
  it('catches an understated field and names both numbers', () => {
    const understated = { ...honest, memoryMb: 1 };
    expect(resourceTotalsMismatch(understated, components))
      .to.deep.equal([{
        path: ['resources', 'memoryMb'],
        code: CODES.RESOURCE_SUMMARY_MISMATCH,
        message: 'declared 1, actual 500',
        meta: { declared: 1, actual: 500 },
      }]);
  });

  it('catches an overstated field too', () => {
    const overstated = { ...honest, storageGb: 9999 };
    expect(resourceTotalsMismatch(overstated, components))
      .to.deep.equal([{
        path: ['resources', 'storageGb'],
        code: CODES.RESOURCE_SUMMARY_MISMATCH,
        message: 'declared 9999, actual 10',
        meta: { declared: 9999, actual: 10 },
      }]);
  });

  it('reports every disagreeing field, not just the first', () => {
    const wrong = {
      ...honest, cpu: 0, memoryMb: 0, storageGb: 0,
    };
    expect(resourceTotalsMismatch(wrong, components).map((m) => m.path))
      .to.deep.equal([
        ['resources', 'cpu'],
        ['resources', 'memoryMb'],
        ['resources', 'storageGb'],
      ]);
  });

  // A missing field reads as zero, which is understating by omission — the
  // cheapest way to lie if absence were treated as "no claim".
  it('treats an omitted field as a claim of zero', () => {
    const { swapGb, ...omitted } = honest;
    expect(resourceTotalsMismatch(omitted, components))
      .to.deep.equal([{
        path: ['resources', 'swapGb'],
        code: CODES.RESOURCE_SUMMARY_MISMATCH,
        message: 'declared 0, actual 1',
        meta: { declared: 0, actual: 1 },
      }]);
  });

  it('checks componentCount, so a hidden component is caught', () => {
    expect(resourceTotalsMismatch(honest, [specComponent(), specComponent()])
      .map((m) => m.path)).to.deep.include(['resources', 'componentCount']);
  });

  // The entries are handed straight to `new ValidationError(...)` by the one
  // caller, so they have to satisfy its normaliser — a path array and a code
  // the vocabulary knows. Constructing one here is what proves they do; the
  // constructor throws on either being wrong.
  it('returns entries a ValidationError accepts, with the numbers in meta', () => {
    const err = new ValidationError(resourceTotalsMismatch({ ...honest, cpu: 0.1 }, components));
    expect(err.errors[0]?.field).to.equal('resources.cpu');
    expect(err.errors[0]?.code).to.equal(CODES.RESOURCE_SUMMARY_MISMATCH);
    expect(err.errors[0]?.meta).to.deep.equal({ declared: 0.1, actual: 0.5 });
  });
});
