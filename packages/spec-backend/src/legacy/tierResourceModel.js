/**
 * Frozen resource model for v1–v8 app specifications.
 *
 * The tier constants are a snapshot of FluxOS's `config.fluxSpecifics` and
 * `config.lockedSystemResources` at the time v1–v8 specs were the active
 * submission format, in the units that config states them in: CPU in tenths
 * of a core, RAM in megabytes, disk in gigabytes, every one a whole number.
 * The values are **consensus-relevant**: two nodes that disagree on the tier
 * caps would disagree on whether a given spec is valid, which would fork the
 * chain.
 *
 * A document states cpu in cores, ram in megabytes and hdd in gigabytes, and
 * the network admits at most eight decimals on any of them (`DECIMAL_LIMIT`),
 * so a stored value may state that many. The model holds every value as a
 * whole number of hundred-millionths of its document unit: `toUnits` takes a
 * value across once, and every sum and comparison after that is integer
 * arithmetic, so components filling a budget to the last admitted decimal add
 * up to the budget and not a hair over it.
 * A bound crosses back once, through `fromUnits`, on its way out to an error
 * entry, whose `meta` and `value` are in the document's units.
 *
 * The values are frozen. They do NOT evolve. v9 introduced a new
 * resource model (single tier, no tiered sub-fields, structured
 * persistentStorage+swap); v9's rules live in SpecConstraintsV9 in
 * `@runonflux/flux-spec`, not here.
 */

/**
 * The most decimals the network admits on a stored resource value; the model
 * unit resolves every one of them.
 */
export const DECIMAL_LIMIT = 8;

/** Model units per document unit: one for each admitted decimal. */
const UNIT_SCALE = 10 ** DECIMAL_LIMIT;

/** Tenths of a core per core: the unit config states CPU caps in. */
export const CPU_TENTHS_PER_CORE = 10;

/**
 * Raw tier capacity — total resources the tier provides on the host
 * before reserving for FluxOS itself. Must subtract SYSTEM_LOCKED to
 * get what's actually available to apps.
 */
export const TIER_CAPS = Object.freeze({
  cumulus: Object.freeze({ cpu: 40, ram: 7000, hdd: 220 }),
  nimbus: Object.freeze({ cpu: 80, ram: 30000, hdd: 440 }),
  stratus: Object.freeze({ cpu: 160, ram: 61000, hdd: 880 }),
});

/**
 * Resources permanently reserved for FluxOS + system overhead. These
 * are not available for app allocation on any tier.
 */
export const SYSTEM_LOCKED = Object.freeze({ cpu: 10, ram: 2000, hdd: 60 });

/**
 * Resources actually available for apps per tier (TIER_CAPS minus
 * SYSTEM_LOCKED). Consumers should generally use this, not TIER_CAPS.
 */
export const TIER_AVAILABLE = Object.freeze({
  cumulus: Object.freeze({ cpu: 30, ram: 5000, hdd: 160 }),
  nimbus: Object.freeze({ cpu: 70, ram: 28000, hdd: 380 }),
  stratus: Object.freeze({ cpu: 150, ram: 59000, hdd: 820 }),
});

/**
 * Per-field floors, in the document's units. A flat (v1–v3) document and a
 * compose (v4–v8) component are both held to them.
 */
export const CPU_MIN_CORES = 0.1;
export const RAM_MIN_MB = 100;
export const HDD_MIN_GB = 1;

/**
 * Per-field steps, in the document's units: a value is declared as a whole
 * multiple of its step (cpu 0.3 is three tenths; 0.25 is not a whole number
 * of them). A flat (v1–v3) document is held to them; a compose (v4–v8)
 * component is not, the network holding one to nothing but the decimal
 * limit and the app's totals.
 */
export const CPU_STEP_CORES = 0.1;
export const RAM_STEP_MB = 100;
export const HDD_STEP_GB = 1;

/**
 * The precision a submission may state, in decimals of the document's unit:
 * a thousandth of a core, a whole megabyte, a whole gigabyte. Stricter than
 * the network, which admits `DECIMAL_LIMIT` decimals on a stored value, so
 * the read door holds none of it.
 */
export const CPU_MAX_DECIMALS = 3;
export const RAM_MAX_DECIMALS = 0;
export const HDD_MAX_DECIMALS = 0;

/**
 * A document's value as a whole number of model units.
 *
 * A value within the decimal limit is the double nearest to the decimal it
 * states; scaled by `UNIT_SCALE` it lies within a small fraction of a unit
 * of the whole number that decimal names, and the nearest whole number is
 * that number. The product itself need not be whole (1.1 × 10^8 is not), so
 * the crossing rounds to it, losing nothing.
 *
 * @param {number} value - cores, megabytes or gigabytes as the document states them
 * @returns {number}
 */
export function toUnits(value) {
  // consensus: legacy-model-units
  return Math.round(value * UNIT_SCALE);
}

/**
 * Model units back to the document's units, for an error entry.
 *
 * @param {number} units
 * @returns {number}
 */
export function fromUnits(units) {
  return units / UNIT_SCALE;
}

/**
 * A CPU cap stated in tenths of a core, as config states it, in cores.
 *
 * @param {number} tenths
 * @returns {number}
 */
export function coresOf(tenths) {
  return tenths / CPU_TENTHS_PER_CORE;
}
