import fs from 'node:fs';
import { Chain } from '@runonflux/flux-spec';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'chai';
import { SealedSpecV9 } from '../../src/domain/SealedSpecV9.js';
import { RegisteredSpec } from '../../src/domain/RegisteredSpec.js';

const fixtures = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'sealed-v9-specs.json'), 'utf8'));

describe('grants on a sealed spec', () => {
  it('reads in the clear on the sealed form and through the registered record, null when the spec stands on nothing named', () => {
    const maximal = SealedSpecV9.deserialize(fixtures.maximal, { chain: Chain.MAIN });
    expect(maximal.sealed).to.equal(true);
    expect(maximal.grants).to.deep.equal({ master: `sha256:${'d'.repeat(64)}`, founder: `sha256:${'e'.repeat(64)}` });
    const minimal = SealedSpecV9.deserialize(fixtures.minimal, { chain: Chain.MAIN });
    expect(minimal.grants).to.equal(null);
    const registered = RegisteredSpec.deserialize({ ...fixtures.maximal, height: 2_500_000, registeredAt: 1_751_628_800, hash: 'h' }, { chain: Chain.MAIN });
    expect(registered.grants).to.deep.equal(maximal.grants);
  });
});
