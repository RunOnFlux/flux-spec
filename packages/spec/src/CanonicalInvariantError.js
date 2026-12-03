import { normaliseEntries, composeMessage } from './errorEntry.js';
import { brandClass } from './identity.js';

/**
 * Thrown when `fillDefaults()` produces a blob that fails canonical-schema
 * validation. This is never a user-input error — the user's blob was already
 * past submission-schema validation. A CanonicalInvariantError is always a
 * bug in `fillDefaults` or the version class itself, and should be caught
 * and logged as an internal error, not surfaced to the end user.
 *
 * Separated from `ValidationError` so callers can distinguish
 * "please correct your input" from "the server produced an invalid spec".
 *
 * The entries are the same contract as `ValidationError`'s, normalised by the
 * same code, because a consumer reading `.errors` should never have to know
 * which class it caught.
 *
 * **Prefer `CanonicalInvariantError.isCanonicalInvariantError(err)` over `instanceof`.** `instanceof`
 * compares against one class object, and two copies of this package in a
 * consumer's tree — routine when versions differ — means two class objects, so
 * an error thrown by one fails the check against the other.
 */
export class CanonicalInvariantError extends Error {
  /**
   * @param {import('./types.js').ErrorEntryInput[]} errors - At least one structured entry,
   *   normally straight from `validateSchema`.
   */
  constructor(errors) {
    let normalised;
    try {
      normalised = normaliseEntries(errors);
    } catch (err) {
      throw new Error(`CanonicalInvariantError: ${/** @type {Error} */ (err).message}`);
    }
    // The prefix is a statement about the class, not about any one entry, so
    // it belongs here rather than in an entry's prose.
    super(`fillDefaults() did not produce canonical form — ${composeMessage(normalised)}`);
    this.name = 'CanonicalInvariantError';
    /** @type {import('./types.js').ErrorEntry[]} */
    this.errors = normalised;
  }

  /**
   * Prefer this over `instanceof` - see the note above the class.
   *
   * @param {unknown} err
   * @returns {err is CanonicalInvariantError}
   */
  static isCanonicalInvariantError(err) {
    return err instanceof CanonicalInvariantError
      || (err instanceof Error && err.name === 'CanonicalInvariantError' && Array.isArray(/** @type {Error & {errors?: unknown}} */ (err).errors));
  }
}

brandClass(CanonicalInvariantError, 'CanonicalInvariantError');
