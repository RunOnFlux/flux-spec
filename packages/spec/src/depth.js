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
 * Throw if `value` nests deeper than `limit`.
 *
 * Deliberately iterative. A recursive depth check overflows on exactly the
 * input it exists to reject, which is how a guard becomes the vulnerability.
 *
 * @param {unknown} value - any value
 * @param {number} [limit=MAX_DOCUMENT_DEPTH]
 * @param {string} [label='document'] - Names the subject in the error.
 * @throws {RangeError} If the limit is exceeded.
 */
export function assertMaxDepth(value, limit = MAX_DOCUMENT_DEPTH, label = 'document') {
  if (value === null || typeof value !== 'object') return;

  /** @type {Array<[object, number]>} */
  const stack = [[value, 1]];
  while (stack.length > 0) {
    const [node, depth] = /** @type {[Record<string, unknown>, number]} */ (stack.pop());
    if (depth > limit) {
      throw new RangeError(`${label} nests deeper than the maximum of ${limit} levels`);
    }
    for (const key of Object.keys(node)) {
      const child = node[key];
      if (child !== null && typeof child === 'object') stack.push([child, depth + 1]);
    }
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
  try {
    assertMaxDepth(value, limit);
    return true;
  } catch {
    return false;
  }
}
