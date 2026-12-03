import { utf8ByteLength } from './bytes.js';
import { ValidationError } from './ValidationError.js';
import { CODES } from './errorCodes.js';
import { renderPath } from './errorPath.js';
import { findReservedKeys } from './reservedKeys.js';
import { assertMaxDepth, MAX_DOCUMENT_DEPTH } from './depth.js';

/** How many heaviest paths the rejection names. */
const ATTRIBUTION_LIMIT = 3;

/**
 * How far in to attribute. Three levels reaches `components.<name>.<field>`,
 * which is where a v9 spec's weight actually sits. A fourth would resolve
 * individual replicas or env keys — thousands of near-identical entries that
 * push the informative path off the list rather than adding to it.
 */
const ATTRIBUTION_DEPTH = 3;

/** Stop expanding a level this wide; the frontier is already finer than useful. */
const ATTRIBUTION_MAX_FRONTIER = 4096;

/**
 * A place in a document and the value there.
 * @typedef {{path: import('./types.js').PathSegment[], value: unknown}} DocumentNode
 */

/**
 * @param {unknown} value
 * @param {import('./types.js').PathSegment[]} path - where `value` sits
 * @returns {?DocumentNode[]} each child of `value`, or null for a scalar or an empty container
 */
function childEntries(value, path) {
  if (value === null || typeof value !== 'object') return null;
  const entries = Array.isArray(value)
    ? value.map((v, i) => [i, v])
    : Object.entries(value);
  if (entries.length === 0) return null;
  return entries.map(([k, v]) => ({ path: [...path, k], value: v }));
}

/**
 * The heaviest paths in a document that busted the cap.
 *
 * Reports a frontier — a set of paths that partitions the document — so the
 * sizes never double-count a container and something inside it. Expanding
 * every node level by level rather than following the single biggest matters
 * for the shape this exists to explain: an app with ten similar components
 * splits its weight ten ways, and chasing the largest child alone would report
 * one of them and hide that the other nine say the same thing.
 *
 * Only the surviving frontier is measured, so this costs one more pass over
 * the document, on a path that is already rejecting it.
 *
 * @param {unknown} blob - any JSON value
 * @returns {Array<{path: import('./types.js').PathSegment[], bytes: number}>}
 */
function largestContributors(blob) {
  /** @type {DocumentNode[]} */
  let frontier = [{ path: [], value: blob }];
  for (let depth = 0; depth < ATTRIBUTION_DEPTH; depth += 1) {
    /** @type {DocumentNode[]} */
    const next = [];
    let split = false;
    for (const node of frontier) {
      const kids = childEntries(node.value, node.path);
      if (kids) {
        split = true;
        next.push(...kids);
      } else {
        next.push(node);
      }
    }
    if (!split || next.length > ATTRIBUTION_MAX_FRONTIER) break;
    frontier = next;
  }

  return frontier
    .map(({ path, value }) => ({ path, bytes: utf8ByteLength(JSON.stringify(value)) }))
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, ATTRIBUTION_LIMIT);
}

/**
 * The byte cap every construction path applies to raw input.
 *
 * Depth is NOT checked here. `assertWireBounds` runs the depth check first and
 * this immediately after — which is the order that matters: measuring size means
 * serializing, and JSON.stringify recurses, so on a deeply nested document a
 * size check running first overflows the stack while trying to reject it,
 * turning a rejection into a crash.
 *
 * Applied in the base, so a version cannot be capped at one door and open at
 * the other.
 *
 * @param {unknown} blob - any JSON value
 * @param {number|null} maxBytes - null means this version declares no cap
 * @param {string} subject - what the input is, carried as `meta.subject` of a
 *   DOCUMENT_TOO_LARGE refusal: 'spec', 'encrypted spec', 'app message',
 *   'content manifest' or 'ingress attestation'
 * @returns {number|undefined} the measured size, so a caller that needs it next
 *   does not serialize the same document again
 * @throws {ValidationError}
 */
