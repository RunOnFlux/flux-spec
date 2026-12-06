import { assert, expect } from 'chai';
import { CODES, ValidationError, decimalsOf } from '@runonflux/flux-spec';
import {
  TIER_CAPS,
  SYSTEM_LOCKED,
  TIER_AVAILABLE,
  CPU_TENTHS_PER_CORE,
  DECIMAL_LIMIT,
  CPU_MIN_CORES,
  RAM_MIN_MB,
  HDD_MIN_GB,
  CPU_STEP_CORES,
  RAM_STEP_MB,
  HDD_STEP_GB,
  CPU_MAX_DECIMALS,
  RAM_MAX_DECIMALS,
  HDD_MAX_DECIMALS,
  toUnits,
  fromUnits,
  coresOf,
} from '../../src/legacy/tierResourceModel.js';
import {
  validateResourceTriple,
  validateFlatResources,
  validateComposeResources,
  composeComponentPath,
} from '../../src/legacy/resourceValidation.js';

// ──────────────────────────────────────────────────────────────────────────
// Minimal component fake — matches the surface the validators actually
// touch (component.cpu, component.memory, and the private _field('_*') bag
// for hdd and tiered sub-fields), so it stands in for the component class.
// ──────────────────────────────────────────────────────────────────────────
/** @typedef {Parameters<typeof validateComposeResources>[0]} Components */

/**
 * @param {string} name
 * @param {Record<string, unknown>} bag
 * @returns {Components[string]}
 */
function fakeComponent(name, bag) {
  return /** @type {Components[string]} */ ({
    name,
    get cpu() { return bag['cpu']; },
    get memory() { return bag['ram']; },
    /** @param {string} key */
    _field(key) {
      const stripped = key.startsWith('_') ? key.slice(1) : key;
      return bag[stripped];
    },
  });
}

// A compose document addressed in its own order.
/** @param {Components} components */
const compose = (components) => validateComposeResources(components, composeComponentPath);

