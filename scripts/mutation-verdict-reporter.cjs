/**
 * A mocha reporter that writes what a mutation verdict needs, as JSON, to the
 * file `--reporter-option output=<file>` names: how many tests were registered
 * and how many ran, and the failures split by whether a test or a hook failed.
 * Mocha's own JSON reporter records a failed hook as a failed test.
 *
 * Nothing is written when the run never starts, which is how a suite that
 * failed to load reads to check-mutations-noticed.mjs.
 */

const fs = require('fs');

const Mocha = require(require.resolve('mocha', { paths: [process.cwd()] }));

const { EVENT_RUN_END, EVENT_TEST_END, EVENT_TEST_FAIL } = Mocha.Runner.constants;

function MutationVerdictReporter(runner, options = {}) {
  const output = options.reporterOption && options.reporterOption.output;
  if (!output) {
    throw new Error('mutation-verdict-reporter: --reporter-option output=<file> is required');
  }
  let ran = 0;
  const testFailures = [];
  const hookFailures = [];

  runner.on(EVENT_TEST_END, () => { ran += 1; });
  runner.on(EVENT_TEST_FAIL, (runnable, err) => {
    const failure = { title: runnable.fullTitle(), message: String(err && err.message) };
    (runnable.type === 'hook' ? hookFailures : testFailures).push(failure);
  });
  runner.once(EVENT_RUN_END, () => {
    fs.writeFileSync(output, JSON.stringify({
      registered: runner.total, ran, testFailures, hookFailures,
    }));
  });
}

module.exports = MutationVerdictReporter;
