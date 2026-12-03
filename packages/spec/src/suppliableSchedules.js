/**
 * The height schedules a deployment may supply for a network the library does
 * not define, by name. A schedule registers itself here when it is declared
 * suppliable, and `Chain.withSchedules` looks it up.
 */
/** @type {Map<string, import('./Activation.js').HeightSchedule<unknown>>} */
const SUPPLIABLE = new Map();

/**
 * @param {string} name
 * @param {import('./Activation.js').HeightSchedule<unknown>} schedule
 * @throws {Error} on a name already registered
 */
export function registerSuppliable(name, schedule) {
  if (SUPPLIABLE.has(name)) throw new Error(`HeightSchedule: "${name}" is already a suppliable schedule`);
  SUPPLIABLE.set(name, schedule);
}

/**
 * @param {string} name
 * @returns {import('./Activation.js').HeightSchedule<unknown>|undefined} the suppliable HeightSchedule of that name
 */
export function suppliableSchedule(name) {
  return SUPPLIABLE.get(name);
}
