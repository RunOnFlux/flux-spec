import assert from 'node:assert';
import { expect } from 'chai';
import { createRequire } from 'module';
import { CODES, ValidationError, Chain } from '@runonflux/flux-spec';
import { FluxAppSpecV8 } from '../../src/spec/FluxAppSpecV8.js';
import { SealedSpecV8 } from '../../src/domain/SealedSpecV8.js';
import { SealedSpecBase } from '../../src/domain/SealedSpecBase.js';
import { deserializeSpec } from '../../src/domain/deserializeSpec.js';
import { entryOf, firstOf, present } from './helpers/spec-test-helpers.js';

const require = createRequire(import.meta.url);
const fixtures = require('../../../spec/test/fixtures/production-specs.json');

// Partition production fixtures by encryption status — real chain data
// includes both cleartext v8 (enterprise `false` or `""`) and
// encrypted v8 (enterprise base64 string). FluxAppSpecV8 handles cleartext;
// encrypted docs go to SealedSpecV8.
const v8AllSpecs = fixtures.v8;
const v8CleartextSpecs = v8AllSpecs.filter(
  (d) => typeof d.enterprise !== 'string' || d.enterprise === '',
);
const v8EncryptedSpecs = v8AllSpecs.filter(
  (d) => typeof d.enterprise === 'string' && d.enterprise !== '',
);

