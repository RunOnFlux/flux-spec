import { PHRASES } from './errorCodes.js';
import { renderPath } from './errorPath.js';
import { present } from './present.js';

/**
 * The shared entry contract behind every structured validation failure.
 *
 * `ValidationError` and `CanonicalInvariantError` differ in WHOSE fault the
 * failure is — correct your input, versus this library produced something
 * invalid. They do not differ in what an entry looks like, and a consumer
 * should never have to branch on the class to read one. A consumer can run
 * one loop over `.errors` of either class, because the shapes agree by
 * construction.
 */

/** How many entries a composed message names before it summarises the rest. */
const MESSAGE_LIMIT = 5;

/**
 * What an entry is allowed to say about the value that failed.
 *
 * `value` exists to sharpen the message — `(got: -5)` is the most useful thing
 * on the line. Two things are never that, and both are how secrets escape:
 *
 *  - An object or an array. A container-level rule (an unknown property, a
 *    maxProperties count) is reported against the CONTAINER, so its value is
 *    the whole component or the whole document rather than the field that
 *    failed. It carries everything the container holds, `secretEnvironment`
 *    and `imageAuth` included, and it never told the reader which field was
 *    wrong anyway — the path already did.
 *  - Anything the caller says is a credential. A password that fails a length
 *    bound is a plain string, so the shape rule alone does not cover it. The
 *    schema engine decides this from `x-secret` on the failing subschema; a
 *    hand-written entry decides it at the throw site.
 *
 * Withheld means `value` is ABSENT, not a placeholder. A placeholder lies
 * about the type and breaks a consumer comparing the entry against its own
 * input; absence is what every consumer already handles, because `value` has
 * always been optional. `redacted` is what separates "there was no value" from
 * "there was one and it is not being handed over", so a reader is not left
 * wondering why one line quotes its value and the next does not.
 *
 * @param {unknown} value - The offending value, or undefined when there is none.
 * @param {boolean} [secret=false] - The value is a credential.
 * @returns {{value?: string | number | boolean | null, redacted?: true}}
 */
export function describeValue(value, secret = false) {
  if (value === undefined) return {};
  const scalar = value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
  // consensus: error-entry-no-container
  return secret || !scalar ? { redacted: true } : { value };
}

/**
 * @param {import('./types.js').ErrorEntryInput} entry
 * @param {number} index
 * @returns {import('./types.js').ErrorEntry}
 */
function normaliseEntry(entry, index) {
  if (!entry || typeof entry !== 'object') {
    throw new Error(`validation entry ${index} is not an object`);
  }
  if (!Array.isArray(entry.path)) {
    throw new Error(
      `validation entry ${index} needs a path array (got ${JSON.stringify(entry.path)})`,
    );
  }
  if (!entry.code) {
    throw new Error(`validation entry ${index} needs a code (path ${renderPath(entry.path)})`);
  }
  if (!Object.hasOwn(PHRASES, entry.code)) {
    throw new Error(`validation entry ${index} has unknown code "${entry.code}"`);
  }
  // `field` is materialised, never trusted from the caller — one writer means
  // the rendered form cannot disagree with the segments it came from.
  //
  // `value` is decided here for the same reason. Every entry reaching either
  // error class passes through, including the hand-written ones no schema
  // describes, so a site cannot hand a caller a container by writing one. The
  // schema engine has already made this decision for its own entries, with the
  // `x-secret` half a schema-less entry cannot answer; re-deciding here reaches
  // the same verdict, which is what lets the CLI merge entries from both paths.
  const out = { ...entry, field: renderPath(entry.path) };
  delete out.value;
  delete out.redacted;
  const { value, redacted } = describeValue(entry.value, entry.redacted === true);
  if (value !== undefined) out.value = value;
  if (redacted || entry.redacted === true) out.redacted = true;
  return /** @type {import('./types.js').ErrorEntry} */ (out);
}

/**
 * The entries an error class is built from, each in the shared contract.
 *
 * Reading an entry runs the caller's code (a getter), which may throw anything;
 * whatever it throws, the class is refused with an Error that names it. A
 * value that is not an Error is named by its kind alone: turning it into text
 * can throw again, or carry what the entry held.
 *
 * @param {string} owner - the error class being built
 * @param {import('./types.js').ErrorEntryInput[]} errors
 * @returns {import('./types.js').ErrorEntry[]}
 * @throws {Error} for an empty list, an entry without a path array or a known code,
 *   or an entry that cannot be read
 */
export function normaliseEntries(owner, errors) {
  if (!Array.isArray(errors) || errors.length === 0) {
    throw new Error(`${owner}: requires a non-empty errors array`);
  }
  try {
    return errors.map(normaliseEntry);
  } catch (err) {
    const reason = err instanceof Error ? err.message : `an entry could not be read (it threw ${err === null ? 'null' : typeof err})`;
    throw new Error(`${owner}: ${reason}`);
  }
}

/** @param {import('./types.js').ErrorEntry} entry */
function describeEntry(entry) {
  const message = entry.message || 'Validation failed';
  return entry.field ? `${entry.field}: ${message}` : message;
}

/**
 * Compose the human-readable message.
 *
 * When SEVERAL entries share one code the failure has a single cause, so its
 * phrase leads and the entries detail it — that is the case a hand-written
 * invariant produces.
 * Mixed codes have no single cause to name, which is what a schema pass
 * produces, so those render flat. A lone entry gets no heading either: it is
 * its own description, and prefixing the class of problem onto it just says
 * the same thing twice ("required fields are missing - owner: Required").
 * The phrase stays available to any consumer that wants it, via PHRASES[code].
 *
 * @param {import('./types.js').ErrorEntry[]} entries
 * @returns {string}
 */
export function composeMessage(entries) {
  const shown = entries.slice(0, MESSAGE_LIMIT).map(describeEntry).join('; ');
  const remaining = entries.length - MESSAGE_LIMIT;
  const detail = remaining > 0 ? `${shown} (+${remaining} more)` : shown;

  const codes = new Set(entries.map((e) => e.code));
  if (entries.length > 1 && codes.size === 1) {
    const phrase = present(PHRASES[present(entries[0], 'the first entry').code], "the entries' code's phrase");
    return detail ? `${phrase} — ${detail}` : phrase;
  }
  return detail;
}
