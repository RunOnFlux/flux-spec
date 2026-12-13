import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CollectingWriter } from '../../src/output.js';
import { run } from '../../src/program.mjs';

const CLI = fileURLToPath(new URL('../../src/cli.mjs', import.meta.url));

/**
 * Run a command line through the CLI's own entry, in this process: argument
 * parsing, the command, and the exit status exactly as the installed binary
 * decides them. A failure that is a defect in the tool is thrown on, so the test
 * fails on it rather than reading it as a status.
 *
 * @param {string[]} args
 * @param {{input?: string}} [opts] input is the command's stdin (for the `[file]`-less form)
 * @returns {Promise<{status: number, stdout: string, stderr: string}>}
 */
export async function runCli(args, { input } = {}) {
  const writer = new CollectingWriter({ stdin: input ?? '' });
  const status = await run([process.execPath, CLI, ...args], writer);
  return { status, stdout: writer.stdout, stderr: writer.stderr };
}

/** Parse a --json run's stdout, failing loudly if it wasn't JSON. */
export async function runCliJson(args, opts) {
  const result = await runCli(args, opts);
  try {
    return { ...result, json: JSON.parse(result.stdout) };
  } catch {
    throw new Error(
      `expected JSON on stdout from \`flux-spec ${args.join(' ')}\`\n`
      + `  status: ${result.status}\n  stdout: ${result.stdout.slice(0, 200)}\n`
      + `  stderr: ${result.stderr.slice(0, 200)}`,
    );
  }
}

/**
 * Run the installed binary as a process, for what only a process shows: its exit
 * status, the split between its stdout and stderr, and stdin read from a pipe.
 *
 * @param {string[]} args
 * @param {{input?: string}} [opts]
 * @returns {{status: number, stdout: string, stderr: string}}
 */
export function spawnCli(args, { input } = {}) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    input: input ?? '',
    // A hung command should fail the test, not stall the suite.
    timeout: 30000,
  });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}