describe('FluxAppSpecV8', () => {
  describe('deserialize', () => {
    it('constructs from all cleartext v8 production fixtures', () => {
      for (const doc of v8CleartextSpecs) {
        const spec = FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
        expect(spec.version).to.equal(8);
        expect(spec.name).to.equal(doc.name);
        expect(spec.owner).to.equal(doc.owner);
      }
    });

    it('has correct version', () => {
      const spec = FluxAppSpecV8.deserialize(firstOf(v8CleartextSpecs), { chain: Chain.MAIN });
      expect(FluxAppSpecV8.specVersion).to.equal(8);
      expect(spec.version).to.equal(8);
    });

    it('rejects encrypted v8 wire forms — those belong in SealedSpecV8', () => {
      for (const doc of v8EncryptedSpecs) {
        expect(() => FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN })).to.throw(/SealedSpecV8/);
      }
    });

    // The rejection is a routing failure, not a malformed field, and the code
    // is what tells a caller that apart. `value` is a type tag on purpose: the
    // offending input here IS the ciphertext, and this error gets logged.
    it('codes the misroute, and does not echo the ciphertext', () => {
      let error;
      try { FluxAppSpecV8.deserialize(firstOf(v8EncryptedSpecs), { chain: Chain.MAIN }); } catch (e) { error = e; }
      expect(error, error instanceof Error ? error.message : undefined).to.be.an.instanceOf(ValidationError);
      assert(ValidationError.isValidationError(error));
      expect(error.errors).to.have.lengthOf(1);
      expect(firstOf(error.errors).path).to.deep.equal(['enterprise']);
      expect(firstOf(error.errors).code).to.equal(CODES.ENCRYPTED_PAYLOAD_MISROUTED);
      expect(firstOf(error.errors).value).to.equal('string');
      expect(error.message).to.not.include(firstOf(v8EncryptedSpecs).enterprise);
    });
  });

  describe('base interface getters', () => {
    /** @type {FluxAppSpecV8} */
    let spec;
    /** @type {typeof v8CleartextSpecs[number]} */
    let doc;

    beforeEach(() => {
      doc = firstOf(v8CleartextSpecs);
      spec = FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
    });

    it('exposes spec-level fields', () => {
      expect(spec.instances).to.equal(doc.instances);
      expect(spec.contacts).to.deep.equal(doc.contacts);
      expect(spec.geolocation).to.deep.equal(doc.geolocation);
      expect(spec.expire).to.equal(doc.expire);
      expect(spec.nodes).to.deep.equal(doc.nodes);
      expect(spec.staticip).to.equal(doc.staticip);
    });

    it('exposes components as object keyed by name', () => {
      const components = spec.components;
      const compNames = Object.keys(components);
      expect(compNames).to.have.lengthOf(doc.compose.length);
      for (const blob of doc.compose) {
        expect(components).to.have.property(blob.name);
      }
    });

    it('reservableHostDiskGb sums each component across the spec', () => {
      const expected = Object.values(spec.components)
        .reduce((sum, c) => sum + c.reservableHostDiskGb(), 0);
      expect(spec.reservableHostDiskGb()).to.equal(expected);
    });

    it('maps repotag → image', () => {
      const comp = firstOf(Object.values(spec.components));
      expect(comp.image).to.equal(firstOf(doc.compose).repotag);
    });

    it('maps ram → memory', () => {
      const comp = firstOf(Object.values(spec.components));
      expect(comp.memory).to.equal(firstOf(doc.compose).ram);
    });

    it('maps repoauth → imageAuth', () => {
      const comp = firstOf(Object.values(spec.components));
      expect(comp.imageAuth).to.equal(firstOf(doc.compose).repoauth);
    });

    it('maps environmentParameters → env object', () => {
      const comp = firstOf(Object.values(spec.components));
      const env = comp.env;
      expect(env).to.be.an('object');
      for (const entry of firstOf(doc.compose).environmentParameters) {
        const [key = '', ...rest] = entry.split('=');
        expect(env[key]).to.equal(rest.join('='));
      }
    });

    it('maps ports/containerPorts → named port objects with tcp+udp', () => {
      const comp = firstOf(Object.values(spec.components));
      const ports = comp.ports;
      const blob = firstOf(doc.compose);
      for (let i = 0; i < blob.ports.length; i++) {
        const cp = blob.containerPorts[i];
        const hp = blob.ports[i];
        expect(entryOf(ports, `tcp_${hp}`).toCanonical()).to.deep.equal({ containerPort: cp, hostPort: hp, protocol: 'tcp' });
        expect(entryOf(ports, `udp_${hp}`).toCanonical()).to.deep.equal({ containerPort: cp, hostPort: hp, protocol: 'udp' });
      }
    });

    it('maps hdd → persistentStorage.sizeGb', () => {
      const comp = firstOf(Object.values(spec.components));
      expect(comp.persistentStorage.sizeGb).to.equal(firstOf(doc.compose).hdd);
      expect(comp.rootFsGb).to.equal(10);
    });
  });

  describe('toCanonical / serialize (via deserializeSpec dispatch)', () => {
    // Roundtrip covers both cleartext and encrypted v8 uniformly —
    // deserializeSpec dispatches on wire shape, each class re-emits the
    // legacy v8 byte order. Consensus-critical: chain signatures validate
    // against these exact bytes.

    it('roundtrips: deserialize → serialize matches original (minus hash/height)', () => {
      for (const doc of v8AllSpecs) {
        const spec = deserializeSpec(doc, { chain: Chain.MAIN });
        const output = spec.serialize();

        const expected = { ...doc };
        Reflect.deleteProperty(expected, 'hash');
        Reflect.deleteProperty(expected, 'height');

        expect(output).to.deep.equal(expected);
      }
    });

    it('JSON.stringify insertion order matches original', () => {
      for (const doc of v8AllSpecs) {
        const spec = deserializeSpec(doc, { chain: Chain.MAIN });
        const output = spec.toCanonical();

        const expected = { ...doc };
        Reflect.deleteProperty(expected, 'hash');
        Reflect.deleteProperty(expected, 'height');

        expect(JSON.stringify(output)).to.equal(JSON.stringify(expected));
      }
    });
  });

  describe('getComponent', () => {
    it('returns component by name', () => {
      const spec = FluxAppSpecV8.deserialize(firstOf(v8CleartextSpecs), { chain: Chain.MAIN });
      const compName = firstOf(firstOf(v8CleartextSpecs).compose).name;
      const comp = spec.getComponent(compName);
      expect(comp).to.not.be.undefined;
      assert(comp);
      expect(comp.name).to.equal(compName);
    });

    it('returns undefined for unknown name', () => {
      const spec = FluxAppSpecV8.deserialize(firstOf(v8CleartextSpecs), { chain: Chain.MAIN });
      expect(spec.getComponent('nonexistent')).to.be.undefined;
    });
  });

  describe('linkedAppNames (networkWith description token)', () => {
    /**
     * @param {string} description
     * @param {string} [name]
     */
    function v8WithDescription(description, name = 'consumer') {
      return FluxAppSpecV8.deserialize({
        version: 8, name, description, owner: '1abc',
        instances: 3, contacts: [], geolocation: [], expire: 88000,
        nodes: [], staticip: false,
        compose: [{
          name: 'web', description: 'x', repotag: 'nginx:latest',
          ports: ['31000'], domains: [''], environmentParameters: [],
          commands: [], containerPorts: ['80'], containerData: '/data',
          cpu: 0.5, ram: 300, hdd: 5, repoauth: '',
        }],
      }, { chain: Chain.MAIN });
    }

    it('reports no links when the description carries no token', () => {
      expect(v8WithDescription('A plain app description').linkedAppNames()).to.deep.equal([]);
      expect(v8WithDescription('').linkedAppNames()).to.deep.equal([]);
    });

    it('parses the bracketed comma-separated list, casing preserved', () => {
      const spec = v8WithDescription('My app. networkWith:[StatsCollector,other-app] end');
      expect(spec.linkedAppNames()).to.deep.equal(['StatsCollector', 'other-app']);
    });

    it('matches the key case-insensitively and accepts = as separator', () => {
      expect(v8WithDescription('NETWORKWITH = [collector]').linkedAppNames())
        .to.deep.equal(['collector']);
    });

    it('strips optional quotes and whitespace around names', () => {
      expect(v8WithDescription('networkWith:[ "collector" , \'other\' ]').linkedAppNames())
        .to.deep.equal(['collector', 'other']);
    });

    it('drops syntactically invalid names, keeps the valid ones', () => {
      expect(v8WithDescription('networkWith:[collector,bad_name,-lead,ok2]').linkedAppNames())
        .to.deep.equal(['collector', 'ok2']);
    });

    it('de-duplicates case-insensitively keeping the first casing', () => {
      expect(v8WithDescription('networkWith:[Collector,collector,COLLECTOR]').linkedAppNames())
        .to.deep.equal(['Collector']);
    });

    it('excludes a self-reference regardless of casing', () => {
      expect(v8WithDescription('networkWith:[Consumer,collector]', 'consumer').linkedAppNames())
        .to.deep.equal(['collector']);
    });

    it('reports no links for an empty or bracket-less token', () => {
      expect(v8WithDescription('networkWith:[]').linkedAppNames()).to.deep.equal([]);
      expect(v8WithDescription('networkWith: collector').linkedAppNames()).to.deep.equal([]);
    });
  });

  describe('activation (dependencyOnly description token)', () => {
    /** @param {string} description */
    function v8WithDescription(description) {
      return FluxAppSpecV8.deserialize({
        version: 8, name: 'collector', description, owner: '1abc',
        instances: 3, contacts: [], geolocation: [], expire: 88000,
        nodes: [], staticip: false,
        compose: [{
          name: 'web', description: 'x', repotag: 'nginx:latest',
          ports: ['31000'], domains: [''], environmentParameters: [],
          commands: [], containerPorts: ['80'], containerData: '/data',
          cpu: 0.5, ram: 300, hdd: 5, repoauth: '',
        }],
      }, { chain: Chain.MAIN });
    }

    it('maps dependencyOnly:true onto the reapable-follower quadrant', () => {
      expect(v8WithDescription('A stats collector. dependencyOnly:true').activation)
        .to.deep.equal({ standalone: false, stopWhenUnneeded: true });
    });

    it('matches the key case-insensitively and accepts = as separator', () => {
      expect(v8WithDescription('DEPENDENCYONLY = TRUE').activation)
        .to.deep.equal({ standalone: false, stopWhenUnneeded: true });
    });

    it('is null (standalone) without the token', () => {
      expect(v8WithDescription('A plain app description').activation).to.equal(null);
      expect(v8WithDescription('').activation).to.equal(null);
    });

    it('is null for dependencyOnly:false', () => {
      expect(v8WithDescription('dependencyOnly:false').activation).to.equal(null);
    });

    it('is not tripped by the word appearing in prose without a literal true', () => {
      expect(v8WithDescription('this app is dependencyOnly in spirit, truly').activation)
        .to.equal(null);
    });
  });

  describe('encrypted v8 dispatch', () => {
    const encryptedDoc = {
      version: 8,
      name: 'encrypted-app',
      description: 'An encrypted app',
      owner: '1abc123',
      compose: [],
      instances: 3,
      contacts: [],
      geolocation: [],
      expire: 88000,
      nodes: [],
      staticip: false,
      enterprise: 'R4aQn0JKdK+MdteQnSGkfFz/hGJOvmgYXmzgj5bEa7xNs89Rty',
      hash: 'abc123',
      height: 2450000,
    };

    it('deserializeSpec routes encrypted v8 wire forms to SealedSpecV8', () => {
      const result = deserializeSpec(encryptedDoc, { chain: Chain.MAIN });
      expect(result).to.be.an.instanceOf(SealedSpecV8);
      expect(result).to.be.an.instanceOf(SealedSpecBase);
      expect(result).to.not.be.an.instanceOf(FluxAppSpecV8);
    });

    it('deserializeSpec routes cleartext v8 wire forms to FluxAppSpecV8', () => {
      const result = deserializeSpec(firstOf(v8CleartextSpecs), { chain: Chain.MAIN });
      expect(result).to.be.an.instanceOf(FluxAppSpecV8);
      expect(result).to.not.be.an.instanceOf(SealedSpecBase);
    });

    it('SealedSpecV8 exposes cleartext metadata', () => {
      const enc = deserializeSpec(encryptedDoc, { chain: Chain.MAIN });
      expect(enc.name).to.equal('encrypted-app');
      expect(enc.owner).to.equal('1abc123');
      expect(enc.version).to.equal(8);
      assert(enc instanceof SealedSpecV8);
      expect(enc.encrypted.algorithm).to.equal('AES-256-GCM');
      expect(enc.encrypted.ciphertext).to.equal(encryptedDoc.enterprise);
    });
  });

  describe('vestigial v8 component fields', () => {
    // Real v8 enterprise apps carry vestigial v7-era fields (secrets:"",
    // tiered, envFluxStorage) inside their decrypted compose. The decrypt path
    // calls FluxAppSpecV8.deserialize on that cleartext, so deserialize must
    // tolerate-and-drop them; new submissions must still be rejected.
    /** @param {{compose: Array<Record<string, unknown>>}} doc */
    function withVestigial(doc) {
      doc.compose = doc.compose.map((c, i) => (i === 0
        ? { ...c, secrets: '', tiered: false, envFluxStorage: 'something' }
        : c));
      return doc;
    }

    it('deserialize tolerates vestigial fields and drops them from the spec', () => {
      const doc = withVestigial(structuredClone(firstOf(v8CleartextSpecs)));
      const spec = FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
      const out = spec.serialize();
      expect(firstOf(out.compose)).to.not.have.property('secrets');
      expect(firstOf(out.compose)).to.not.have.property('tiered');
      expect(firstOf(out.compose)).to.not.have.property('envFluxStorage');
    });

    it('refuses a duplicate component name at both doors, and counts what it admits', () => {
      // The door a consumer calls, rather than the validator underneath it.
      // A spec naming `web` twice resolves to one component, so `serialize()`
      // emits the survivor twice and the capacity rule sums one component's
      // resources where the owner declared two. The control is the same pair
      // under distinct names, refused for capacity — the answer a duplicate
      // conceals.
      const base = structuredClone(present(v8CleartextSpecs.find((d) => d.compose.length >= 1)));
      Reflect.deleteProperty(base, 'hash'); Reflect.deleteProperty(base, 'height'); Reflect.deleteProperty(base, '_id'); Reflect.deleteProperty(base, 'registeredAt');

      const twice = structuredClone(base);
      const first = structuredClone(firstOf(twice.compose));
      const second = structuredClone(firstOf(twice.compose));
      first.cpu = 8;
      second.cpu = 8;
      // Distinct host ports, so the control below is refused by the capacity
      // rule rather than by the sibling one-host-port-one-component rule.
      if (Array.isArray(second.ports)) second.ports = second.ports.map((x) => x + 100);
      twice.compose = [first, second];

      /** @type {Array<'fromSubmission'|'deserialize'>} */
      const doors = ['fromSubmission', 'deserialize'];
      for (const door of doors) {
        const doc = structuredClone(twice);
        if (door === 'deserialize') { doc.hash = 'h'; doc.height = 1; }
        let caught;
        try { FluxAppSpecV8[door](doc, { chain: Chain.MAIN }); } catch (err) { caught = err; }
        expect(caught, `${door} admitted a duplicate component name`)
          .to.be.instanceOf(ValidationError);
        assert(ValidationError.isValidationError(caught));
        expect(firstOf(caught.errors).code).to.equal(CODES.DUPLICATE_VALUE);
        expect(firstOf(caught.errors).path).to.deep.equal(['compose', 1, 'name']);
      }

      // Control: distinct names, same resources. Refused by the capacity rule
      // rather than this one, so the duplicate conceals a real
      // over-subscription and not merely a naming slip.
      const renamed = structuredClone(twice);
      present(renamed.compose[1]).name = `${present(renamed.compose[1]).name}2`;
      let control;
      try { FluxAppSpecV8.fromSubmission(renamed, { chain: Chain.MAIN }); } catch (err) { control = err; }
      expect(control, 'the control must fail too, for a different reason').to.be.an('error');
      expect(control instanceof ValidationError && firstOf(control.errors).code).to.not.equal(CODES.DUPLICATE_VALUE);
    });

    it('fromSubmission rejects vestigial fields on new submissions', () => {
      const doc = structuredClone(firstOf(v8CleartextSpecs));
      // fromSubmission rejects unknown top-level keys; strip DB-only fields.
      Reflect.deleteProperty(doc, 'hash'); Reflect.deleteProperty(doc, 'height'); Reflect.deleteProperty(doc, '_id'); Reflect.deleteProperty(doc, 'registeredAt');
      withVestigial(doc);
      expect(() => FluxAppSpecV8.fromSubmission(doc, { chain: Chain.MAIN }))
        .to.throw(/Deprecated fields.*secrets|secrets.*tiered|envFluxStorage/);
    });
  });

  describe('a name in the form of an app identity', () => {
    it('is refused on submission, tolerated on deserialize so chain history replays, and a name of the same length that is not one is taken', () => {
      const doc = structuredClone(firstOf(v8CleartextSpecs));
      Reflect.deleteProperty(doc, 'hash'); Reflect.deleteProperty(doc, 'height'); Reflect.deleteProperty(doc, '_id'); Reflect.deleteProperty(doc, 'registeredAt');
      doc.name = `b${'a'.repeat(51)}q`;
      let caught;
      try { FluxAppSpecV8.fromSubmission(doc, { chain: Chain.MAIN }); } catch (err) { caught = err; }
      expect(caught).to.be.instanceOf(ValidationError);
      assert(ValidationError.isValidationError(caught));
      expect(caught.errors.some((e) => e.code === CODES.RESERVED_NAME && e.path.join('.') === 'name'), JSON.stringify(caught.errors)).to.equal(true);
      expect(FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN }).validateSemantics().some((e) => e.code === CODES.RESERVED_NAME)).to.equal(true);
      const control = structuredClone(doc);
      control.name = `b${'a'.repeat(51)}b`;
      expect(() => FluxAppSpecV8.fromSubmission(control, { chain: Chain.MAIN })).to.not.throw();
    });
  });
});
