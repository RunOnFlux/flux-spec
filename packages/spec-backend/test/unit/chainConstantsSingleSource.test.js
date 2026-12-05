import { expect } from 'chai';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Chain } from '@runonflux/flux-spec';

// A chain's parameters are history, not configuration: every node on a network
// must read the same block times forever, and a second copy is a way for two of
// them to disagree about when an app expires. Each chain's parameters are
// declared once, in Chain.js, and every height-to-time conversion reads them
// from a Chain.
//
// Written against the sources rather than the exports, because importing a value
// from two modules that both define it passes: each agrees with itself. The
// literal is what has to be unique.

const PON_ACTIVATION_HEIGHT = Chain.MAIN.blockTimes[1].fromHeight;

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));

function sourceFiles() {
  const roots = readdirSync(path.join(repoRoot, 'packages'))
    .map((pkg) => path.join(repoRoot, 'packages', pkg, 'src'))
    .filter((dir) => { try { return statSync(dir).isDirectory(); } catch { return false; } });

  /**
   * @param {string} dir
   * @returns {string[]}
   */
  const walk = (dir) => readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });

  return roots.flatMap(walk).filter((f) => f.endsWith('.js'));
}

describe('a chain fact is written down once', () => {
  const files = sourceFiles();

  it('reads a source tree to scan, so a clean result means something', () => {
    // The control. A scan over nothing reports zero occurrences of anything.
    expect(files.length).to.be.greaterThan(50);
    const withTheLiteral = files.filter((f) => readFileSync(f, 'utf8').includes(String(PON_ACTIVATION_HEIGHT)));
    expect(withTheLiteral.length, 'the PoN activation height should appear somewhere').to.be.greaterThan(0);
  });

  it('declares every chain\'s parameters in Chain.js and nowhere else', () => {
    const declarations = files.filter((file) => (
      /ponActivationHeight:\s*\d/.test(readFileSync(file, 'utf8'))
    )).map((f) => path.relative(repoRoot, f));

    expect(declarations, `declared in: ${declarations.join(', ')}`).to.deep.equal(['packages/spec/src/Chain.js']);
  });

  it('holds mainnet\'s PoN activation height in Chain.js alone', () => {
    const holders = files.filter((file) => (
      new RegExp(`\\b${PON_ACTIVATION_HEIGHT}\\b`).test(readFileSync(file, 'utf8').replace(/_/g, ''))
    )).map((f) => path.relative(repoRoot, f));

    expect(holders, `found in: ${holders.join(', ')}`).to.deep.equal(['packages/spec/src/Chain.js']);
  });
});
