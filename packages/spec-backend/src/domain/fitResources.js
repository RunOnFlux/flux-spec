import { FluxAppSpecV9, SpecConstraintsV9 } from '@runonflux/flux-spec';
import { resourceRules } from '../legacy/resourceValidation.js';
import { toUnits, fromUnits } from '../legacy/tierResourceModel.js';

/** @import { SpecBlob } from '@runonflux/flux-spec' */
/** @import { ResourceChange } from './types.js' */

/**
 * The rules a resource value is held to: its floor, the decimals it may state,
 * and the step it must sit on, if any.
 * @typedef {{min: number, decimals: number, step: ?number}} ResourceRules
 */

/**
 * Where one resource value is stored, and the rules it is held to.
 * @typedef {{component: string, resource: ResourceChange['resource'], holder: Record<string, unknown>,
 *   field: string, rules: ResourceRules}} ResourceSlot
 */

/**
 * fitResources — a spec document with each component's resources raised to the
 * nearest values its version accepts.
 *
 * A writer that translates a request into a spec states what was asked for;
 * this answers what the network would take instead. Each component's `cpu`,
 * `memory` and `persistentStorage` value below its version's floor, more
 * precise than its version states, or (v1-v3) off its version's step is raised
 * to the smallest value at or above it that meets all three. A value is never
 * lowered: one above its version's maximum, or one that is not a number, is
 * left as it is for validation to report. Nothing else in the document changes.
 *
 * Changes are named in the components' own vocabulary — the component's name
 * and `cpu`, `memory` or `persistentStorage`, as every version's components
 * answer them — whatever fields the version's document stores them in.
 */

/**
 * The nearest value at or above `value` with at most `decimals` decimals, at least `min` and, when given, on `step`.
 * @param {number} value
 * @param {ResourceRules} rules
 * @returns {number}
 */
function raised(value, { min, decimals, step }) {
  const grid = toUnits(10 ** -decimals);
  let units = Math.ceil(toUnits(value) / grid) * grid;
  if (fromUnits(units) < value) units += grid;
  if (step !== null) {
    const stepUnits = toUnits(step);
    units = Math.ceil(units / stepUnits) * stepUnits;
  }
  return fromUnits(Math.max(units, toUnits(min)));
}

/**
 * Where each resource of a v1-v8 component is stored, and the rules it is held to.
 * @param {Record<string, unknown>} component
 * @param {string} name
 * @param {boolean} quantized
 * @returns {ResourceSlot[]}
 */
function legacySlots(component, name, quantized) {
  return [
    { component: name, resource: 'cpu', holder: component, field: 'cpu', rules: resourceRules('cpu', { quantized }) },
    { component: name, resource: 'memory', holder: component, field: 'ram', rules: resourceRules('ram', { quantized }) },
    { component: name, resource: 'persistentStorage', holder: component, field: 'hdd', rules: resourceRules('hdd', { quantized }) },
  ];
}

/**
 * A value read from a draft is a JSON object.
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * The label a draft gives a component or app: its name when it states one.
 * @param {unknown} name
 * @returns {string}
 */
function labelOf(name) {
  return typeof name === 'string' ? name : '';
}

/**
 * Where each resource of a v9 component is stored, and the rules its schema and constraints hold it to.
 * @param {SpecBlob} doc
 * @returns {ResourceSlot[]}
 */
function v9Slots(doc) {
  const defs = FluxAppSpecV9.submissionSchema.$defs;
  const { cpu, memory } = defs.component.properties;
  const { sizeGb } = defs.persistentStorage.properties;
  const components = isRecord(doc.components) ? doc.components : {};
  return Object.entries(components).flatMap(([name, component]) => {
    if (!isRecord(component)) return [];
    const storage = component['persistentStorage'];
    /** @type {ResourceSlot[]} */
    const slots = [
      {
        component: name, resource: 'cpu', holder: component, field: 'cpu',
        rules: { min: cpu.minimum, decimals: SpecConstraintsV9.cpuMaxDecimals, step: null },
      },
      {
        component: name, resource: 'memory', holder: component, field: 'memory',
        rules: { min: memory.minimum, decimals: 0, step: null },
      },
    ];
    if (isRecord(storage)) {
      slots.push({
        component: name, resource: 'persistentStorage', holder: storage, field: 'sizeGb',
        rules: { min: sizeGb.minimum, decimals: 0, step: null },
      });
    }
    return slots;
  });
}

/**
 * Every resource value a document states, by document layout: flat v1-v3, `compose` v4-v8, `components` v9.
 * @param {SpecBlob} doc
 * @returns {ResourceSlot[]}
 */
function resourceSlots(doc) {
  const { version } = doc;
  if (typeof version !== 'number') throw new Error(`fitResources: no resource layout for version ${version}`);
  if (version === 9) return v9Slots(doc);
  if (version >= 4 && version <= 8) {
    return (Array.isArray(doc.compose) ? doc.compose : []).filter(isRecord).flatMap(
      (component) => legacySlots(component, labelOf(component['name']), false),
    );
  }
  if (version >= 1 && version <= 3) return legacySlots(doc, labelOf(doc.name), true);
  throw new Error(`fitResources: no resource layout for version ${version}`);
}

/**
 * @param {SpecBlob} doc - a spec document of any version, as it would be submitted
 * @returns {{doc: SpecBlob, changes: ResourceChange[]}}
 *   a copy of `doc` with its resources raised, and one entry per value raised; `doc` is not modified
 * @throws {Error} for a version none of the layouts here is
 */
export function fitResources(doc) {
  const fitted = structuredClone(doc);
  /** @type {ResourceChange[]} */
  const changes = [];
  for (const {
    component, resource, holder, field, rules,
  } of resourceSlots(fitted)) {
    const from = holder[field];
    if (typeof from !== 'number' || !Number.isFinite(from)) continue;
    const to = raised(from, rules);
    if (to === from) continue;
    holder[field] = to;
    changes.push({
      component, resource, from, to,
    });
  }
  return { doc: fitted, changes };
}