describe('legacy tierResourceModel', () => {
  it('exposes tier caps that match the legacy FluxOS config, in its units', () => {
    // Frozen values, cpu in tenths of a core as config.fluxSpecifics states
    // it; any drift against it would risk per-node disagreement and a fork.
    expect(TIER_CAPS.cumulus).to.deep.equal({ cpu: 40, ram: 7000, hdd: 220 });
    expect(TIER_CAPS.nimbus).to.deep.equal({ cpu: 80, ram: 30000, hdd: 440 });
    expect(TIER_CAPS.stratus).to.deep.equal({ cpu: 160, ram: 61000, hdd: 880 });
    expect(SYSTEM_LOCKED).to.deep.equal({ cpu: 10, ram: 2000, hdd: 60 });
    expect(TIER_AVAILABLE.stratus).to.deep.equal({ cpu: 150, ram: 59000, hdd: 820 });
    expect(CPU_TENTHS_PER_CORE).to.equal(10);
  });

  it('has frozen tier constants', () => {
    expect(Object.isFrozen(TIER_CAPS)).to.be.true;
    expect(Object.isFrozen(TIER_CAPS.stratus)).to.be.true;
    expect(Object.isFrozen(TIER_AVAILABLE.cumulus)).to.be.true;
    expect(Object.isFrozen(SYSTEM_LOCKED)).to.be.true;
  });

  it('states the floors, the steps, the precision and the network limit in the document units', () => {
    expect(CPU_MIN_CORES).to.equal(0.1);
    expect(RAM_MIN_MB).to.equal(100);
    expect(HDD_MIN_GB).to.equal(1);
    expect(CPU_STEP_CORES).to.equal(0.1);
    expect(RAM_STEP_MB).to.equal(100);
    expect(HDD_STEP_GB).to.equal(1);
    expect(CPU_MAX_DECIMALS).to.equal(3);
    expect(RAM_MAX_DECIMALS).to.equal(0);
    expect(HDD_MAX_DECIMALS).to.equal(0);
    expect(DECIMAL_LIMIT).to.equal(8);
  });

  describe('decimalsOf', () => {
    it('counts the decimals a value states', () => {
      expect(decimalsOf(100)).to.equal(0);
      expect(decimalsOf(0.3)).to.equal(1);
      expect(decimalsOf(512.5)).to.equal(1);
      expect(decimalsOf(0.12345678)).to.equal(8);
      expect(decimalsOf(0.123456789)).to.equal(9);
    });
  });

  describe('toUnits', () => {
    it('lands every value on the 0.1 grid on a whole number of the tenth', () => {
      for (let i = 1; i <= 160; i += 1) {
        expect(toUnits(i / 10), `${i / 10} cores`).to.equal(i * 10_000_000);
      }
    });

    it('lands every value within the decimal limit on the whole number its decimal names', () => {
      // 1.1 × 10^8 is 110000000.00000001 as a float; the crossing lands on 110000000.
      expect(1.1 * 1e8).to.not.equal(110_000_000);
      expect(toUnits(1.1)).to.equal(110_000_000);
      expect(toUnits(0.25)).to.equal(25_000_000);
      expect(toUnits(0.12345678)).to.equal(12_345_678);
      expect(toUnits(512.5)).to.equal(51_250_000_000);
      expect(toUnits(59000)).to.equal(5_900_000_000_000);
    });

    it('adds three at-budget values on the grid to the budget and not over it', () => {
      expect(4.7 + 4.4 + 5.9).to.be.greaterThan(15);
      expect(toUnits(4.7) + toUnits(4.4) + toUnits(5.9)).to.equal(toUnits(15));
    });

    it('adds three at-budget values off the grid to the budget, where tenths as floats drift over it', () => {
      expect(0.1 * 10 + 0.18 * 10 + 14.72 * 10).to.be.greaterThan(150);
      expect(toUnits(0.1) + toUnits(0.18) + toUnits(14.72)).to.equal(toUnits(15));
    });

    it('comes back to the document units', () => {
      expect(fromUnits(toUnits(15))).to.equal(15);
      expect(fromUnits(toUnits(0.1))).to.equal(0.1);
      expect(fromUnits(toUnits(4.7))).to.equal(4.7);
      expect(fromUnits(toUnits(15.1))).to.equal(15.1);
    });

    it('reads a config cpu cap, stated in tenths, in cores', () => {
      expect(coresOf(150)).to.equal(15);
      expect(coresOf(30)).to.equal(3);
    });
  });
});

