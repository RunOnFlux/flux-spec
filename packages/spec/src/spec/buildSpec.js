import { validateSchema } from '../schema.js';
import { ValidationPurpose, assertKnownPurpose } from '../ValidationPurpose.js';
import { ValidationError } from '../ValidationError.js';
import { assertWireBounds } from '../inputGuards.js';
import { CanonicalInvariantError } from '../CanonicalInvariantError.js';
import { submissionContext } from './privateSubmission.js';

/** @import { ValidationContext } from '../types.js' */
/** @import { FluxAppSpecBase } from './FluxAppSpecBase.js' */

/**
 * The steps a spec version is built through: what its schemas accept, how it
 * fills and derives a submission, and its constructor.
 *
 * @template W - a submission the submission schema accepted
 * @template X - a submission with each absent field at its default
 * @template D - the document the version's constructor takes
 * @template {FluxAppSpecBase} T - the version
 * @typedef {object} SpecSteps
 * @property {string} name - the version class's name, for errors
 * @property {?number} maxInputBytes - the largest document the version reads; null for no cap
 * @property {?import('../types.js').JsonSchema} canonicalSchema - null for a version without one, which skips the invariant check
 * @property {(blob: unknown, knownBytes?: number) => asserts blob is W} assertSubmission - refuses what the
 *   submission schema refuses
 * @property {(blob: unknown) => asserts blob is D} assertCanonical - refuses what the canonical schema refuses
 * @property {(wire: W) => X} withDefaults
 * @property {(doc: X, purpose: string|undefined) => D} derive - `purpose` as the context states it
 * @property {(doc: D) => T} construct
 */

/**
 * Refuse a document a schema refuses.
 *
 * @param {unknown} blob
 * @param {import('../types.js').JsonSchema} schema
 * @param {number} [knownBytes] - the document's UTF-8 JSON size, when measured
 * @throws {ValidationError} naming every rule it breaks
 */
export function assertSchema(blob, schema, knownBytes) {
  const errors = validateSchema(blob, schema, undefined, knownBytes);
  if (errors.length > 0) throw new ValidationError(errors);
}

/**
 * A version built from a submission: bounded, held to the submission schema,
 * defaulted, derived, constructed, judged by its semantic rules, and checked
 * against the canonical schema.
 *
 * @template W, X, D
 * @template {FluxAppSpecBase} T
 * @param {unknown} blob - raw user input
 * @param {ValidationContext} context - `purpose` defaults to REGISTRATION
 * @param {SpecSteps<W, X, D, T>} steps
 * @returns {T}
 * @throws {ValidationError}
 */
export function buildFromSubmission(blob, context, steps) {
  assertKnownPurpose(context.purpose);
  const blobBytes = assertWireBounds(blob, steps.maxInputBytes, 'spec');
  /** @type {(blob: unknown, knownBytes?: number) => asserts blob is W} */
  const assertSubmission = steps.assertSubmission;
  assertSubmission(blob, blobBytes);
  const instance = steps.construct(steps.derive(steps.withDefaults(structuredClone(blob)), context.purpose));
  const semanticErrors = instance.validateSemantics(submissionContext(context, `${steps.name}.fromSubmission`));
  if (semanticErrors.length > 0) throw new ValidationError(semanticErrors);
  if (steps.canonicalSchema !== null && context.purpose !== ValidationPurpose.SESSION) {
    const canonicalErrors = validateSchema(instance.toCanonical(), steps.canonicalSchema);
    if (canonicalErrors.length > 0) throw new CanonicalInvariantError(canonicalErrors);
  }
  return instance;
}

/**
 * A version built from its canonical form: bounded, held to the canonical
 * schema, constructed, and judged by its semantic rules under INSPECTION unless
 * the caller says otherwise.
 *
 * @template W, X, D
 * @template {FluxAppSpecBase} T
 * @param {unknown} blob
 * @param {ValidationContext} context
 * @param {SpecSteps<W, X, D, T>} steps
 * @returns {T}
 * @throws {ValidationError}
 */
export function buildFromCanonical(blob, context, steps) {
  assertWireBounds(blob, steps.maxInputBytes, 'spec');
  /** @type {(blob: unknown) => asserts blob is D} */
  const assertCanonical = steps.assertCanonical;
  assertCanonical(blob);
  const instance = steps.construct(structuredClone(blob));
  const semanticErrors = instance.validateSemantics({
    purpose: ValidationPurpose.INSPECTION, ...submissionContext(context, `${steps.name}.fromCanonical`),
  });
  if (semanticErrors.length > 0) throw new ValidationError(semanticErrors);
  return instance;
}
