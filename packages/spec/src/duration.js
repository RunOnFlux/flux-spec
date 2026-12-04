import { present } from './present.js';

const SECONDS_PER_UNIT = new Map([['s', 1], ['m', 60], ['h', 3600]]);

/**
 * Parse a duration string (e.g. "5s", "30m", "8h") to seconds.
 * Only accepts the format validated by the schema pattern ^\d+[smh]$.
 *
 * @param {string} str - Duration string.
 * @returns {number} Duration in seconds.
 * @throws {Error} If the format is invalid.
 */
export function parseDuration(str) {
  const match = str.match(/^(\d+)([smh])$/);
  if (!match) throw new Error(`Invalid duration format: "${str}"`);
  return parseInt(present(match[1], "a duration's number"), 10) * present(SECONDS_PER_UNIT.get(present(match[2], "a duration's unit")), "a unit's seconds");
}
