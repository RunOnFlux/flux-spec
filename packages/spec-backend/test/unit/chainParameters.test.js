import { expect } from 'chai';
import { createRequire } from 'node:module';
import { Chain, ValidationError } from '@runonflux/flux-spec';
import {
  deserializeSpec, RegisteredSpec, HostedInstance, ConfirmedAppEventLegacy, AppRegistry, HostedInstances,
  SealedSpecV8, FluxAppSpecV1, FluxAppSpecV2, FluxAppSpecV3, FluxAppSpecV4,
  FluxAppSpecV5, FluxAppSpecV6, FluxAppSpecV7, FluxAppSpecV8,
} from '../../src/index.js';
import { InMemoryStorageProvider } from '../../src/testing/index.js';

const require = createRequire(import.meta.url);
const specs = require('../../../spec/test/fixtures/production-specs.json');
const messages = require('../../../spec/test/fixtures/production-messages.json');
const sealedV9 = require('../fixtures/sealed-v9-specs.json');

const clone = (value) => structuredClone(value);
const cleartext = (version) => (specs[`v${version}`] ?? []).find((s) => !s.enterprise);
const singleInstanceV8 = specs.v8.find((s) => !s.enterprise && s.instances === 1);
const legacyPortV8 = specs.v8.find((s) => !s.enterprise
  && s.compose.some((c) => (c.ports ?? []).some((p) => Number(p) < 31000)));
const sealedV8 = specs.v8.find((s) => typeof s.enterprise === 'string');
const legacyMessage = messages.v8.find((m) => m.appSpecifications && !m.appSpecifications.enterprise);

describe('a legacy spec is read on a chain, and only on one', () => {
  const CLASSES = [FluxAppSpecV1, FluxAppSpecV2, FluxAppSpecV3, FluxAppSpecV4,
    FluxAppSpecV5, FluxAppSpecV6, FluxAppSpecV7, FluxAppSpecV8];

  for (const SpecClass of CLASSES.filter((Cls) => cleartext(Cls.specVersion))) {
    const doc = cleartext(SpecClass.specVersion);
    for (const door of ['deserialize', 'fromSubmission']) {
      it(`${SpecClass.name}.${door} refuses without a chain, and accepts with one`, () => {
        expect(() => SpecClass[door](clone(doc))).to.throw(new RegExp(`${SpecClass.name}.${door}: a chain is required`));
        if (door === 'deserialize') {
          expect(SpecClass[door](clone(doc), { chain: Chain.MAIN }).chain).to.equal(Chain.MAIN);
        }
      });
    }
  }

  it('every door that builds a legacy spec from a document refuses without a chain', () => {
    const record = { ...clone(legacyMessage.appSpecifications), hash: legacyMessage.hash, height: legacyMessage.height };
    const doors = [
      ['deserializeSpec', () => deserializeSpec(clone(cleartext(8)))],
      ['deserializeSpec, sealed', () => deserializeSpec(clone(sealedV8))],
      ['SealedSpecV8.deserialize', () => SealedSpecV8.deserialize(clone(sealedV8))],
      ['SealedSpecV8.fromSubmission', () => SealedSpecV8.fromSubmission(clone(sealedV8))],
      ['RegisteredSpec.deserialize', () => RegisteredSpec.deserialize(clone(record))],
      ['HostedInstance.deserialize', () => HostedInstance.deserialize(clone(record))],
      ['ConfirmedAppEventLegacy.deserialize', () => ConfirmedAppEventLegacy.deserialize(clone(legacyMessage))],
      ['AppRegistry', () => new AppRegistry(new InMemoryStorageProvider())],
      ['HostedInstances', () => new HostedInstances(new InMemoryStorageProvider())],
    ];
    for (const [name, door] of doors) {
      expect(door, name).to.throw(TypeError, /a chain is required/);
    }
  });

  it('a missing chain is refused before the document is read, whatever the document', () => {
    const malformed = { ...clone(sealedV8), name: undefined };
    for (const [name, door] of [
      ['FluxAppSpecV8.deserialize', () => FluxAppSpecV8.deserialize({ ...clone(cleartext(8)), name: undefined })],
      ['FluxAppSpecV8.fromSubmission', () => FluxAppSpecV8.fromSubmission({ ...clone(cleartext(8)), name: undefined })],
      ['SealedSpecV8.deserialize', () => SealedSpecV8.deserialize(clone(malformed))],
      ['SealedSpecV8.fromSubmission', () => SealedSpecV8.fromSubmission(clone(malformed))],
    ]) {
      expect(door, name).to.throw(TypeError, new RegExp(`${name}: a chain is required`));
    }
  });

  it('the spec keeps the chain it was read on, and so does everything holding it', () => {
    const record = { ...clone(legacyMessage.appSpecifications), hash: legacyMessage.hash, height: legacyMessage.height };
    expect(RegisteredSpec.deserialize(clone(record), { chain: Chain.LABNET }).chain).to.equal(Chain.LABNET);
    expect(ConfirmedAppEventLegacy.deserialize(clone(legacyMessage), { chain: Chain.LABNET }).spec.chain).to.equal(Chain.LABNET);
    expect(deserializeSpec(clone(sealedV8), { chain: Chain.LABNET }).chain).to.equal(Chain.LABNET);
  });

  it('the chain is not part of the document: both forms and the hash are the same on every chain', () => {
    const onMain = FluxAppSpecV8.deserialize(clone(cleartext(8)), { chain: Chain.MAIN });
    const onLabnet = FluxAppSpecV8.deserialize(clone(cleartext(8)), { chain: Chain.LABNET });
    expect(onLabnet.serialize()).to.deep.equal(onMain.serialize());
    expect(onLabnet.toCanonical()).to.deep.equal(onMain.toCanonical());
    expect(onLabnet.equals(onMain)).to.equal(true);
  });
});

