/**
 * Fail a mocha run in which a test file registered no tests.
 *
 * Loaded with `--require` by every package's `test` script. On Node 22 and later mocha
 * loads an ES-module test file with require(), and when that throws it retries
 * with import(), which resolves for a module whose evaluation already threw: the
 * file contributes no tests and the run exits 0. After mocha has loaded the
 * files, this fails the run naming every file that registered nothing, on any
 * Node version.
 *
 * It patches the mocha the package itself runs, resolved from the working
 * directory, and refuses to load if that mocha has no loadFilesAsync to patch.
 */

const Mocha = require(require.resolve('mocha', { paths: [process.cwd()] }));

const loadFilesAsync = Mocha.prototype.loadFilesAsync;
if (typeof loadFilesAsync !== 'function') {
  throw new Error('every-test-file-registers: this mocha has no loadFilesAsync to check');
}

Mocha.prototype.loadFilesAsync = async function loadFilesAndCheck(...args) {
  await loadFilesAsync.apply(this, args);
  const withTests = new Set();
  const walk = (suite) => {
    suite.tests.forEach((test) => withTests.add(test.file));
    suite.suites.forEach(walk);
  };
  walk(this.suite);
  const empty = this.files.filter((file) => !withTests.has(file));
  if (empty.length > 0) {
    throw new Error(`test files registered no tests:\n  ${empty.join('\n  ')}`);
  }
};
