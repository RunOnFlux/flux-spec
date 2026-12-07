import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { SCHEMA_MESSAGES } from '../schemas/v9/messages.js';
import { SCHEMA_CODES } from '../schemas/v9/codes.js';
import { renderPath, resolvePointer } from './errorPath.js';
import { describeValue } from './errorEntry.js';
import { KEYWORD_CODES, DEFAULT_KEYWORD_CODE, CODES } from './errorCodes.js';
import { utf8ByteLength } from './bytes.js';

/** @import { JsonSchema } from './types.js' */

/**
 * Schema validation engine for Flux app specs, backed by ajv with
 * JSON Schema 2020-12.
 *
 * Schemas are standard JSON Schema documents (.schema.js modules).
 * This module provides a thin wrapper that:
 *  1. Compiles and caches validators
 *  2. Maps ajv errors to our { path, code, message, meta?, value? } format
 *
 * Default values in schemas are documentation only (per JSON Schema spec).
 * Application code fills defaults via withDefaults() before construction.
 *
 * Semantic validation (cross-field referential integrity, cycle detection,
 * port uniqueness across components, contacts XOR) is handled separately in
 * validateSemantics() — rules beyond JSON Schema.
 */

/** @import { ErrorObject } from 'ajv' */

/**
 * A code-table entry: a code, or a code and the meta that separates two rules sharing one.
 * @typedef {string | {code: string, meta?: Record<string, unknown>}} CodeEntry
 */

/**
 * Both validators compiled for one schema, and where each of its subschemas sits.
 * @typedef {object} CompiledSchema
 * @property {import('ajv').ValidateFunction} strict - stops at the first failure
 * @property {import('ajv').ValidateFunction} verbose - collects every failure, with its subschema
 * @property {WeakMap<object, string>} nodes - each subschema's JSON pointer
 * @property {WeakSet<object>} secret - the subschemas at or under an `x-secret` mark
 */

const AJV_OPTIONS = {
  useDefaults: false,     // defaults are documentation only — code fills them
  strict: true,           // enforce strict mode for schema authoring
  strictRequired: false,  // allow required in if/then to reference top-level properties
  coerceTypes: false,     // no type coercion — reject incorrect types
};

// Two instances, because `allErrors` is compiled into the validator and ajv has
// no way to bound the error count at runtime.
//
// `allErrors: true` does not stop at the first failure, so its cost is set by
// how wrong the document is — and the sender chooses that: a document far
// outside the schema has the verbose validator describe every violation, where
// the strict one stops at the first. Being large is not itself the problem: a
// correct document has to be read in full either way.
//
// `verbose` carries the failing subschema OBJECT back on each error, which is how
// a rule is identified here — see `absolutePath`. It is set only on the validator
// that builds the error list, because ajv pays for it while VALIDATING rather
// than while reporting. The strict validator runs on every document that
// arrives and answers valid/invalid, so it keeps the cheap form.
//
// What that costs is confined to one path: a document over MAX_DETAILED_ERROR_BYTES
// is reported from `strict.errors`, where the subschema is unavailable and
// `absolutePath` falls back to ajv's own schemaPath — so an oversized invalid
// document can miss its mapped message and get ajv's default wording instead.
// The declarations type each default import as its module object; at run time it
// is the CommonJS `module.exports`, which is the class and the plugin themselves.
/**
 * The errors a failed validation reports, which ajv always does.
 * @param {import('ajv').ValidateFunction} validate - a validator that has just refused
 * @returns {ErrorObject[]}
 */
function errorsOf(validate) {
  const { errors } = validate;
  if (!errors) throw new Error('schema: a refused validation reports its errors');
  return errors;
}

const ajvStrict = new Ajv2020({ ...AJV_OPTIONS, allErrors: false });
const ajvVerbose = new Ajv2020({ ...AJV_OPTIONS, allErrors: true, verbose: true });

addFormats.default(ajvStrict);
addFormats.default(ajvVerbose);

/**
 * `x-secret` marks a field whose CONTENTS are credentials, so a validation
 * failure at or under it never echoes the offending value back.
 *
 * It is an annotation: it constrains nothing and never fails a document. It has
 * to be registered all the same, because strict mode refuses to compile a
 * schema carrying a keyword it does not know — which is the property that makes
 * a typo'd mark a compile error rather than a silent no-op.
 */
const SECRET_KEYWORD = { keyword: 'x-secret', metaSchema: { type: 'boolean' } };
ajvStrict.addKeyword(SECRET_KEYWORD);
ajvVerbose.addKeyword(SECRET_KEYWORD);

