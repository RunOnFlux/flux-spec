import assert from 'node:assert';
import { expect } from 'chai';
import { createRequire } from 'module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import {
  FluxAppSpecBase, Chain, APP_SUPPORT_SIGNERS, APP_EXTEND_SIGNERS,
} from '@runonflux/flux-spec';
import { ConfirmedAppEventLegacy } from '../../src/event/ConfirmedAppEventLegacy.js';
import { isCanonicalSignature } from '../../src/signature/canonical.js';
import { verifySignature } from '../../src/signature/verify.js';
import { RegisteredSpec } from '../../src/domain/RegisteredSpec.js';
import { deserializeSpec } from '../../src/domain/deserializeSpec.js';
import { fromLegacy } from '../../src/conversion/fromLegacy.js';
import { FluxAppSpecV1 } from '../../src/spec/FluxAppSpecV1.js';
import { FluxAppSpecV2 } from '../../src/spec/FluxAppSpecV2.js';
import { FluxAppSpecV3 } from '../../src/spec/FluxAppSpecV3.js';
import { FluxAppSpecV4 } from '../../src/spec/FluxAppSpecV4.js';
import { FluxAppSpecV5 } from '../../src/spec/FluxAppSpecV5.js';
import { FluxAppSpecV6 } from '../../src/spec/FluxAppSpecV6.js';
import { FluxAppSpecV7 } from '../../src/spec/FluxAppSpecV7.js';
import { FluxAppSpecV8 } from '../../src/spec/FluxAppSpecV8.js';
import { present } from '../unit/helpers/spec-test-helpers.js';

/**
 * A spec as the chain corpus holds it: the fields this suite reads.
 * @typedef {{version: number, name: string, owner: string} & Record<string, unknown>} CorpusSpecBlob
 * @typedef {CorpusSpecBlob & {hash: string, height: number, compose?: Array<Record<string, unknown>>}} CorpusSpec
 * @typedef {Omit<import('../../src/event/types.js').StoredLegacyMessage, 'appSpecifications'|'zelAppSpecifications'>
 *   & {appSpecifications?: CorpusSpecBlob, zelAppSpecifications?: CorpusSpecBlob, txid: string, height: number,
 *   valueSat: number}} CorpusMessage
 */

/**
 * Whether `spec` is an instance of a v1-v8 class.
 * @param {unknown} spec
 * @returns {spec is FluxAppSpecV1|FluxAppSpecV2|FluxAppSpecV3|FluxAppSpecV4|FluxAppSpecV5|FluxAppSpecV6|FluxAppSpecV7|FluxAppSpecV8}
 */
const isLegacyClassInstance = (spec) => [FluxAppSpecV1, FluxAppSpecV2, FluxAppSpecV3, FluxAppSpecV4,
  FluxAppSpecV5, FluxAppSpecV6, FluxAppSpecV7, FluxAppSpecV8].some((VersionClass) => spec instanceof VersionClass);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.join(__dirname, '..', 'fixtures');
const messagesPath = path.join(fixturesDir, 'all-messages.json');
const specsPath = path.join(fixturesDir, 'all-specs.json');

// ── Integration marker gate ─────────────────────────────────────────
// These suites parse ~90MB of chain fixtures at module load and then replay
// full-chain deserialize/hash/signature verification — minutes of CPU. They
// run only when asked for explicitly: `npm run test:full` sets
// FLUX_SPEC_INTEGRATION=1. Any unmarked mocha sweep (e.g. a test/** glob)
// registers only the pending marker below and pays nothing.
if (process.env['FLUX_SPEC_INTEGRATION'] !== '1') {
  describe('Full validation (integration)', function () {
    it('gated behind FLUX_SPEC_INTEGRATION=1 — run via npm run test:full', function () {
      this.skip();
    });
  });
} else {
  defineSuites();
}

