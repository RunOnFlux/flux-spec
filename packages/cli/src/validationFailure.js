import { ValidationError, CanonicalInvariantError, PHRASES } from '@runonflux/flux-spec';
import { CliError, EXIT } from './errors.js';
import { dim, red, yellow } from './output.js';

/**
 * How this tool reads a structured validation failure.
 *
 * Every entry the library hands back is `{path, code, message, meta?, value?}` plus a
 * `field` the error constructor materialises from `path`. Three things follow, and this
 * module is the one place that knows them:
 *
 *  1. `ValidationError.message` already names the fields it is about, so a caller that
 *     wants one line asks for the message. Rebuilding `${field}: ${message}` from the
 *     entries and printing it under the composed message says the same thing twice.
 *  2. The two error classes mean different things. `ValidationError` is "correct your
 *     input"; `CanonicalInvariantError` is "this library produced a spec that fails its
 *     own canonical schema". They are never unioned into one array.
 *  3. `code` is machine-readable and `PHRASES[code]` is its heading, so entries sharing
 *     a code are one problem with several instances and can be shown as such.
 */

/** Which kind of failure a command hit — the machine-readable half of the verdict. */
export const FAILURE = Object.freeze({
  /** The spec is invalid. The operator's to fix. */
  INVALID_SPEC: 'invalid-spec',
  /** The library produced an invalid spec. A bug in flux-spec, not in the input. */
  INTERNAL_INVARIANT: 'internal-invariant',
  /** Something threw that carries no structured entries at all. */
  ERROR: 'error',
});

const FAILURE_EXIT = Object.freeze({
  [FAILURE.INVALID_SPEC]: EXIT.INVALID_SPEC,
  [FAILURE.INTERNAL_INVARIANT]: EXIT.INTERNAL,
  [FAILURE.ERROR]: EXIT.GENERAL,
});

/** The line that says an internal-invariant failure is not the operator's fault. */
export const INTERNAL_NOTE = 'This is a defect in flux-spec, not in your spec — please report it.';

/** The exit status for a classification. */
export function exitCodeFor(failure) {
  return FAILURE_EXIT[failure] ?? EXIT.GENERAL;
}

/**
 * Classify a caught error.
 *
 * @param {Error} error
 * @returns {{failure: string, entries: Array<object>}} entries is empty for FAILURE.ERROR.
 */
export function classify(error) {
  if (error instanceof CanonicalInvariantError) {
    return { failure: FAILURE.INTERNAL_INVARIANT, entries: error.errors };
  }
  if (error instanceof ValidationError) {
    return { failure: FAILURE.INVALID_SPEC, entries: error.errors };
  }
  return { failure: FAILURE.ERROR, entries: [] };
}

/**
 * Turn a caught error into the CliError that carries its exit status.
 *
 * A CliError passes through untouched: it is already an answer aimed at the operator,
 * and re-wrapping would drop its prefix, detail and status.
 *
 * @param {Error} error
 * @returns {CliError}
 */
export function asCliError(error) {
  if (error instanceof CliError) return error;
  const { failure } = classify(error);
  if (failure === FAILURE.INTERNAL_INVARIANT) {
    // The message already reads as a full sentence about the library ("withDefaults()
    // did not produce canonical form — ..."), so "Error: " in front of it would be the
    // tool announcing itself over its own diagnosis.
    return new CliError(error.message, {
      exitCode: EXIT.INTERNAL, prefix: false, detail: INTERNAL_NOTE,
    });
  }
  return new CliError(error.message, { exitCode: exitCodeFor(failure) });
}

/**
 * The JSON form of one entry: the values as values.
 *
 * `path` stays an array of segments — the form that survives a map key containing a dot
 * — and `code` is the identifier a script branches on. `meta` carries whatever the prose
 * interpolates, so a reader never parses a limit back out of English. `field` is the
 * rendered path, kept because a human reads this output too.
 */
export function entryToJson(entry) {
  const out = {
    path: entry.path,
    code: entry.code,
    field: entry.field,
    message: entry.message,
  };
  if (entry.meta !== undefined) out.meta = entry.meta;
  if (entry.value !== undefined) out.value = entry.value;
  // A withheld value is reported as withheld rather than omitted silently, so a
  // script reading this can tell "this rule carries no value" from "this value
  // is a credential and the library did not hand it over".
  if (entry.redacted === true) out.redacted = true;
  return out;
}

/**
 * Drop entries that describe a failure already in the list.
 *
 * `validate` asks the schema directly and also constructs the spec, whose
 * `fromSubmission` runs the same schema pass, so every schema failure arrives twice.
 * The direct pass stays because when the reserved-key guard throws before
 * `fromSubmission` reaches the schema, it is the only pass that runs.
 *
 * Identity is (code, path, message): (code, path) is the library's own definition of
 * which failure this is, and message is carried too so two rules that share a code at
 * one path — a pattern and a length bound, say — are not silently collapsed into one.
 */