/**
 * Below this, collecting every error is bounded work worth doing; above it the
 * first failure is the answer.
 *
 * It sits well above any spec submitted to the network, and bounds the work of
 * describing a maximally error-dense document.
 */
export const MAX_DETAILED_ERROR_BYTES = 64 * 1024;

/**
 * How many problems are described in one rejection.
 *
 * Enough to fix a spec in one pass; nobody reads more. A 32KB document with a
 * mistake in every field produced 2,401 entries, and mapping them — resolving
 * each pointer, rendering each path — cost 22ms on its own, so this bounds real
 * work rather than only the size of the answer. What it cannot bound is ajv's
 * own walk, which is already done by the time these exist: that is what
 * MAX_DETAILED_ERROR_BYTES is for.
 */
export const MAX_REPORTED_ERRORS = 5;

/** @type {Map<object, CompiledSchema>} */
const validatorCache = new Map();

/**
 * Where every subschema sits in its document, as a JSON pointer, keyed by the
 * subschema object itself.
 *
 * The tables that name a rule — messages, codes — address it by location, and
 * ajv's own `schemaPath` cannot serve as that address. It is relative to the
 * nearest separately-compiled unit, and a `$def` is compiled separately exactly
 * when it contains a `$ref` anywhere inside it (ajv's `inlineRef`). So the same
 * rule's reported path changes when an unrelated field in its definition starts
 * using a `$ref`, and two rules in different definitions report the same
 * truncated path — `#/properties/destination/not` names one rule in `mount` and
 * a different one in `crossComponentMount`.
 *
 * The subschema object is a stable identity that neither problem touches, and
 * `verbose` hands it back on every error. Walking the document once turns it
 * into the address the tables are written in.
 *
 * @param {object} schema
 * @returns {{nodes: WeakMap<object, string>, secret: WeakSet<object>}}
 */