describe('validateResourceTriple', () => {
  it('accepts an in-bounds stratus triple', () => {
    const errors = validateResourceTriple('myapp',
      { cpu: 1.5, ram: 500, hdd: 10 }, 'stratus');
    expect(errors).to.deep.equal([]);
  });

  describe('says what is wrong with the value', () => {
    /**
     * @param {Record<string, unknown>} triple
     * @param {Parameters<typeof validateResourceTriple>[3]} [options]
     */
    const messageFor = (triple, options = {}) => validateResourceTriple('web', { cpu: 1, ram: 500, hdd: 10, ...triple }, 'stratus', options)
      .map((e) => e.message);

    it('a value more precise than whole MB', () => {
      expect(messageFor({ ram: 134.2 })).to.deep.equal(['RAM 134.2 MB for web must be a whole number of MB']);
    });

    it('a value more precise than a thousandth of a core', () => {
      expect(messageFor({ cpu: 0.1234 })).to.deep.equal(['CPU 0.1234 cores for web states more than 3 decimal places']);
    });

    it('a value above its tier\'s maximum', () => {
      expect(messageFor({ cpu: 99 })[0]).to.match(/^CPU 99 cores for web is above the stratus maximum of \d+(\.\d+)? cores$/);
    });

    it('a value off its step, on a document held to one', () => {
      expect(messageFor({ ram: 550 }, { quantized: true })).to.deep.equal(['RAM 550 MB for web must be a multiple of 100 MB']);
    });

    it('a value that is not a number', () => {
      expect(messageFor({ hdd: '10' })).to.deep.equal(['SSD for web must be a number of GB']);
    });
  });

  it('rejects cpu below the minimum', () => {
    const errors = validateResourceTriple('myapp',
      { cpu: 0.05, ram: 500, hdd: 10 }, 'stratus', { quantized: true });
    expect(errors).to.have.length(1);
    expect(errors[0]?.path).to.deep.equal(['cpu']);
    expect(errors[0]?.code).to.equal(CODES.OUT_OF_RANGE);
    expect(errors[0]?.message).to.equal('CPU 0.05 cores for myapp is below the minimum of 0.1 cores');
    // The bounds the predicate checked, structurally — a consumer must never
    // have to read the cap back out of the prose.
    expect(errors[0]?.meta).to.deep.equal({
      minimum: 0.1, maximum: 15, step: 0.1, decimals: 3, tier: 'stratus',
    });
    expect(errors[0]?.value).to.equal(0.05);
  });

  it('rejects cpu below the minimum on a component held to no step', () => {
    const errors = validateResourceTriple('myapp', { cpu: 0.05, ram: 500, hdd: 10 });
    expect(errors).to.have.length(1);
    expect(errors[0]?.path).to.deep.equal(['cpu']);
    expect(errors[0]?.code).to.equal(CODES.OUT_OF_RANGE);
  });

  it('rejects cpu above the stratus cap', () => {
    const errors = validateResourceTriple('myapp',
      { cpu: 16.5, ram: 500, hdd: 10 }, 'stratus');
    expect(errors).to.have.length(1);
    expect(errors[0]?.path).to.deep.equal(['cpu']);
    expect(errors[0]?.code).to.equal(CODES.OUT_OF_RANGE);
  });

  it('rejects cpu not quantized to 0.1 when held to the step', () => {
    const errors = validateResourceTriple('myapp',
      { cpu: 1.25, ram: 500, hdd: 10 }, 'stratus', { quantized: true });
    expect(errors).to.have.length(1);
    expect(errors[0]?.path).to.deep.equal(['cpu']);
    expect(errors[0]?.code).to.equal(CODES.OUT_OF_RANGE);
    expect(errors[0]?.meta?.['step']).to.equal(0.1);
  });

  it('accepts every field off its step when held to none', () => {
    expect(validateResourceTriple('myapp', { cpu: 1.25, ram: 150, hdd: 11 })).to.deep.equal([]);
    expect(validateResourceTriple('myapp', { cpu: 0.125, ram: 513, hdd: 1 })).to.deep.equal([]);
  });

  it('holds every field to the precision a submission may state, with or without a step', () => {
    for (const quantized of [false, true]) {
      const errors = validateResourceTriple('myapp', { cpu: 0.1235, ram: 512.5, hdd: 10.5 }, 'stratus', { quantized });
      expect(errors.map((e) => e.path), `quantized ${quantized}`).to.deep.equal([['cpu'], ['ram'], ['hdd']]);
      expect(errors.map((e) => e.meta?.['decimals'])).to.deep.equal([3, 0, 0]);
      expect(errors.every((e) => e.code === CODES.OUT_OF_RANGE)).to.be.true;
    }
  });

  it('reports no step where none is held', () => {
    const errors = validateResourceTriple('myapp', { cpu: 0.05, ram: 500, hdd: 10 });
    expect(errors[0]?.meta).to.deep.equal({
      minimum: 0.1, maximum: 15, decimals: 3, tier: 'stratus',
    });
  });

  it('rejects a ninth decimal that the crossing would round away', () => {
    // 0.300000001 rounds to the same whole number of units as 0.3; only the
    // value as stated shows the extra decimal.
    expect(toUnits(0.300000001)).to.equal(toUnits(0.3));
    const errors = validateResourceTriple('myapp',
      { cpu: 0.300000001, ram: 500, hdd: 10 }, 'stratus', { quantized: true });
    expect(errors).to.have.length(1);
    expect(errors[0]?.path).to.deep.equal(['cpu']);
  });

  it('rejects a cpu that is not a number at all as a type failure', () => {
    // Only the code distinguishes "not a number" from "a number outside its
    // bounds".
    const errors = validateResourceTriple('myapp',
      { cpu: '2', ram: 500, hdd: 10 });
    expect(errors).to.have.length(1);
    expect(errors[0]?.path).to.deep.equal(['cpu']);
    expect(errors[0]?.code).to.equal(CODES.WRONG_TYPE);
    expect(errors[0]?.meta).to.include({ expected: 'number' });
    expect(errors[0]?.value).to.equal('2');
  });

  it('rejects a missing resource as a type failure', () => {
    // @ts-expect-error a caller in plain JavaScript can leave a resource out
    const errors = validateResourceTriple('myapp', { cpu: 1, ram: 500 });
    expect(errors).to.have.length(1);
    expect(errors[0]?.path).to.deep.equal(['hdd']);
    expect(errors[0]?.code).to.equal(CODES.WRONG_TYPE);
  });

  it('rejects ram below the minimum', () => {
    const errors = validateResourceTriple('myapp',
      { cpu: 1, ram: 50, hdd: 10 }, 'stratus', { quantized: true });
    expect(errors).to.have.length(1);
    expect(errors[0]?.path).to.deep.equal(['ram']);
    expect(errors[0]?.code).to.equal(CODES.OUT_OF_RANGE);
    expect(errors[0]?.meta).to.include({ minimum: RAM_MIN_MB, step: RAM_STEP_MB });
  });

  it('rejects ram not quantized to 100 when held to the step', () => {
    const errors = validateResourceTriple('myapp',
      { cpu: 1, ram: 150, hdd: 10 }, 'stratus', { quantized: true });
    expect(errors).to.have.length(1);
    expect(errors[0]?.path).to.deep.equal(['ram']);
    expect(errors[0]?.code).to.equal(CODES.OUT_OF_RANGE);
  });

  it('rejects ram above the stratus cap', () => {
    const errors = validateResourceTriple('myapp',
      { cpu: 1, ram: 60000, hdd: 10 }, 'stratus');
    expect(errors).to.have.length(1);
    expect(errors[0]?.path).to.deep.equal(['ram']);
    expect(errors[0]?.code).to.equal(CODES.OUT_OF_RANGE);
  });

  it('rejects hdd below the minimum', () => {
    const errors = validateResourceTriple('myapp',
      { cpu: 1, ram: 500, hdd: 0 }, 'stratus', { quantized: true });
    expect(errors).to.have.length(1);
    expect(errors[0]?.path).to.deep.equal(['hdd']);
    expect(errors[0]?.code).to.equal(CODES.OUT_OF_RANGE);
    expect(errors[0]?.meta).to.include({ minimum: HDD_MIN_GB, step: HDD_STEP_GB });
  });

  it('rejects a non-integer hdd when held to the step', () => {
    const errors = validateResourceTriple('myapp',
      { cpu: 1, ram: 500, hdd: 10.5 }, 'stratus', { quantized: true });
    expect(errors).to.have.length(1);
    expect(errors[0]?.path).to.deep.equal(['hdd']);
    expect(errors[0]?.code).to.equal(CODES.OUT_OF_RANGE);
  });

  it('rejects hdd above the stratus cap', () => {
    const errors = validateResourceTriple('myapp',
      { cpu: 1, ram: 500, hdd: 1000 }, 'stratus');
    expect(errors).to.have.length(1);
    expect(errors[0]?.path).to.deep.equal(['hdd']);
    expect(errors[0]?.code).to.equal(CODES.OUT_OF_RANGE);
  });

  it('enforces cumulus tier caps when tier is cumulus', () => {
    // cpu=4 is legal on stratus (<=15) but over cumulus cap (<=3)
    const errors = validateResourceTriple('myapp',
      { cpu: 4, ram: 500, hdd: 10 }, 'cumulus');
    expect(errors).to.have.length(1);
    expect(errors[0]?.path).to.deep.equal(['cpu']);
    expect(errors[0]?.code).to.equal(CODES.OUT_OF_RANGE);
    expect(errors[0]?.meta).to.include({ tier: 'cumulus', maximum: 3 });
  });

  it('accumulates all three field errors at once', () => {
    const errors = validateResourceTriple('myapp',
      { cpu: 999, ram: 99999, hdd: 0.5 });
    expect(errors).to.have.length(3);
    const paths = errors.map((e) => e.path).sort();
    expect(paths).to.deep.equal([['cpu'], ['hdd'], ['ram']]);
    expect(errors.every((e) => e.code === CODES.OUT_OF_RANGE)).to.be.true;
  });

  it('names the fields it was given, not the resource dimension', () => {
    // The tier sub-fields are what a tiered check actually reads, so they are
    // what is reported.
    const errors = validateResourceTriple('myapp Stratus',
      { cpu: 999, ram: 500, hdd: 10 }, 'stratus',
      { fields: { cpu: 'cpubamf', ram: 'rambamf', hdd: 'hddbamf' } });
    expect(errors).to.have.length(1);
    expect(errors[0]?.path).to.deep.equal(['cpubamf']);
  });

  it('places its entries under the prefix it was given', () => {
    const errors = validateResourceTriple('web',
      { cpu: 999, ram: 500, hdd: 10 }, 'stratus',
      { pathPrefix: ['compose', 2] });
    expect(errors).to.have.length(1);
    expect(errors[0]?.path).to.deep.equal(['compose', 2, 'cpu']);
  });

  it('renders a prefixed path as a field a human can read', () => {
    const errors = validateResourceTriple('web',
      { cpu: 999, ram: 500, hdd: 10 }, 'stratus',
      { pathPrefix: ['compose', 0] });
    // `field` is materialised by the error class, never set by the validator.
    expect(errors[0]).to.not.have.property('field');
    expect(new ValidationError(errors).errors[0]?.field).to.equal('compose[0].cpu');
  });
});

