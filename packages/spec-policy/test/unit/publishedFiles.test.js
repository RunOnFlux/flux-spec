import { expect } from 'chai';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// `files` in package.json decides what npm uploads. It has no effect inside the
// repo, where every path exists regardless — so a runtime-loaded file left out
// of it behaves perfectly in every test here and throws on `npm install` for
// everyone else.
//
// It also cuts the other way: naming the config directory would ship
// bootstrap.json, which nothing reads at runtime; only the schema ships.

const pkgRoot = fileURLToPath(new URL('../../', import.meta.url));
const pkg = JSON.parse(readFileSync(path.join(pkgRoot, 'package.json'), 'utf8'));

/**
 * @param {string} dir
 * @returns {string[]}
 */
function walk(dir) {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

describe('published package contents', () => {
  // Every `config/<file>` the source actually opens.
  /** @type {Set<string>} */
  const referenced = new Set();
  for (const file of walk(path.join(pkgRoot, 'src'))) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/config\/([A-Za-z0-9._-]+\.json)/g)) {
      // Only count real reads, not prose in a docstring naming the file.
      const line = text.slice(text.lastIndexOf('\n', m.index) + 1, text.indexOf('\n', m.index));
      if (/readFileSync|new URL|import/.test(line)) referenced.add(`config/${m[1]}`);
    }
  }

  it('reads at least one config file, or this test is vacuous', () => {
    expect([...referenced]).to.have.length.greaterThan(0);
  });

  it('ships every config file the source loads at runtime', () => {
    for (const ref of referenced) {
      expect(pkg.files, `${ref} is loaded but not published`).to.include(ref);
    }
  });

  it('does not ship the launch configs', () => {
    // Naming the directory would sweep them back in.
    expect(pkg.files).to.not.include('config');
    expect(pkg.files).to.not.include('config/');
    for (const f of pkg.files) {
      expect(f, 'a wildcard would republish the launch configs').to.not.match(/^config\/\*/);
    }
    expect(pkg.files).to.not.include('config/bootstrap.json');
  });
});
