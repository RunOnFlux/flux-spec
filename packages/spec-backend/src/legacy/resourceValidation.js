/**
 * Resource validation for v1–v8 app specifications.
 *
 * Each validator returns an array of structured
 * `{path, code, message, meta, value}` entries that the owning version class
 * surfaces from its `validateSemantics()` / `validateCapacity()` override.
 * Zero throws — callers decide whether to aggregate or escalate.
 *
 * What is validated:
 *   1. Per field, per component: a number within the precision a submission
 *      may state, at or above its floor and at or below the tier's cap. A flat
 *      (v1–v3) document is also held to each field's step (`validateFlatResources`);
 *      a compose (v4–v8) component is not (`validateComposeResources`), the
 *      network holding one to nothing but the decimal limit and the totals.
 *   2. Total resources across components fit the largest tier after
 *      subtracting FluxOS-reserved overhead (`validateResourceCapacity`).
 *   3. When `tiered: true` is set on a component (v1-v7 only; v8
 *      dropped tiered), each per-tier sub-field (cpubasic, cpusuper,
 *      cpubamf and the ram/hdd twins) is bounded by that tier's cap
 *      AND each tier's summed totals fit that tier
 *
 * Notes on units:
 *   - The model holds every value as a whole number of hundred-millionths of
 *     its document unit, the network admitting eight decimals (see
 *     `tierResourceModel`). A value crosses once on the way in (`toUnits`)
 *     and a bound crosses back once on the way out to an error entry, whose
 *     `meta` and `value` are in the document's units. Every sum and
 *     comparison in between is integer arithmetic.
 *
 * Notes on access patterns:
 *   - v4-v8 components expose `component.cpu`, `component.memory`
 *     (= legacy ram), and the raw hdd via `component._field('_hdd')`.
 *     Tiered sub-fields are only on the underscored private bag since
 *     the base interface doesn't know about them.
 *   - v1-v3 specs expose the same fields spec-wide via AppComponentFlat
 *     (single synthetic component).
 *
 * Notes on addressing:
 *   - Which FIELD failed is not the resource dimension. One component is
 *     checked four times — once on cpu/ram/hdd and once per tier on
 *     cpubasic/cpusuper/cpubamf and their twins — so the failing field name
 *     travels with the values (see `tierTriple`) instead of being assumed.
 *   - WHERE the component sits is not derivable here: v1-v3 serialize their
 *     single component flat at the document root, v4-v8 serialize an ordered
 *     `compose` array. The flat door addresses the root; the compose door is
 *     handed `composeComponentPath`.
 */

import { CODES, decimalsOf } from '@runonflux/flux-spec';

import {
  TIER_AVAILABLE,
  CPU_MIN_CORES, RAM_MIN_MB, HDD_MIN_GB,
  CPU_STEP_CORES, RAM_STEP_MB, HDD_STEP_GB,
  CPU_MAX_DECIMALS, RAM_MAX_DECIMALS, HDD_MAX_DECIMALS,
  toUnits, fromUnits, coresOf,
} from './tierResourceModel.js';

/**
 * Each dimension's floor and step in model units, the decimals a submission
 * may state, and its prose.
 */
const UNITS = Object.freeze({
  cpu: Object.freeze({
    min: toUnits(CPU_MIN_CORES),
    step: toUnits(CPU_STEP_CORES),
    decimals: CPU_MAX_DECIMALS,
    prose: 'CPU',
    unit: 'cores',
  }),
  ram: Object.freeze({
    min: toUnits(RAM_MIN_MB),
    step: toUnits(RAM_STEP_MB),
    decimals: RAM_MAX_DECIMALS,
    prose: 'RAM',
    unit: 'MB',
  }),
  hdd: Object.freeze({
    min: toUnits(HDD_MIN_GB),
    step: toUnits(HDD_STEP_GB),
    decimals: HDD_MAX_DECIMALS,
    prose: 'SSD',
    unit: 'GB',
  }),
});

/**
 * The floor, decimals and step one dimension holds a submitted value to, in
 * the document's units; the step only when `quantized`, as a flat (v1-v3)
 * document is held to it and a compose component is not.
 *
 * @param {'cpu'|'ram'|'hdd'} resource
 * @param {{quantized?: boolean}} [options]
 * @returns {{min: number, decimals: number, step: number|null}}
 */
export function resourceRules(resource, { quantized = false } = {}) {
  const { min, step, decimals } = UNITS[resource];
  return { min: fromUnits(min), decimals, step: quantized ? fromUnits(step) : null };
}

/**
 * A tier's available budget for one dimension, in model units; config states
 * the CPU one in tenths.
 */
function capUnits(resource, tier) {
  const cap = TIER_AVAILABLE[tier][resource];
  return toUnits(resource === 'cpu' ? coresOf(cap) : cap);
}

