/**
 * What the process returns, by whose problem the failure is.
 *
 * Three statuses, because there are three answers a script can act on: retry with
 * different arguments, fix the spec, or report a bug.
 *
 *   GENERAL (1)      The tool could not do the job: unreadable file, unsupported
 *                    version, a sealed spec, a missing argument. Also commander's own
 *                    parse failures, which is why 1 stays the default.
 *   INVALID_SPEC (2) The spec was read and IS invalid. A ValidationError — the answer
 *                    the command was asked for, not a malfunction. `validate` returns
 *                    this for every rejected spec.
 *   INTERNAL (3)     A CanonicalInvariantError: the library produced a spec that fails
 *                    its own canonical schema. Nothing the operator can fix by editing
 *                    input, so it must not share a status with the case that is.
 */
export const EXIT = Object.freeze({
  GENERAL: 1,
  INVALID_SPEC: 2,
  INTERNAL: 3,
});

/**
 * A failure the operator caused or can act on — bad input, an unreadable file, a spec
 * that cannot be processed. Thrown by handlers instead of printing and exiting, so one
 * place decides how a failure is rendered and what the process returns.
 *
 * Handlers own no exit codes and touch no streams, which is what lets them be called
 * directly from a test in-process rather than spawned. Anything that is NOT a CliError
 * escaping a handler is a defect in the tool, and the top-level runner shows it as one.
 */
export class CliError extends Error {
  /**
   * @param {string} message - shown to the operator, no stack trace
   * @param {object} [opts]
   * @param {number} [opts.exitCode] - process exit status, one of EXIT. Default GENERAL.
   * @param {string} [opts.detail] - optional second line, e.g. a parser's own message
   * @param {boolean} [opts.prefix] - render as "Error: <message>". False for messages
   *   that already read as a full sentence about the spec rather than about the tool,
   *   e.g. "Encrypted spec — components/contacts require decryption".
   * @param {boolean} [opts.quiet] - set the exit status but print nothing. For a command
   *   whose failure IS its output: `validate` reports each offending field itself, then
   *   fails. Printing a summary line after it would be the tool talking over its own
   *   answer, and would put commentary on stderr for a run that succeeded at its job.
   *   The message stays readable to a caller that catches this.
   */
  constructor(message, {
    exitCode = EXIT.GENERAL, detail = null, prefix = true, quiet = false,
  } = {}) {
    super(message);
    this.name = 'CliError';
    this.exitCode = exitCode;
    this.detail = detail;
    this.prefix = prefix;
    this.quiet = quiet;
  }
}
