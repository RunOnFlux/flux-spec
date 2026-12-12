import { expect } from 'chai';
import { createRequire } from 'module';
import { runCli, runCliJson } from './helpers/runCli.js';

const require = createRequire(import.meta.url);
const sealed = require('../../spec-backend/test/fixtures/sealed-v9-specs.json');
const sealedEvents = require('../../spec-backend/test/fixtures/sealed-v9-events.json');
const synthetic = require('../../spec/test/fixtures/synthetic-v9-specs.json');
const messages = require('../../spec/test/fixtures/production-messages.json');

// A real enterprise registration off the chain. `contentHash()` lives on
// FluxAppSpecBase, so only a cleartext spec has one, at any version.
const sealedV8Event = [].concat(...Object.values(messages).filter(Array.isArray))
  .find((m) => {
    const spec = m.appSpecifications || m.zelAppSpecifications;
    return spec && typeof spec.enterprise === 'string' && spec.enterprise !== '';
  });

// The sealed form a node stores and gossips for an encrypted v9 app. The owner
// submits cleartext over HPKE and the node seals for storage, so no sealed v9 spec
// exists on chain or in the corpus.
const sealedDoc = sealed.maximal;
const sealedEvent = sealedEvents.maximal;
const cleartextDoc = synthetic.allOptionalFields;

const stdin = (doc) => ({ input: JSON.stringify(doc) });

