import { expect } from 'chai';
import { createRequire } from 'module';
import { RegisteredSpec, REGISTERED_FIELDS } from '../../src/domain/RegisteredSpec.js';
import { METADATA_KEYS, PAYLOAD_KEYS } from '../../src/domain/SealedSpecV9.js';
import { ConfirmedAppEventLegacy } from '../../src/event/ConfirmedAppEventLegacy.js';
import { SealedSpecV8 } from '../../src/domain/SealedSpecV8.js';
import { SealedSpecV9 } from '../../src/domain/SealedSpecV9.js';
import { InsecureTestCryptoProvider } from '@runonflux/flux-spec-crypto/testing';
import '../../src/index.js'; // Register all version classes
import { subscriptionSeconds, FluxAppSpecBase, isPastExpiry, Chain } from '@runonflux/flux-spec';

// A minimal v8 doc with a description-token network link, for the linkedAppNames
// sealed-vantage cases. Shape mirrors the DeploymentSpec v8 networkWith fixture.
function v8LinkedDoc(description) {
  return {
    version: 8, name: 'consumer', description, owner: 'abc',
    instances: 3, contacts: [], geolocation: [], expire: 88000,
    nodes: [], staticip: false, hash: 'h-consumer', height: 2452599,
    compose: [{
      name: 'web', description: 'x', repotag: 'nginx:latest',
      ports: ['31000'], domains: [''], environmentParameters: [],
      commands: [], containerPorts: ['80'], containerData: '/data',
      cpu: 0.5, ram: 300, hdd: 5, repoauth: '',
    }],
  };
}

const require = createRequire(import.meta.url);
const specs = require('../../../spec/test/fixtures/production-specs.json');
const sealedV9 = require('../fixtures/sealed-v9-specs.json');
const syntheticV9 = require('../../../spec/test/fixtures/synthetic-v9-specs.json');
const messages = require('../../../spec/test/fixtures/production-messages.json');