/** A document-unit triple in the model's units, a non-number staying what it is. */
const inUnits = (triple) => ({
  cpu: typeof triple.cpu === 'number' ? toUnits(triple.cpu) : triple.cpu,
  ram: typeof triple.ram === 'number' ? toUnits(triple.ram) : triple.ram,
  hdd: typeof triple.hdd === 'number' ? toUnits(triple.hdd) : triple.hdd,
});

/**
 * Where a component's fields live in the document.
 *
 * A path addresses the document the CONSUMER is holding, which for a
 * submission failure is the raw wire form. v1-v3 put cpu/ram/hdd at the
 * document root — the single component IS the spec — so their prefix is empty.
 * v4-v8 hold components in `compose`, and a component there is addressed by its
 * name, which is unique within the app and is how every version's components
 * are keyed: `['compose', 'web', 'ram']`. The field keeps the name the document
 * gives it.
 */
export const flatComponentPath = () => [];
export const composeComponentPath = (name) => ['compose', name];

/**
 * Where one of a compose component's own entries sits: under the component's
 * name, except an entry about the name itself, which addresses the component by
 * its position in `compose` — the one address a bad name does not spoil.
 *
 * @param {string} name - the component's name
 * @param {number} index - its position in `compose`
 * @param {Array<string|number>} path - the entry's path within the component
 * @returns {Array<string|number>}
 */
export const composeEntryPath = (name, index, path) => ['compose', path[0] === 'name' ? index : name, ...path];

/** The field names a plain, non-tiered check reports against. */
const BASE_FIELDS = Object.freeze({ cpu: 'cpu', ram: 'ram', hdd: 'hdd' });

/** The sub-field suffix and prose label each tier is checked through. */
const TIERS = Object.freeze({
  cumulus: { suffix: 'basic', label: 'Cumulus' },
  nimbus: { suffix: 'super', label: 'Nimbus' },
  stratus: { suffix: 'bamf', label: 'Stratus' },
});

/**
 * Read a legacy underscored private field off a component instance.
 * Legacy sub-fields (cpubasic, rambasic, etc.) aren't in the base
 * interface; they live in the private `#fields` bag keyed with a
 * leading underscore.
 */
function legacyField(component, name) {
  return component._field(`_${name}`);
}

/**
 * Legacy hdd value of a component, in GB. Falls back to the raw
 * underscored field; components that don't expose it return undefined.
 */
function legacyHdd(component) {
  return legacyField(component, 'hdd');
}

/**
 * The triple one tier is checked against, plus the field each value actually
 * came from.
 *
 * A component may declare `tiered: true` and omit the sub-fields, in which
 * case plain cpu/ram/hdd stand in for every tier. When that fallback fires
 * the field that failed is `cpu` — there is no `cpubasic` in the document to
 * blame — so the names travel with the values rather than being derived from
 * the tier.
 */
function tierTriple(comp, tier, compHdd) {
  const { suffix } = TIERS[tier];
  const pick = (base, fallback) => {
    const value = legacyField(comp, `${base}${suffix}`);
    return value === undefined || value === null
      ? { value: fallback, field: base }
      : { value, field: `${base}${suffix}` };
  };

  const cpu = pick('cpu', comp.cpu);
  const ram = pick('ram', comp.memory);
  const hdd = pick('hdd', compHdd);

  return {
    triple: { cpu: cpu.value, ram: ram.value, hdd: hdd.value },
    fields: { cpu: cpu.field, ram: ram.field, hdd: hdd.field },
  };
}

/**
 * One per-field bounds check, in the model's units; the entry reports every
 * bound in the document's.
 *
 * The finite-number arm is split out because it is a different failure to
 * report: `WRONG_TYPE` for "that is not a number at all", `OUT_OF_RANGE` for
 * the bounds predicate that follows. The predicate is one code because the
 * boolean cannot say which of its bounds broke; `meta` carries them all, the
 * step among them only when the field is held to one. The precision is in
 * the predicate rather than implied by the crossing: a value stating more
 * decimals than the model unit resolves rounds onto the unit grid, and only
 * the value as stated can show it.
 */
function boundsEntry(path, label, resource, value, { tier, quantized }) {
  const {
    min, step, decimals, prose, unit,
  } = UNITS[resource];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return {
      path,
      code: CODES.WRONG_TYPE,
      message: `${prose} for ${label} must be a number of ${unit}`,
      meta: { expected: 'number', tier },
      value,
    };
  }
  const max = capUnits(resource, tier);
  const units = toUnits(value);
  const offStep = quantized && units % step !== 0;
  // consensus: legacy-resource-precision
  const tooPrecise = decimalsOf(value) > decimals;
  if (tooPrecise || units < min || units > max || offStep) {
    const meta = {
      minimum: fromUnits(min), maximum: fromUnits(max), decimals, tier,
    };
    if (quantized) meta.step = fromUnits(step);
    return {
      path,
      code: CODES.OUT_OF_RANGE,
      message: boundsMessage({
        prose, unit, label, value, tier, decimals, tooPrecise,
        min: fromUnits(min), max: fromUnits(max), step: fromUnits(step), below: units < min, above: units > max,
      }),
      meta,
      value,
    };
  }
  return null;
}

