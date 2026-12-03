/**
 * Rendering a validation error's location.
 *
 * Segments live as an array — `['mounts', '/etc/nginx/nginx.conf', 'source']`
 * — because that is the only form that survives a key containing the
 * separator. Mount keys are filesystem paths, so this is the ordinary case
 * rather than an edge one.
 *
 * One renderer, used by both `mapError` (which returns raw entries some
 * callers read directly) and `ValidationError` (which materialises `field`).
 * Two call sites, one implementation, so the rendered form cannot drift from
 * the segments it came from.
 */

/** A segment needing no quoting when rendered into a dotted path. */
const BARE_SEGMENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/**
 * Render segments to JS property-access notation — the form the codebase
 * already reaches for (`slots["name"]`, `compose[0]`).
 *
 * @param {import('./types.js').PathSegment[]} path
 * @returns {string}
 */
export function renderPath(path) {
  return path.reduce((/** @type {string} */ acc, segment) => {
    if (typeof segment === 'number') return `${acc}[${segment}]`;
    if (BARE_SEGMENT.test(segment)) return acc ? `${acc}.${segment}` : segment;
    return `${acc}[${JSON.stringify(segment)}]`;
  }, '');
}

/**
 * Walk an ajv `instancePath` — an RFC 6901 JSON Pointer — returning both its
 * segments and the value it addresses.
 *
 * The two jobs are one walk because they share the escaping: a mount keyed
 * `/etc/nginx/nginx.conf` must render and resolve with `~1` decoded in both.
 *
 * `~1` decodes to `/` and `~0` to `~`, strictly in that order — reversed,
 * `~01` would decode to `/` instead of the `~1` RFC 6901 requires.
 *
 * A numeric segment becomes a number only when its container really is an
 * array, so an object keyed `"0"` stays a string and renders quoted.
 *
 * @param {unknown} data - the document ajv validated
 * @param {string} instancePath
 * @returns {{segments: import('./types.js').PathSegment[], value: unknown}}
 */
export function resolvePointer(data, instancePath) {
  const raw = instancePath ? instancePath.split('/').slice(1) : [];
  const segments = [];
  let current = data;

  for (const part of raw) {
    const key = part.replace(/~1/g, '/').replace(/~0/g, '~');
    segments.push(Array.isArray(current) && /^\d+$/.test(key) ? Number(key) : key);
    current = current === null || current === undefined ? undefined : /** @type {Record<string, unknown>} */ (current)[key];
  }

  return { segments, value: current };
}
