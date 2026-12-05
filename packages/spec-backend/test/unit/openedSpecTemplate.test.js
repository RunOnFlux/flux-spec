import { assert, expect } from 'chai';
import { createRequire } from 'module';
import { Chain, OpenedSpec, FluxAppSpecV9 } from '@runonflux/flux-spec';
import { FluxAppSpecV8 } from '../../src/index.js';

const require = createRequire(import.meta.url);
const corpus = require('../../../spec/test/fixtures/production-specs.json');

describe('OpenedSpec.matchesTemplate on a spec of a version with no marketplace', () => {
  it('answers that a v8 spec does not match, rather than throwing', () => {
    const doc = corpus.v8.find((/** @type {{enterprise?: string}} */ entry) => !entry.enterprise);
    assert.exists(doc, 'the corpus holds a cleartext v8 spec');
    const { hash, height, ...v8 } = doc;
    const opened = FluxAppSpecV8.fromPrivateSubmission({ ...v8, enterprise: '' }, { chain: Chain.MAIN });
    const template = /** @type {FluxAppSpecV9} */ (/** @type {unknown} */ (null));
    expect(opened.matchesTemplate(template, [])).to.deep.equal({
      matches: false,
      mismatches: ['a version 8 spec cannot be a marketplace deployment'],
      unresolved: [],
    });
  });
});
