import { normaliseEntries, composeMessage } from './errorEntry.js';
import { renderPath } from './errorPath.js';
import { brandClass } from './identity.js';

export { renderPath };

/**
 * Structured validation error — the caller's input is wrong.
 *
 * One named class for every path that produces a validation failure, so
 * callers can distinguish validation failures from unrelated thrown errors
 * without string-matching messages.
 *
 * Each entry is `{path, code, message, meta?, value?, redacted?}` — see
 * errorEntry.js for the contract and errorCodes.js for the vocabulary. In
 * short:
 *
 *   path     WHERE it failed — always an array of segments, never a string.
 *            A string invites `'compose.web.cpu'` being read as one segment
 *            containing dots, which is silently wrong for a key such as a
 *            mount path.
 *   code     WHICH rule failed. The contract. Required.
 *   message  Prose derived from the code. NOT contract: branch on `code`.
 *   meta     Every runtime value the message interpolates, so a consumer
 *            never has to read a limit back out of English.
 *   value    The offending input, present only where echoing it is safe:
 *            a scalar, outside any field the schema marks `x-secret`. A
 *            container is never echoed — ajv reports an unknown property or a
 *            count against the CONTAINER, so that value is the whole component
 *            or the whole document, credentials and all.
 *   redacted True when a value existed and was withheld, so a consumer can
 *            tell that from a rule that carries no value at all. See
 *            describeValue in errorEntry.js.
 *
 * `field` is materialised from `path` and must not be supplied by a caller.
 *
 * **Prefer `ValidationError.isValidationError(err)` over `instanceof`.** `instanceof`
 * compares against one class object, and two copies of this package in a
 * consumer's tree — routine when versions differ — means two class objects, so
 * an error thrown by one fails the check against the other.
 */
export class ValidationError extends Error {
  /**
   * @param {import('./types.js').ErrorEntryInput[]} errors - At least one structured entry.
   */
  constructor(errors) {
    let normalised;
    try {
      normalised = normaliseEntries(errors);
    } catch (err) {
      throw new Error(`ValidationError: ${/** @type {Error} */ (err).message}`);
    }
    super(composeMessage(normalised));
    this.name = 'ValidationError';
    /** @type {import('./types.js').ErrorEntry[]} */
    this.errors = normalised;
  }

  /**
   * Prefer this over `instanceof` - see the note above the class.
   *
   * @param {unknown} err
   * @returns {err is ValidationError}
   */
  static isValidationError(err) {
    return err instanceof ValidationError
      || (err instanceof Error && err.name === 'ValidationError' && Array.isArray(/** @type {Error & {errors?: unknown}} */ (err).errors));
  }
}

brandClass(ValidationError, 'ValidationError');
