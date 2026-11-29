#!/usr/bin/env node
/**
 * Assert that every test file can actually be loaded.
 *
 * Mocha can report success for a test file that throws while being evaluated:
 * the error is swallowed, the file's tests never register, and the run exits 0
 * having silently skipped them. On Node 22 and later any error does it, a SyntaxError or a
 * thrown Error alike. A malformed conformance vector or fixture is enough, and
 * the suite still looks green — the failure mode is a suite that quietly stops
 * covering something.
 *
 * Every package's `test` script also loads `every-test-file-registers.cjs`,
 * which fails the run itself when a file registered no tests. This check runs
 * each file on its own, outside mocha, and names the error it threw.
 *
 * Each file is loaded in its own process so that module-level side effects in
 * one cannot mask or manufacture a failure in another — version-class
 * registration, for instance, is global and would collide if every test file
 * shared a realm.
 */

import { readdir } from 'fs/promises';
import { execFile } from 'child_process';
import { join, relative } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);
const ROOT = join(fileURLToPath(import.meta.url), '..', '..');
const CONCURRENCY = 8;

/**
 * Mocha's own load phase runs `describe` bodies and defers `it` bodies. Doing
 * the same here means a file that only breaks inside a `describe` is caught,
 * while the tests themselves are not executed.
 */
const HARNESS = `
  const noop = () => {};
  const run = (title, fn) => { if (typeof fn === 'function') fn(); };
  run.only = run; run.skip = noop;
  noop.only = noop; noop.skip = noop;
  for (const name of ['describe', 'context', 'suite']) globalThis[name] = run;
  for (const name of ['it', 'specify', 'test', 'xit', 'xdescribe']) globalThis[name] = noop;
  for (const name of ['before', 'after', 'beforeEach', 'afterEach', 'setup', 'teardown']) {
    globalThis[name] = noop;
  }
`;

async function testFiles(dir) {
  const found = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...await testFiles(full));
    else if (entry.name.endsWith('.test.js')) found.push(full);
  }
  return found;
}

async function check(file) {
  const script = `${HARNESS}\nawait import(${JSON.stringify(pathToFileURL(file).href)});`;
  try {
    await execFileAsync(process.execPath, ['--input-type=module', '-e', script], { cwd: ROOT });
    return null;
  } catch (err) {
    const detail = (err.stderr || err.message).trim().split('\n').slice(0, 3).join('\n    ');
    return { file: relative(ROOT, file), detail };
  }
}

const files = await testFiles(join(ROOT, 'packages'));
if (files.length === 0) {
  console.error('check-test-files: found no test files at all');
  process.exit(1);
}

const failures = [];
for (let i = 0; i < files.length; i += CONCURRENCY) {
  const batch = await Promise.all(files.slice(i, i + CONCURRENCY).map(check));
  failures.push(...batch.filter(Boolean));
}

if (failures.length > 0) {
  console.error(`check-test-files: ${failures.length} of ${files.length} test files failed to load.`);
  console.error('These contribute no tests, and mocha may still exit 0.\n');
  for (const { file, detail } of failures) console.error(`  ${file}\n    ${detail}\n`);
  process.exit(1);
}

console.log(`check-test-files: all ${files.length} test files load`);
