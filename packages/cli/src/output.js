import { inspect as utilInspect } from 'node:util';

/**
 * Terminal styling. Resolved once against the real stdout, because a command's output
 * should not change shape depending on which writer a caller passed in.
 */
const hasColor = process.stdout.isTTY && !process.env.NO_COLOR;

export const dim = (s) => (hasColor ? `\x1b[2m${s}\x1b[0m` : s);
export const bold = (s) => (hasColor ? `\x1b[1m${s}\x1b[0m` : s);
export const green = (s) => (hasColor ? `\x1b[32m${s}\x1b[0m` : s);
export const red = (s) => (hasColor ? `\x1b[31m${s}\x1b[0m` : s);
export const yellow = (s) => (hasColor ? `\x1b[33m${s}\x1b[0m` : s);
export const cyan = (s) => (hasColor ? `\x1b[36m${s}\x1b[0m` : s);

export function pretty(obj) {
  return utilInspect(obj, { colors: hasColor, depth: null, maxArrayLength: null });
}

/**
 * Where a command's output goes. Handlers write through this rather than calling
 * console directly, so a test can collect what a command produced without spawning a
 * process or monkey-patching globals.
 *
 * `out` is the command's result — the thing a caller would pipe. `err` is everything
 * else: warnings, progress, diagnostics. Keeping them apart is what makes `cmd | jq`
 * work while a warning still reaches the operator.
 */
export class Writer {
  /* eslint-disable class-methods-use-this */
  out(line = '') { console.log(line); }

  err(line = '') { console.error(line); }
  /* eslint-enable class-methods-use-this */

  /** Section heading, padded to a fixed rule width. */
  hr(labelText) {
    this.out(`\n${bold(`── ${labelText}`)} ${dim('─'.repeat(Math.max(0, 60 - labelText.length)))}`);
  }

  /** Indented `name:  value` row. */
  label(name, value) {
    this.out(`  ${dim(`${name}:`)}  ${value}`);
  }

  /** Pretty-print a value the way the text views do. */
  dump(obj) {
    this.out(pretty(obj));
  }

  /** Emit a JSON result — the machine-readable form of a command's output. */
  json(value) {
    this.out(JSON.stringify(value, null, 2));
  }
}

/**
 * A Writer that keeps everything in memory. Tests assert on `stdout`/`stderr` exactly
 * as a caller would see them, with no subprocess and no global patching.
 */
export class CollectingWriter extends Writer {
  #out = [];

  #err = [];

  out(line = '') { this.#out.push(String(line)); }

  err(line = '') { this.#err.push(String(line)); }

  get stdout() { return this.#out.join('\n'); }

  get stderr() { return this.#err.join('\n'); }
}