export function assertByteCap(blob, maxBytes, subject) {
  if (!maxBytes) return undefined;

  const size = utf8ByteLength(JSON.stringify(blob));
  if (size > maxBytes) {
    // A total and a maximum tell the sender they are over and nothing about
    // what to cut. Name where the weight is: the aggregate cap is the one
    // rejection in the vocabulary that no field's own limit explains, so it is
    // the one that has to carry its own evidence.
    const largest = largestContributors(blob);
    const rendered = largest
      .map(({ path, bytes }) => `${renderPath(path) || '(root)'} ${bytes} bytes`)
      .join(', ');

    throw new ValidationError([{
      path: [],
      code: CODES.DOCUMENT_TOO_LARGE,
      message: `${subject} exceeds maximum size: ${size} bytes > ${maxBytes} bytes.`
        + (rendered ? ` Largest: ${rendered}.` : ''),
      meta: {
        subject, bytes: size, maxBytes, largest,
      },
      value: size,
    }]);
  }

  return size;
}

/**
 * Refuse a document nested deeper than anything downstream can walk.
 *
 * The refusal is typed rather than the `RangeError` `assertMaxDepth` raises,
 * because a caller decides what happened by asking `isValidationError()`: a raw
 * `RangeError` answers no, and the message is filed as a library fault instead
 * of a rejected document.
 *
 * @param {unknown} blob
 * @param {number} maxDepth
 * @throws {ValidationError}
 */
function assertDepth(blob, maxDepth) {
  try {
    assertMaxDepth(blob, maxDepth, 'document');
  } catch (error) {
    throw new ValidationError([{
      path: [],
      code: CODES.DOCUMENT_TOO_DEEP,
      message: /** @type {RangeError} */ (error).message,
      meta: { maxDepth },
    }]);
  }
}

/**
 * Reject a document carrying a reserved property name anywhere in it.
 *
 * The v9 schemas already reject these through `propertyNames` on every key
 * map, which is the form an independent implementation reads. This runs
 * ahead of schema validation so the rule also covers the versions that opt out
 * of JSON Schema, and any key map whose schema lacks the `propertyNames`
 * reference.
 *
 * `findReservedKeys` already answers in segments, and a reserved key can sit
 * under an attacker-chosen map key containing a dot — so the segments go
 * through untouched rather than being rendered and re-split.
 *
 * @param {unknown} blob
 * @throws {ValidationError}
 */
function assertNoReservedKeys(blob) {
  const reserved = findReservedKeys(blob);
  if (reserved.length > 0) {
    throw new ValidationError(reserved.map((path) => ({
      path,
      code: CODES.RESERVED_PROPERTY_NAME,
      message: 'Reserved property name',
    })));
  }
}

/**
 * Every guard a door applies to raw input, in the one order they are safe in.
 *
 * Depth first, then reserved keys, then size. Measuring size means serializing
 * and `JSON.stringify` recurses, so a size check ahead of the depth check
 * overflows the stack on the document it is trying to reject — an order that has
 * to stay in step, which is why it is written once here rather than at each
 * door.
 *
 * A door that runs these itself, rather than leaving them to whatever it
 * constructs, is stating that the bound covers the document it was handed. That
 * distinction is the whole point: a door that picks known fields out of a
 * document and bounds only the picking has measured its own output, and a
 * caller can hang anything off the fields it dropped.
 *
 * There are no exceptions. No v1-v8 document can carry a reserved property
 * name: every object key in one comes from a fixed vocabulary of spec and
 * component fields, with no user-keyed map, and a legacy registration carrying
 * an unknown key is refused by `rejectUnknownKeys`.
 *
 * @param {unknown} blob - the document as received, any JSON value
 * @param {number|null} maxBytes - null means this version declares no cap
 * @param {string} subject - as assertByteCap takes it
 * @param {number} [maxDepth] - a wrapper around a document takes one level more than it
 * @returns {number|undefined} the measured size, or undefined when uncapped
 * @throws {ValidationError}
 */
export function assertWireBounds(blob, maxBytes, subject, maxDepth = MAX_DOCUMENT_DEPTH) {
  assertDepth(blob, maxDepth);
  assertNoReservedKeys(blob);
  return assertByteCap(blob, maxBytes, subject);
}
