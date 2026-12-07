import { expect } from 'chai';
import { Chain } from '@runonflux/flux-spec';

/**
 * @typedef {typeof import('../../../src/spec/FluxAppSpecV4.js').FluxAppSpecV4
 *   | typeof import('../../../src/spec/FluxAppSpecV5.js').FluxAppSpecV5
 *   | typeof import('../../../src/spec/FluxAppSpecV6.js').FluxAppSpecV6
 *   | typeof import('../../../src/spec/FluxAppSpecV7.js').FluxAppSpecV7
 *   | typeof import('../../../src/spec/FluxAppSpecV8.js').FluxAppSpecV8} ComposeSpecClass
 * @typedef {typeof import('../../../src/spec/FluxAppSpecV1.js').FluxAppSpecV1
 *   | typeof import('../../../src/spec/FluxAppSpecV2.js').FluxAppSpecV2
 *   | typeof import('../../../src/spec/FluxAppSpecV3.js').FluxAppSpecV3} FlatSpecClass
 * @typedef {import('../../../src/component/AppComponentV4.js').AppComponentV4
 *   | import('../../../src/component/AppComponentV7.js').AppComponentV7
 *   | import('../../../src/component/AppComponentV8.js').AppComponentV8} ComposeComponent
 */

/**
 * The fields of a production compose document these assertions read. A document
 * as the network serves it also carries the chain's `hash` and `height`, which
 * serialize does not emit.
 * @typedef {{name: string, owner: string, hash?: string, height?: number,
 *   compose: Array<{name: string, repotag: string, ram: number, hdd: number,
 *     ports: Array<number|string>, containerPorts: Array<number|string>,
 *     environmentParameters: string[]}>}} ComposeFixture
 */

/**
 * The fields of a production flat (v1-v3) document these assertions read.
 * @typedef {{name: string, repotag: string, ram: number, hash?: string, height?: number}} FlatFixture
 */

/**
 * The first of `items`, which a test requires to be there.
 * @template T
 * @param {readonly T[]} items
 * @returns {T}
 */
export function firstOf(items) {
  const item = items[0];
  if (item === undefined) throw new Error('expected at least one item');
  return item;
}

/**
 * `value`, which a test requires to be neither null nor undefined.
 * @template T
 * @param {T} value
 * @returns {NonNullable<T>}
 */
export function present(value) {
  if (value === null || value === undefined) throw new Error('expected a value');
  return value;
}

/**
 * Whether `value` is a plain record: an object, not null.
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
export function isRecord(value) {
  return typeof value === 'object' && value !== null;
}

/**
 * The value at `key`, which a test requires to be there.
 * @template T
 * @param {Readonly<Record<string, T>>} record
 * @param {string} key
 * @returns {T}
 */
export function entryOf(record, key) {
  const value = record[key];
  if (value === undefined) throw new Error(`expected an entry at ${key}`);
  return value;
}

/**
 * Shared test assertions for compose-based spec classes (v4-v8).
 * Call inside a describe() block with production fixtures.
 * @param {ComposeSpecClass} SpecClass
 * @param {ComposeFixture[]} fixtures - at least one
 * @param {number} version
 */
