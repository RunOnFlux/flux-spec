import { expect } from 'chai';
import { Chain } from '@runonflux/flux-spec';

/**
 * Shared test assertions for compose-based spec classes (v4-v8).
 * Call inside a describe() block with production fixtures.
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
      const components = spec.components;
      for (const blob of doc.compose) {
        expect(components).to.have.property(blob.name);
        expect(components[blob.name].name).to.equal(blob.name);
      }
    }
  });

  it('maps repotag → image', () => {
    const doc = fixtures[0];
    const spec = SpecClass.deserialize(doc, { chain: Chain.MAIN });
    const comp = Object.values(spec.components)[0];
    expect(comp.image).to.equal(doc.compose[0].repotag);
  });

  it('maps ram → memory', () => {
    const doc = fixtures[0];
    const spec = SpecClass.deserialize(doc, { chain: Chain.MAIN });
    const comp = Object.values(spec.components)[0];
    expect(comp.memory).to.equal(doc.compose[0].ram);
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
    const doc = fixtures[0];
    const spec = SpecClass.deserialize(doc, { chain: Chain.MAIN });
    const comp = Object.values(spec.components)[0];
    const ports = comp.ports;
    const blob = doc.compose[0];
    for (let i = 0; i < blob.ports.length; i++) {
      const cp = blob.containerPorts[i];
      const hp = blob.ports[i];
      expect(ports[`tcp_${hp}`].toCanonical()).to.deep.equal({ containerPort: cp, hostPort: hp, protocol: 'tcp' });
      expect(ports[`udp_${hp}`].toCanonical()).to.deep.equal({ containerPort: cp, hostPort: hp, protocol: 'udp' });
    }
  });

  it('maps hdd → persistentStorage.sizeGb', () => {
    const doc = fixtures[0];
    const spec = SpecClass.deserialize(doc, { chain: Chain.MAIN });
    const comp = Object.values(spec.components)[0];
    expect(comp.persistentStorage.sizeGb).to.equal(doc.compose[0].hdd);
    expect(comp.rootFsGb).to.equal(10);
  });

  it('maps environmentParameters → env object', () => {
    const doc = fixtures[0];
    const spec = SpecClass.deserialize(doc, { chain: Chain.MAIN });
    const comp = Object.values(spec.components)[0];
    const env = comp.env;
    expect(env).to.be.an('object');
    for (const entry of doc.compose[0].environmentParameters) {
      const [key, ...rest] = entry.split('=');
      expect(env[key]).to.equal(rest.join('='));
    }
  });
}

/**
 * Shared test assertions for flat spec classes (v1-v3).
 * Call inside a describe() block with production fixtures.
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
    const doc = fixtures[0];
    const spec = SpecClass.deserialize(doc, { chain: Chain.MAIN });
    const components = spec.components;
    expect(Object.keys(components)).to.have.lengthOf(1);
    expect(components[doc.name]).to.not.be.undefined;
  });

  it('maps repotag → image', () => {
    const doc = fixtures[0];
    const spec = SpecClass.deserialize(doc, { chain: Chain.MAIN });
    const comp = Object.values(spec.components)[0];
    expect(comp.image).to.equal(doc.repotag);
  });

  it('maps ram → memory', () => {
    const doc = fixtures[0];
    const spec = SpecClass.deserialize(doc, { chain: Chain.MAIN });
    const comp = Object.values(spec.components)[0];
    expect(comp.memory).to.equal(doc.ram);
  });

  it('normalizes string ports to numbers in base interface', () => {
    const doc = fixtures[0];
    const spec = SpecClass.deserialize(doc, { chain: Chain.MAIN });
    const comp = Object.values(spec.components)[0];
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
    const doc = fixtures[0];
    const spec = SpecClass.deserialize(doc, { chain: Chain.MAIN });
    const comp = Object.values(spec.components)[0];
    expect(comp.env).to.be.an('object');
  });
}