/** What is wrong with a resource value, in words, the first bound it breaks first. */
function boundsMessage({
  prose, unit, label, value, tier, decimals, tooPrecise, min, max, step, below, above,
}) {
  const subject = `${prose} ${value} ${unit} for ${label}`;
  if (tooPrecise) {
    return decimals === 0
      ? `${subject} must be a whole number of ${unit}`
      : `${subject} states more than ${decimals} decimal places`;
  }
  if (below) return `${subject} is below the minimum of ${min} ${unit}`;
  if (above) return `${subject} is above the ${tier} maximum of ${max} ${unit}`;
  return `${subject} must be a multiple of ${step} ${unit}`;
}

/**
 * Validate a { cpu, ram, hdd } triple against a tier's available
 * resources, plus the precision, the floors and, when `quantized`, the
 * steps.
 *
 * @param {string} label - "<name>" or "<name> Cumulus" etc. for error prose.
 *   Prose only: the component is addressed by `pathPrefix` and the tier is
 *   carried in `meta.tier`, so no consumer has to read either back out of it.
 * @param {object} triple - { cpu, ram, hdd } (ram in MB, hdd in GB)
 * @param {'cumulus'|'nimbus'|'stratus'} tier
 * @param {object} [options]
 * @param {Array<string|number>} [options.pathPrefix] - Where this component
 *   sits in the document; `[]` for the flat v1-v3 layout.
 * @param {{cpu: string, ram: string, hdd: string}} [options.fields] - The
 *   real field names behind the triple, so a bad `cpubamf` is not reported
 *   as `cpu`.
 * @param {boolean} [options.quantized=false] - Hold each field to its step as
 *   well; the flat v1-v3 layout is, a compose component is not.
 * @returns {Array<{path: Array<string|number>, code: string, message: string,
 *   meta: object, value: *}>}
 */
export function validateResourceTriple(label, triple, tier = 'stratus', options = {}) {
  const { pathPrefix = [], fields = BASE_FIELDS, quantized = false } = options;
  const errors = [];

  for (const resource of ['cpu', 'ram', 'hdd']) {
    const entry = boundsEntry([...pathPrefix, fields[resource]], label, resource, triple[resource], {
      tier, quantized,
    });
    if (entry) errors.push(entry);
  }

  return errors;
}

/**
 * Check aggregate resource totals against tier capacity caps.
 *
 * Mirrors the network's `checkComposeHWParameters`: accumulate totals across
 * components in the model's units, check against tier budgets. Tiered apps
 * check each tier separately; non-tiered apps check against stratus (the
 * largest).
 *
 * This is gossip-safe — it holds no per-field rule, as the network holds
 * none on a stored compose document. Called from each compose class's
 * `validateCapacity()`.
 *
 * @param {Object<string, AppComponentBase>} components - spec.components
 * @returns {Array<{path: Array<string|number>, code: string, message: string,
 *   meta: object, value: *}>}
 */
export function validateResourceCapacity(components) {
  const errors = [];
  const comps = Object.values(components || {});
  if (comps.length === 0) return errors;

  const isTiered = comps.some((c) => legacyField(c, 'tiered') === true);

  let total = { cpu: 0, ram: 0, hdd: 0 };
  let totalBasic = { cpu: 0, ram: 0, hdd: 0 };
  let totalSuper = { cpu: 0, ram: 0, hdd: 0 };
  let totalBamf = { cpu: 0, ram: 0, hdd: 0 };

  for (const comp of comps) {
    const compHdd = legacyHdd(comp);

    if (isTiered) {
      totalBasic = sumTriples(totalBasic, inUnits(tierTriple(comp, 'cumulus', compHdd).triple));
      totalSuper = sumTriples(totalSuper, inUnits(tierTriple(comp, 'nimbus', compHdd).triple));
      totalBamf = sumTriples(totalBamf, inUnits(tierTriple(comp, 'stratus', compHdd).triple));
    } else {
      total = sumTriples(total, inUnits({ cpu: comp.cpu, ram: comp.memory, hdd: compHdd }));
    }
  }

  if (isTiered) {
    errors.push(...checkTotalsAgainstTier(comps[0].name, totalBasic, 'cumulus', true));
    errors.push(...checkTotalsAgainstTier(comps[0].name, totalSuper, 'nimbus', true));
    errors.push(...checkTotalsAgainstTier(comps[0].name, totalBamf, 'stratus', true));
  } else {
    errors.push(...checkTotalsAgainstTier(comps[0].name, total, 'stratus', false));
  }

  return errors;
}

