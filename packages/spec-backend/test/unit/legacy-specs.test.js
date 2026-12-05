import { assert, expect } from 'chai';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FluxAppSpecV9, Placement, Chain } from '@runonflux/flux-spec';
import {
  FluxAppSpecV1,
  FluxAppSpecV2,
  FluxAppSpecV3,
  FluxAppSpecV4,
  FluxAppSpecV5,
  FluxAppSpecV6,
  FluxAppSpecV7,
  FluxAppSpecV8,
  versionClassFor,
} from '../../src/index.js';

const versionClasses = {
  1: FluxAppSpecV1,
  2: FluxAppSpecV2,
  3: FluxAppSpecV3,
  4: FluxAppSpecV4,
  5: FluxAppSpecV5,
  6: FluxAppSpecV6,
  7: FluxAppSpecV7,
  8: FluxAppSpecV8,
  9: FluxAppSpecV9,
};

describe('versionClassFor', () => {
  for (const [ver, cls] of Object.entries(versionClasses)) {
    it(`resolves version ${ver} to ${cls.name}`, () => {
      expect(versionClassFor(Number(ver))).to.equal(cls);
    });
  }

  it('returns undefined for a number that is not a spec version', () => {
    expect(versionClassFor(99)).to.be.undefined;
  });
});

const CORPUS = JSON.parse(fs.readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'spec', 'test', 'fixtures', 'production-specs.json'),
  'utf8',
));

// `placement` is a DERIVED VIEW: every version answers it, and each version
// builds it differently — v1-v4 from Placement.none(), v5/v6 from nothing at
// all, v7/v8 by converting their `nodes` array — so every version is checked to
// construct one.
describe('every legacy version answers placement', () => {
  for (const [key, docs] of Object.entries(CORPUS)) {
    const version = Number(key.slice(1));
    if (!Array.isArray(docs) || docs.length === 0) continue;

    it(`v${version} builds a Placement from a real chain spec`, () => {
      const VersionClass = versionClassFor(version);
      assert.exists(VersionClass, `no class for v${version}`);
      const spec = VersionClass.deserialize(docs[0], { chain: Chain.MAIN });
      const placement = spec.placement;

      expect(placement).to.be.instanceOf(Placement);
      // The three targeting fields must be arrays, or every predicate over them
      // answers wrongly rather than throwing.
      expect(placement.targetIps).to.be.an('array');
      expect(placement.targetOutpoints).to.be.an('array');
      expect(placement.targetOperators).to.be.an('array');
      // And the derived summaries must agree with them.
      expect(placement.hasTargets()).to.equal(
        placement.targetIps.length + placement.targetOutpoints.length
          + placement.targetOperators.length > 0,
      );
      expect(placement.mode()).to.be.a('string');
    });
  }
});

// A legacy spec's components carry ports and load balancing of their own, which
// v9's counting would read as its priced and gated features. None of them is
// one: a v1-v8 spec is priced by the legacy engine and gated on nothing.
describe('every legacy version answers the empty feature summary', () => {
  for (const [key, docs] of Object.entries(CORPUS)) {
    const version = Number(key.slice(1));
    if (!Array.isArray(docs) || docs.length === 0) continue;

    it(`v${version} uses none of v9's features, though its components bind ports`, () => {
      const VersionClass = versionClassFor(version);
      assert.exists(VersionClass, `no class for v${version}`);
      const spec = VersionClass.deserialize(docs[0], { chain: Chain.MAIN });
      const ports = Object.values(spec.components).flatMap((comp) => Object.values(comp.ports || {}));

      expect(ports).to.not.be.empty;
      expect(spec.featureSummary()).to.deep.equal({
        stdPortCount: 0, premPortCount: 0, customDomainCount: 0, managedCertCount: 0, flags: [],
      });
    });
  }
});
