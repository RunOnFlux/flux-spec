#!/usr/bin/env node
/**
 * Assert that breaking something load-bearing is NOTICED by some test.
 *
 * A VALUE goes untested when the test derives its expectation from the constant
 * it checks:
 *
 *     export const SECP256K1_HALF_N = SECP256K1_N / 2n;      // the code
 *     expect(check(SECP256K1_HALF_N + 1n)).to.throw();       // the "test"
 *
 * That stays true whatever the code calls halfway, and reads as correct.
 *
 * A RULE goes untested when it cannot be reached: a rule behind an input that
 * already implies its answer can be deleted without any caller seeing a change.
 * The remedy is to give it a door, not another test.
 *
 * Neither is visible by reading, only by breaking the thing. Only what carries
 * consensus, cryptographic or monetary meaning is listed.
 *
 * Each mutation ends in one of five states, after Stryker's:
 *
 *   KILLED     at least one test failed.
 *   TIMEOUT    the suite ran past its limit. Counted as noticed: the mutation
 *              changed what the tests do.
 *   SURVIVED   every test the baseline ran ran, and passed.
 *   ERROR      no test failed, and the run proves nothing: the suite failed to
 *              load, a hook failed, or fewer tests ran than in the baseline. A
 *              hard failure.
 *   STALE      the source no longer contains what this file says it does, so the
 *              mutation tested nothing. A hard failure.
 *
 * The verdict is read from mutation-verdict-reporter.cjs, run through the
 * package script an entry names (`suite`, `test` when it names none), never from
 * the exit code alone. A run checks the entries of one suite:
 * `npm run check:mutations -- --suite test:mongo` those of the MongoDB tier.
 */

import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { spawn } from 'child_process';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { MUTATIONS } from './mutations.mjs';

const ROOT = join(fileURLToPath(import.meta.url), '..', '..');
const REPORTER = join(ROOT, 'scripts', 'mutation-verdict-reporter.cjs');

/** A mutated run may take this many times its package's baseline before it is a timeout. */
const TIMEOUT_FACTOR = 3;
/** And never less than this, so a fast suite's ordinary jitter is not a timeout. */
const MIN_TIMEOUT_MS = 60_000;

/**
 * Run a package's suite through the verdict reporter.
 *
 * @param {string} pkg
 * @param {string} suite - the package script that runs it
 * @param {string} reportFile
 * @param {number} [timeoutMs] - kill the run after this long
 * @returns {Promise<{report: ?Object, durationMs: number, timedOut: boolean}>}
 *   `report` null when the suite never ran
 */
function runSuite(pkg, suite, reportFile, timeoutMs) {
  const started = Date.now();
  return new Promise((resolve) => {
    // Its own process group, so a timeout ends npm and the mocha under it.
    const child = spawn('npm', [
      'run', suite, '--silent', '--', '--reporter', REPORTER, '--reporter-option', `output=${reportFile}`,
    ], {
      cwd: join(ROOT, 'packages', pkg),
      stdio: 'ignore',
      detached: true,
      env: { ...process.env, FORCE_COLOR: '0', FLUX_SPEC_MUTATION_RUN: '1' },
    });
    let timedOut = false;
    const timer = timeoutMs === undefined ? null : setTimeout(() => {
      timedOut = true;
      try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
    }, timeoutMs);
    const finish = async () => {
      if (timer) clearTimeout(timer);
      let report = null;
      try {
        report = JSON.parse(await readFile(reportFile, 'utf8'));
      } catch { /* no report: the run never started */ }
      await rm(reportFile, { force: true });
      resolve({ report, durationMs: Date.now() - started, timedOut });
    };
    child.on('close', finish);
    child.on('error', finish);
  });
}

/**
 * What a mutated run says about the mutation, against its package's baseline.
 *
 * @param {{report: ?Object, timedOut: boolean}} run
 * @param {{registered: number, ran: number}} baseline
 * @returns {{state: 'KILLED'|'TIMEOUT'|'SURVIVED'|'ERROR', detail: string}}
 */
function verdict(run, baseline) {
  if (run.timedOut) return { state: 'TIMEOUT', detail: 'the suite ran past its limit' };
  const { report } = run;
  if (report === null) return { state: 'ERROR', detail: 'the suite did not run: it failed to load' };
  if (report.testFailures.length > 0) {
    return { state: 'KILLED', detail: `${report.testFailures.length} test(s) failed, first: ${report.testFailures[0].title}` };
  }
  if (report.hookFailures.length > 0) {
    return { state: 'ERROR', detail: `a hook failed: ${report.hookFailures[0].title} — ${report.hookFailures[0].message}` };
  }
  if (report.registered !== baseline.registered || report.ran !== baseline.ran) {
    return {
      state: 'ERROR',
      detail: `${report.ran} of ${report.registered} tests ran, against ${baseline.ran} of ${baseline.registered} in the baseline`,
    };
  }
  return { state: 'SURVIVED', detail: 'every test passed' };
}