/**
 * Per-component bounds on every component, then the aggregate capacity.
 *
 * @param {Object<string, AppComponentBase>} components - spec.components
 * @param {(name: string) => Array<string|number>} componentPath - Where a
 *   component sits in the serialized document.
 * @param {boolean} quantized - Hold each field to its step as well.
 */
function validateComponentResources(components, componentPath, quantized) {
  const errors = [];
  const comps = Object.entries(components || {});
  if (comps.length === 0) return errors;

  const isTiered = comps.some(([, c]) => legacyField(c, 'tiered') === true);

  comps.forEach(([name, comp]) => {
    const compHdd = legacyHdd(comp);
    const pathPrefix = componentPath(name);

    errors.push(...validateResourceTriple(comp.name, {
      cpu: comp.cpu,
      ram: comp.memory,
      hdd: compHdd,
    }, 'stratus', { pathPrefix, quantized }));

    if (isTiered) {
      for (const tier of Object.keys(TIERS)) {
        const { triple, fields } = tierTriple(comp, tier, compHdd);
        errors.push(...validateResourceTriple(
          `${comp.name} ${TIERS[tier].label}`, triple, tier, { pathPrefix, fields, quantized },
        ));
      }
    }
  });

  errors.push(...validateResourceCapacity(components));

  return errors;
}

/**
 * Full resource validation of a flat (v1-v3) document: each field within
 * its precision, on its step, at or above its floor and within the tier
 * cap, then the totals. The network holds all of it on every stored message,
 * so the flat classes run it from `validateCapacity()` as well as
 * `validateSemantics()`. Fields are addressed at the document root.
 *
 * @param {Object<string, AppComponentBase>} components - spec.components
 * @returns {Array<{path: Array<string|number>, code: string, message: string,
 *   meta: object, value: *}>}
 */
export function validateFlatResources(components) {
  // consensus: flat-resource-step
  return validateComponentResources(components, flatComponentPath, true);
}

/**
 * Full resource validation of a compose (v4-v8) document for a new
 * submission: each component's fields within their precision, at or above
 * their floor and within the tier cap, then the totals. No step: the network
 * holds a compose component to none, and a registration may state a quarter
 * of a core or 512 MB.
 *
 * Called from each compose class's `validateSemantics()`, which is invoked by
 * `assertSemanticValid()` in the `fromSubmission` path.
 *
 * @param {Object<string, AppComponentBase>} components - spec.components
 * @param {(name: string) => Array<string|number>} componentPath - Where a
 *   component sits in the serialized document: `composeComponentPath`.
 * @returns {Array<{path: Array<string|number>, code: string, message: string,
 *   meta: object, value: *}>}
 */
export function validateComposeResources(components, componentPath) {
  // consensus: compose-resource-no-step
  return validateComponentResources(components, componentPath, false);
}

/**
 * Check accumulated per-app resource totals, in the model's units, against
 * a tier's available-for-apps budget; the entry reports both in the
 * document's. Message prose mirrors the legacy FluxOS wording: "Too much X for <Tier> resources assigned..." in the tiered
 * branch (including stratus), "Too much X resources assigned..." in
 * the non-tiered branch (stratus only).
 *
 * The path names the app-wide resource dimension rather than any one
 * component's field: no single field is at fault, the sum is. Which tier's
 * budget it broke is in `meta.tier` — the three tiered passes otherwise
 * differ only in prose.
 */
function checkTotalsAgainstTier(appName, totals, tier, withTierLabel) {
  const errors = [];
  const tierLabel = TIERS[tier].label;
  const totalLabel = withTierLabel ? ` for ${tierLabel}` : '';

  for (const resource of ['cpu', 'ram', 'hdd']) {
    const cap = capUnits(resource, tier);
    if (totals[resource] > cap) {
      const { prose } = UNITS[resource];
      errors.push({
        path: [resource],
        code: CODES.RESOURCE_TOTAL_EXCEEDED,
        message: `Too much ${prose}${totalLabel} resources assigned for ${appName}`,
        meta: {
          tier, resource, app: appName, total: fromUnits(totals[resource]), maximum: fromUnits(cap),
        },
        value: fromUnits(totals[resource]),
      });
    }
  }

  return errors;
}

function sumTriples(a, b) {
  return {
    cpu: (a.cpu || 0) + (typeof b.cpu === 'number' ? b.cpu : 0),
    ram: (a.ram || 0) + (typeof b.ram === 'number' ? b.ram : 0),
    hdd: (a.hdd || 0) + (typeof b.hdd === 'number' ? b.hdd : 0),
  };
}
