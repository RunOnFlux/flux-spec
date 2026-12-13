import { expect } from 'chai';
import { createRequire } from 'module';
import {
  CODES, PHRASES, ValidationError, CanonicalInvariantError,
} from '@runonflux/flux-spec';
import { call, callJson, fixtureFile } from './helpers/callHandler.js';
import { runCli, runCliJson } from './helpers/runCli.js';
import { specValidate, specHash, specInspect } from '../src/commands/spec.js';
import { CliError, EXIT } from '../src/errors.js';
import {
  FAILURE, asCliError, classify, dedupeEntries, reportFailure, writeFailure,
} from '../src/validationFailure.js';
import { CollectingWriter } from '../src/output.js';

const require = createRequire(import.meta.url);
const v9 = require('../../spec/test/fixtures/synthetic-v9-specs.json');
const legacy = require('../../spec/test/fixtures/production-specs.json');

const broken = () => {
  const blob = structuredClone(v9.minimal);
  delete blob.owner;
  blob.instances = -5;
  return blob;
};

// A single failure, so the render has nothing to group.
const oneFailure = () => ({ ...structuredClone(v9.minimal), instances: -5 });

const sealedDoc = legacy.v8.find((s) => typeof s.enterprise === 'string' && s.enterprise !== '');

// The CLI is this library's own reference consumer: it reads a failure as callers are
// asked to — the composed message, the two error classes apart, an exit status per
// class, and `value` as a value in --json.
describe('how a validation failure reaches the caller', () => {
  // ── Exit codes ───────────────────────────────────────────────────────────
  //
  // Spawned, because an exit code is the one thing an in-process call cannot prove.
  describe('the exit status says whose problem it is', () => {
    it('an invalid spec exits INVALID_SPEC, not the catch-all', async () => {
      const { status } = await runCli(['spec', 'validate'], { input: JSON.stringify(broken()) });
      expect(status).to.equal(EXIT.INVALID_SPEC);
    });

    it('a valid spec exits 0', async () => {
      const { status } = await runCli(['spec', 'validate'], { input: JSON.stringify(v9.minimal) });
      expect(status).to.equal(0);
    });

    // The distinction the scheme exists for: a script that branches on the status must
    // be able to tell "your spec is wrong" from "this tool could not run". A sealed spec
    // is a refusal — the spec is not invalid, it is unreadable from here.
    it('a refusal exits GENERAL, so it never reads as a verdict on the spec', async function () {
      if (!sealedDoc) this.skip();
      const { status } = await runCli(['spec', 'validate'], { input: JSON.stringify(sealedDoc) });
      expect(status).to.equal(EXIT.GENERAL);
      expect(status).to.not.equal(EXIT.INVALID_SPEC);
    });

    it('an unsupported version exits GENERAL', async () => {
      const { status } = await runCli(['spec', 'validate'], { input: '{"version":99}' });
      expect(status).to.equal(EXIT.GENERAL);
    });

    // The status follows the error's class, not the command it surfaced in, so a script
    // can branch the same way whichever subcommand it ran. These three reach it by
    // different routes: `hash` wraps the throw directly, `inspect` and `deployment` go
    // through rethrowAsLoadFailure, and `validate` collects entries and reports them.
    for (const command of ['hash', 'canonical', 'inspect', 'deployment']) {
      it(`spec ${command} exits INVALID_SPEC on the same invalid spec`, async () => {
        const { status } = await runCli(['spec', command], { input: JSON.stringify(broken()) });
        expect(status, 'a status that varies by subcommand is one a script cannot use')
          .to.equal(EXIT.INVALID_SPEC);
      });
    }

    // spec-policy raises a ValidationError for a chain payload that will not parse and
    // a bare Error for a bad argument; the CLI's one classifier turns those into two
    // statuses.
    it('a chain payload that will not parse exits INVALID_SPEC', async () => {
      const { status } = await runCli(['policy', 'decode', '03ff']);
      expect(status).to.equal(EXIT.INVALID_SPEC);
    });

    it('a well-formed chain payload still exits 0', async () => {
      const { status } = await runCli(['policy', 'decode', '036a684e6b00000183']);
      expect(status).to.equal(0);
    });

    it('the three statuses are distinct', () => {
      const codes = [EXIT.GENERAL, EXIT.INVALID_SPEC, EXIT.INTERNAL];
      expect(new Set(codes).size, 'a shared status is a distinction a caller cannot make')
        .to.equal(codes.length);
    });
  });

  // ── Classification ───────────────────────────────────────────────────────
  //
  // CanonicalInvariantError means withDefaults produced a spec that fails its own
  // canonical schema — a library bug, which by definition no fixture can trigger while
  // the library is correct. It is classified here directly, because the alternative is
  // a branch that ships untested and is wrong the first time it ever runs.
  describe('the two error classes are told apart', () => {
    const entries = [{ path: ['owner'], code: CODES.MISSING_FIELD, message: 'Required' }];

    it('a ValidationError is the caller\'s input to fix', () => {
      const { failure, entries: got } = classify(new ValidationError(entries));
      expect(failure).to.equal(FAILURE.INVALID_SPEC);
      expect(got).to.have.length(1);
      expect(got[0].code).to.equal(CODES.MISSING_FIELD);
    });

    it('a CanonicalInvariantError is a bug in the library', () => {
      const { failure } = classify(new CanonicalInvariantError(entries));
      expect(failure).to.equal(FAILURE.INTERNAL_INVARIANT);
    });

    it('anything else carries no entries to report', () => {
      const { failure, entries: got } = classify(new Error('socket hang up'));
      expect(failure).to.equal(FAILURE.ERROR);
      expect(got).to.deep.equal([]);
    });

    it('an input error becomes exit INVALID_SPEC', () => {
      expect(asCliError(new ValidationError(entries)).exitCode).to.equal(EXIT.INVALID_SPEC);
    });

    it('a library bug becomes exit INTERNAL and says so out loud', () => {
      const err = asCliError(new CanonicalInvariantError(entries));
      expect(err.exitCode).to.equal(EXIT.INTERNAL);
      expect(err.detail, 'the operator is told it is not theirs to fix')
        .to.match(/defect in flux-spec/i);
    });

    it('an unrelated throw becomes exit GENERAL', () => {
      expect(asCliError(new Error('socket hang up')).exitCode).to.equal(EXIT.GENERAL);
    });

    // Re-wrapping would drop the prefix, detail and status a CliError already carries.
    it('a CliError passes through with its own status intact', () => {
      const original = new CliError('sealed', { exitCode: EXIT.GENERAL, prefix: false });
      expect(asCliError(original)).to.equal(original);
    });
  });

  // ── --json ───────────────────────────────────────────────────────────────
  describe('--json emits values, not display strings', () => {
    it('path is an array of segments', async () => {
      const { json } = await callJson(specValidate, fixtureFile(broken()), { json: true });
      for (const err of json.errors) {
        expect(err.path, `${err.field} path`).to.be.an('array');
      }
      const owner = json.errors.find((e) => e.field === 'owner');
      expect(owner.path).to.deep.equal(['owner']);
    });

    // A string path cannot express a segment containing a dot, and an index rendered as
    // '0' cannot be told from an object key named "0".
    it('an array index is a number segment', async () => {
      const blob = structuredClone(v9.minimal);
      blob.contacts.email = [123];
      const { json } = await callJson(specValidate, fixtureFile(blob), { json: true });
      const entry = json.errors.find((e) => e.path.includes('email'));
      expect(entry.path).to.deep.equal(['contacts', 'email', 0]);
      expect(entry.path[2], 'the index is a number, not "0"').to.be.a('number');
    });

    it('code is a stable identifier from the frozen vocabulary', async () => {
      const { json } = await callJson(specValidate, fixtureFile(broken()), { json: true });
      expect(json.errors).to.have.length.greaterThan(0);
      for (const err of json.errors) {
        expect(CODES, `unknown code ${err.code}`).to.have.property(err.code);
      }
      expect(json.errors.find((e) => e.field === 'owner').code).to.equal(CODES.MISSING_FIELD);
      expect(json.errors.find((e) => e.field === 'instances').code).to.equal(CODES.OUT_OF_RANGE);
    });

    // The point of meta: a consumer must never read a limit back out of English.
    it('meta carries the values the message interpolates', async () => {
      const { json } = await callJson(specValidate, fixtureFile(broken()), { json: true });
      const instances = json.errors.find((e) => e.field === 'instances');
      expect(instances.message, 'the prose names the bound').to.include('1');
      expect(instances.meta.limit, 'and so does meta, as a number').to.equal(1);
    });

    it('value is the offending input, not " (got: -5)"', async () => {
      const { json } = await callJson(specValidate, fixtureFile(broken()), { json: true });
      const instances = json.errors.find((e) => e.field === 'instances');
      expect(instances.value).to.equal(-5);
      expect(instances).to.not.have.property('val');
    });

    it('field is kept, because a human reads this too', async () => {
      const { json } = await callJson(specValidate, fixtureFile(broken()), { json: true });
      expect(json.errors.map((e) => e.field)).to.include('instances');
    });

    it('failure names the classification a script branches on', async () => {
      const { json, status } = await callJson(specValidate, fixtureFile(broken()), { json: true });
      expect(json.failure).to.equal(FAILURE.INVALID_SPEC);
      expect(status).to.equal(EXIT.INVALID_SPEC);
    });

    it('a --canonical failure reports the same shape', async () => {
      const { json, status } = await runCliJson(
        ['spec', 'validate', '--canonical', '--json'],
        { input: '{"version":9,"name":"x"}' },
      );
      expect(status).to.equal(EXIT.INVALID_SPEC);
      expect(json.checked).to.equal('canonical');
      expect(json.failure).to.equal(FAILURE.INVALID_SPEC);
      expect(json.errors[0].path).to.be.an('array');
      expect(CODES).to.have.property(json.errors[0].code);
    });

    it('a passing run still says {valid, checked, errors}', async () => {
      const { json } = await callJson(specValidate, fixtureFile(v9.minimal), { json: true });
      expect(json).to.deep.equal({ valid: true, checked: 'submission', errors: [] });
    });
  });

  // ── Grouping ─────────────────────────────────────────────────────────────
  describe('the text view groups by what the entries have in common', () => {
    it('entries sharing a code sit under that code\'s phrase', async () => {
      const blob = structuredClone(v9.minimal);
      delete blob.owner;
      delete blob.ttl;
      const { stdout } = await call(specValidate, fixtureFile(blob), {});
      expect(stdout).to.include(PHRASES[CODES.MISSING_FIELD]);
      expect(stdout).to.match(/owner: Required/);
      expect(stdout).to.match(/ttl: Required/);
    });

    it('two codes produce two headings', async () => {
      const { stdout } = await call(specValidate, fixtureFile(broken()), {});
      expect(stdout).to.include(PHRASES[CODES.MISSING_FIELD]);
      expect(stdout).to.include(PHRASES[CODES.OUT_OF_RANGE]);
    });

    // Same reason composeMessage gives a lone entry no heading: it is its own
    // description, and "field values fall outside their permitted bounds / instances:
    // Must be at least 1" says the same thing twice.
    it('a lone entry gets no heading', async () => {
      const { stdout } = await call(specValidate, fixtureFile(oneFailure()), {});
      expect(stdout).to.match(/instances: Must be at least 1/);
      expect(stdout).to.not.include(PHRASES[CODES.OUT_OF_RANGE]);
    });

    it('shows the offending value inline when it is small enough to read', async () => {
      const { stdout } = await call(specValidate, fixtureFile(oneFailure()), {});
      expect(stdout).to.include('(got: -5)');
    });

    // ajv reports additionalProperties against the CONTAINER, so an unknown-field
    // failure's value is the whole document, which can hold `secretEnvironment` and
    // `imageAuth`. The library withholds it on both channels, and the flag says so.
    it('does not paste the whole document in as the offending value', async () => {
      const blob = structuredClone(v9.minimal);
      blob.bogusField = 1;
      const { stdout, json } = await callJson(specValidate, fixtureFile(blob), { json: true });
      const text = (await call(specValidate, fixtureFile(blob), {})).stdout;
      expect(text).to.include('bogusField');
      expect(text.split('\n').every((l) => l.length < 200), `over-long line:\n${text}`)
        .to.equal(true);
      expect(json.errors[0].value, 'a container never reaches a script').to.equal(undefined);
      expect(json.errors[0].redacted, 'and it says it was withheld').to.equal(true);
      expect(text, 'the reader is told why the value is missing').to.include('(value withheld)');
      expect(stdout).to.be.a('string');
    });
  });

  // ── One rendering, never two ─────────────────────────────────────────────
  describe('the composed message and the entry list are not both printed', () => {
    // ValidationError.message names every field it is about, so it is not printed
    // above a list that repeats it.
    it('validate lists the entries and does not repeat them as one line', async () => {
      const blob = structuredClone(v9.minimal);
      delete blob.owner;
      delete blob.ttl;
      const { stdout } = await call(specValidate, fixtureFile(blob), {});
      const composed = new ValidationError([
        { path: ['owner'], code: CODES.MISSING_FIELD, message: 'Required' },
        { path: ['ttl'], code: CODES.MISSING_FIELD, message: 'Required' },
      ]).message;
      expect(stdout, 'the semicolon-joined form has no business in a list view')
        .to.not.include(composed);
      expect(stdout.match(/owner: Required/g), 'reported once').to.have.length(1);
    });

    // An aside — a v9 conversion that failed inside `inspect` — takes the other branch:
    // the composed message, and no list.
    it('an aside with no entries prints the message alone', () => {
      const w = new CollectingWriter();
      writeFailure(new Error('confirmationHeight is required'), w, 'Conversion failed');
      expect(w.stdout).to.equal('  Conversion failed: confirmationHeight is required');
    });

    it('an aside with entries prints the entries, not the message too', () => {
      const w = new CollectingWriter();
      const error = new ValidationError([
        { path: ['owner'], code: CODES.MISSING_FIELD, message: 'Required' },
        { path: ['ttl'], code: CODES.MISSING_FIELD, message: 'Required' },
      ]);
      writeFailure(error, w, 'Conversion failed');
      expect(w.stdout).to.include(PHRASES[CODES.MISSING_FIELD]);
      expect(w.stdout).to.include('owner: Required');
      expect(w.stdout, 'the composed one-liner would say it all again')
        .to.not.include('owner: Required; ttl: Required');
    });

    it('an aside says when the failure is the library\'s, not the operator\'s', () => {
      const w = new CollectingWriter();
      writeFailure(
        new CanonicalInvariantError([{ path: ['ttl'], code: CODES.MISSING_FIELD, message: 'Required' }]),
        w,
        'Conversion failed',
      );
      expect(w.stdout).to.match(/defect in flux-spec/i);
    });

    it('inspect still reports a conversion it could not do', async () => {
      const v8 = legacy.v8.find((s) => !s.enterprise);
      const { status, stdout } = await call(specInspect, fixtureFile(v8), {});
      expect(status, 'inspect reports the conversion, it does not fail on it').to.equal(0);
      expect(stdout).to.include('Upgrade Draft');
    });
  });

  // ── Duplicates ───────────────────────────────────────────────────────────
  describe('one failure is reported once', () => {
    // validate asks the schema directly AND constructs the spec, and fromSubmission runs
    // the same schema pass on its way, so every schema failure arrived twice.
    it('the schema pass and the constructor do not each report it', async () => {
      const { json } = await callJson(specValidate, fixtureFile(oneFailure()), { json: true });
      expect(json.errors, 'one bad field, one entry').to.have.length(1);
    });

    it('keeps two rules that share a code at one path', () => {
      const kept = dedupeEntries([
        { path: ['name'], code: CODES.INVALID_VALUE, message: 'Must match pattern ^[a-z]+$' },
        { path: ['name'], code: CODES.INVALID_VALUE, message: 'Must match pattern ^[a-z]+$' },
        { path: ['name'], code: CODES.INVALID_VALUE, message: 'Must be one of: a, b' },
      ]);
      expect(kept).to.have.length(2);
    });
  });

  // ── The library-bug path end to end ──────────────────────────────────────
  //
  // specHash routes its load failure through rethrowAsLoadFailure, which classifies the
  // same way. Asserted through the real handler with an injected error, because the only
  // thing that produces a CanonicalInvariantError is the bug it reports.
  describe('a library bug never reads as a bad spec', () => {
    it('carries INTERNAL through a command that only wraps the failure', () => {
      const error = new CanonicalInvariantError([
        { path: ['ttl'], code: CODES.MISSING_FIELD, message: 'Required' },
      ]);
      const wrapped = asCliError(error);
      expect(wrapped.exitCode).to.equal(EXIT.INTERNAL);
      expect(wrapped.exitCode).to.not.equal(EXIT.INVALID_SPEC);
      expect(wrapped.message, 'the library names the step that broke')
        .to.include('withDefaults()');
    });

    it('hash on a genuinely invalid spec still exits INVALID_SPEC', async () => {
      const { status } = await call(specHash, fixtureFile(broken()), {});
      expect(status).to.equal(EXIT.INVALID_SPEC);
    });

    // `validate`'s report is driven straight here, because loadSpecStrict can only
    // produce a CanonicalInvariantError while the library is broken — there is no
    // fixture that reaches this branch, and a branch that never runs before it ships is
    // wrong the first time it does.
    // Built through the error classes, not by hand: they materialise `field` from
    // `path`, and an entry that skipped that would be a shape production never sees.
    const invariant = () => new CanonicalInvariantError([
      { path: ['ttl'], code: CODES.MISSING_FIELD, message: 'Required' },
    ]).errors;
    const inputEntry = () => new ValidationError([
      { path: ['instances'], code: CODES.OUT_OF_RANGE, message: 'Must be at least 1', value: -5 },
    ]).errors;

    const report = (w, opts, extra) => reportFailure(w, opts, {
      checked: 'submission',
      headline: 'x',
      summary: 'validation failed',
      errors: [],
      ...extra,
    });

    it('--json puts the library\'s entries in their own array', () => {
      const w = new CollectingWriter();
      const err = report(w, { json: true }, { internalErrors: invariant() });
      const json = JSON.parse(w.stdout);
      expect(json.failure).to.equal(FAILURE.INTERNAL_INVARIANT);
      expect(json.internalErrors).to.have.length(1);
      expect(json.internalErrors[0].code).to.equal(CODES.MISSING_FIELD);
      expect(json.errors, 'nothing here is the operator\'s to fix').to.deep.equal([]);
      expect(err.exitCode).to.equal(EXIT.INTERNAL);
    });

    // A spec the operator could fix is no help while flux-spec is producing a
    // non-canonical one, so the status has to name the blocker they cannot clear.
    it('a library bug outranks a bad field, and neither array is lost', () => {
      const w = new CollectingWriter();
      const err = report(w, { json: true }, {
        errors: inputEntry(),
        internalErrors: invariant(),
      });
      const json = JSON.parse(w.stdout);
      expect(json.failure).to.equal(FAILURE.INTERNAL_INVARIANT);
      expect(err.exitCode).to.equal(EXIT.INTERNAL);
      expect(json.errors, 'the operator\'s own errors survive').to.have.length(1);
      expect(json.internalErrors).to.have.length(1);
    });

    it('the text view says which half is not the operator\'s', () => {
      const w = new CollectingWriter();
      report(w, {}, { errors: inputEntry(), internalErrors: invariant() });
      expect(w.stdout).to.include('instances: Must be at least 1');
      expect(w.stdout).to.match(/defect in flux-spec/i);
      expect(w.stdout).to.include('ttl: Required');
    });

    // A throw with no path and no code is not a verdict on the spec at all.
    it('an unstructured throw is a message, never a fabricated entry', () => {
      const w = new CollectingWriter();
      const err = report(w, { json: true }, { toolMessage: 'socket hang up' });
      const json = JSON.parse(w.stdout);
      expect(json.failure).to.equal(FAILURE.ERROR);
      expect(json.errors).to.deep.equal([]);
      expect(json.message).to.equal('socket hang up');
      expect(err.exitCode).to.equal(EXIT.GENERAL);
    });
  });
});
