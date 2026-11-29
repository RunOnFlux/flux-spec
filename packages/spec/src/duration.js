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
  const num = parseInt(match[1], 10);
  const unit = match[2];
  if (unit === 's') return num;
  if (unit === 'm') return num * 60;
  if (unit === 'h') return num * 3600;
}