describe('validateFlatResources', () => {
  it('addresses a flat v1-v3 component at the document root', () => {
    const components = { myapp: fakeComponent('myapp', { cpu: 999, ram: 1000, hdd: 10 }) };
    const errors = validateFlatResources(components);
    const perComponent = errors.filter((e) => e.code === CODES.OUT_OF_RANGE);
    expect(perComponent).to.have.length(1);
    expect(perComponent[0]?.path).to.deep.equal(['cpu']);
  });

  it('holds every field to its step', () => {
    const off = { myapp: fakeComponent('myapp', { cpu: 0.25, ram: 512, hdd: 10.5 }) };
    const paths = validateFlatResources(off).map((e) => e.path);
    expect(paths).to.deep.equal([['cpu'], ['ram'], ['hdd']]);
    const on = { myapp: fakeComponent('myapp', { cpu: 0.3, ram: 500, hdd: 10 }) };
    expect(validateFlatResources(on)).to.deep.equal([]);
  });

  it('holds the totals as well as the fields', () => {
    const components = { myapp: fakeComponent('myapp', { cpu: 15.1, ram: 1000, hdd: 10 }) };
    const codes = validateFlatResources(components).map((e) => e.code);
    expect(codes).to.include(CODES.OUT_OF_RANGE);
    expect(codes).to.include(CODES.RESOURCE_TOTAL_EXCEEDED);
  });
});

