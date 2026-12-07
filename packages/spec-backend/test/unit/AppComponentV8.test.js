import assert from 'node:assert';
import { expect } from 'chai';
import { createRequire } from 'module';
import { AppComponentV8 } from '../../src/component/AppComponentV8.js';
import { ComponentPersistentStorage, Mount } from '@runonflux/flux-spec';
import { entryOf, firstOf, present } from './helpers/spec-test-helpers.js';

const require = createRequire(import.meta.url);
const specs = require('../../../spec/test/fixtures/production-specs.json');

describe('AppComponentV8', () => {
  const fixtures = specs.v8;
  const doc = firstOf(firstOf(fixtures).compose);
  /** @type {AppComponentV8} */
  let comp;

  before(() => {
    comp = AppComponentV8.deserialize(doc);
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

  it('maps repoauth → imageAuth', () => {
    expect(comp.imageAuth).to.equal(doc.repoauth);
  });

  it('does NOT have tiered field', () => {
    expect(doc).to.not.have.property('tiered');
  });

  it('does NOT have secrets field', () => {
    expect(doc).to.not.have.property('secrets');
  });

  it('toCanonical produces correct field order', () => {
    const canonical = comp.toCanonical();
    const keys = Object.keys(canonical);
    expect(firstOf(keys)).to.equal('name');
    expect(keys).to.not.include('tiered');
    expect(keys).to.not.include('secrets');
    expect(keys).to.include('repoauth');
  });

  it('constructs from all v8 fixtures', () => {
    for (const specDoc of fixtures) {
      for (const blob of specDoc.compose) {
        const c = AppComponentV8.deserialize(blob);
        expect(c.name).to.equal(blob.name);
        expect(c.cpu).to.equal(blob.cpu);
      }
    }
  });

  it('routes every port — a port with no custom domain gets an http entry with customDomains null', () => {
    let found = false;
    for (const specDoc of fixtures) {
      for (const blob of specDoc.compose) {
        const domains = blob.domains || [];
        const idx = (blob.ports || []).findIndex((_, i) => !domains[i] || domains[i] === '');
        if (idx === -1) continue;
        const c = AppComponentV8.deserialize(blob);
        const entry = c.loadBalancing[`tcp_${(blob.ports || [])[idx]}`];
        expect(entry, `${blob.name} port ${idx}`).to.not.be.undefined;
        assert(entry);
        expect(entry.provider).to.equal('haproxy');
        expect(entry.mode).to.equal('http');
        expect(entry.customDomains).to.be.null;
        found = true;
      }
    }
    expect(found, 'no v8 fixture with an empty-domain port').to.be.true;
  });

  it('splits a comma-joined legacy domain into individual, trimmed customDomains', () => {
    const blob = {
      ...doc, ports: [12345], containerPorts: [8080], domains: ['a.example.com, b.example.com'],
    };
    const c = AppComponentV8.deserialize(blob);
    expect(entryOf(c.loadBalancing, 'tcp_12345').customDomains).to.deep.equal(['a.example.com', 'b.example.com']);
  });

  it('keeps every host port when two of them publish one container port', () => {
    // Docker binds a container port to as many host ports as are asked for,
    // so every host port must survive.
    const c = AppComponentV8.deserialize({
      ...doc, ports: [34325, 35002, 37060, 39886], containerPorts: [25, 587, 587, 993],
    });
    expect(c.hostPorts()).to.deep.equal([34325, 35002, 37060, 39886]);
    expect(entryOf(c.ports, 'tcp_35002').toCanonical()).to.deep.equal({ containerPort: 587, hostPort: 35002, protocol: 'tcp' });
    expect(entryOf(c.ports, 'tcp_37060').toCanonical()).to.deep.equal({ containerPort: 587, hostPort: 37060, protocol: 'tcp' });
    expect(c.containerPorts()).to.deep.equal([25, 587, 993]);
  });

  it('names each loadBalancing entry for the port it routes', () => {
    // v9 matches a loadBalancing entry to a port by name, so two host ports on
    // one container port need two entries and two names.
    const c = AppComponentV8.deserialize({
      ...doc,
      ports: [34325, 35002, 37060, 39886],
      containerPorts: [25, 587, 587, 993],
      domains: ['', 'a.example.com', 'b.example.com', ''],
    });
    expect(Object.keys(c.loadBalancing)).to.deep.equal(['tcp_34325', 'tcp_35002', 'tcp_37060', 'tcp_39886']);
    expect(entryOf(c.loadBalancing, 'tcp_35002').customDomains).to.deep.equal(['a.example.com']);
    expect(entryOf(c.loadBalancing, 'tcp_37060').customDomains).to.deep.equal(['b.example.com']);
  });

  it('reports swap as 2GB — platform default FluxOS allocates per container', () => {
    expect(comp.swapGb).to.equal(2);
  });

  it('reservableHostDiskGb sums persistentStorage + imageReserve + platform swap', () => {
    expect(comp.reservableHostDiskGb()).to.equal(comp.persistentStorage.sizeGb + 10 + 2);
  });

  it('imageFitsRootFs is always true — legacy excludes the image from the flat rootFs floor', () => {
    expect(comp.rootFsIncludesImage).to.equal(false);
    expect(comp.imageFitsRootFs(50e9)).to.equal(true);
  });

  describe('containerData variants', () => {
    it('handles simple path', () => {
      const blob = { ...doc, containerData: '/app' };
      const c = AppComponentV8.deserialize(blob);
      expect(c.persistentStorage.sizeGb).to.equal(blob.hdd);
    });

    it('handles m: directory mount', () => {
      const mDoc = fixtures.find((s) =>
        s.compose.some((c) => c.containerData.includes('|m:')),
      );
      if (mDoc) {
        const blob = present(mDoc.compose.find((c) => c.containerData.includes('|m:')));
        const c = AppComponentV8.deserialize(blob);
        expect(c.name).to.equal(blob.name);
      }
    });

    it('handles f: file mount', () => {
      const fDoc = fixtures.find((s) =>
        s.compose.some((c) => c.containerData.includes('|f:')),
      );
      if (fDoc) {
        const blob = present(fDoc.compose.find((c) => c.containerData.includes('|f:')));
        const c = AppComponentV8.deserialize(blob);
        expect(c.name).to.equal(blob.name);
      }
    });
  });

  describe('shutdown (gracefulShutdownSec description token)', () => {
    const withDescription = (/** @type {string} */ description) =>
      AppComponentV8.deserialize({ ...doc, description });

    it('parses gracefulShutdownSec:<n> onto the v9 shutdown shape', () => {
      expect(present(withDescription('gracefulShutdownSec:30').shutdown).toCanonical())
        .to.deep.equal({ gracefulTimeout: 30 });
    });

    it('matches case-insensitively, tolerates = separator and surrounding prose', () => {
      expect(present(withDescription('My app. GRACEFULSHUTDOWNSEC = 45 end').shutdown).toCanonical())
        .to.deep.equal({ gracefulTimeout: 45 });
    });

    it('is null when the token is absent', () => {
      expect(withDescription('A plain app description').shutdown).to.equal(null);
      expect(withDescription('').shutdown).to.equal(null);
    });

    it('clamps above the 6h ceiling', () => {
      expect(present(withDescription('gracefulShutdownSec:99999').shutdown).toCanonical())
        .to.deep.equal({ gracefulTimeout: 21600 });
    });

    it('is null for a below-minimum or malformed value', () => {
      expect(withDescription('gracefulShutdownSec:0').shutdown).to.equal(null);
      expect(withDescription('gracefulShutdownSec:abc').shutdown).to.equal(null);
    });

    it('feeds appRequiresDaemonShutdown via the deployment (drives a plan)', () => {
      // The whole point of the token: a v8 component carrying it reads as a
      // graceful-shutdown app, so FluxOS builds it a plan and drains it.
      expect(withDescription('gracefulShutdownSec:20').shutdown).to.not.equal(null);
      expect(withDescription('no token here').shutdown).to.equal(null);
    });
  });

  // The layout a containerData string encodes is the same parts a v9 storage
  // declares, so the two compare part by part.
  describe('persistent storage, read from containerData', () => {
    const storageOf = (/** @type {string} */ containerData) => AppComponentV8.deserialize({ ...doc, containerData, hdd: 10 }, { composeNames: [doc.name] }).persistentStorage;

    it('holds its mounts as Mount objects with every default filled', () => {
      const mount = storageOf('/data|f:a.json:/a.json').mounts['/a.json'];
      expect(mount).to.be.instanceOf(Mount);
      assert(mount instanceof Mount);
      expect(mount.toCanonical()).to.include({ type: 'file', readOnly: false, contentRef: null });
    });

    it('equals the storage of the same string, and differs from another layout or sync mode', () => {
      expect(storageOf('g:/data|m:logs:/l').equals(storageOf('g:/data|m:logs:/l'))).to.equal(true);
      expect(storageOf('g:/data|m:logs:/l').equals(storageOf('g:/data|m:logs:/other'))).to.equal(false);
      expect(storageOf('g:/data|m:logs:/l').equals(storageOf('r:/data|m:logs:/l'))).to.equal(false);
      expect(storageOf('g:/data|ml:logs:/l').equals(storageOf('g:/data|m:logs:/l'))).to.equal(false);
    });

    it('equals a v9 storage declaring the same parts', () => {
      const legacy = storageOf('g:/data');
      const v9 = new ComponentPersistentStorage(ComponentPersistentStorage.withDefaults(legacy.serialize()));
      expect(legacy.equals(v9)).to.equal(true);
      expect(v9.equals(legacy)).to.equal(true);
    });
  });
});
