import { expect } from 'chai';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { regionCodeFor, regionMap, regionCount } from '../src/index.js';

describe('@runonflux/flux-region-map', () => {
  it('resolves a name a legacy spec actually spells', () => {
    expect(regionCodeFor('FI', 'Uusimaa')).to.equal('FI-18');
    expect(regionCodeFor('DE', 'Bavaria')).to.equal('DE-BY');
  });

  it('answers null for a name it does not carry', () => {
    // An ordinary answer. A name mapped wrongly would be worse than one not
    // mapped at all, because it would answer.
    expect(regionCodeFor('FI', 'Nowhere')).to.equal(null);
    expect(regionCodeFor('ZZ', 'Uusimaa')).to.equal(null);
  });

  it('answers null rather than throwing on a non-string', () => {
    // @ts-expect-error a caller in plain JavaScript can pass a non-string
    expect(regionCodeFor(null, 'Uusimaa')).to.equal(null);
    // @ts-expect-error as above
    expect(regionCodeFor('FI', undefined)).to.equal(null);
  });

  it('carries the whole vocabulary', () => {
    // Pinned. A truncated or half-written copy would still answer the cases
    // above and quietly stop answering thousands of others.
    expect(regionCount()).to.equal(2789);
  });

  it('every entry is a code belonging to the country that keys it', () => {
    // `FI|Uusimaa` may only map to an `FI-` code, so a corrupted copy fails here
    // rather than misdirecting placement.
    const bad = [];
    for (const [key, code] of Object.entries(regionMap())) {
      const country = key.slice(0, 2);
      if (key[2] !== '|') { bad.push(key); continue; }
      if (!/^[A-Z]{2}-[A-Z0-9]{1,3}$/.test(code) || code.slice(0, 2) !== country) bad.push(key);
    }
    expect(bad).to.deep.equal([]);
  });

  it('hands out a copy, not the table', () => {
    const first = regionMap();
    first['FI|Uusimaa'] = 'XX-99';
    expect(regionCodeFor('FI', 'Uusimaa')).to.equal('FI-18');
  });

  it('loads when a bundler hands it the data file as a path', async () => {
    // ncc and webpack replace `new URL(<asset>, import.meta.url)` with the
    // copied asset's absolute path.
    const source = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
    const asset = "new URL('../data/region-map.json', import.meta.url)";
    expect(source).to.include(asset);
    const dataPath = fileURLToPath(new URL('../data/region-map.json', import.meta.url));
    const dir = mkdtempSync(join(tmpdir(), 'region-map-bundled-'));
    try {
      const bundled = join(dir, 'index.mjs');
      writeFileSync(bundled, source.replace(asset, JSON.stringify(dataPath)));
      const loaded = await import(pathToFileURL(bundled).href);
      expect(loaded.regionCount()).to.equal(2789);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