describe('validateComposeResources — non-tiered', () => {
  it('accepts a valid single-component app', () => {
    const components = {
      web: fakeComponent('web', { cpu: 2, ram: 4000, hdd: 50 }),
    };
    expect(compose(components)).to.deep.equal([]);
  });

  it('accepts a component off every step', () => {
    const components = {
      web: fakeComponent('web', { cpu: 0.25, ram: 512, hdd: 11 }),
    };
    expect(compose(components)).to.deep.equal([]);
  });

  it('holds a component to a thousandth of a core, a whole MB and a whole GB', () => {
    const components = {
      web: fakeComponent('web', { cpu: 0.1235, ram: 512.5, hdd: 10.5 }),
    };
    const paths = compose(components).map((e) => e.path);
    expect(paths).to.deep.equal([['compose', 'web', 'cpu'], ['compose', 'web', 'ram'], ['compose', 'web', 'hdd']]);
  });

  it('holds a component to its floors', () => {
    const components = {
      web: fakeComponent('web', { cpu: 0.05, ram: 50, hdd: 0 }),
    };
    const paths = compose(components).map((e) => e.path);
    expect(paths).to.deep.equal([['compose', 'web', 'cpu'], ['compose', 'web', 'ram'], ['compose', 'web', 'hdd']]);
  });

  it('holds a component to its precision beyond what the model unit resolves', () => {
    const components = {
      web: fakeComponent('web', { cpu: 0.123456789, ram: 500, hdd: 10 }),
    };
    const errors = compose(components);
    expect(errors).to.have.length(1);
    expect(errors[0]?.path).to.deep.equal(['compose', 'web', 'cpu']);
    expect(errors[0]?.code).to.equal(CODES.OUT_OF_RANGE);
  });

  it('rejects a single component with an invalid field', () => {
    const components = {
      web: fakeComponent('web', { cpu: 2, ram: 4000, hdd: 0.5 }),
    };
    const errors = compose(components);
    expect(errors.length).to.be.at.least(1);
    expect(errors.some((e) => e.code === CODES.OUT_OF_RANGE
      && e.path.join('.') === 'compose.web.hdd')).to.be.true;
  });

  // JS hoists integer-like object keys, so the normalised components map
  // enumerates "0" first whatever the compose order was. A name does not move
  // with the order, so the error names the right component either way.
  it('names the component whatever order its map enumerates in', () => {
    const components = {
      alpha: fakeComponent('alpha', { cpu: 999, ram: 1000, hdd: 10 }),
      0: fakeComponent('0', { cpu: 1, ram: 1000, hdd: 10 }),
    };
    expect(Object.keys(components), 'enumeration hoists the integer-like key')
      .to.deep.equal(['0', 'alpha']);

    const bad = compose(components).filter((e) => e.code === CODES.OUT_OF_RANGE);
    expect(bad).to.have.length(1);
    expect(bad[0]?.path).to.deep.equal(['compose', 'alpha', 'cpu']);
  });

  it('addresses each component by its name', () => {
    // The second component's bad cpu must not read as the first's.
    const components = {
      a: fakeComponent('a', { cpu: 1, ram: 1000, hdd: 10 }),
      b: fakeComponent('b', { cpu: 999, ram: 1000, hdd: 10 }),
    };
    const perComponent = compose(components).filter((e) => e.code === CODES.OUT_OF_RANGE);
    expect(perComponent).to.have.length(1);
    expect(perComponent[0]?.path).to.deep.equal(['compose', 'b', 'cpu']);
  });

  it('rejects a multi-component app whose CPU total exceeds stratus', () => {
    // 3 components × 6 cpu = 18 total, stratus cap is 15
    const components = {
      a: fakeComponent('a', { cpu: 6, ram: 1000, hdd: 10 }),
      b: fakeComponent('b', { cpu: 6, ram: 1000, hdd: 10 }),
      c: fakeComponent('c', { cpu: 6, ram: 1000, hdd: 10 }),
    };
    const total = compose(components).find((e) => e.code === CODES.RESOURCE_TOTAL_EXCEEDED);
    assert.exists(total, 'no aggregate entry');
    expect(total?.path).to.deep.equal(['cpu']);
    expect(total?.meta).to.include({
      resource: 'cpu', tier: 'stratus', app: 'a', total: 18, maximum: 15,
    });
    expect(total?.value).to.equal(18);
    expect(total?.message).to.match(/Too much CPU/);
  });

  it('accepts three components that fill the CPU budget to the last tenth', () => {
    // 4.7 + 4.4 + 5.9 is 15.000000000000002 as floats and 150 tenths.
    const components = {
      a: fakeComponent('a', { cpu: 4.7, ram: 1000, hdd: 10 }),
      b: fakeComponent('b', { cpu: 4.4, ram: 1000, hdd: 10 }),
      c: fakeComponent('c', { cpu: 5.9, ram: 1000, hdd: 10 }),
    };
    expect(compose(components)).to.deep.equal([]);
  });

  it('accepts three components off the grid that fill the CPU budget to the last hundredth', () => {
    // 0.1 + 0.18 + 14.72 is 15 cores; as tenths added as floats it is
    // 150.00000000000003, which is the arithmetic the model does not do.
    const components = {
      a: fakeComponent('a', { cpu: 0.1, ram: 1000, hdd: 10 }),
      b: fakeComponent('b', { cpu: 0.18, ram: 1000, hdd: 10 }),
      c: fakeComponent('c', { cpu: 14.72, ram: 1000, hdd: 10 }),
    };
    expect(compose(components)).to.deep.equal([]);
  });

  it('refuses three components a hundredth over the CPU budget, reporting the total in cores', () => {
    const components = {
      a: fakeComponent('a', { cpu: 0.1, ram: 1000, hdd: 10 }),
      b: fakeComponent('b', { cpu: 0.18, ram: 1000, hdd: 10 }),
      c: fakeComponent('c', { cpu: 14.73, ram: 1000, hdd: 10 }),
    };
    const total = compose(components).find((e) => e.code === CODES.RESOURCE_TOTAL_EXCEEDED);
    assert.exists(total, 'no aggregate entry');
    expect(total?.meta).to.include({ resource: 'cpu', total: 15.01, maximum: 15 });
    expect(total?.value).to.equal(15.01);
  });

  it('refuses three components a tenth over the CPU budget, reporting the total in cores', () => {
    const components = {
      a: fakeComponent('a', { cpu: 4.7, ram: 1000, hdd: 10 }),
      b: fakeComponent('b', { cpu: 4.4, ram: 1000, hdd: 10 }),
      c: fakeComponent('c', { cpu: 6.0, ram: 1000, hdd: 10 }),
    };
    const total = compose(components).find((e) => e.code === CODES.RESOURCE_TOTAL_EXCEEDED);
    assert.exists(total, 'no aggregate entry');
    expect(total?.meta).to.include({ resource: 'cpu', total: 15.1, maximum: 15 });
    expect(total?.value).to.equal(15.1);
  });

  it('rejects a multi-component app whose RAM total exceeds stratus', () => {
    const components = {
      a: fakeComponent('a', { cpu: 1, ram: 30000, hdd: 10 }),
      b: fakeComponent('b', { cpu: 1, ram: 30000, hdd: 10 }),
    };
    const total = compose(components).find((e) => e.code === CODES.RESOURCE_TOTAL_EXCEEDED);
    assert.exists(total, 'no aggregate entry');
    expect(total?.path).to.deep.equal(['ram']);
    expect(total?.meta).to.include({ resource: 'ram', tier: 'stratus' });
    expect(total?.message).to.match(/Too much RAM/);
  });

  it('rejects a multi-component app whose HDD total exceeds stratus', () => {
    const components = {
      a: fakeComponent('a', { cpu: 1, ram: 1000, hdd: 500 }),
      b: fakeComponent('b', { cpu: 1, ram: 1000, hdd: 500 }),
    };
    const total = compose(components).find((e) => e.code === CODES.RESOURCE_TOTAL_EXCEEDED);
    assert.exists(total, 'no aggregate entry');
    expect(total?.path).to.deep.equal(['hdd']);
    expect(total?.meta).to.include({ resource: 'hdd', tier: 'stratus' });
    expect(total?.message).to.match(/Too much SSD/);
  });

  it('accepts an empty component map as a no-op (nothing to check)', () => {
    expect(compose({})).to.deep.equal([]);
  });
});