export function testComposeBasics(SpecClass, fixtures, version) {
  it(`constructs from all v${version} production fixtures`, () => {
    for (const doc of fixtures) {
      const spec = SpecClass.deserialize(doc, { chain: Chain.MAIN });
      expect(spec.version).to.equal(version);
      expect(spec.name).to.equal(doc.name);
      expect(spec.owner).to.equal(doc.owner);
    }
  });

  it('exposes components as object keyed by name', () => {
    for (const doc of fixtures) {
      const spec = SpecClass.deserialize(doc, { chain: Chain.MAIN });
      /** @type {Readonly<Record<string, ComposeComponent>>} */
      const components = spec.components;
      for (const blob of doc.compose) {
        expect(components).to.have.property(blob.name);
        expect(entryOf(components, blob.name).name).to.equal(blob.name);
      }
    }
  });

  it('maps repotag → image', () => {
    const doc = firstOf(fixtures);
    const spec = SpecClass.deserialize(doc, { chain: Chain.MAIN });
    const comp = firstOf(Object.values(spec.components));
    expect(comp.image).to.equal(firstOf(doc.compose).repotag);
  });

  it('maps ram → memory', () => {
    const doc = firstOf(fixtures);
    const spec = SpecClass.deserialize(doc, { chain: Chain.MAIN });
    const comp = firstOf(Object.values(spec.components));
    expect(comp.memory).to.equal(firstOf(doc.compose).ram);
  });

  it('roundtrips serialize (minus hash/height)', () => {
    for (const doc of fixtures) {
      const spec = SpecClass.deserialize(doc, { chain: Chain.MAIN });
      const output = spec.serialize();
      const expected = { ...doc };
      delete expected.hash;
      delete expected.height;
      expect(output).to.deep.equal(expected);
    }
  });

  it('maps ports/containerPorts → named port objects with tcp+udp', () => {
    const doc = firstOf(fixtures);
    const spec = SpecClass.deserialize(doc, { chain: Chain.MAIN });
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
    const doc = firstOf(fixtures);
    const spec = SpecClass.deserialize(doc, { chain: Chain.MAIN });
    const comp = firstOf(Object.values(spec.components));
    expect(comp.persistentStorage.sizeGb).to.equal(firstOf(doc.compose).hdd);
    expect(comp.rootFsGb).to.equal(10);
  });

  it('maps environmentParameters → env object', () => {
    const doc = firstOf(fixtures);
    const spec = SpecClass.deserialize(doc, { chain: Chain.MAIN });
    const comp = firstOf(Object.values(spec.components));
    const env = comp.env;
    expect(env).to.be.an('object');
    for (const entry of firstOf(doc.compose).environmentParameters) {
      const [key = '', ...rest] = entry.split('=');
      expect(env[key]).to.equal(rest.join('='));
    }
  });
}

/**
 * Shared test assertions for flat spec classes (v1-v3).
 * Call inside a describe() block with production fixtures.
 * @param {FlatSpecClass} SpecClass
 * @param {FlatFixture[]} fixtures - at least one
 * @param {number} version
 */
export function testFlatBasics(SpecClass, fixtures, version) {
  it(`constructs from all v${version} production fixtures`, () => {
    for (const doc of fixtures) {
      const spec = SpecClass.deserialize(doc, { chain: Chain.MAIN });
      expect(spec.version).to.equal(version);
      expect(spec.name).to.equal(doc.name);
    }
  });

  it('wraps flat fields as single component', () => {
    const doc = firstOf(fixtures);
    const spec = SpecClass.deserialize(doc, { chain: Chain.MAIN });
    const components = spec.components;
    expect(Object.keys(components)).to.have.lengthOf(1);
    expect(components[doc.name]).to.not.be.undefined;
  });

  it('maps repotag → image', () => {
    const doc = firstOf(fixtures);
    const spec = SpecClass.deserialize(doc, { chain: Chain.MAIN });
    const comp = firstOf(Object.values(spec.components));
    expect(comp.image).to.equal(doc.repotag);
  });

  it('maps ram → memory', () => {
    const doc = firstOf(fixtures);
    const spec = SpecClass.deserialize(doc, { chain: Chain.MAIN });
    const comp = firstOf(Object.values(spec.components));
    expect(comp.memory).to.equal(doc.ram);
  });

  it('normalizes string ports to numbers in base interface', () => {
    const doc = firstOf(fixtures);
    const spec = SpecClass.deserialize(doc, { chain: Chain.MAIN });
    const comp = firstOf(Object.values(spec.components));
    for (const portEntry of Object.values(comp.ports)) {
      expect(portEntry.containerPort).to.be.a('number');
      expect(portEntry.hostPort).to.be.a('number');
    }
  });

  it('roundtrips serialize (minus hash/height)', () => {
    for (const doc of fixtures) {
      const spec = SpecClass.deserialize(doc, { chain: Chain.MAIN });
      const output = spec.serialize();
      const expected = { ...doc };
      delete expected.hash;
      delete expected.height;
      expect(output).to.deep.equal(expected);
    }
  });

  it('maps enviromentParameters → env object', () => {
    const doc = firstOf(fixtures);
    const spec = SpecClass.deserialize(doc, { chain: Chain.MAIN });
    const comp = firstOf(Object.values(spec.components));
    expect(comp.env).to.be.an('object');
  });
}