function indexNodes(schema) {
  /** @type {WeakMap<object, string>} */
  const nodes = new WeakMap();
  /** @type {WeakSet<object>} */
  const secret = new WeakSet();
  const escape = (/** @type {string} */ k) => String(k).replace(/~/g, '~0').replace(/\//g, '~1');
  (function walk(node, pointer, inherited) {
    if (!node || typeof node !== 'object') return;
    // The mark travels DOWN. ajv reports a failure against the subschema that
    // failed, and for an over-long `secretEnvironment.DB` that is the
    // `additionalProperties` string — a child of the marked node, not the node
    // itself. Testing only the node ajv names would find nothing.
    //
    // It does not travel through a `$ref`: `secretEnvironment`'s propertyNames
    // refs `$defs/envKeyName`, which plain `env` shares, and marking a shared
    // definition would withhold values that are not secret. A failure there is
    // reported against the map, so it is an object, which is never echoed.
    const marked = inherited || ('x-secret' in node && node['x-secret'] === true);
    if (!Array.isArray(node)) {
      nodes.set(node, pointer);
      if (marked) secret.add(node);
    }
    for (const [key, value] of Object.entries(node)) {
      walk(value, `${pointer}/${escape(key)}`, marked);
    }
  }(schema, '#', false));
  return { nodes, secret };
}

/**
 * The address of the rule that produced this error, as the tables write it:
 * the failing subschema's own location plus the keyword that failed.
 *
 * Falls back to ajv's `schemaPath` for an error carrying no subschema — nothing
 * in these schemas produces one, and a wrong address is better than a throw.
 *
 * @param {ErrorObject} err
 * @param {WeakMap<object, string>} nodes
 * @returns {string}
 */
function absolutePath(err, nodes) {
  const at = nodes && err.parentSchema ? nodes.get(err.parentSchema) : undefined;
  return at === undefined ? err.schemaPath : `${at}/${err.keyword}`;
}

/**
 * Read a rule's entry from a location-keyed table. `#/a/b/keyword` addresses one
 * keyword; `#/a/b/*` covers every keyword at that node.
 *
 * @template V
 * @param {Record<string, V> | undefined} table
 * @param {string} path
 * @returns {V|undefined}
 */
function lookup(table, path) {
  if (!table) return undefined;
  const exact = table[path];
  if (exact) return exact;
  return table[`${path.slice(0, path.lastIndexOf('/'))}/*`];
}

/**
 * Get or compile both validators for a JSON Schema.
 *
 * @param {JsonSchema} schema - JSON Schema 2020-12 document.
 * @returns {CompiledSchema}
 */
function getValidator(schema) {
  let validate = validatorCache.get(schema);
  if (!validate) {
    validate = {
      strict: ajvStrict.compile(schema),
      verbose: ajvVerbose.compile(schema),
      ...indexNodes(schema),
    };
    validatorCache.set(schema, validate);
  }
  return validate;
}


/**
 * Convert an ajv error to our standard error format.
 *
 * @param {ErrorObject} err
 * @param {import('./types.js').PathSegment[]} prefix - Optional path segments to prepend.
 * @param {unknown} data - The original data object (for value lookup).
 * @param {Record<string, string> | undefined} messages - the schema's message table
 * @param {Record<string, CodeEntry> | undefined} codes - the schema's code table
 * @param {WeakMap<object, string>} nodes
 * @param {WeakSet<object>} secret
 * @returns {import('./types.js').ErrorEntry}
 */
function mapError(err, prefix, data, messages, codes, nodes, secret) {
  const { segments, value } = resolvePointer(data, err.instancePath);
  const path = prefix.length ? [...prefix, ...segments] : [...segments];

  // A `required` failure is reported against the container, so the missing
  // name is in params rather than the pointer.
  if (err.keyword === 'required' && err.params['missingProperty']) {
    path.push(err.params['missingProperty']);
  }

  // What failed, addressed the way the message and code tables address a rule.
  const rule = absolutePath(err, nodes);
  // A schema keyword says how a value is wrong — a pattern did not match, a count
  // was exceeded. What the rule is FOR is knowledge the keyword does not carry,
  // so a rule that has an identity of its own declares it in the code table; the
  // keyword mapping is the answer for everything else. An entry is a code, or a
  // code and the meta that separates two rules sharing one.
  const declared = lookup(codes, rule);
  const { code: declaredCode, meta: declaredMeta } = typeof declared === 'string' ? { code: declared } : (declared || {});

  /** @type {import('./types.js').ErrorEntry} */
  const result = {
    path,
    field: renderPath(path),
    code: declaredCode || KEYWORD_CODES[err.keyword] || DEFAULT_KEYWORD_CODE,
    message: formatMessage(err, messages, rule),
  };

  // ajv's params ARE the values the message interpolates - `{limit: 400}` for
  // maxLength, `{type: 'number'}` for type. Carrying them structurally is what
  // stops a consumer having to read the limit back out of English.
  const params = err.params && Object.keys(err.params).length > 0 ? err.params : undefined;
  if (params || declaredMeta) {
    result.meta = { ...params, ...declaredMeta };
  }

  // Whether echoing this value is safe is a question about the schema, so the
  // schema answers it: `x-secret` at or above the failing subschema.
  //
  // No subschema means the oversized path below, which reports from
  // `strict.errors` — ajv builds those without `verbose`, so the failing node
  // is unavailable and nothing can be established about it. The sender chooses
  // the document's size, so an unknown node withholds rather than echoes;
  // otherwise the way to have a credential quoted back would be to pad the
  // document past the threshold.
  if (err.keyword !== 'required') {
    Object.assign(result, describeValue(value, !err.parentSchema || secret.has(err.parentSchema)));
  }

  return result;
}

/**
 * Produce a human-readable message from an ajv error.
 *
 * @param {ErrorObject} err
 * @param {Record<string, string> | undefined} messages - the schema's message table
 * @param {string} rule - the failing rule's address (absolutePath)
 * @returns {string}
 */
function formatMessage(err, messages, rule) {
  // Presentation lives outside the schema — see schemas/v9/messages.js for why.
  const mapped = lookup(messages, rule);
  if (mapped) return mapped;
  switch (err.keyword) {
    case 'required':
      return 'Required';
    case 'type':
      return `Must be ${err.params['type']}`;
    case 'minimum':
      return `Must be at least ${err.params['limit']}`;
    case 'maximum':
      return `Must be at most ${err.params['limit']}`;
    case 'exclusiveMinimum':
      return `Must be greater than ${err.params['limit']}`;
    case 'exclusiveMaximum':
      return `Must be less than ${err.params['limit']}`;
    case 'minLength':
      return `Length must be at least ${err.params['limit']}`;
    case 'maxLength':
      return `Length must be at most ${err.params['limit']}`;
    case 'pattern':
      return `Must match pattern ${err.params['pattern']}`;
    case 'enum':
      return `Must be one of: ${err.params['allowedValues'].join(', ')}`;
    case 'const':
      return `Must be ${JSON.stringify(err.params['allowedValue'])}`;
    case 'multipleOf':
      return `Must be a multiple of ${err.params['multipleOf']}`;
    case 'minItems':
      return `Must have at least ${err.params['limit']} items`;
    case 'maxItems':
      return `Must have at most ${err.params['limit']} items`;
    case 'minProperties':
      return `Must have at least ${err.params['limit']} entries`;
    case 'maxProperties':
      return `Must have at most ${err.params['limit']} entries`;
    case 'additionalProperties':
      return `Unknown property: ${err.params['additionalProperty']}`;
    case 'unevaluatedProperties':
      return `Unknown property: ${err.params['unevaluatedProperty']}`;
    case 'oneOf':
      return 'Must match exactly one of the allowed schemas';
    case 'anyOf':
      return 'Must match at least one of the allowed schemas';
    case 'if':
      return 'Conditional validation failed';
    case 'dependentRequired':
      return `Requires ${err.params['missingProperty']} when ${err.params['property']} is present`;
    case 'uniqueItems':
      return 'Must not contain duplicate items';
    case 'format':
      return `Must be a valid ${err.params['format']}`;
    case 'propertyNames':
      return `Invalid property name: ${err.params['propertyName']}`;
    default:
      return err.message || 'Validation failed';
  }
}

// Keywords that prove the user picked an object branch and got its structure
// wrong (the branch-picked-but-malformed case). When these appear at a oneOf
// path, the user's intent was clear and the wrapper noise should be dropped.
const COMPLEX_BRANCH_KEYWORDS = new Set([
  'required',
  'minProperties',
  'maxProperties',
  'additionalProperties',
  'unevaluatedProperties',
  'dependentRequired',
  'propertyNames',
  'if',
  'then',
  'else',
]);

/**
 * Validate a plain object against a JSON Schema 2020-12 document.
 *
 * @param {unknown} blob - The object to validate.
 * @param {JsonSchema} schema - JSON Schema 2020-12 document.
 * @param {import('./types.js').PathSegment[]} [prefix=[]] - Path segments to prepend, for a
 *   caller validating a sub-document that knows where it sits in the whole.
 *   Segments, not a dotted string, for the same reason `path` is: a string
 *   prefix carrying a dot is indistinguishable from two segments.
 * @param {number} [knownBytes] - the document's UTF-8 JSON size, when the caller has measured it
 * @returns {import('./types.js').ErrorEntry[]} empty when the document is valid
 */
export function validateSchema(blob, schema, prefix, knownBytes) {
  const { strict, verbose, nodes, secret } = getValidator(schema);
  const messages = schema.$id === undefined ? undefined : SCHEMA_MESSAGES[schema.$id];
  const codes = schema.$id === undefined ? undefined : SCHEMA_CODES[schema.$id];

  // Strict first, always. A valid document costs the same either way — it has
  // to be read in full — so this is free on the path that matters, and on an
  // invalid one it is the difference between reading the first failing keyword
  // and reading everything the sender put in front of us.
  if (strict(blob)) return [];

  // Invalid. Collecting the rest is worth doing for a document a person could
  // have written, and is unbounded work on one built to be maximally wrong, so
  // it is gated on size rather than on who is asking: every door — gossip, the
  // submission API, the CLI — is reachable by anyone.
  //
  // Over the threshold, the first failure is not a consolation prize. On the
  // pathological shape it is `maxProperties` at /components: "must NOT have
  // more than 10 properties", which is the whole truth about that document.
  // The 12,000 complaints underneath describe components that cannot exist.
  // `knownBytes` when the caller already measured it — assertByteCap runs a few
  // lines earlier on the same document and stringifying it again costs 35.8ms
  // at 1.97MB, which would be the largest single cost in this function.
  const bytes = knownBytes ?? utf8ByteLength(JSON.stringify(blob));
  if (bytes > MAX_DETAILED_ERROR_BYTES) {
    return errorsOf(strict).map(
      (err) => mapError(err, prefix || [], blob, messages, codes, nodes, secret),
    );
  }

  // Below the threshold: collect everything, bounded by MAX_DETAILED_ERROR_BYTES.
  verbose(blob);
  const validate = verbose;

  // Filter strategy follows python-jsonschema's `best_match` algorithm:
  // oneOf/anyOf are "weak" validation keywords. When they fail, the most
  // useful error is the one from the branch the user clearly intended,
  // not the wrapper-level "must match exactly one" noise.
  //
  // Three cases:
  //  1. Branch picked (user provided the right type but wrong content):
  //     - Detected by deeper errors OR same-path complex branch keywords
  //     - Drop wrapper (oneOf, anyOf, type, errorMessage), keep branch errors
  //  2. Wrong type entirely (no branch matches):
  //     - errorMessage at the path supersedes the type/oneOf noise
  //     - Without errorMessage, raw errors flow through
  //  3. No oneOf at the path: errors flow through normally

  // `if` is the discriminated-union dispatch keyword (allOf of if/then), the
  // structured replacement for a weak oneOf — its wrapper error ("Conditional
  // validation failed") is noise once the picked branch reports the real error,
  // so it is treated exactly like oneOf/anyOf below.
  const oneOfPaths = new Set();
  // Weak-keyword paths the message table speaks for. A mapped message
  // ("must be a Bitcoin P2PKH address (1...) or an Ethereum address") describes
  // the whole choice, so it supersedes the raw per-branch errors underneath it.
  const messagePaths = new Set();
  for (const err of errorsOf(validate)) {
    if (err.keyword === 'oneOf' || err.keyword === 'anyOf' || err.keyword === 'if') {
      oneOfPaths.add(err.instancePath);
      if (lookup(messages, absolutePath(err, nodes))) messagePaths.add(err.instancePath);
    }
  }

  const effectiveOneOfPaths = oneOfPaths;

  // Identify oneOf paths where the user clearly picked a branch — either by
  // providing content with deeper sub-errors or with same-path complex
  // branch errors (required, additionalProperties, etc.)
  //
  // Walked from each error UP through its own ancestors, so the cost is
  // errors x depth rather than errors x weak-keyword paths, both of which grow
  // with the document.
  const pathsWithBranchPicked = new Set();
  for (const err of errorsOf(validate)) {
    const path = err.instancePath;

    // Same path, complex branch keyword: the branch was picked here.
    if (effectiveOneOfPaths.has(path) && COMPLEX_BRANCH_KEYWORDS.has(err.keyword)) {
      pathsWithBranchPicked.add(path);
    }

    // Any strict ancestor of this path that is a weak-keyword path had its
    // branch picked, because this error is content underneath it. `''` is the
    // root and is an ancestor of everything.
    for (let i = path.lastIndexOf('/'); i > 0; i = path.lastIndexOf('/', i - 1)) {
      const ancestor = path.slice(0, i);
      if (effectiveOneOfPaths.has(ancestor)) pathsWithBranchPicked.add(ancestor);
    }
    if (path !== '' && effectiveOneOfPaths.has('')) pathsWithBranchPicked.add('');
  }

  const kept = errorsOf(validate)
    .filter((err) => {
      // Case 1: branch picked — drop wrapper noise, keep the branch's own errors
      if (pathsWithBranchPicked.has(err.instancePath)) {
        if (
          err.keyword === 'oneOf' ||
          err.keyword === 'anyOf' ||
          err.keyword === 'if' ||
          err.keyword === 'type'
        ) {
          return false;
        }
      }

      // Case 2: a mapped message at a weak-keyword path with no branch picked.
      // The message describes the whole choice, so the raw branch errors at the
      // same path are noise beneath it — keep the weak keyword (which maps to
      // the message) and drop the rest.
      if (
        messagePaths.has(err.instancePath) &&
        !pathsWithBranchPicked.has(err.instancePath) &&
        err.instancePath !== '' &&
        err.keyword !== 'oneOf' &&
        err.keyword !== 'anyOf' &&
        err.keyword !== 'if'
      ) {
        return false;
      }

      return true;
    });

  // ajv's verdict is the truth. The filtering above only reduces noise, and it
  // must never empty the list: every caller infers validity from this array's
  // length, so a document ajv rejected but that reports no errors is reported
  // VALID. Falling back to the unfiltered errors makes an over-matching filter
  // ugly rather than invisible.
  const all = kept.length > 0 ? kept : errorsOf(validate);
  const reported = all
    .slice(0, MAX_REPORTED_ERRORS)
    .map((err) => mapError(err, prefix || [], blob, messages, codes, nodes, secret));

  // Say so, rather than letting a caller read five and believe that is all. The
  // count is the honest part: a spec with 2,401 problems is not five problems
  // away from valid.
  if (all.length > reported.length) {
    reported.push({
      path: prefix ? [...prefix] : [],
      field: renderPath(prefix || []),
      code: CODES.ERRORS_TRUNCATED,
      message: `${all.length - reported.length} further problems are not listed`,
      meta: { reported: reported.length, total: all.length },
    });
  }

  return reported;
}

