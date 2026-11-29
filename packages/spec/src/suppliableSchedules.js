/**
 * The height schedules a deployment may supply for a network the library does
 * not define, by name. A schedule registers itself here when it is declared
 * suppliable, and `Chain.withSchedules` looks it up.
 */
const SUPPLIABLE = new Map();

/**
 * @param {string} name
 * @param {object} schedule - a HeightSchedule
 * @throws {Error} on a name already registered
 */
export function registerSuppliable(name, schedule) {
  if (SUPPLIABLE.has(name)) throw new Error(`HeightSchedule: "${name}" is already a suppliable schedule`);
  SUPPLIABLE.set(name, schedule);
}

/**
 * @param {string} name
 * @returns {object|undefined} the suppliable HeightSchedule of that name
 */
export function suppliableSchedule(name) {
  return SUPPLIABLE.get(name);
}
