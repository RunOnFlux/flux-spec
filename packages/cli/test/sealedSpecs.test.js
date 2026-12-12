import { expect } from 'chai';
import { createRequire } from 'module';
import { runCli, runCliJson } from './helpers/runCli.js';

const require = createRequire(import.meta.url);
const specs = require('../../spec/test/fixtures/production-specs.json');

// A real enterprise app from chain: its components and contacts are ciphertext in
// `enterprise`, and `compose`/`contacts` are empty by the encrypted wire form's rules.
const sealedDoc = specs.v8.find((s) => typeof s.enterprise === 'string' && s.enterprise !== '');
const cleartextDoc = specs.v8.find((s) => !s.enterprise);

// Validation is defined over the cleartext — the network decrypts at its perimeter and
// validates what comes out, which is why the encrypted classes carry no submission
// validator. The CLI holds no key, so it can never reach that point. These tests pin
// the resulting contract: commands needing contents REFUSE, with a message aimed at an
// operator; commands answerable from the wrapper alone still work.
describe('sealed specs', () => {
  before(function () {
    if (!sealedDoc) this.skip();
  });

  const stdin = () => ({ input: JSON.stringify(sealedDoc) });

  describe('commands that need the contents refuse', () => {
    for (const [command, verb] of [['validate', 'validate'], ['hash', 'hash']]) {
      it(`spec ${command} exits non-zero and says it cannot ${verb} a sealed spec`, async () => {
        const { status, stderr, stdout } = await runCli(['spec', command], stdin());
        expect(status, 'exit code').to.not.equal(0);
        expect(stderr).to.match(new RegExp(`Cannot ${verb} a sealed spec`, 'i'));
        expect(stdout.trim(), 'nothing on stdout a caller could mistake for a result').to.equal('');
      });
    }

    for (const command of ['convert', 'deployment']) {
      it(`spec ${command} exits non-zero naming decryption as the blocker`, async () => {
        const { status, stderr } = await runCli(['spec', command], stdin());
        expect(status, 'exit code').to.not.equal(0);
        expect(stderr).to.match(/require decryption/i);
      });
    }
  });

  // The v8 route names the enterprise-key header; the channel is the sealed class's
  // answer. `policy price` is absent: pricing is v9-only and refuses a v8 spec before
  // it asks whether it is readable.
  describe('every refusal names where the cleartext is, on the v8 channel', () => {
    for (const args of [['spec', 'validate'], ['spec', 'hash']]) {
      it(args.join(' '), async () => {
        const { stderr } = await runCli(args, stdin());
        expect(stderr).to.include('/apps/appspecifications/<name>/decrypt');
        expect(stderr, 'v8 presents the enterprise key, not an HPKE view key')
          .to.include('enterprise-key');
        expect(stderr).to.not.include('flux-transport-pubkey');
      });
    }
  });

  // An encrypted blob reaches the sealed class, never a cleartext one, so the operator
  // never sees a routing instruction meant for a programmer.
  describe('never leaks an internal routing instruction to the operator', () => {
    for (const command of ['validate', 'hash', 'convert', 'deployment', 'inspect', 'canonical']) {
      it(`spec ${command}`, async () => {
        const { stderr, stdout } = await runCli(['spec', command], stdin());
        const output = stderr + stdout;
        expect(output).to.not.match(/route via|SealedSpecV[89]\.|\.fromSubmission/);
        expect(output, 'threw instead of reporting').to.not.match(/TypeError|at Object\.|node:internal/);
      });
    }
  });

  describe('commands answerable from the wrapper still work', () => {
    it('spec inspect reports the metadata and marks it encrypted', async () => {
      const { status, stdout } = await runCli(['spec', 'inspect'], stdin());
      expect(status).to.equal(0);
      expect(stdout).to.include(sealedDoc.name);
      expect(stdout).to.match(/Encrypted/);
    });

    // null, not a hash over the ciphertext: that would mint a second identity for the
    // app, differing from the one the network derives after decrypting.
    it('spec inspect --json reports contentHash null rather than inventing one', async () => {
      const { json } = await runCliJson(['spec', 'inspect', '--json'], stdin());
      expect(json.encrypted).to.equal(true);
      expect(json.contentHash).to.equal(null);
      expect(json.name).to.equal(sealedDoc.name);
    });

    // The ciphertext IS part of an encrypted spec's signable form, so this is a real
    // answer rather than a partial one.
    it('spec canonical emits the signable form including the ciphertext', async () => {
      const { status, stdout } = await runCli(['spec', 'canonical'], stdin());
      expect(status).to.equal(0);
      expect(stdout).to.include(sealedDoc.enterprise.slice(0, 40));
    });
  });

  it('a cleartext spec of the same version is unaffected', async function () {
    if (!cleartextDoc) this.skip();
    const { status, json } = await runCliJson(['spec', 'inspect', '--json'], { input: JSON.stringify(cleartextDoc) });
    expect(status).to.equal(0);
    expect(json.encrypted).to.equal(false);
    expect(json.contentHash, 'a readable spec still reports its hash').to.be.a('string');
  });
});
