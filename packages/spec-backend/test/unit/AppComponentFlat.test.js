import { expect } from 'chai';
import { createRequire } from 'module';
import { AppComponentFlatV1 } from '../../src/component/AppComponentFlatV1.js';
import { AppComponentFlatV2 } from '../../src/component/AppComponentFlatV2.js';
import { entryOf, firstOf } from './helpers/spec-test-helpers.js';

const require = createRequire(import.meta.url);
const messages = require('../../../spec/test/fixtures/production-messages.json');
const specs = require('../../../spec/test/fixtures/production-specs.json');

// v1 comes from messages (no spec fixtures), v2-v3 from specs
const v1Docs = messages.v1.map((m) => m.appSpecifications);
const v2Docs = specs.v2;
const v3Docs = specs.v3;

describe('AppComponentFlatV1 and AppComponentFlatV2', () => {
  describe('v1 — singular port', () => {
    const doc = firstOf(v1Docs);
    /** @type {AppComponentFlatV1} */
    let comp;

    before(() => {
      comp = AppComponentFlatV1.fromFlatSpec(doc.name, doc);
    });

    it('constructs from v1 spec', () => {
      expect(comp.name).to.equal(doc.name);
    });

    it('maps repotag → image', () => {
      expect(comp.image).to.equal(doc.repotag);
    });

    it('maps ram → memory', () => {
      expect(comp.memory).to.equal(doc.ram);
    });

    it('creates tcp+udp port entries from singular port/containerPort', () => {
      const ports = comp.ports;
      expect(entryOf(ports, `tcp_${doc.port}`).toCanonical()).to.deep.equal({
        containerPort: doc.containerPort,
        hostPort: doc.port,
        protocol: 'tcp',
      });
      expect(entryOf(ports, `udp_${doc.port}`).toCanonical()).to.deep.equal({
        containerPort: doc.containerPort,
        hostPort: doc.port,
        protocol: 'udp',
      });
    });

    it('has enviromentParameters typo field name', () => {
      expect(doc).to.have.property('enviromentParameters');
    });

    it('maps enviromentParameters → env object', () => {
      expect(comp.env).to.be.an('object');
    });

    it('maps hdd → persistentStorage', () => {
      expect(comp.persistentStorage.sizeGb).to.equal(doc.hdd);
    });

    it('reports swap as 2GB — platform default FluxOS allocates per container', () => {
      expect(comp.swapGb).to.equal(2);
    });

    it('reservableHostDiskGb sums persistentStorage + imageReserve + platform swap', () => {
      expect(comp.reservableHostDiskGb()).to.equal(doc.hdd + 10 + 2);
    });

    it('publishes its port pair without a route', () => {
      expect(comp.portPairs()).to.deep.equal([{ hostPort: doc.port, containerPort: doc.containerPort, route: null }]);
      expect(comp.loadBalancing).to.deep.equal({});
    });
  });

  describe('v2 — string ports in arrays', () => {
    const doc = firstOf(v2Docs);
    /** @type {AppComponentFlatV2} */
    let comp;

    before(() => {
      comp = AppComponentFlatV2.fromFlatSpec(doc.name, doc);
    });

    it('names no port: its keys are labels the library made from the host port', () => {
      expect(Object.keys(comp.ports).length).to.be.greaterThan(0);
      expect(comp.namedPorts).to.deep.equal({});
    });

    it('normalizes string ports to numbers in base interface', () => {
      for (const entry of Object.values(comp.ports)) {
        expect(entry.containerPort).to.be.a('number');
        expect(entry.hostPort).to.be.a('number');
      }
    });

    it('creates tcp+udp entries for each port pair', () => {
      const ports = comp.ports;
      for (let i = 0; i < doc.ports.length; i++) {
        const hp = Number(doc.ports[i]);
        const cp = Number(doc.containerPorts[i]);
        expect(entryOf(ports, `tcp_${hp}`).containerPort).to.equal(cp);
        expect(entryOf(ports, `udp_${hp}`).containerPort).to.equal(cp);
      }
    });

    it('keeps every binding when the host ports are distinct, and refuses a repeated one', () => {
      // The map is keyed by host port, so a repeat would collapse two bindings
      // into one; the restriction rule refuses it before the map is read.
      const distinct = AppComponentFlatV2.fromFlatSpec('x', { ...doc, ports: ['31000', '31001'], containerPorts: ['80', '443'] });
      expect(Object.keys(distinct.ports)).to.have.length(4);
      expect(distinct.validateRestrictions()).to.deep.equal([]);
      const repeated = AppComponentFlatV2.fromFlatSpec('x', { ...doc, ports: ['31000', '31000'], containerPorts: ['80', '443'] });
      const entry = firstOf(repeated.validateRestrictions());
      expect(entry.code).to.equal('DUPLICATE_VALUE');
      expect(entry.path).to.deep.equal(['ports']);
      expect(entry.meta).to.deep.equal({ hostPort: 31000 });
    });
  });

  describe('v3 — same as v2 structurally', () => {
    it('constructs from all v3 fixtures', () => {
      for (const doc of v3Docs) {
        const comp = AppComponentFlatV2.fromFlatSpec(doc.name, doc);
        expect(comp.name).to.equal(doc.name);
        expect(comp.image).to.equal(doc.repotag);
      }
    });
  });
});
