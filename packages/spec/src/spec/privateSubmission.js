/**
 * The context key that lets a spec door validate under the private rules,
 * under which fields that must never travel in the clear are allowed. Held by
 * this module and handed only to OpenedSpec, the one door whose result has no
 * wire form: a symbol no other module can name, so no caller can ask for the
 * private rules and keep a plain spec.
 */
export const PRIVATE_SUBMISSION = Symbol('flux-spec private submission');

/**
 * The context a spec door and `validateSemantics` take.
 *
 * - `purpose`: a ValidationPurpose value; REGISTRATION when absent.
 * - `encrypted`: whether the spec will be broadcast sealed; set only by a door,
 *   from PRIVATE_SUBMISSION.
 * - `height`: the chain height a submission is judged at; the frozen versions
 *   gate some rules by it.
 * - `chain`: the chain a frozen version reads heights against.
 * @typedef {{purpose?: string, encrypted?: boolean, height?: number,
 *   chain?: ?import('../Chain.js').Chain, [PRIVATE_SUBMISSION]?: boolean}} ValidationContext
 */

/**
 * The context a door runs semantic validation under. `encrypted` is true only
 * for a spec OpenedSpec.fromSubmission is validating; a caller asking for it
 * directly is refused, so no door hands back a plain spec holding what may
 * only be published sealed.
 *
 * @param {ValidationContext} context - the door's caller's context
 * @param {string} door - the door asking, for the message
 * @returns {ValidationContext}
 */
export function submissionContext(context, door) {
  if (context.encrypted === true) {
    throw new Error(`${door}: a private spec is validated by OpenedSpec.fromSubmission, which keeps its contents off the wire`);
  }
  return { ...context, encrypted: context[PRIVATE_SUBMISSION] === true };
}
