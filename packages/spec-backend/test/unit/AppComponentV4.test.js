import { expect } from 'chai';
import { createRequire } from 'module';
import { AppComponentV4 } from '../../src/component/AppComponentV4.js';
import { entryOf, firstOf, present } from './helpers/spec-test-helpers.js';

const require = createRequire(import.meta.url);
const specs = require('../../../spec/test/fixtures/production-specs.json');

describe('AppComponentV4', () => {
  const fixtures = specs.v4;
  const doc = firstOf(firstOf(fixtures).compose);
  /** @type {AppComponentV4} */
  let comp;

  before(() => {
    comp = AppComponentV4.deserialize(doc);
  });

  it('constructs from compose element', () => {
    expect(comp.name).to.equal(doc.name);
  });

  it('maps repotag → image', () => {
    expect(comp.image).to.equal(doc.repotag);
  });

  it('maps ram → memory', () => {
    expect(comp.memory).to.equal(doc.ram);
  });

  it('maps environmentParameters → env object', () => {
    const env = comp.env;
    expect(env).to.be.an('object');
    for (const entry of doc.environmentParameters) {
      const [key = '', ...rest] = entry.split('=');
      expect(env[key]).to.equal(rest.join('='));
    }
  });

  it('maps ports/containerPorts → named port objects', () => {
    const ports = comp.ports;
    for (let i = 0; i < doc.ports.length; i++) {
      const cp = doc.containerPorts[i];
      const hp = doc.ports[i];
      expect(entryOf(ports, `tcp_${hp}`).toCanonical()).to.deep.equal({ containerPort: cp, hostPort: hp, protocol: 'tcp' });
      expect(entryOf(ports, `udp_${hp}`).toCanonical()).to.deep.equal({ containerPort: cp, hostPort: hp, protocol: 'udp' });
    }
  });

  it('maps hdd → persistentStorage', () => {
    expect(comp.persistentStorage.sizeGb).to.equal(doc.hdd);
    expect(comp.rootFsGb).to.equal(10);
  });

  it('reports swap as 2GB — platform default FluxOS allocates per container', () => {
    expect(comp.swapGb).to.equal(2);
  });

  it('reservableHostDiskGb sums persistentStorage + imageReserve + platform swap', () => {
    expect(comp.reservableHostDiskGb()).to.equal(doc.hdd + 10 + 2);
  });

  it('has tiered boolean field', () => {
    expect(typeof doc.tiered).to.equal('boolean');
  });

  it('toCanonical produces correct field order', () => {
    const canonical = comp.toCanonical();
    const keys = Object.keys(canonical);
    expect(firstOf(keys)).to.equal('name');
    expect(present(keys[1])).to.equal('description');
    expect(present(keys[2])).to.equal('repotag');
    // tiered should be present
    expect(keys).to.include('tiered');
  });

  it('constructs from all v4 fixtures', () => {
    for (const specDoc of fixtures) {
      for (const blob of specDoc.compose) {
        const c = AppComponentV4.deserialize(blob);
        expect(c.name).to.equal(blob.name);
        expect(c.cpu).to.equal(blob.cpu);
      }
    }
  });

  // v5-v6 use the same component class
  it('works for v5 compose elements', () => {
    for (const specDoc of specs.v5) {
      for (const blob of specDoc.compose) {
        const c = AppComponentV4.deserialize(blob);
        expect(c.name).to.equal(blob.name);
      }
    }
  });

  it('works for v6 compose elements', () => {
    for (const specDoc of specs.v6) {
      for (const blob of specDoc.compose) {
        const c = AppComponentV4.deserialize(blob);
        expect(c.name).to.equal(blob.name);
      }
    }
  });

  it('hasSyncthing returns false for components without sync', () => {
    expect(comp.hasSyncthing()).to.be.false;
  });

  it('hasActiveStandbySyncthing returns false for components without sync', () => {
    expect(comp.hasActiveStandbySyncthing()).to.be.false;
  });

  it('hasSyncthing returns true for g: containerData', () => {
    const blob = { ...firstOf(firstOf(fixtures).compose), containerData: 'g:/data' };
    const compCtx = AppComponentV4.deserialize(blob, { composeNames: [blob.name] });
    expect(compCtx.hasSyncthing()).to.be.true;
    expect(compCtx.hasActiveStandbySyncthing()).to.be.true;
  });
});