describe('sealed v9 specs', () => {
  // v9 seals node-side, AFTER the owner signed the cleartext content hash, so a
  // sealed container has no canonical form and nothing ever signed one. v8 is
  // the opposite — the owner seals and signs those bytes — which is why the v8
  // suite pins `spec canonical` WORKING on a sealed spec. Guarding both versions
  // together would break that.
  describe('commands defined over the cleartext refuse', () => {
    const refusals = [
      [['spec', 'canonical'], sealedDoc, /Cannot show the canonical form of a sealed spec/i],
      [['spec', 'sign-payload'], sealedDoc, /Cannot build a signing payload for a sealed spec/i],
      [['spec', 'validate'], sealedDoc, /Cannot validate a sealed spec/i],
      [['spec', 'hash'], sealedDoc, /Cannot hash a sealed spec/i],
      [['policy', 'inputs'], sealedDoc, /Cannot price a sealed spec/i],
      [['policy', 'price'], sealedDoc, /Cannot price a sealed spec/i],
      [['event', 'canonical'], sealedEvent, /Cannot show the canonical form of a sealed spec/i],
    ];

    for (const [args, doc, expected] of refusals) {
      it(`${args.join(' ')} refuses, and says so to an operator`, async () => {
        const { status, stderr, stdout } = await runCli(args, stdin(doc));
        expect(status, 'exit code').to.equal(1);
        expect(stderr).to.match(expected);
        expect(stdout.trim(), 'nothing on stdout a caller could read as a result')
          .to.equal('');
      });
    }
  });

  // The storage key never leaves the node, so nothing can be decrypted locally, not
  // even by the owner.
  describe('every refusal names where the cleartext actually is', () => {
    for (const args of [
      ['spec', 'canonical'], ['spec', 'sign-payload'], ['spec', 'validate'],
      ['spec', 'hash'], ['policy', 'price'],
    ]) {
      it(args.join(' '), async () => {
        const { stderr } = await runCli(args, stdin(sealedDoc));
        expect(stderr).to.include('/apps/appspecifications/<name>/decrypt');
        expect(stderr, 'v9 negotiates an HPKE view key, not the v8 enterprise key')
          .to.include('flux-transport-pubkey');
      });
    }
  });

  // Each of these refuses with an operator's message, never a stack trace.
  describe('never answers with a stack trace', () => {
    const commands = [
      [['spec', 'inspect'], sealedDoc], [['spec', 'canonical'], sealedDoc],
      [['spec', 'validate'], sealedDoc], [['spec', 'hash'], sealedDoc],
      [['spec', 'sign-payload'], sealedDoc], [['spec', 'convert'], sealedDoc],
      [['spec', 'deployment'], sealedDoc], [['spec', 'placement'], sealedDoc],
      [['policy', 'inputs'], sealedDoc], [['policy', 'price'], sealedDoc],
      [['event', 'canonical'], sealedEvent], [['event', 'verify'], sealedEvent],
      [['event', 'inspect'], sealedEvent], [['event', 'hash'], sealedEvent],
    ];
    for (const [args, doc] of commands) {
      it(args.join(' '), async () => {
        const { stdout, stderr } = await runCli(args, stdin(doc));
        const output = stdout + stderr;
        expect(output, 'threw instead of reporting')
          .to.not.match(/TypeError|is not a function|node:internal|at Object\./);
        expect(output, 'leaked an internal routing instruction')
          .to.not.match(/route via|SealedSpecV[89]\.|\.fromSubmission/);
      });
    }
  });

  // The other half of the contract. These commands report on the wrapper, so a
  // refusal would be wrong: they answer a smaller question completely rather
  // than a big one partially. Each one field the key would unlock reads null,
  // and everything else is there.
  describe('commands that report answer what they can', () => {
    it('spec inspect gives the metadata, and null for what needs the key', async () => {
      const { json } = await runCliJson(['spec', 'inspect', '--json'], stdin(sealedDoc));
      expect(json.encrypted).to.equal(true);
      expect(json.version).to.equal(9);
      expect(json.name).to.equal(sealedDoc.name);
      expect(json.owner).to.equal(sealedDoc.owner);
      expect(json.contentHash, 'taken over the cleartext').to.equal(null);
      expect(json.signableSpec, 'the canonical form is over the cleartext').to.equal(null);
    });

    it('event inspect gives the envelope, and null for the canonical spec', async () => {
      const { json } = await runCliJson(['event', 'inspect', '--json'], stdin(sealedEvent));
      expect(json.spec.encrypted).to.equal(true);
      expect(json.hash.valid, 'the message hash checks without the key').to.equal(true);
      expect(json.canonical).to.equal(null);
      expect(json.contentHash, 'the owner\'s hash rides in the envelope')
        .to.equal(sealedEvent.contentHash);
    });

    // Two of the three hashes need no key, and are reported.
    it('event hash gives the two hashes that do not need the key', async () => {
      const { json } = await runCliJson(['event', 'hash', '--json'], stdin(sealedEvent));
      expect(json.message).to.equal(sealedEvent.hash);
      expect(json.stored).to.equal(sealedEvent.contentHash);
      expect(json.content, 'recomputing it needs the cleartext').to.equal(null);
    });

    it('event hash does the same for a sealed v8 event from the chain', async function v8Hash() {
      if (!sealedV8Event) this.skip();
      const { json } = await runCliJson(['event', 'hash', '--json'], stdin(sealedV8Event));
      expect(json.message).to.equal(sealedV8Event.hash);
      expect(json.content).to.equal(null);
    });
  });

  // Answerable without the key, and they must stay answerable: refusing these
  // would make the sealed form useless to the operators who actually hold one.
  describe('commands answerable from the wrapper still work', () => {
    it('spec placement reports the cleartext placement', async () => {
      const { status, stdout } = await runCli(['spec', 'placement'], stdin(sealedDoc));
      expect(status).to.equal(0);
      expect(stdout).to.match(/Static IP/i);
    });

  });

  // The whole point of the version split: the same command, the same sealed
  // state, opposite answers, because v8 and v9 seal in opposite places.
  describe('does not disturb the cleartext v9 path', () => {
    for (const args of [['spec', 'canonical'], ['spec', 'sign-payload'], ['policy', 'price']]) {
      it(`${args.join(' ')} still answers for a cleartext v9 spec`, async () => {
        const { status } = await runCli(args, stdin(cleartextDoc));
        expect(status).to.equal(0);
      });
    }

    it('spec inspect still shows a sealed v8 its canonical form', async function v8Inspect() {
      const v8 = sealedV8Event && (sealedV8Event.appSpecifications
        || sealedV8Event.zelAppSpecifications);
      if (!v8) this.skip();
      const { json } = await runCliJson(['spec', 'inspect', '--json'], stdin(v8));
      expect(json.encrypted).to.equal(true);
      expect(json.signableSpec, 'v8 seals owner-side — the ciphertext IS the signable form')
        .to.not.equal(null);
      expect(json.signableSpec.enterprise).to.equal(v8.enterprise);
    });
  });
});
