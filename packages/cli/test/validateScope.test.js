import { expect } from 'chai';
import { createRequire } from 'module';
import { specValidate, specCanonical } from '../src/commands/spec.js';
import { call, callJson, fixtureFile } from './helpers/callHandler.js';

const require = createRequire(import.meta.url);
const v9 = require('../../spec/test/fixtures/synthetic-v9-specs.json');

// `validate` answers more than one question — "would this be accepted as a submission?"
// and, under --canonical, "is this already in canonical form?" `checked` names which
// check ran, so a script reading `valid: true` knows what it means.
describe('validate reports which check it ran', () => {
  const submission = () => fixtureFile(v9.minimal);

  async function canonicalOf(blob) {
    const { stdout, status } = await call(specCanonical, fixtureFile(blob), { json: true });
    expect(status, 'building the canonical fixture').to.equal(0);
    return fixtureFile(stdout);
  }

  it('names the submission scope', async () => {
    const { status, json } = await callJson(specValidate, submission(), { json: true });
    expect(status).to.equal(0);
    expect(json.valid).to.equal(true);
    expect(json.checked).to.equal('submission');
  });

  it('names the canonical scope', async () => {
    const { status, json } = await callJson(
      specValidate,
      await canonicalOf(v9.minimal),
      { json: true, canonical: true },
    );
    expect(status).to.equal(0);
    expect(json.valid).to.equal(true);
    expect(json.checked).to.equal('canonical');
  });

  it('distinguishes the two — the whole point of the field', async () => {
    const asSubmission = (await callJson(specValidate, submission(), { json: true })).json;
    const asCanonical = (await callJson(
      specValidate,
      await canonicalOf(v9.minimal),
      { json: true, canonical: true },
    )).json;
    expect(asSubmission.checked).to.not.equal(asCanonical.checked);
  });

  it('reports the scope on failure too, not just success', async () => {
    const broken = { ...v9.minimal, instances: -5 };
    const { status, json } = await callJson(specValidate, fixtureFile(broken), { json: true });
    expect(status).to.not.equal(0);
    expect(json.valid).to.equal(false);
    expect(json.checked).to.equal('submission');
    expect(json.errors).to.have.length.greaterThan(0);
  });

  it('names the scope in the human output', async () => {
    const { stdout } = await call(specValidate, submission(), {});
    expect(stdout).to.match(/submission/);
  });

  it('keeps valid and errors alongside it, so existing readers still work', async () => {
    const { json } = await callJson(specValidate, submission(), { json: true });
    expect(json).to.have.property('valid');
    expect(json).to.have.property('errors');
  });
});
