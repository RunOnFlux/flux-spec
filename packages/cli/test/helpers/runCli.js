import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../../src/cli.mjs', import.meta.url));

/**
 * Run the CLI as a subprocess and capture the result.
 *
 * Spawned rather than imported: cli.mjs calls process.exit on every terminal path,
 * which would take the test runner with it. Spawning also exercises the real entry
 * point — argument parsing, exit codes, and the stdout/stderr split a caller sees.
 *
 * @param {string[]} args
 * @param {{input?: string, cwd?: string}} [opts] input is piped to stdin (for the
 *   `[file]`-less form); cwd runs the CLI from somewhere else, which is how a test
 *   tells an option that resolves a path relative to the caller's directory from one
 *   that only works when standing in this repo.
 * @returns {{status: number, stdout: string, stderr: string}}
 */
export function runCli(args, { input, cwd } = {}) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    input: input ?? '',
    ...(cwd ? { cwd } : {}),
    // A hung command should fail the test, not stall the suite.
    timeout: 30000,
  });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

/** Parse a --json run's stdout, failing loudly if it wasn't JSON. */
export function runCliJson(args, opts) {
  const result = runCli(args, opts);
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