describe('RegisteredSpec', () => {
  describe('deserialize', () => {
    it('constructs from v8 production spec docs', () => {
      for (const doc of specs.v8) {
        const inst = RegisteredSpec.deserialize(doc, { chain: Chain.MAIN });
        expect(inst.name).to.equal(doc.name);
        expect(inst.version).to.equal(8);
        expect(inst.hash).to.equal(doc.hash);
        expect(inst.height).to.equal(doc.height);
        expect(inst.owner).to.equal(doc.owner);
      }
    });

    it('constructs from all versions', () => {
      for (const ver of ['v2', 'v3', 'v4', 'v5', 'v6', 'v7', 'v8']) {
        for (const doc of specs[ver]) {
          const inst = RegisteredSpec.deserialize(doc, { chain: Chain.MAIN });
          expect(inst.name).to.equal(doc.name);
        }
      }
    });
  });

  // A stored record holds the spec's fields and the record's own flat, so the
  // two sets must never share a name: a shared one would be taken off as the
  // record's and the spec would lose it.
  // The stored expiry and isExpired are two readings of one rule, so they must
  // agree at every clock, on both sides of the end.
  describe('expiresAt', () => {
    const HEIGHT = 2_000_000;
    const REGISTERED_AT = 1_750_000_000;
    const records = [
      ...Object.values(specs).flat().map((spec) => [`v${spec.version}${spec.enterprise ? ' sealed' : ''} ${spec.name}`, spec]),
      ...Object.entries(sealedV9).map(([name, spec]) => [`v9 sealed ${name}`, spec]),
      ...Object.entries(syntheticV9).map(([name, spec]) => [`v9 ${name}`, spec]),
    ];
    // A stored spec keeps the height it was registered at: how many blocks an
    // app may buy is a rule of that height. Read inside the test, so a record
    // that fails to read fails it rather than the whole run.
    const recordOf = (spec) => RegisteredSpec.deserialize({
      ...spec, hash: 'h', height: spec.height ?? HEIGHT, registeredAt: spec.version >= 9 ? REGISTERED_AT : null,
    }, { chain: Chain.MAIN });

    it('covers every kind of record', () => {
      const labels = records.map(([label]) => label);
      expect(labels.some((l) => l.startsWith('v8 sealed'))).to.equal(true);
      expect(labels.some((l) => l.startsWith('v9 sealed cancellation'))).to.equal(true);
      expect(labels.some((l) => l.startsWith('v9 minimal'))).to.equal(true);
      expect(labels.some((l) => l.startsWith('v2 '))).to.equal(true);
    });

    for (const [label, spec] of records) {
      it(`agrees with isExpired around the end: ${label}`, () => {
        const record = recordOf(spec);
        const end = record.expiresAt();
        const clocks = end.height !== undefined
          ? [end.height - 1, end.height, end.height + 1].map((h) => ({ currentHeight: h, tipBlockTime: REGISTERED_AT }))
          // A block time is never below 1, so the probes are too.
          : [end.time - 1, end.time, end.time + 1].filter((t) => t >= 1).map((t) => ({ currentHeight: HEIGHT, tipBlockTime: t }));
        expect(end.height !== undefined, 'v1-v8 end at a height, v9 at a time').to.equal(record.version < 9);
        for (const clock of clocks) {
          expect(isPastExpiry(end, clock), JSON.stringify(clock))
            .to.equal(record.isExpired(clock.tipBlockTime, clock.currentHeight));
        }
      });
    }
  });

  describe('record fields', () => {
    function specFieldNames() {
      const names = new Set([...METADATA_KEYS, ...PAYLOAD_KEYS, 'encrypted', 'resources', 'features', 'enterprise']);
      for (let version = 1; version <= 9; version += 1) {
        const VersionClass = FluxAppSpecBase.getVersionClass(version);
        expect(VersionClass, `version ${version} registered`).to.exist;
        (VersionClass.knownKeys ?? []).forEach((key) => names.add(key));
        for (const schema of [VersionClass.canonicalSchema, VersionClass.submissionSchema]) {
          Object.keys(schema?.properties ?? {}).forEach((key) => names.add(key));
        }
      }
      return names;
    }

    it('shares no name with a field of any spec version', () => {
      const names = specFieldNames();
      expect(names.has('compose'), 'the v8 fields are read').to.equal(true);
      expect(names.has('components'), 'the v9 fields are read').to.equal(true);
      for (const field of REGISTERED_FIELDS) expect(names.has(field), field).to.equal(false);
    });

    it('writes no field of its own outside the list', () => {
      const spec = RegisteredSpec.deserialize(v8LinkedDoc('x'), { chain: Chain.MAIN });
      const stored = new RegisteredSpec({
        spec: spec.spec, hash: 'h', height: 1, registeredAt: 2, contentHash: 'c', identity: 'i', uuid: 'u',
      }).serialize();
      const added = Object.keys(stored).filter((key) => !(key in spec.spec.serialize()));
      expect(added.sort()).to.deep.equal([...REGISTERED_FIELDS].sort());
    });
  });

  describe('fromEvent', () => {
    it('constructs from ConfirmedAppEventLegacy projection', () => {
      const msg = messages.v8[0];
      const event = ConfirmedAppEventLegacy.deserialize(msg, { chain: Chain.MAIN });
      const inst = RegisteredSpec.fromEvent(event.toRegisteredSpec());

      expect(inst.name).to.equal(msg.appSpecifications.name);
      expect(inst.hash).to.equal(msg.hash);
      expect(inst.height).to.equal(msg.height);
    });
  });

  describe('serialize', () => {
    it('roundtrips with original doc', () => {
      for (const doc of specs.v8) {
        const inst = RegisteredSpec.deserialize(doc, { chain: Chain.MAIN });
        const output = inst.serialize();
        expect(output).to.deep.equal(doc);
      }
    });
  });

  describe('contentHash', () => {
    it('is null when the doc has no contentHash (v1-8)', () => {
      const inst = RegisteredSpec.deserialize(specs.v8[0], { chain: Chain.MAIN });
      expect(inst.contentHash).to.equal(null);
    });

    it('reads and round-trips the v9 contentHash when present', () => {
      const doc = { ...specs.v8[0], contentHash: 'abc123def456' };
      const inst = RegisteredSpec.deserialize(doc, { chain: Chain.MAIN });
      expect(inst.contentHash).to.equal('abc123def456');
      expect(inst.serialize().contentHash).to.equal('abc123def456');
    });
  });

  describe('identity and uuid', () => {
    it('are null when the doc states neither', () => {
      // What every app registered before identity was stored carries, permanently.
      // Null is the value DeploymentSpec falls back on, so it has to survive.
      const inst = RegisteredSpec.deserialize(specs.v8[0], { chain: Chain.MAIN });
      expect(inst.identity).to.equal(null);
      expect(inst.uuid).to.equal(null);
    });

    it('are absent from the serialized doc when null', () => {
      // Writing them as null would change the stored shape for every legacy app.
      const output = RegisteredSpec.deserialize(specs.v8[0], { chain: Chain.MAIN }).serialize();
      expect(output).to.not.have.property('identity');
      expect(output).to.not.have.property('uuid');
    });

    it('read and round-trip when stated', () => {
      const doc = { ...specs.v8[0], identity: 'pg-a1b2c3d4', uuid: 'f00dcafe' };
      const inst = RegisteredSpec.deserialize(doc, { chain: Chain.MAIN });

      expect(inst.identity).to.equal('pg-a1b2c3d4');
      expect(inst.uuid).to.equal('f00dcafe');
      expect(inst.serialize().identity).to.equal('pg-a1b2c3d4');
      expect(inst.serialize().uuid).to.equal('f00dcafe');
    });

    it('round-trips a doc carrying them back to itself', () => {
      const doc = { ...specs.v8[0], identity: 'pg-a1b2c3d4', uuid: 'f00dcafe' };
      expect(RegisteredSpec.deserialize(doc, { chain: Chain.MAIN }).serialize()).to.deep.equal(doc);
    });
  });

  describe('isEncrypted', () => {
    it('returns false for non-encrypted v8 specs', () => {
      const doc = specs.v8[0]; // enterprise: ""
      const inst = RegisteredSpec.deserialize(doc, { chain: Chain.MAIN });
      expect(inst.isEncrypted).to.be.false;
    });
  });

  describe('linkedAppNames (sealed vantage)', () => {
    it('delegates to the spec for a readable (plaintext) app', () => {
      const inst = RegisteredSpec.deserialize(v8LinkedDoc('networkWith:[collector]'), { chain: Chain.MAIN });
      expect(inst.linkedAppNames()).to.deep.equal(['collector']);
    });

    it('is empty for a plaintext spec that declares no links', () => {
      const inst = RegisteredSpec.deserialize(v8LinkedDoc('no links here'), { chain: Chain.MAIN });
      expect(inst.linkedAppNames()).to.deep.equal([]);
    });

    it('is empty for an encrypted spec even when cleartext metadata carries a link token', () => {
      // v8 keeps description in cleartext metadata, so the token is technically
      // readable — but the SEALED vantage still reports none: the real links are
      // only exposed by decrypting into the deployment view.
      const enc = new SealedSpecV8({ chain: Chain.MAIN, metadata: {
          version: 8, name: 'enc-consumer', description: 'networkWith:[collector]',
          owner: '1abc123def456ghi789jkl012mno345p', instances: 3,
          geolocation: [], staticip: false, expire: 88000, nodes: [],
        },
        encrypted: { algorithm: 'AES-256-GCM', ciphertext: Buffer.from('{}').toString('base64') },
      });
      const inst = new RegisteredSpec({ spec: enc, hash: 'h-enc', height: 2452599 });
      expect(inst.isEncrypted).to.be.true;
      expect(inst.linkedAppNames()).to.deep.equal([]);
    });
  });

  describe('resourceTotals (both vantages)', () => {
    it('sums the components of a readable spec', () => {
      const inst = RegisteredSpec.deserialize(specs.v8[0], { chain: Chain.MAIN });
      const totals = inst.resourceTotals();
      expect(totals.hostDiskGb).to.equal(inst.spec.reservableHostDiskGb());
      expect(totals.componentCount).to.equal(inst.spec.componentCount);
    });

    // Unlike linkedAppNames() this needs no decrypt bridge — answering from the
    // sealed vantage is exactly what the cleartext summary exists for. v8
    // carries none, so it answers "cannot tell" rather than a misleading zero.
    it('is null for a sealed v8 spec, whose format carries no summary', () => {
      const enc = new SealedSpecV8({ chain: Chain.MAIN, metadata: {
          version: 8, name: 'enc-sized', description: 'sealed',
          owner: '1abc123def456ghi789jkl012mno345p', instances: 3,
          geolocation: [], staticip: false, expire: 88000, nodes: [],
        },
        encrypted: { algorithm: 'AES-256-GCM', ciphertext: Buffer.from('{}').toString('base64') },
      });
      const inst = new RegisteredSpec({ spec: enc, hash: 'h-enc', height: 2452599 });
      expect(inst.resourceTotals()).to.equal(null);
      expect(inst.featureSummary()).to.equal(null);
    });
  });

  describe('featureSummary (both vantages)', () => {
    it('answers the same for a sealed v9 spec as for its contents', async () => {
      const sealedInst = new RegisteredSpec({
        spec: SealedSpecV9.deserialize(sealedV9.maximal), hash: 'h-sealed', height: 1,
      });
      const opened = await sealedInst.spec.decrypt(new InsecureTestCryptoProvider());
      expect(sealedInst.featureSummary()).to.deep.equal(opened.featureSummary());
      expect(sealedInst.featureSummary().flags).to.not.be.empty;
    });
  });

  describe('requiresArcane', () => {
    const synthetic = require('../../../spec/test/fixtures/synthetic-v9-specs.json');
    const v9Doc = (fixture, mutate) => {
      const doc = JSON.parse(JSON.stringify(synthetic[fixture]));
      if (mutate) mutate(doc);
      return { ...doc, hash: 'h-v9', height: 2452599, registeredAt: 1700000000 };
    };

    it('is false for a plaintext spec using no Arcane-bound feature', () => {
      expect(RegisteredSpec.deserialize(v9Doc('minimal'), { chain: Chain.MAIN }).requiresArcane()).to.be.false;
    });

    it('is false for pre-v9 plaintext specs (no Arcane-bound features exist there)', () => {
      expect(RegisteredSpec.deserialize(v8LinkedDoc('no links'), { chain: Chain.MAIN }).requiresArcane()).to.be.false;
    });

    it('is true for any encrypted spec (sealed vantage — only Arcane can unseal)', () => {
      const enc = new SealedSpecV8({ chain: Chain.MAIN, metadata: {
          version: 8, name: 'enc-app', description: 'x',
          owner: '1abc123def456ghi789jkl012mno345p', instances: 3,
          geolocation: [], staticip: false, expire: 88000, nodes: [],
        },
        encrypted: { algorithm: 'AES-256-GCM', ciphertext: Buffer.from('{}').toString('base64') },
      });
      const inst = new RegisteredSpec({ spec: enc, hash: 'h-enc', height: 2452599 });
      expect(inst.requiresArcane()).to.be.true;
    });

    it('is true for a cleartext otlp-telemetry spec', () => {
      expect(RegisteredSpec.deserialize(v9Doc('telemetryOtlpAgent'), { chain: Chain.MAIN }).requiresArcane()).to.be.true;
    });

    it('is true for a cleartext spec declaring graceful shutdown', () => {
      const doc = v9Doc('minimal', (d) => {
        Object.values(d.components)[0].shutdown = { gracefulTimeout: 30 };
      });
      expect(RegisteredSpec.deserialize(doc, { chain: Chain.MAIN }).requiresArcane()).to.be.true;
    });

    it('is true for a cleartext spec declaring a preStop hook', () => {
      const doc = v9Doc('minimal', (d) => {
        Object.values(d.components)[0].preStop = { type: 'exec', cmd: ['/bin/sh', '-c', 'flush'], timeout: 20 };
      });
      expect(RegisteredSpec.deserialize(doc, { chain: Chain.MAIN }).requiresArcane()).to.be.true;
    });
  });

  describe('expiresAtHeight — PON fork logic', () => {
    it('no adjustment for apps registered after fork', () => {
      // height 2452599 > 2020000 (post-fork), expire 88000
      const doc = specs.v8[0];
      const inst = RegisteredSpec.deserialize(doc, { chain: Chain.MAIN });
      expect(inst.expiresAtHeight).to.equal(doc.height + doc.expire);
    });

    it('adjusts blocks after fork for apps crossing the boundary', () => {
      // Simulate: registered at 2019000, expire 2000
      // Original expiration: 2021000 (crosses fork at 2020000)
      // Blocks before fork: 1000, blocks after fork: 1000
      // Adjusted after fork: 1000 * 4 = 4000
      // Final: 2020000 + 4000 = 2024000
      // Three instances: the v8 floor below the single-instance height.
      const doc = { ...specs.v8[0], height: 2019000, expire: 2000, instances: 3 };
      const inst = RegisteredSpec.deserialize(doc, { chain: Chain.MAIN });
      expect(inst.expiresAtHeight).to.equal(2020000 + (1000 * 4));
    });

    it('no adjustment if expiration is entirely before fork', () => {
      // Registered at 2000000, expire 10000 → expires at 2010000 (before fork)
      const doc = { ...specs.v8[0], height: 2000000, expire: 10000, instances: 3 };
      const inst = RegisteredSpec.deserialize(doc, { chain: Chain.MAIN });
      expect(inst.expiresAtHeight).to.equal(2000000 + 10000);
    });

    it('uses default expire for apps without expire field', () => {
      // v4 has no expire — defaults to 22000 blocks (pre-fork)
      const doc = specs.v4[0]; // no expire field, height is post-fork
      const inst = RegisteredSpec.deserialize(doc, { chain: Chain.MAIN });
      // Post-fork default: 22000 * 4 = 88000
      expect(inst.expiresAtHeight).to.equal(doc.height + 88000);
    });
  });

  describe('termSeconds and remainingSeconds', () => {
    it('answer a legacy app from its own height and expire', () => {
      // Not the default lifetime, which a spec ignoring its expire would also give.
      const doc = { ...specs.v8[0], expire: 5000 };
      const inst = RegisteredSpec.deserialize(doc, { chain: Chain.MAIN });
      const term = subscriptionSeconds({ height: doc.height, expire: doc.expire, chain: Chain.MAIN });
      expect(inst.termSeconds()).to.equal(term);
      expect(inst.remainingSeconds(0, doc.height)).to.equal(term);
      expect(inst.remainingSeconds(0, inst.expiresAtHeight)).to.equal(0);
    });

    it('delegate to the spec rather than branching on its version', () => {
      const doc = specs.v8[0];
      const calls = [];
      const spec = {
        termSeconds(state) { calls.push(['term', state]); return 7; },
        remainingSeconds(state, clock) { calls.push(['remaining', state, clock]); return 3; },
      };
      const inst = new RegisteredSpec({ spec, hash: doc.hash, height: 99, registeredAt: 1234 });
      expect(inst.termSeconds()).to.equal(7);
      expect(inst.remainingSeconds(5000, 100)).to.equal(3);
      expect(calls).to.deep.equal([
        ['term', { registeredAt: 1234, height: 99 }],
        ['remaining', { registeredAt: 1234, height: 99 }, { tipBlockTime: 5000, currentHeight: 100 }],
      ]);
    });
  });

  describe('isExpired', () => {
    it('returns true when currentHeight >= expiresAtHeight', () => {
      const doc = specs.v8[0];
      const inst = RegisteredSpec.deserialize(doc, { chain: Chain.MAIN });
      const expiresAt = inst.expiresAtHeight;
      expect(inst.isExpired(0, expiresAt)).to.be.true;
      expect(inst.isExpired(0, expiresAt + 1)).to.be.true;
    });

    it('reads the expire the spec states, not the default lifetime', () => {
      const doc = { ...specs.v8[0], expire: 5000 };
      const inst = RegisteredSpec.deserialize(doc, { chain: Chain.MAIN });
      expect(inst.isExpired(0, doc.height + 4999)).to.be.false;
      expect(inst.isExpired(0, doc.height + 5000)).to.be.true;
    });

    it('returns false when currentHeight < expiresAtHeight', () => {
      const doc = specs.v8[0];
      const inst = RegisteredSpec.deserialize(doc, { chain: Chain.MAIN });
      expect(inst.isExpired(0, doc.height + 1)).to.be.false;
    });

    it('delegates to the spec rather than branching on its version', () => {
      // The caller asks a question, the version class answers.
      // A stub that is no known version still gets asked — proof there is no
      // `version >= 9` fork here deciding on the spec's behalf.
      const doc = specs.v8[0];
      const inst = RegisteredSpec.deserialize(doc, { chain: Chain.MAIN });
      const calls = [];
      const stub = {
        version: 'not-a-version',
        isExpired(state, clock) { calls.push({ state, clock }); return true; },
        serialize: () => ({}),
      };
      const spoofed = new RegisteredSpec({
        spec: stub, hash: 'h', height: 42, registeredAt: 7,
      });
      expect(spoofed.isExpired(1234, 99)).to.be.true;
      expect(calls).to.have.length(1);
      expect(calls[0].state).to.deep.equal({ registeredAt: 7, height: 42 });
      expect(calls[0].clock).to.deep.equal({ tipBlockTime: 1234, currentHeight: 99 });
      expect(inst.isExpired(0, doc.height + 1)).to.be.false; // real spec still works
    });
  });

  describe('immutability', () => {
    it('is frozen', () => {
      const inst = RegisteredSpec.deserialize(specs.v8[0], { chain: Chain.MAIN });
      expect(() => { inst.extra = 'nope'; }).to.throw();
    });
  });

});