describe('validateComposeResources — tiered', () => {
  it('checks tiered sub-fields against their per-tier caps when tiered:true', () => {
    // cpubasic=5 is legal on stratus but exceeds cumulus cap (<=3)
    const components = {
      web: fakeComponent('web', {
        cpu: 1, ram: 500, hdd: 10, tiered: true,
        cpubasic: 5, rambasic: 500, hddbasic: 10,
        cpusuper: 1, ramsuper: 500, hddsuper: 10,
        cpubamf: 1, rambamf: 500, hddbamf: 10,
      }),
    };
    const errors = compose(components);
    expect(errors.some((e) => e.message.includes('Cumulus'))).to.be.true;
    const cumulus = errors.find((e) => e.meta && e.meta['tier'] === 'cumulus');
    expect(cumulus?.path).to.deep.equal(['compose', 'web', 'cpubasic']);
    expect(cumulus?.code).to.equal(CODES.OUT_OF_RANGE);
  });

  it('blames the tier sub-field that failed, not the base field that did not', () => {
    // One component is checked four times — base, then once per tier. Only
    // cpubamf is bad here; cpu, cpubasic and cpusuper are all in bounds, and
    // reporting any of them would send the submitter after a valid field.
    const components = {
      web: fakeComponent('web', {
        cpu: 1, ram: 500, hdd: 10, tiered: true,
        cpubasic: 1, rambasic: 500, hddbasic: 10,
        cpusuper: 1, ramsuper: 500, hddsuper: 10,
        cpubamf: 99, rambamf: 500, hddbamf: 10,
      }),
    };
    const errors = compose(components);
    const perComponent = errors.filter((e) => e.code === CODES.OUT_OF_RANGE);
    expect(perComponent).to.have.length(1);
    expect(perComponent[0]?.path).to.deep.equal(['compose', 'web', 'cpubamf']);
    expect(errors.every((e) => e.path.at(-1) !== 'cpu'
      || e.code === CODES.RESOURCE_TOTAL_EXCEEDED)).to.be.true;
  });

  it('holds a tier sub-field to no step', () => {
    const components = {
      web: fakeComponent('web', {
        cpu: 1, ram: 500, hdd: 10, tiered: true,
        cpubasic: 0.25, rambasic: 512, hddbasic: 11,
        cpusuper: 1, ramsuper: 500, hddsuper: 10,
        cpubamf: 1, rambamf: 500, hddbamf: 10,
      }),
    };
    expect(compose(components)).to.deep.equal([]);
  });

  it('sums tiered totals per tier independently against each tier cap', () => {
    // 3 components × cpubamf=6 → 18 on stratus (cap 15)
    /** @param {string} n */
    const mkComp = (n) => fakeComponent(n, {
      cpu: 1, ram: 500, hdd: 10, tiered: true,
      cpubasic: 1, rambasic: 500, hddbasic: 10,
      cpusuper: 1, ramsuper: 500, hddsuper: 10,
      cpubamf: 6, rambamf: 500, hddbamf: 10,
    });
    const components = { a: mkComp('a'), b: mkComp('b'), c: mkComp('c') };
    const errors = compose(components);
    expect(
      errors.some((e) => /Too much CPU/.test(e.message) && /Stratus/.test(e.message)),
    ).to.be.true;
    const total = errors.find((e) => e.code === CODES.RESOURCE_TOTAL_EXCEEDED);
    expect(total?.path).to.deep.equal(['cpu']);
    expect(total?.meta).to.include({ tier: 'stratus', resource: 'cpu', total: 18 });
  });

  it('falls back to cpu/ram/hdd when a tiered component lacks sub-fields', () => {
    // Component flagged tiered but missing sub-fields — fallback uses plain
    // cpu/ram/hdd for all tiers. cpu=4 exceeds cumulus cap (<=3).
    const components = {
      web: fakeComponent('web', {
        cpu: 4, ram: 500, hdd: 10, tiered: true,
      }),
    };
    const errors = compose(components);
    expect(errors.some((e) => e.message.includes('Cumulus'))).to.be.true;
    // And the fallback names the field it actually read: there is no
    // `cpubasic` in this document to point at.
    const cumulus = errors.find((e) => e.meta && e.meta['tier'] === 'cumulus');
    expect(cumulus?.path).to.deep.equal(['compose', 'web', 'cpu']);
  });
});