describe('a legacy spec is judged at its own height', () => {
  // A v8 app may run a single instance from height 2,176,519 on mainnet.
  const stored = (height) => ({ ...clone(singleInstanceV8), hash: 'h', height });

  it('a stored record is refused at a height its rules did not allow, and read at one they did', () => {
    expect(() => RegisteredSpec.deserialize(stored(2_100_000), { chain: Chain.MAIN }))
      .to.throw(ValidationError, /instances/);
    expect(RegisteredSpec.deserialize(stored(2_200_000), { chain: Chain.MAIN }).height).to.equal(2_200_000);
  });

  it('a message is judged at the height it was mined at', () => {
    // A message's spec carries no height of its own: the message's is the one it is judged at.
    const spec = clone(singleInstanceV8);
    delete spec.height;
    const message = { ...clone(legacyMessage), appSpecifications: spec };
    expect(() => ConfirmedAppEventLegacy.deserialize({ ...message, height: 2_100_000 }, { chain: Chain.MAIN }))
      .to.throw(ValidationError, /instances/);
    expect(ConfirmedAppEventLegacy.deserialize({ ...message, height: 2_200_000 }, { chain: Chain.MAIN }).spec.instances).to.equal(1);
  });
});

describe('labnet holds a legacy spec to the rules in force from height 0', () => {
  it('a single-instance v8 app is valid at height 10 on labnet and not on mainnet', () => {
    const at10 = { ...clone(singleInstanceV8), height: 10 };
    expect(FluxAppSpecV8.deserialize(clone(at10), { chain: Chain.LABNET }).instances).to.equal(1);
    expect(() => FluxAppSpecV8.deserialize(clone(at10), { chain: Chain.MAIN })).to.throw(ValidationError, /instances/);
  });

  it('a host port outside the legacy range is valid at height 10 on labnet and not on mainnet', () => {
    const at10 = { ...clone(legacyPortV8), instances: 3, height: 10 };
    expect(FluxAppSpecV8.deserialize(clone(at10), { chain: Chain.LABNET }).name).to.equal(at10.name);
    expect(() => FluxAppSpecV8.deserialize(clone(at10), { chain: Chain.MAIN })).to.throw(ValidationError, /ports/);
  });

  it('ten components and a one-block subscription are valid at height 10 on labnet', () => {
    const base = cleartext(8);
    const tenComponents = {
      ...clone(base),
      instances: 3,
      expire: 1,
      height: 10,
      compose: Array.from({ length: 10 }, (_, i) => ({ ...clone(base.compose[0]), name: `c${i}`, ports: [], containerPorts: [], domains: [] })),
    };
    expect(FluxAppSpecV8.deserialize(clone(tenComponents), { chain: Chain.LABNET }).componentCount).to.equal(10);
    expect(() => FluxAppSpecV8.deserialize(clone(tenComponents), { chain: Chain.MAIN })).to.throw(ValidationError);
  });

  it('a v9 record has no expiry height: its term ends at a time', () => {
    const record = RegisteredSpec.deserialize({ ...clone(sealedV9.minimal), hash: 'h', height: 5_000 }, { chain: Chain.LABNET });
    expect(record.version).to.equal(9);
    expect(record.expiresAtHeight).to.equal(null);
  });

  it('a term is a month of 30-second blocks', () => {
    const record = RegisteredSpec.deserialize({ ...clone(cleartext(4)), hash: 'h', height: 5_000 }, { chain: Chain.LABNET });
    expect(record.expiresAtHeight).to.equal(5_000 + 88_000);
    expect(record.termSeconds()).to.equal(2_640_000);
  });
});
