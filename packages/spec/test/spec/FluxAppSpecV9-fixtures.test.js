import { assert, expect } from 'chai';
import { createRequire } from 'module';
import { FluxAppSpecV9 } from '../../src/spec/FluxAppSpecV9.js';
import { HAProxyHttpLoadBalancer } from '../../src/lb/HAProxyHttpLoadBalancer.js';
import { HAProxyTcpLoadBalancer } from '../../src/lb/HAProxyTcpLoadBalancer.js';
import { ValidationPurpose } from '../../src/ValidationPurpose.js';
import { DatadogTelemetry } from '../../src/telemetry/DatadogTelemetry.js';
import { OtlpTelemetry } from '../../src/telemetry/OtlpTelemetry.js';
import { Chain } from '../../src/Chain.js';

const require = createRequire(import.meta.url);
const fixtures = require('../fixtures/synthetic-v9-specs.json');
/** @type {Record<string, {signingPayload: string, contentHash: string}>} */
const signed = require('../fixtures/synthetic-v9-signed.json');

// The signed form of every fixture, as bytes. A spec's content hash is what the
// chain records and what every node compares, so a part whose canonical form
// moves changes the identity of every spec that uses it: a difference here is a
// change to the signed format, never a test to update.
describe('FluxAppSpecV9 — the signed form of each synthetic fixture', () => {
  it('pins every fixture and nothing else', () => {
    expect(Object.keys(signed)).to.have.members(Object.keys(fixtures));
  });

  for (const [name, doc] of Object.entries(fixtures)) {
    it(`${name} signs the pinned payload and hashes to the pinned hash`, () => {
      const spec = FluxAppSpecV9.fromSubmission(structuredClone(doc), { chain: Chain.MAIN, purpose: ValidationPurpose.INSPECTION });
      expect(spec.signingPayload()).to.equal(signed[name]?.signingPayload);
      expect(spec.contentHash()).to.equal(signed[name]?.contentHash);
    });
  }
});

