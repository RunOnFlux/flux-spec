import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Chain } from '@runonflux/flux-spec';
import { CollectingWriter } from '../../src/output.js';
import { CliError } from '../../src/errors.js';

/**
 * Call a command handler directly and capture what it produced.
 *
 * This mirrors what src/cli.mjs does at the top level: hand the handler a writer, let it
 * run, and treat a CliError as the failure path with its exit code. The options object,
 * the handler's last argument, carries the chain as the program's --chain resolves it:
 * the one a test names, or mainnet. Anything else escaping
 * is a defect in the tool, so it propagates and fails the test loudly rather than being
 * folded into a status code.
 *
 * In-process, so it costs microseconds instead of the ~300ms a spawn pays to re-import
 * the three spec packages. Use runCli (spawned) only for what genuinely needs a process:
 * real exit codes, the stdout/stderr split, and the absence of a stack trace.
 *
 * @param {Function} handler - e.g. specInspect
 * @param {...*} args - the handler's arguments WITHOUT the trailing writer
 * @returns {Promise<{stdout: string, stderr: string, status: number, error: CliError|null}>}
 */
export async function call(handler, ...args) {
  const writer = new CollectingWriter();
  const opts = args[args.length - 1];
  if (opts && typeof opts === 'object' && !(opts.chain instanceof Chain)) {
    args[args.length - 1] = { ...opts, chain: Chain.named(opts.chain ?? 'main') };
  }
  try {
    await handler(...args, writer);
    return {
      stdout: writer.stdout, stderr: writer.stderr, status: 0, error: null,
    };
  } catch (error) {
    if (error instanceof CliError) {
      return {
        stdout: writer.stdout, stderr: writer.stderr, status: error.exitCode, error,
      };
    }
    throw error;
  }
}

/** Same, but parse stdout as JSON — for the `--json` form of a command. */
export async function callJson(handler, ...args) {
  const result = await call(handler, ...args);
  try {
    return { ...result, json: JSON.parse(result.stdout) };
  } catch {
    throw new Error(
      `expected JSON on stdout\n  status: ${result.status}\n  stdout: ${result.stdout.slice(0, 300)}`,
    );
  }
}

let scratch;

/**
 * Write a fixture to a temp file and return its path.
 *
 * Handlers read their input from a file path or stdin; stdin belongs to the process, so
 * in-process tests pass a path. One directory is reused for the whole run.
 */
export function fixtureFile(value, name = 'spec.json') {
  if (!scratch) scratch = mkdtempSync(join(tmpdir(), 'flux-spec-cli-'));
  const path = join(scratch, `${Date.now()}-${Math.random().toString(36).slice(2)}-${name}`);
  writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value));
  return path;
}
