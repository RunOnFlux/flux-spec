import { expect } from 'chai';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
// eslint-disable-next-line import/extensions
import { MUTATIONS } from '../../../../scripts/mutations.mjs';

// A consensus rule carries `// consensus: <id>` on the line above it, or above
// its doc comment, and scripts/mutations.mjs holds an entry with that id that
// breaks the rule. check:mutations proves the suite notices each break; this
// holds the markers and the entries together on every run, so a rule that is
// moved, rewritten or added without its entry fails here.
//
// check:mutations sets FLUX_SPEC_MUTATION_RUN while a rule is broken. The
// broken text is then missing on purpose, and this check stands down so that
// only a test of the rule itself can notice the break.

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));
const MARKER = /^[ \t]*\/\/ consensus: (\S+)[ \t]*$/;

function sourceFiles() {
  /**
   * @param {string} dir
   * @returns {string[]}
   */
  const walk = (dir) => readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
  return readdirSync(path.join(repoRoot, 'packages'))
    .flatMap((pkg) => ['src', 'schemas'].map((dir) => path.join(repoRoot, 'packages', pkg, dir)))
    .filter((dir) => { try { return statSync(dir).isDirectory(); } catch { return false; } })
    .flatMap(walk)
    .filter((file) => /\.(c|m)?js$/.test(file));
}

/** @param {string} text */
function markersIn(text) {
  return text.split('\n').flatMap((line, index) => {
    const match = MARKER.exec(line);
    return match?.[1] ? [{ id: match[1], line: index }] : [];
  });
}

// The line a marker sits on for a rule starting at `ruleLine`: directly above
// it, or directly above the doc comment that ends directly above it.
/**
 * @param {string[]} lines
 * @param {number} ruleLine
 */
function markerLineFor(lines, ruleLine) {
  const above = ruleLine - 1;
  if (above >= 0 && lines[above]?.trim().endsWith('*/')) {
    let open = above;
    while (open >= 0 && !lines[open]?.includes('/**')) open -= 1;
    return open - 1;
  }
  return above;
}

const describeOutsideMutationRuns = process.env['FLUX_SPEC_MUTATION_RUN'] ? describe.skip : describe;

describeOutsideMutationRuns('every consensus rule is marked and has a mutation entry', () => {
  const files = sourceFiles();
  const markers = files.flatMap((file) => markersIn(readFileSync(file, 'utf8'))
    .map((marker) => ({ ...marker, file: path.relative(repoRoot, file) })));

  it('reads the source trees and the entries, so a clean result means something', () => {
    expect(files.length).to.be.greaterThan(50);
    expect(markers.length).to.be.greaterThan(40);
    expect(MUTATIONS.length).to.be.greaterThan(40);
  });

  it('gives every entry its own id', () => {
    const ids = MUTATIONS.map((m) => m.id);
    expect(ids.every((id) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)), 'ids are kebab-case').to.equal(true);
    expect(new Set(ids).size).to.equal(ids.length);
  });

  it('finds each entry\'s text once, with its marker above it', () => {
    const wrong = MUTATIONS.flatMap((m) => {
      const text = readFileSync(path.join(repoRoot, m.file), 'utf8');
      const at = text.indexOf(m.from);
      if (at < 0 || text.indexOf(m.from, at + 1) >= 0) return [`${m.id}: its text is not in ${m.file} exactly once`];
      const lines = text.split('\n');
      const markerLine = markerLineFor(lines, text.slice(0, at).split('\n').length - 1);
      const found = MARKER.exec(lines[markerLine] ?? '');
      return found?.[1] === m.id ? [] : [`${m.id}: no "// consensus: ${m.id}" above its text in ${m.file}`];
    });
    expect(wrong).to.deep.equal([]);
  });

  it('has an entry for every marker, in the file the marker is in', () => {
    const entries = new Set(MUTATIONS.map((m) => `${m.file}#${m.id}`));
    const unlisted = markers.filter((marker) => !entries.has(`${marker.file}#${marker.id}`))
      .map((marker) => `${marker.file}:${marker.line + 1} consensus: ${marker.id}`);
    expect(unlisted).to.deep.equal([]);
  });
});