describe('FluxAppSpecV9 — synthetic fixtures', () => {
  // Feature gating is on-chain (policy groups), so specs with telemetry/mesh
  // pass validation.
  for (const [name, doc] of Object.entries(fixtures)) {
    describe(name, () => {
      /** @type {FluxAppSpecV9} */
      /** @type {FluxAppSpecV9} */
    let spec;

      before(() => {
        spec = FluxAppSpecV9.fromSubmission(doc, { chain: Chain.MAIN, purpose: ValidationPurpose.INSPECTION });
      });

      it('is a valid private submission', () => {
        expect(FluxAppSpecV9.fromPrivateSubmission(structuredClone(doc), { chain: Chain.MAIN }).name).to.equal(doc.name);
      });

      it('constructs without error', () => {
        assert.isDefined(spec);
        expect(spec.version).to.equal(9);
        expect(spec.name).to.equal(doc.name);
        expect(spec.owner).to.equal(doc.owner);
      });

      it('serialization is idempotent', () => {
        // Re-ingest via fromCanonical — canonical is not a valid sparse
        // submission, so fromSubmission is the wrong entry point here.
        const first = spec.signingPayload();
        const roundtripped = FluxAppSpecV9.fromCanonical(spec.toCanonical(), { chain: Chain.MAIN });
        expect(roundtripped.signingPayload()).to.equal(first);
      });

      it('re-ingests its own wire form — the sparse path every real door uses', () => {
        // serialize() omits any field sitting at its default, on the promise
        // that the reader puts it back. The canonical round trip above cannot
        // test that promise: canonical omits nothing, so there is nothing to
        // restore. This is the path a node actually takes when it receives a
        // gossiped spec or reloads one from storage — and a field the wire form
        // drops while the submission rules still demand it produces a document
        // we ourselves reject.
        const wire = spec.serialize();
        const reingested = FluxAppSpecV9.deserialize(structuredClone(wire), { chain: Chain.MAIN });
        expect(reingested.contentHash()).to.equal(spec.contentHash());
      });

      it('contentHash is deterministic', () => {
        expect(spec.contentHash()).to.equal(spec.contentHash());
        const other = FluxAppSpecV9.fromSubmission(doc, { chain: Chain.MAIN, purpose: ValidationPurpose.INSPECTION });
        expect(spec.contentHash()).to.equal(other.contentHash());
      });

      it('reservableHostDiskGb sums each component across the spec', () => {
        const expected = Object.values(spec.components)
          .reduce((sum, c) => sum + c.reservableHostDiskGb(), 0);
        expect(spec.reservableHostDiskGb()).to.equal(expected);
      });

      it('components are accessible', () => {
        const components = spec.components;
        expect(Object.keys(components).length).to.be.at.least(1);
        for (const [compName, comp] of Object.entries(components)) {
          expect(comp.name).to.equal(compName);
          expect(comp.image).to.be.a('string');
          expect(comp.cpu).to.be.a('number');
          expect(comp.memory).to.be.a('number');
        }
      });
    });
  }

  describe('minimal', () => {
    it('has no loadBalancing', () => {
      const spec = FluxAppSpecV9.fromSubmission(fixtures.minimal, { chain: Chain.MAIN });
      const comp = Object.values(spec.components)[0];
      expect(comp?.loadBalancing).to.be.null;
    });
  });

  describe('httpLoadBalanced', () => {
    it('loadBalancing constructs HAProxyHttpLoadBalancer', () => {
      const spec = FluxAppSpecV9.fromSubmission(fixtures.httpLoadBalanced, { chain: Chain.MAIN });
      const comp = Object.values(spec.components)[0];
      const lb = comp?.loadBalancing?.['http'];
      assert.instanceOf(lb, HAProxyHttpLoadBalancer);
      expect(lb?.provider).to.equal('haproxy');
      expect(lb?.mode).to.equal('http');
      expect(lb?.customDomains).to.deep.equal(['myapp.com', 'www.myapp.com']);
      expect(lb?.managedCertificates).to.equal(true);
      expect(lb?.stickySessions?.cookieName).to.equal('APPSRV');
      expect(lb?.healthCheck?.path).to.equal('/health');
    });
  });

  describe('tcpLoadBalanced', () => {
    it('constructs HAProxyTcpLoadBalancer with no http-only fields', () => {
      const spec = FluxAppSpecV9.fromSubmission(fixtures.tcpLoadBalanced, { chain: Chain.MAIN });
      const comp = Object.values(spec.components)[0];
      const lb = comp?.loadBalancing?.['game'];
      assert.instanceOf(lb, HAProxyTcpLoadBalancer);
      expect(lb?.provider).to.equal('haproxy');
      expect(lb?.mode).to.equal('tcp');
      // tcp variant doesn't have these fields at all
      expect(lb).to.not.have.property('scheme');
      expect(lb).to.not.have.property('managedCertificates');
      expect(lb).to.not.have.property('backendTls');
    });
  });

  describe('multiComponent', () => {
    it('has 3 components', () => {
      const spec = FluxAppSpecV9.fromSubmission(fixtures.multiComponent, { chain: Chain.MAIN });
      expect(Object.keys(spec.components)).to.have.length(3);
    });

    it('answers the host ports each component binds, in component order', () => {
      const spec = FluxAppSpecV9.fromSubmission(fixtures.multiComponent, { chain: Chain.MAIN });
      /** @type {Record<string, number>} */
      const declared = { db: 35432, api: 33000, web: 31080 };
      expect(spec.hostPorts()).to.deep.equal(spec.componentNames().map((name) => declared[name]));
    });

    it('has dependsOn relationships', () => {
      const spec = FluxAppSpecV9.fromSubmission(fixtures.multiComponent, { chain: Chain.MAIN });
      const api = spec.getComponent('api');
      expect(api?.dependsOn).to.be.an('object');
      expect(api?.dependsOn?.['db']?.toCanonical()).to.deep.equal({ condition: 'healthy' });
    });

    it('has cross-component mount', () => {
      const spec = FluxAppSpecV9.fromSubmission(fixtures.multiComponent, { chain: Chain.MAIN });
      const api = spec.getComponent('api');
      assert.exists(api);
      const crossMounts = api.persistentStorage.crossComponentMounts;
      expect(Object.keys(crossMounts)).to.have.length(1);
      expect(crossMounts?.['/db-backups']?.sourceComponent).to.equal('db');
      expect(crossMounts?.['/db-backups']?.source).to.equal('db-backups');
    });

    it('has contacts', () => {
      const spec = FluxAppSpecV9.fromSubmission(fixtures.multiComponent, { chain: Chain.MAIN });
      expect(spec.contacts.email).to.deep.equal(['admin@myapp.com']);
    });

    it('has ETH owner', () => {
      const spec = FluxAppSpecV9.fromSubmission(fixtures.multiComponent, { chain: Chain.MAIN });
      expect(spec.owner.startsWith('0x')).to.be.true;
    });
  });

  describe('syncModes', () => {
    it('has all three sync modes', () => {
      const spec = FluxAppSpecV9.fromSubmission(fixtures.syncModes, { chain: Chain.MAIN });
      const leader = spec.getComponent('leader');
      const replicated = spec.getComponent('replicated');
      const bidir = spec.getComponent('bidirectional');
      expect(leader?.persistentStorage.sync?.mode).to.equal('activeStandby');
      expect(replicated?.persistentStorage.sync?.mode).to.equal('syncFirst');
      expect(bidir?.persistentStorage.sync?.mode).to.equal('sync');
    });

    it('has sync exclude patterns', () => {
      const spec = FluxAppSpecV9.fromSubmission(fixtures.syncModes, { chain: Chain.MAIN });
      const leader = spec.getComponent('leader');
      expect(leader?.persistentStorage.sync?.exclude).to.include('logs');
      expect(leader?.persistentStorage.sync?.exclude).to.include('*.tmp');
    });
  });

  describe('allOptionalFields', () => {
    /** @type {FluxAppSpecV9} */
    let spec;
    before(() => { spec = FluxAppSpecV9.fromSubmission(fixtures.allOptionalFields, { chain: Chain.MAIN, purpose: ValidationPurpose.INSPECTION }); });

    it('has placement with staticIp, dataCenter, geoAllow and geoDeny', () => {
      expect(spec.placement.staticIp).to.equal(true);
      expect(spec.placement.dataCenter).to.equal(true);
      expect(spec.placement.geoAllow).to.have.length(2);
      expect(spec.placement.geoDeny).to.have.length(1);
      expect(spec.placement.geoDeny?.[0]?.country).to.equal('CN');
    });

    it('has marketplace', () => {
      expect(spec.marketplace?.templateId).to.be.a('string');
      expect(spec.marketplace?.templateVersion).to.equal(2);
    });

    it('has swap configured', () => {
      const comp = spec.getComponent('app');
      expect(comp?.swapGb).to.equal(4);
    });

    it('has file mount', () => {
      const comp = spec.getComponent('app');
      assert.exists(comp);
      const mounts = comp.persistentStorage.mounts;
      const fileMount = Object.values(mounts).find((m) => m.type === 'file');
      assert.isDefined(fileMount);
      expect(fileMount.source).to.equal('config.yaml');
    });

    it('has entrypoint', () => {
      const comp = spec.getComponent('app');
      expect(comp?.entrypoint).to.deep.equal(['/usr/local/bin/dumb-init', '--']);
    });

    it('has init: false', () => {
      expect(spec.getComponent('app')?.init).to.equal(false);
    });

    it('has autoUpdate: false', () => {
      expect(spec.getComponent('app')?.autoUpdate).to.equal(false);
    });

    it('has shutdown config', () => {
      const shutdown = spec.getComponent('app')?.shutdown;
      expect(shutdown?.gracefulTimeout).to.equal(60);
      expect(shutdown).to.not.have.property('gracefulSignal');
      expect(shutdown).to.not.have.property('shutdownTimeout');
    });

    it('has container livenessProbe', () => {
      const hc = spec.getComponent('app')?.livenessProbe;
      expect(hc?.cmd[0]).to.equal('curl');
      expect(hc?.interval).to.equal(30);
    });

    it('has multiple LB entries including tcp', () => {
      const comp = spec.getComponent('app');
      const httpLb = comp?.loadBalancing?.['http'];
      const grpcLb = comp?.loadBalancing?.['grpc'];
      assert.instanceOf(httpLb, HAProxyHttpLoadBalancer);
      assert.instanceOf(grpcLb, HAProxyTcpLoadBalancer);
      expect(httpLb.mode).to.equal('http');
      expect(grpcLb.mode).to.equal('tcp');
      expect(httpLb.backendTls?.verify).to.equal('required');
    });
  });

  describe('cancellation', () => {
    it('has ttl 0', () => {
      const spec = FluxAppSpecV9.fromSubmission(fixtures.cancellation, { chain: Chain.MAIN });
      expect(spec.ttl).to.equal(0);
    });
  });

  describe('backendTlsVerifyNone', () => {
    it('has backendTls with verify none', () => {
      const spec = FluxAppSpecV9.fromSubmission(fixtures.backendTlsVerifyNone, { chain: Chain.MAIN });
      const comp = Object.values(spec.components)[0];
      const lb = comp?.loadBalancing?.['https'];
      assert.instanceOf(lb, HAProxyHttpLoadBalancer);
      expect(lb?.backendTls?.verify).to.equal('none');
    });
  });

  describe('telemetryDatadogUs1', () => {
    it('materializes site to datadoghq.com (default region)', () => {
      const spec = FluxAppSpecV9.fromSubmission(fixtures.telemetryDatadogUs1, { chain: Chain.MAIN, purpose: ValidationPurpose.INSPECTION });
      assert.isNotNull(spec.telemetry);
      expect(spec.telemetry?.provider).to.equal('datadog');
      assert.instanceOf(spec.telemetry, DatadogTelemetry);
      expect(spec.telemetry?.site).to.equal('datadoghq.com');
      expect(spec.telemetry?.apiKey).to.equal('dd-synthetic-us1-key');
    });
  });

  describe('telemetryDatadogEu', () => {
    it('preserves the explicit EU site', () => {
      const spec = FluxAppSpecV9.fromSubmission(fixtures.telemetryDatadogEu, { chain: Chain.MAIN, purpose: ValidationPurpose.INSPECTION });
      assert.isNotNull(spec.telemetry);
      expect(spec.telemetry?.provider).to.equal('datadog');
      assert.instanceOf(spec.telemetry, DatadogTelemetry);
      expect(spec.telemetry?.site).to.equal('datadoghq.eu');
      expect(spec.telemetry?.apiKey).to.equal('dd-synthetic-eu-key');
    });
  });

  describe('telemetryOtlpAgent', () => {
    it('materializes port to 4318 and resolves the agent component', () => {
      const spec = FluxAppSpecV9.fromSubmission(fixtures.telemetryOtlpAgent, { chain: Chain.MAIN });
      assert.isNotNull(spec.telemetry);
      expect(spec.telemetry?.provider).to.equal('otlp');
      assert.instanceOf(spec.telemetry, OtlpTelemetry);
      expect(spec.telemetry?.component).to.equal('otelagent');
      expect(spec.telemetry?.port).to.equal(4318);
      expect(spec.getComponent('otelagent')).to.not.be.undefined;
      expect(spec.validateSemantics({ encrypted: false })
        .filter((e) => e.path[0] === 'telemetry')).to.have.length(0);
    });
  });
});
