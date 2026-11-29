import { expect } from 'chai';
import { Chain } from '@runonflux/flux-spec';
import { createRequire } from 'module';
import { FluxAppSpecV1 } from '../../src/spec/FluxAppSpecV1.js';
import '../../src/index.js';

const require = createRequire(import.meta.url);
const messages = require('../../../spec/test/fixtures/production-messages.json');
const v1Specs = messages.v1.map((m) => m.appSpecifications);

describe('FluxAppSpecV1', () => {
  describe('deserialize', () => {
    it('constructs from all v1 production messages', () => {
      for (const doc of v1Specs) {
        const spec = FluxAppSpecV1.deserialize(doc, { chain: Chain.MAIN });
        expect(spec.version).to.equal(1);
        expect(spec.name).to.equal(doc.name);
      }
    });
  });

  describe('serialization', () => {
    it('roundtrips serialize', () => {
      for (const doc of v1Specs) {
        const spec = FluxAppSpecV1.deserialize(doc, { chain: Chain.MAIN });
        expect(spec.serialize()).to.deep.equal(doc);
      }
    });

    it('JSON.stringify order matches original', () => {
      for (const doc of v1Specs) {
        const spec = FluxAppSpecV1.deserialize(doc, { chain: Chain.MAIN });
        expect(JSON.stringify(spec.toCanonical())).to.equal(JSON.stringify(doc));
      }
    });

    it('allSerializations returns current and legacy owner/repotag orderings', () => {
      const spec = FluxAppSpecV1.deserialize(v1Specs[0], { chain: Chain.MAIN });
      const serializations = spec.allSerializations();
      expect(serializations).to.have.length(2);

      const currentKeys = Object.keys(serializations[0]);
      const legacyKeys = Object.keys(serializations[1]);
      expect(currentKeys.indexOf('owner')).to.be.lessThan(currentKeys.indexOf('repotag'));
      expect(legacyKeys.indexOf('repotag')).to.be.lessThan(legacyKeys.indexOf('owner'));
    });
  });

  describe('base interface', () => {
    it('wraps flat fields as single component', () => {
      const doc = v1Specs[0];
      const spec = FluxAppSpecV1.deserialize(doc, { chain: Chain.MAIN });
      expect(Object.keys(spec.components)).to.have.lengthOf(1);
      expect(spec.components[doc.name]).to.not.be.undefined;
    });

    it('exposes singular port via tcp+udp port entries', () => {
      const doc = v1Specs[0];
      const spec = FluxAppSpecV1.deserialize(doc, { chain: Chain.MAIN });
      const comp = Object.values(spec.components)[0];
      expect(comp.ports[`tcp_${doc.port}`].toCanonical()).to.deep.equal({
        containerPort: doc.containerPort,
        hostPort: doc.port,
        protocol: 'tcp',
      });
      expect(comp.ports[`udp_${doc.port}`].toCanonical()).to.deep.equal({
        containerPort: doc.containerPort,
        hostPort: doc.port,
        protocol: 'udp',
      });
    });

    it('defaults instances to 3', () => {
      expect(FluxAppSpecV1.deserialize(v1Specs[0], { chain: Chain.MAIN }).instances).to.equal(3);
    });

    it('maps enviromentParameters → env object', () => {
      const comp = Object.values(FluxAppSpecV1.deserialize(v1Specs[0], { chain: Chain.MAIN }).components)[0];
      expect(comp.env).to.be.an('object');
    });
  });
});
