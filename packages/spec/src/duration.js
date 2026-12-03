const SECONDS_PER_UNIT = Object.freeze({ s: 1, m: 60, h: 3600 });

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
  const unit = /** @type {keyof typeof SECONDS_PER_UNIT} */ (match[2]);
  return parseInt(/** @type {string} */ (match[1]), 10) * SECONDS_PER_UNIT[unit];
}