export function dedupeEntries(entries) {
  const seen = new Set();
  return entries.filter((entry) => {
    const key = JSON.stringify([entry.code, entry.path, entry.message]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Entries in first-appearance order, gathered by code. */
function groupByCode(entries) {
  const groups = new Map();
  for (const entry of entries) {
    const existing = groups.get(entry.code);
    if (existing) existing.push(entry);
    else groups.set(entry.code, [entry]);
  }
  return groups;
}

/**
 * How much offending value is worth showing inline.
 *
 * `(got: -5)` is the most useful thing on the line, and past this width it stops
 * being that: half a JSON document is not more readable than none, and the message
 * and `path` already say what failed and where.
 *
 * A container or a credential arrives withheld, so this bounds prose, not documents.
 */
const MAX_INLINE_VALUE = 80;

function inlineValue(entry) {
  // Said aloud, because a reader comparing two bullets should not have to guess
  // why one quotes its value and the other does not.
  if (entry.redacted === true) return dim(' (value withheld)');
  if (entry.value === undefined) return '';
  const rendered = JSON.stringify(entry.value);
  if (rendered === undefined || rendered.length > MAX_INLINE_VALUE) return '';
  return dim(` (got: ${rendered})`);
}

function bullet(entry) {
  const field = entry.field ? dim(`${entry.field}: `) : '';
  return `${red('•')} ${field}${entry.message ?? 'Validation failed'}${inlineValue(entry)}`;
}

/**
 * Print entries, headed by what they have in common.
 *
 * `PHRASES[code]` names the class of problem, so ten missing fields read as one heading
 * with ten instances rather than ten unrelated bullets. A lone entry gets no heading for
 * the reason composeMessage gives none: it is its own description, and "required fields
 * are missing / owner: Required" says the same thing twice.
 *
 * @param {Array<object>} entries
 * @param {import('./output.js').Writer} w
 * @param {string} [indent] - leading whitespace for the heading level
 */
export function writeEntries(entries, w, indent = '  ') {
  if (entries.length === 1) {
    w.out(`${indent}${bullet(entries[0])}`);
    return;
  }
  for (const [code, group] of groupByCode(entries)) {
    w.out(`${indent}${PHRASES[code] ?? code}`);
    for (const entry of group) w.out(`${indent}  ${bullet(entry)}`);
  }
}

/**
 * Report a caught error that is an aside rather than the command's product — a v9
 * conversion that failed inside `inspect`, say. One rendering, never both: the entries
 * when there are entries, the composed message when there are not.
 *
 * @param {Error} error
 * @param {import('./output.js').Writer} w
 * @param {string} headline - e.g. 'Conversion failed'
 * @param {string} [indent]
 */
export function writeFailure(error, w, headline, indent = '  ') {
  const { failure, entries } = classify(error);
  if (entries.length === 0) {
    w.out(`${indent}${red(`${headline}:`)} ${error.message}`);
    return;
  }
  w.out(`${indent}${red(`${headline}:`)}`);
  if (failure === FAILURE.INTERNAL_INVARIANT) {
    w.out(`${indent}  ${yellow(INTERNAL_NOTE)}`);
  }
  writeEntries(entries, w, `${indent}  `);
}

/**
 * Report a failure that IS the command's product — `validate`'s verdict — and return
 * the status that classifies it, for the caller to throw. Returned rather than thrown
 * so the `throw` stays visible at the call site; a helper that throws invisibly is how
 * a fallthrough gets introduced later.
 *
 * Lives here rather than in commands/spec.js because everything it decides — which
 * entries are duplicates, which classification wins, which status that means — is this
 * module's subject. Being here is also what makes the internal-invariant branch
 * reachable from a test: the only thing that produces a CanonicalInvariantError is the
 * library bug it reports, so the branch is unreachable through a fixture and would
 * otherwise ship never having run.
 *
 * `quiet`, because the per-entry report IS the answer and a summary line after it would
 * be the tool talking over itself.
 *
 * @param {import('./output.js').Writer} w
 * @param {{json?: boolean}} opts
 * @param {{checked: string, headline: string, summary: string, errors: Array<object>,
 *   internalErrors?: Array<object>|null, toolMessage?: string|null}} result
 * @returns {CliError}
 */
export function reportFailure(w, opts, {
  checked, headline, summary, errors, internalErrors = null, toolMessage = null,
}) {
  // Deduped once, so the JSON body and the text view agree on how many failures there
  // are — a count that disagreed between the two forms of one command would be worse
  // than the duplicates.
  const input = dedupeEntries(errors);
  const internal = internalErrors ? dedupeEntries(internalErrors) : null;

  // A library bug outranks a bad field: the operator cannot reach a verdict by editing
  // their spec while flux-spec is producing a non-canonical one, so that is what the
  // status and the classification say. Both arrays are emitted, so nothing is lost.
  let failure = FAILURE.INVALID_SPEC;
  if (internal) failure = FAILURE.INTERNAL_INVARIANT;
  else if (input.length === 0) failure = FAILURE.ERROR;

  if (opts.json) {
    w.json({
      valid: false,
      checked,
      failure,
      errors: input.map(entryToJson),
      ...(internal ? { internalErrors: internal.map(entryToJson) } : {}),
      ...(toolMessage ? { message: toolMessage } : {}),
    });
  } else {
    w.out(headline);
    if (input.length > 0) writeEntries(input, w);
    if (toolMessage) w.out(`  ${red('•')} ${toolMessage}`);
    if (internal) {
      w.out('');
      w.out(`  ${yellow(INTERNAL_NOTE)}`);
      writeEntries(internal, w);
    }
  }
  return new CliError(summary, { quiet: true, exitCode: exitCodeFor(failure) });
}
