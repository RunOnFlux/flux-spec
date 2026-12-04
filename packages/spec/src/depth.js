/**
 * Nesting-depth bound for untrusted documents.
 *
 * Every walk over a spec or manifest — canonicalization, the reserved-key
 * scan, `JSON.stringify`, `structuredClone`, ajv's validator — is recursive.
 * A document nested deeply enough exhausts the call stack, and a `RangeError`
 * thrown from inside validation is not a rejection: it escapes as a crash on
 * whichever node received the message, and every node that receives the relay
 * crashes identically.
 *
 * A byte cap does not help. Nesting costs about five bytes a level, so the
 * 2 MB spec limit still admits roughly 400,000 levels — and the size check
 * itself calls `JSON.stringify`, so it overflows while trying to measure the
 * document it was meant to reject.
 *
 * The bound sits far above the nesting any real spec uses.
 */
export const MAX_DOCUMENT_DEPTH = 32;

/**
 * Whether `value` nests deeper than `limit`. Anything else the walk meets (a
 * getter or proxy that throws) propagates as itself.
 *
 * Deliberately iterative. A recursive depth check overflows on exactly the
 * input it exists to reject, which is how a guard becomes the vulnerability.
 *
 * @param {unknown} value - any value
 * @param {number} limit
 * @returns {boolean}
 */
export function exceedsMaxDepth(value, limit) {
  if (value === null || typeof value !== 'object') return false;

  /** @type {Array<[object, number]>} */
  const stack = [[value, 1]];
  for (let top = stack.pop(); top !== undefined; top = stack.pop()) {
    const [node, depth] = top;
    if (depth > limit) return true;
    for (const child of Object.values(node)) {
      if (child !== null && typeof child === 'object') stack.push([child, depth + 1]);
    }
  }
  return false;
}

/**
 * Throw if `value` nests deeper than `limit`.
 *
 * @param {unknown} value - any value
 * @param {number} [limit=MAX_DOCUMENT_DEPTH]
 * @param {string} [label='document'] - Names the subject in the error.
 * @throws {RangeError} If the limit is exceeded.
 */
export function assertMaxDepth(value, limit = MAX_DOCUMENT_DEPTH, label = 'document') {
  if (exceedsMaxDepth(value, limit)) {
    throw new RangeError(`${label} nests deeper than the maximum of ${limit} levels`);
  }
}

/**
 * Whether `value` nests within `limit`. The predicate form, for callers that
 * collect errors rather than throw.
 *
 * @param {unknown} value - any value
 * @param {number} [limit=MAX_DOCUMENT_DEPTH]
 * @returns {boolean}
 */
export function withinMaxDepth(value, limit = MAX_DOCUMENT_DEPTH) {
  return !exceedsMaxDepth(value, limit);
}