function defineSuites() {
  const fixturesExist = fs.existsSync(messagesPath) && fs.existsSync(specsPath);

  const require = createRequire(import.meta.url);
  /** @type {CorpusSpec[]} */
  const allSpecs = fixturesExist ? require(specsPath) : [];
  /** @type {CorpusMessage[]} */
  const allMessages = fixturesExist ? require(messagesPath) : [];

  // FluxOS authorized signer addresses (from ZelBack/config/default.js)

  // Messages that are known to be unverifiable during chain replay.
  // These exist on the network as permanent messages but cannot be re-verified
  // from a fresh sync because the state they were validated against has changed.
  // Each entry documents the reason so the test is explicit about what it tolerates.
  const EXPECTED_UNVERIFIABLE = new Map([
    // Ownership race condition: h:1880961 was signed by the owner h:1880959 replaced,
    // and verified before h:1880959 was promoted to permanent.
    // On replay, h:1880959 is permanent before h:1880961 is verified, so signature fails.
    // Reproducible on any node that re-syncs this range: what differs from
    // broadcast time is the ordering, not the message.
    ['wordpress1735018430692:1880961', 'ownership change race condition — signed by old owner after h:1880959 changed ownership'],
  ]);

  // Worker config
  const WORKER_PATH = new URL('./sig-verify-worker.js', import.meta.url).pathname;
  // 75% of the machine: a proportion scales with whatever it runs on, and the
  // quarter left over is for whoever is using it, since this suite is invoked
  // by hand and not by CI.
  const NUM_WORKERS = Math.max(1, Math.floor(os.cpus().length * 0.75));
  const YIELD_BATCH = 50; // yield event loop every N items per worker

  // A missing fixture is a FAILURE here, not a skip. Reaching this point means
  // FLUX_SPEC_INTEGRATION=1 was set, which only `npm run test:full` does — the
  // run was asked for. An all-pending run would exit 0, and `--fail-zero` does
  // not help: pending tests count as encountered.
  before(function () {
    if (!fixturesExist) {
      throw new Error(
        'chain fixtures are absent, so NONE of the chain replay ran. '
        + 'Fetch them with: npm run fetch-fixtures',
      );
    }
  });

  // Group specs by version
  /** @type {Record<string, CorpusSpec[]>} */
  const specsByVersion = {};
  for (const spec of allSpecs) {
    const ver = `v${spec.version}`;
    const group = specsByVersion[ver] ?? [];
    group.push(spec);
    specsByVersion[ver] = group;
  }

  /**
   * Run a worker and return its result.
   * @param {Array<{msg: CorpusMessage, signers: string[]}>} items
   * @returns {Promise<{passed: number, failed: number, failures: string[]}>}
   */
  function runWorker(items) {
    return new Promise((resolve, reject) => {
      const worker = new Worker(WORKER_PATH, {
        workerData: { items, batchSize: YIELD_BATCH },
      });
      worker.on('message', resolve);
      worker.on('error', reject);
      worker.on('exit', (code) => {
        if (code !== 0) reject(new Error(`Worker exited with code ${code}`));
      });
    });
  }

  // ── 1. deserialize — every spec constructs without throwing ──────────

  describe('Full validation: deserialize (640 specs)', function () {
    this.timeout(30000);

    for (const [ver, specs] of Object.entries(specsByVersion)) {
      describe(ver, () => {
        for (const doc of specs) {
          it(`${doc.name}`, () => {
            const spec = deserializeSpec(doc, { chain: Chain.MAIN });
            expect(spec).to.not.be.undefined;
          });
        }
      });
    }
  });

  // ── 2. Serialization idempotency — toCanonical() is deterministic ────

  describe('Full validation: serialization idempotency (640 specs)', function () {
    this.timeout(30000);

    for (const [ver, specs] of Object.entries(specsByVersion)) {
      describe(ver, () => {
        for (const doc of specs) {
          it(`${doc.name}`, () => {
            const spec = deserializeSpec(doc, { chain: Chain.MAIN });

            // Skip encrypted v8 — compose:[] is a sentinel, not real data
            if (spec.isEncrypted) return;

            // toCanonical() → deserialize() → toCanonical() must be identical
            const first = JSON.stringify(spec.toCanonical());
            const roundtripped = deserializeSpec(JSON.parse(first), { chain: Chain.MAIN });
            const second = JSON.stringify(roundtripped.toCanonical());

            expect(first).to.equal(second);
          });
        }
      });
    }
  });

  // ── 3. RegisteredSpec roundtrip ────────────────────────────────────

  describe('Full validation: RegisteredSpec roundtrip (640 specs)', function () {
    this.timeout(30000);

    for (const doc of allSpecs) {
      it(`${doc.name} (v${doc.version})`, () => {
        const inst = RegisteredSpec.deserialize(doc, { chain: Chain.MAIN });
        expect(inst.name).to.equal(doc.name);
        expect(inst.hash).to.equal(doc.hash);
        expect(inst.height).to.equal(doc.height);
      });
    }
  });

  // ── 4. Message hash verification (56k messages) ─────────────────────

  describe('Full validation: message hash verification', function () {
    this.timeout(120000);

    /** @type {Record<string, CorpusMessage[]>} */
    const msgsByVersion = {};
    for (const msg of allMessages) {
      const specBlob = msg.appSpecifications || msg.zelAppSpecifications;
      if (!specBlob) continue;
      const ver = `v${specBlob.version}`;
      const group = msgsByVersion[ver] ?? [];
      group.push(msg);
      msgsByVersion[ver] = group;
    }

    for (const [ver, msgs] of Object.entries(msgsByVersion)) {
      it(`${ver}: ${msgs.length} messages — all hashes valid`, async () => {
        let passed = 0;
        let failed = 0;
        /** @type {string[]} */
        const failures = [];

        for (let i = 0; i < msgs.length; i++) {
          const msg = present(msgs[i]);
          try {
            const event = ConfirmedAppEventLegacy.deserialize(msg, { chain: Chain.MAIN });
            const result = event.verifyHash();
            if (result.valid) {
              passed++;
            } else {
              failed++;
              if (failures.length < 5) {
                const specBlob = msg.appSpecifications || msg.zelAppSpecifications;
                failures.push(`${specBlob?.name} (hash: ${msg.hash.slice(0, 8)})`);
              }
            }
          } catch (e) {
            failed++;
            if (failures.length < 5) {
              const specBlob = msg.appSpecifications || msg.zelAppSpecifications;
              failures.push(`${specBlob ? specBlob.name : 'unknown'}: ${e instanceof Error ? e.message : e}`);
            }
          }

          // Yield every 500 to keep CPU responsive
          if (i % 500 === 0) await new Promise((resolve) => setImmediate(resolve));
        }

        expect(failed, `${failed} hash failures: ${failures.join(', ')}`).to.equal(0);
      });
    }
  });

  // ── 5. Chain replay signature verification (56k messages) ────────────
  //
  // Two phases:
  //   Phase 1 (sequential, fast): Process messages in height order, build
  //   signer lists based on ownership tracking. No crypto.
  //
  //   Phase 2 (parallel, workers): Distribute { message, signers } pairs
  //   across worker threads for EC point recovery. Workers yield every
  //   YIELD_BATCH items to avoid pegging CPU.

  describe('Full validation: chain replay signature verification', function () {
    // No wall clock. How long the EC recoveries take depends on the machine
    // and on what else is running on it, so a fixed deadline would report the
    // box's load rather than the code's health. A mocha timeout
    // is there to catch a hang; this suite is invoked by hand, over a corpus CI
    // does not carry, with an operator watching, so a hang is obvious without
    // one.
    this.timeout(0);

    const sorted = [...allMessages].sort((a, b) => (a.height || 0) - (b.height || 0));

    it(`${sorted.length} messages — chain replay with ${NUM_WORKERS} workers`, async () => {
      // Phase 1: Build signer lists (sequential, no crypto)
      /** @type {Record<string, {owner: string}>} */
      const appState = {}; // appName → { owner }
      /** @type {Array<{msg: CorpusMessage, signers: string[]}>} */
      const workItems = [];

      for (const msg of sorted) {
        const specBlob = msg.appSpecifications || msg.zelAppSpecifications;
        if (!specBlob) continue;

        const type = (msg.type || '').replace('zelapp', 'fluxapp');
        const height = msg.height || 0;

        /** @type {string[]} */
        const signers = [];

        const priorState = appState[specBlob.name];
        if (type === 'fluxappupdate' && priorState) {
          signers.push(priorState.owner);
        }

        if (!signers.includes(specBlob.owner)) {
          signers.push(specBlob.owner);
        }

        signers.push(...APP_SUPPORT_SIGNERS.at(Chain.MAIN, height), ...APP_EXTEND_SIGNERS.at(Chain.MAIN, height));

        workItems.push({ msg, signers });

        appState[specBlob.name] = { owner: specBlob.owner };
      }

      // Phase 2: Verify signatures in parallel across workers
      const chunkSize = Math.ceil(workItems.length / NUM_WORKERS);
      /** @type {Array<typeof workItems>} */
      const chunks = [];
      for (let i = 0; i < workItems.length; i += chunkSize) {
        chunks.push(workItems.slice(i, i + chunkSize));
      }

      console.log(`        Phase 1: ${workItems.length} signer lists built`);
      console.log(`        Phase 2: ${chunks.length} workers × ~${chunkSize} items`);

      const results = await Promise.all(chunks.map((chunk) => runWorker(chunk)));

      let totalPassed = 0;
      let totalFailed = 0;
      /** @type {string[]} */
      const allFailures = [];

      for (const result of results) {
        totalPassed += result.passed;
        totalFailed += result.failed;
        allFailures.push(...result.failures);
      }

      // Separate expected failures (known unverifiable messages) from unexpected ones
      /** @type {string[]} */
      const expectedFailures = [];
      /** @type {string[]} */
      const unexpectedFailures = [];
      for (const failure of allFailures) {
        // Extract name and height from failure string format: "name vN h:HEIGHT owner:..."
        const match = failure.match(/^(\S+)\s+v\d+\s+h:(\d+)/);
        if (match) {
          const key = `${match[1]}:${match[2]}`;
          if (EXPECTED_UNVERIFIABLE.has(key)) {
            expectedFailures.push(failure);
            continue;
          }
        }
        unexpectedFailures.push(failure);
      }

      console.log(`        Passed: ${totalPassed}, Failed: ${totalFailed} (${expectedFailures.length} expected, ${unexpectedFailures.length} unexpected)`);
      if (expectedFailures.length > 0) {
        console.log(`        Expected failures: ${expectedFailures.join(', ')}`);
      }
      if (unexpectedFailures.length > 0) {
        console.log(`        UNEXPECTED failures: ${unexpectedFailures.join(', ')}`);
      }

      expect(unexpectedFailures.length, `${unexpectedFailures.length} unexpected sig failures: ${unexpectedFailures.join(', ')}`).to.equal(0);
      expect(expectedFailures.length, `Expected ${EXPECTED_UNVERIFIABLE.size} known failures but got ${expectedFailures.length}`).to.equal(EXPECTED_UNVERIFIABLE.size);
    });
  });

  // ── 6. fromLegacy conversion (non-encrypted specs only) ──────────────

  // On-chain v7 specs whose containerData the production mount parser rejects at
  // install time: self-references ("0:" on component 0), sync flags off the
  // primary segment, docker-style :ro/:rw suffixes, component refs in primary
  // position. The fleet refuses to run these apps (install-error records at
  // scale, zero live instances), and parseContainerData deliberately mirrors
  // production's rules and messages — so conversion rejects them identically,
  // and the owner must fix containerData to upgrade. Keyed by expected error.
  const SELF_REF_REJECTS = [
    'vrising', 'baserow', 'onlyoffice', 'restreamer', 'simplexftp', 'simplexftp2',
    'simplexsmp1721494382073', 'simplexftp3', 'SimpleXxFTP1721840933078', 'npm',
    'wikijs', 'qtorrent', 'invidious', 'simpleXxftp1', 'simpleXxftp2',
    'simpleXxftp3', 'simpleXxftp4', 'simpleXxftp5', 'simpleXxftp6', 'simpleXxftp7',
    'simpleXxftp8', 'simpleXxftp9', 'simpleXxftp10', 'simpleXxftp11',
    'simpleXxftp12', 'simpleXxftp13',
  ];
  /**
   * @param {string} name
   * @param {string} reason
   * @returns {[string, string]}
   */
  const rejection = (name, reason) => [name, reason];
  const REJECTED_CONTAINER_DATA = new Map([
    ...SELF_REF_REJECTS.map((name) => rejection(name, 'cannot reference component')),
    ['rainloop', 'Invalid primary mount syntax'],
    ['listmonk', 'Invalid primary mount syntax'],
    ['roundcubemail', 'Unknown mount syntax'],
    ['wikiless', 'Invalid component reference syntax'],
  ]);

  describe('Full validation: fromLegacy conversion', function () {
    this.timeout(30000);

    for (const [ver, specs] of Object.entries(specsByVersion)) {
      describe(ver, () => {
        for (const doc of specs) {
          it(`${doc.name}`, () => {
            const spec = deserializeSpec(doc, { chain: Chain.MAIN });

            // Skip encrypted specs — fromLegacy only operates on cleartext
            if (spec.isEncrypted) return;
            assert(isLegacyClassInstance(spec));

            // v7 with non-empty secrets should throw
            if (doc.version === 7 && doc.compose) {
              const hasSecrets = doc.compose.some((c) => c['secrets'] && c['secrets'] !== '');
              if (hasSecrets) {
                expect(() => fromLegacy(spec, { confirmationHeight: doc.height })).to.throw('secrets');
                return;
              }
            }

            // Zombie specs: containerData production rejects converts to the
            // same rejection (parseContainerData mirrors the install-side rules).
            const expectedReject = doc.version === 7 && REJECTED_CONTAINER_DATA.get(doc.name);
            if (expectedReject) {
              expect(() => fromLegacy(spec, { confirmationHeight: doc.height })).to.throw(expectedReject);
              return;
            }

            const { spec: v9Spec } = fromLegacy(spec, { confirmationHeight: doc.height });
            expect(v9Spec.version).to.equal(9);
            expect(v9Spec.name).to.equal(doc.name.toLowerCase());
            expect(v9Spec.owner).to.equal(doc.owner);
          });
        }
      });
    }
  });

  // ── 6b. The two doors ────────────────────────────────────────────────

  // Canonical signature form is an INGRESS rule: it stops a second identity
  // being minted for a message that has not been broadcast yet. Applied to a
  // replay it describes a node that cannot sync, because the chain carries
  // signatures written before the rule existed.
  //
  // The chain replay above proves the whole corpus verifies through the replay
  // door. This says the two doors are actually different — that some message on
  // chain is refused by the ingress rule — so a change making the replay door
  // strict fails here by name, rather than moving a
  // count nobody reads.
  describe('Full validation: the replay door reads what the ingress door refuses', function () {
    it('the corpus contains signatures the ingress rule refuses, and every one of them is readable', async () => {
      // Spelling alone, asked of the signature and not of an address: the gate
      // runs once per candidate SIGNER, so pairing a signature with the spec's
      // owner asks the wrong question. An ownership transfer carries the
      // outgoing owner's Bitcoin signature under an incoming `0x` owner, and
      // reading that as Ethereum would report refusals that do not exist.
      /** @type {Array<{msg: CorpusMessage, specBlob: CorpusSpecBlob}>} */
      const refused = [];
      for (const msg of allMessages) {
        const specBlob = msg.appSpecifications || msg.zelAppSpecifications;
        if (!specBlob || typeof msg.signature !== 'string') continue;
        if (!isCanonicalSignature(msg.signature, 'eth')
          && !isCanonicalSignature(msg.signature, 'btc')) {
          refused.push({ msg, specBlob });
        }
      }

      const names = [...new Set(refused.map((f) => f.specBlob.name))];
      console.log(`        ingress-refused: ${refused.length} of ${allMessages.length}, apps: ${names.join(', ') || 'none'}`);

      // If this ever reaches zero the doors have stopped differing, which means
      // either the corpus changed or the rule did. Both are worth knowing.
      expect(refused.length, 'no message on chain exercises the difference between the doors').to.be.greaterThan(0);

      // Their signers still have to be right: leniency is about how a signature
      // may be spelled, never whose it is.
      for (const { msg, specBlob } of refused) {
        const event = ConfirmedAppEventLegacy.deserialize(msg, { chain: Chain.MAIN });
        const where = `${specBlob.name} h:${msg.height}`;
        /* eslint-disable no-await-in-loop */
        const strict = await event.verifySignature(verifySignature, [specBlob.owner]);
        const replay = await event.verifySignature(
          (payload, address, signature) => verifySignature(
            payload, address, signature, { allowLegacyEncoding: true },
          ),
          [specBlob.owner],
        );
        /* eslint-enable no-await-in-loop */
        expect(replay.valid, `${where} is on chain but unreadable`).to.equal(true);
        expect(strict.valid, `${where} would be admitted at the ingress door`).to.equal(false);
      }
    });
  });

  // ── 7. Encrypted spec detection ──────────────────────────────────────

  describe('Full validation: encrypted spec detection', function () {
    it('detects encrypted v8 specs', () => {
      const v8Specs = specsByVersion['v8'] || [];
      let encrypted = 0;
      let cleartext = 0;

      for (const doc of v8Specs) {
        const spec = deserializeSpec(doc, { chain: Chain.MAIN });
        if (spec.isEncrypted) {
          encrypted++;
        } else {
          cleartext++;
        }
      }

      expect(encrypted + cleartext).to.equal(v8Specs.length);
      console.log(`        v8: ${encrypted} encrypted, ${cleartext} cleartext, ${v8Specs.length} total`);
    });
  });
}
