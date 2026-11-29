import { expect } from 'chai';
import { createRequire } from 'module';
import { runCli, runCliJson } from './helpers/runCli.js';

const require = createRequire(import.meta.url);
const v9 = require('../../spec/test/fixtures/synthetic-v9-specs.json');

// `validate` answers more than one question — "would this be accepted as a submission?"
// and, under --canonical, "is this already in canonical form?" `checked` names which
// check ran, so a script reading `valid: true` knows what it means.
describe('validate reports which check it ran', () => {
  const submission = () => ({ input: JSON.stringify(v9.minimal) });

  function canonicalOf(blob) {
    const { stdout, status } = runCli(['spec', 'canonical', '--json'], { input: JSON.stringify(blob) });
    expect(status, 'building the canonical fixture').to.equal(0);
    return stdout;
  }

  it('names the submission scope', () => {
    const { status, json } = runCliJson(['spec', 'validate', '--json'], submission());
    expect(status).to.equal(0);
    expect(json.valid).to.equal(true);
    expect(json.checked).to.equal('submission');
  });

  it('names the canonical scope', () => {
    const { status, json } = runCliJson(
      ['spec', 'validate', '--canonical', '--json'],
      { input: canonicalOf(v9.minimal) },
    );
    expect(status).to.equal(0);
    expect(json.valid).to.equal(true);
    expect(json.checked).to.equal('canonical');
  });

  it('distinguishes the two — the whole point of the field', () => {
    const asSubmission = runCliJson(['spec', 'validate', '--json'], submission()).json;
    const asCanonical = runCliJson(
      ['spec', 'validate', '--canonical', '--json'],
      { input: canonicalOf(v9.minimal) },
    ).json;
    expect(asSubmission.checked).to.not.equal(asCanonical.checked);
  });

  it('reports the scope on failure too, not just success', () => {
    const broken = { ...v9.minimal, instances: -5 };
    const { status, json } = runCliJson(['spec', 'validate', '--json'], { input: JSON.stringify(broken) });
    expect(status).to.not.equal(0);
    expect(json.valid).to.equal(false);
    expect(json.checked).to.equal('submission');
    expect(json.errors).to.have.length.greaterThan(0);
  });

  it('names the scope in the human output', () => {
    const { stdout } = runCli(['spec', 'validate'], submission());
    expect(stdout).to.match(/submission/);
  });

  it('keeps valid and errors alongside it, so existing readers still work', () => {
    const { json } = runCliJson(['spec', 'validate', '--json'], submission());
    expect(json).to.have.property('valid');
    expect(json).to.have.property('errors');
  });
});