/**
 * Every file this run touches, with the bytes it started as.
 *
 * Restoring from memory rather than from git: the tree may legitimately carry
 * uncommitted work, and `git checkout` would take that with it. Registered
 * before the first write and drained on every exit path, including a signal —
 * a mutation left behind is worse than the defect this file looks for.
 */
const originals = new Map();

async function restoreAll() {
  await Promise.all([...originals].map(([file, bytes]) => writeFile(file, bytes)));
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    await restoreAll();
    process.exit(130);
  });
}

/** The suite named after `--suite`, `test` when none is. */
function suiteAsked() {
  const at = process.argv.indexOf('--suite');
  if (at < 0) return 'test';
  const suite = process.argv[at + 1];
  if (!suite) throw new Error('--suite names a package script');
  return suite;
}

async function main() {
  const suite = suiteAsked();
  const mutations = MUTATIONS.filter((m) => (m.suite ?? 'test') === suite);
  if (mutations.length === 0) throw new Error(`no entry names the suite ${suite}`);
  const packages = [...new Set(mutations.map((m) => m.package))];
  const scratch = await mkdtemp(join(tmpdir(), 'flux-spec-mutations-'));
  const reportFile = join(scratch, 'report.json');

  // A suite that is already failing cannot answer "did the mutation break it",
  // and its counts are what a mutated run is held to.
  const baselines = new Map();
  process.stdout.write('baseline\n');
  for (const pkg of packages) {
    const run = await runSuite(pkg, suite, reportFile);
    const { report } = run;
    const clean = report !== null && report.testFailures.length === 0 && report.hookFailures.length === 0
      && report.ran === report.registered && report.ran > 0;
    process.stdout.write(`  ${clean ? 'ok  ' : 'FAIL'} ${pkg}${report ? ` (${report.ran} tests)` : ''}\n`);
    if (!clean) {
      process.stderr.write(`\n${pkg} is not passing cleanly before any mutation — fix that first; `
        + 'every result below would be meaningless.\n');
      process.exit(1);
    }
    baselines.set(pkg, {
      registered: report.registered,
      ran: report.ran,
      timeoutMs: Math.max(MIN_TIMEOUT_MS, run.durationMs * TIMEOUT_FACTOR),
    });
  }

  const failed = [];
  const stale = [];

  process.stdout.write('\nmutations\n');
  for (const m of mutations) {
    const file = join(ROOT, m.file);
    const before = await readFile(file, 'utf8');

    const occurrences = before.split(m.from).length - 1;
    if (occurrences !== 1) {
      stale.push({ ...m, occurrences });
      process.stdout.write(`  STALE    ${m.what} (found ${occurrences} times, need exactly 1)\n`);
      continue;
    }

    if (!originals.has(file)) originals.set(file, before);
    try {
      await writeFile(file, before.replace(m.from, m.to));
      const baseline = baselines.get(m.package);
      const result = verdict(await runSuite(m.package, suite, reportFile, baseline.timeoutMs), baseline);
      process.stdout.write(`  ${result.state.padEnd(8)} ${m.what}\n`);
      if (result.state === 'SURVIVED' || result.state === 'ERROR') failed.push({ ...m, ...result });
    } finally {
      await writeFile(file, before);
    }
  }

  await restoreAll();
  await rm(scratch, { recursive: true, force: true });

  if (failed.length === 0 && stale.length === 0) {
    process.stdout.write(`\neverything listed is noticed when it is broken (${mutations.length} checked, suite ${suite})\n`);
    return;
  }

  process.stderr.write('\n');
  for (const m of failed) {
    const pkgName = `@runonflux/flux-spec${m.package === 'spec' ? '' : `-${m.package.replace(/^spec-/, '')}`}`;
    if (m.state === 'SURVIVED') {
      process.stderr.write(`SURVIVED  ${m.what}\n`
        + `          ${m.file}\n`
        + `          nothing in ${pkgName} noticed the value change.\n`
        + `          why it matters: ${m.why}\n`
        + '          Either the tests that look like they cover it derive their expectation\n'
        + '          from the thing itself, or the rule has no door to ask it through.\n'
        + '          A literal fixes the first; giving the rule a callable shape fixes\n'
        + '          the second.\n\n');
    } else {
      process.stderr.write(`ERROR     ${m.what}\n`
        + `          ${m.file}\n`
        + `          ${m.detail}\n`
        + `          so no test in ${pkgName} was shown to notice it. Make the mutation one\n`
        + '          the suite runs under, so a test can fail on it.\n\n');
    }
  }
  for (const m of stale) {
    process.stderr.write(`STALE     ${m.what}\n`
      + `          ${m.file}\n`
      + `          the text this file mutates appears ${m.occurrences} times, not once —\n`
      + '          so nothing was tested. Update the entry or remove it.\n\n');
  }
  process.exit(1);
}

main().catch(async (err) => {
  await restoreAll();
  process.stderr.write(`${err.stack || err}\n`);
  process.exit(1);
});
