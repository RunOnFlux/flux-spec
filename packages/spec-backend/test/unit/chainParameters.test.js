import { assert, expect } from 'chai';
import { createRequire } from 'node:module';
import { Chain, FluxAppSpecV9, ValidationError } from '@runonflux/flux-spec';
import {
  deserializeSpec, RegisteredSpec, HostedInstance, ConfirmedAppEventLegacy, AppRegistry, HostedInstances,
  SealedSpecV8, SealedSpecV9, SignedAppEvent, ConfirmedAppEvent, FluxAppSpecV1, FluxAppSpecV2, FluxAppSpecV3,
  FluxAppSpecV4, FluxAppSpecV5, FluxAppSpecV6, FluxAppSpecV7, FluxAppSpecV8,
} from '../../src/index.js';
import { InMemoryStorageProvider } from '../../src/testing/index.js';

const require = createRequire(import.meta.url);
const specs = require('../../../spec/test/fixtures/production-specs.json');
const messages = require('../../../spec/test/fixtures/production-messages.json');
const sealedV9 = require('../fixtures/sealed-v9-specs.json');
const sealedV9Events = require('../fixtures/sealed-v9-events.json');
const v9 = require('../../../spec/test/fixtures/synthetic-v9-specs.json');

/**
 * @template T
 * @param {T} value
 * @returns {T}
 */
const clone = (value) => structuredClone(value);
/**
 * @template T
 * @param {T|undefined} value
 * @param {string} what
 */
const found = (value, what) => {
  assert.exists(value, `the corpus holds ${what}`);
  return value;
};
/** @type {Record<string, import('@runonflux/flux-spec').SpecBlob[]|undefined>} */
const specsByVersion = specs;
/** @param {number} version */
const cleartext = (version) => (specsByVersion[`v${version}`] ?? []).find((s) => !s.enterprise);
const cleartextV8 = found(specs.v8.find((s) => !s.enterprise), 'a cleartext v8 spec');
const singleInstanceV8 = found(specs.v8.find((s) => !s.enterprise && s.instances === 1), 'a single-instance v8 spec');
const legacyPortV8 = found(specs.v8.find((s) => !s.enterprise
  && s.compose.some((c) => (c.ports ?? []).some((p) => Number(p) < 31000))), 'a v8 spec on a legacy port');
const sealedV8 = found(specs.v8.find((s) => typeof s.enterprise === 'string'), 'a sealed v8 spec');
const legacyMessage = found(messages.v8.find((m) => m.appSpecifications && !m.appSpecifications.enterprise), 'a cleartext v8 message');

describe('a legacy spec is read on a chain, and only on one', () => {
  /**
   * @type {Array<{
   *   name: string, specVersion: number,
   *   deserialize(doc: import('@runonflux/flux-spec').SpecBlob, context?: {chain?: Chain}): {chain: ?Chain},
   *   fromSubmission(blob: import('@runonflux/flux-spec').SpecBlob, context?: {chain?: Chain}): unknown,
   * }>}
   */
  const CLASSES = [FluxAppSpecV1, FluxAppSpecV2, FluxAppSpecV3, FluxAppSpecV4,
    FluxAppSpecV5, FluxAppSpecV6, FluxAppSpecV7, FluxAppSpecV8];

  /** @type {Array<'deserialize'|'fromSubmission'>} */
  const DOORS = ['deserialize', 'fromSubmission'];
  for (const SpecClass of CLASSES) {
    const doc = cleartext(SpecClass.specVersion);
    if (!doc) continue;
    for (const door of DOORS) {
      it(`${SpecClass.name}.${door} refuses without a chain, and accepts with one`, () => {
        expect(() => SpecClass[door](clone(doc))).to.throw(new RegExp(`${SpecClass.name}.${door}: a chain is required`));
        if (door === 'deserialize') {
          expect(SpecClass[door](clone(doc), { chain: Chain.MAIN }).chain).to.equal(Chain.MAIN);
        }
      });
    }
  }

  it('every door that builds a spec from a document refuses without a chain', () => {
    const record = { ...clone(legacyMessage.appSpecifications), hash: legacyMessage.hash, height: legacyMessage.height };
    const canonicalV9 = FluxAppSpecV9.fromSubmission(clone(v9.minimal), { chain: Chain.MAIN }).toCanonical();
    /** @type {Array<[string, () => unknown]>} */
    const doors = [
      // @ts-expect-error a caller in plain JavaScript can leave the chain out
      ['deserializeSpec', () => deserializeSpec(clone(cleartextV8))],
      // @ts-expect-error a caller in plain JavaScript can leave the chain out
      ['deserializeSpec, sealed', () => deserializeSpec(clone(sealedV8))],
      // @ts-expect-error a caller in plain JavaScript can leave the chain out
      ['deserializeSpec, v9', () => deserializeSpec(clone(v9.minimal))],
      // @ts-expect-error a caller in plain JavaScript can leave the chain out
      ['deserializeSpec, sealed v9', () => deserializeSpec(clone(sealedV9.minimal))],
      // @ts-expect-error a caller in plain JavaScript can leave the chain out
      ['FluxAppSpecV9.fromSubmission', () => FluxAppSpecV9.fromSubmission(clone(v9.minimal))],
      // @ts-expect-error a caller in plain JavaScript can leave the chain out
      ['FluxAppSpecV9.fromCanonical', () => FluxAppSpecV9.fromCanonical(clone(canonicalV9))],
      // @ts-expect-error a caller in plain JavaScript can leave the chain out
      ['FluxAppSpecV9.deserialize', () => FluxAppSpecV9.deserialize(clone(v9.minimal))],
      // @ts-expect-error a caller in plain JavaScript can leave the chain out
      ['SealedSpecV9.deserialize', () => SealedSpecV9.deserialize(clone(sealedV9.minimal))],
      // @ts-expect-error a caller in plain JavaScript can leave the chain out
      ['SignedAppEvent.deserialize', () => SignedAppEvent.deserialize(clone(sealedV9Events.minimal))],
      // @ts-expect-error a caller in plain JavaScript can leave the chain out
      ['ConfirmedAppEvent.deserialize', () => ConfirmedAppEvent.deserialize(clone(sealedV9Events.minimal))],
      // @ts-expect-error a caller in plain JavaScript can leave the chain out
      ['SealedSpecV8.deserialize', () => SealedSpecV8.deserialize(clone(sealedV8))],
      // @ts-expect-error a caller in plain JavaScript can leave the chain out
      ['SealedSpecV8.fromSubmission', () => SealedSpecV8.fromSubmission(clone(sealedV8))],
      // @ts-expect-error a caller in plain JavaScript can leave the chain out
      ['RegisteredSpec.deserialize', () => RegisteredSpec.deserialize(clone(record))],
      // @ts-expect-error a caller in plain JavaScript can leave the chain out
      ['HostedInstance.deserialize', () => HostedInstance.deserialize(clone(record))],
      // @ts-expect-error a caller in plain JavaScript can leave the chain out
      ['ConfirmedAppEventLegacy.deserialize', () => ConfirmedAppEventLegacy.deserialize(clone(legacyMessage))],
      // @ts-expect-error a caller in plain JavaScript can leave the chain out
      ['AppRegistry', () => new AppRegistry(new InMemoryStorageProvider())],
      // @ts-expect-error a caller in plain JavaScript can leave the chain out
      ['HostedInstances', () => new HostedInstances(new InMemoryStorageProvider())],
    ];
    for (const [name, door] of doors) {
      expect(door, name).to.throw(TypeError, /a chain is required/);
    }
  });

  it('a missing chain is refused before the document is read, whatever the document', () => {
    const malformed = { ...clone(sealedV8), name: undefined };
    /** @type {Array<[string, () => unknown]>} */
    const doors = [
      // @ts-expect-error a caller in plain JavaScript can leave the chain out
      ['FluxAppSpecV8.deserialize', () => FluxAppSpecV8.deserialize({ ...clone(cleartextV8), name: undefined })],
      // @ts-expect-error a caller in plain JavaScript can leave the chain out
      ['FluxAppSpecV8.fromSubmission', () => FluxAppSpecV8.fromSubmission({ ...clone(cleartextV8), name: undefined })],
      // @ts-expect-error a caller in plain JavaScript can leave the chain out
      ['SealedSpecV8.deserialize', () => SealedSpecV8.deserialize(clone(malformed))],
      // @ts-expect-error a caller in plain JavaScript can leave the chain out
      ['SealedSpecV8.fromSubmission', () => SealedSpecV8.fromSubmission(clone(malformed))],
    ];
    for (const [name, door] of doors) {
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
    const onMain = FluxAppSpecV8.deserialize(clone(cleartextV8), { chain: Chain.MAIN });
    const onLabnet = FluxAppSpecV8.deserialize(clone(cleartextV8), { chain: Chain.LABNET });
    expect(onLabnet.serialize()).to.deep.equal(onMain.serialize());
    expect(onLabnet.toCanonical()).to.deep.equal(onMain.toCanonical());
    expect(onLabnet.equals(onMain)).to.equal(true);
  });
});

describe('a legacy spec is judged at its own height', () => {
  // A v8 app may run a single instance from height 2,176,519 on mainnet.
  /** @param {number} height */
  const stored = (height) => ({ ...clone(singleInstanceV8), hash: 'h', height });

  it('a stored record is refused at a height its rules did not allow, and read at one they did', () => {
    expect(() => RegisteredSpec.deserialize(stored(2_100_000), { chain: Chain.MAIN }))
      .to.throw(ValidationError, /instances/);
    expect(RegisteredSpec.deserialize(stored(2_200_000), { chain: Chain.MAIN }).height).to.equal(2_200_000);
  });

  it('a message is judged at the height it was mined at', () => {
    // A message's spec carries no height of its own: the message's is the one it is judged at.
    /** @type {Partial<typeof singleInstanceV8>} */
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
    const base = cleartextV8;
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
