import { assert, expect } from 'chai';
import { createRequire } from 'module';
import {
  FluxAppSpecV9, Chain, UpdatePolicy,
} from '@runonflux/flux-spec';
import { fromLegacy } from '../../src/conversion/fromLegacy.js';
import { REGION_NAME_COUNT } from '../helpers/regionResolver.js';
import { parseContainerData } from '../../src/conversion/containerData.js';
import {
  FluxAppSpecV1, FluxAppSpecV2, FluxAppSpecV3,
  FluxAppSpecV4, FluxAppSpecV5, FluxAppSpecV6,
  FluxAppSpecV7, FluxAppSpecV8,
} from '../../src/index.js';

const require = createRequire(import.meta.url);
const rawSpecs = require('../../../spec/test/fixtures/production-specs.json');
const messages = require('../../../spec/test/fixtures/production-messages.json');

/**
 * The first element of a list the corpus or a conversion holds at least one of.
 * @template T
 * @param {readonly T[]} list
 * @returns {T}
 */
function first(list) {
  const [value] = list;
  assert.exists(value, 'a first element');
  return value;
}

/**
 * A converted component, which the conversion names.
 * @param {{components: Record<string, import('@runonflux/flux-spec').AppComponentV9Wire>}} spec
 * @param {string} name
 */
function componentOf(spec, name) {
  const component = spec.components[name];
  assert.exists(component, `a component ${name}`);
  return component;
}

// v8 has two wire variants: cleartext (handled by FluxAppSpecV8) and
// encrypted (handled by SealedSpecV8). fromLegacy only converts
// cleartext specs to v9 — encrypted specs can't be converted without
// decrypting their components first, which fromLegacy doesn't do. Filter
// the fixture set accordingly so these conversion tests operate on the
// subset they actually support.
const specs = {
  ...rawSpecs,
  v8: rawSpecs.v8.filter(
    (s) => typeof s.enterprise !== 'string' || s.enterprise === '',
  ),
};

// ── containerData parsing ────────────────────────────────────────────

// Converting a legacy spec needs the region vocabulary; without it a region pin
// is reported unresolved rather than widening to its country. Registered for the
// whole file, because three separate top-level describes here call fromLegacy
// and a hook inside one of them leaves the other two without it.

describe('parseContainerData', () => {
  it('refuses a component index that names no component', () => {
    for (const ref of ['c:-1:sub:/shared', 'cf:-1:conf:/shared/app.conf']) {
      expect(() => parseContainerData(`/data|${ref}`, 1, ['a', 'b'], 1), ref).to.throw(/Invalid component index/);
    }
    expect(parseContainerData('/data|c:0:sub:/shared', 1, ['a', 'b'], 1).persistentStorage.crossComponentMounts['/shared'])
      .to.deep.equal({ sourceComponent: 'a', source: 'sub', destination: '/shared' });
  });

  it('writes a destination as docker mounts it: no trailing slash, no empty or dot segment', () => {
    const { persistentStorage } = parseContainerData('/var/www/html/|m:logs:/data//./log/', 10, [], 0);
    expect(Object.keys(persistentStorage.mounts)).to.deep.equal(['/var/www/html', '/data/log']);
    expect(Object.values(persistentStorage.mounts).map((m) => m.destination))
      .to.deep.equal(['/var/www/html', '/data/log']);
  });

  it('parses simple path', () => {
    const { persistentStorage } = parseContainerData('/data', 50, [], 0);
    expect(persistentStorage.sizeGb).to.equal(50);
    expect(persistentStorage.rootFsGb).to.equal(10);
    expect(persistentStorage.mounts).to.deep.equal({
      '/data': { source: 'appdata', destination: '/data' },
    });
    expect(persistentStorage.sync).to.be.null;
  });

  it('parses sync flag g: \u2192 activeStandby', () => {
    const { persistentStorage } = parseContainerData('g:/data', 30, [], 0);
    expect(persistentStorage.sync?.mode).to.equal('activeStandby');
    expect(persistentStorage.mounts['/data']).to.deep.equal({
      source: 'appdata', destination: '/data',
    });
  });

  it('parses sync flag r: \u2192 syncFirst', () => {
    const { persistentStorage } = parseContainerData('r:/primary', 10, [], 0);
    expect(persistentStorage.sync?.mode).to.equal('syncFirst');
  });

  it('parses sync flag s: \u2192 sync', () => {
    const { persistentStorage } = parseContainerData('s:/app', 10, [], 0);
    expect(persistentStorage.sync?.mode).to.equal('sync');
  });

  it('parses m: directory mount', () => {
    const { persistentStorage } = parseContainerData(
      '/data|m:logs:/var/log', 50, [], 0,
    );
    expect(persistentStorage.mounts).to.deep.equal({
      '/data': { source: 'appdata', destination: '/data' },
      '/var/log': { source: 'logs', destination: '/var/log' },
    });
  });

  it('parses f: file mount', () => {
    const { persistentStorage } = parseContainerData(
      '/data|f:config.yaml:/etc/app.yaml', 50, [], 0,
    );
    expect(persistentStorage.mounts['/etc/app.yaml']).to.deep.equal({
      source: 'config.yaml', destination: '/etc/app.yaml', type: 'file',
    });
  });

  it('parses cross-component mount (index-based)', () => {
    const names = ['web', 'db'];
    const { persistentStorage } = parseContainerData(
      '/data|0:/shared', 50, names, 1,
    );
    // 0 resolves to 'web'; a sibling's primary is its appdata, whatever path
    // it mounts there
    expect(persistentStorage.crossComponentMounts).to.deep.equal({
      '/shared': { sourceComponent: 'web', source: 'appdata', destination: '/shared' },
    });
  });

  it('parses c: cross-component directory mount', () => {
    const names = ['web', 'db'];
    const { persistentStorage } = parseContainerData(
      '/data|c:0:backups:/backups', 50, names, 1,
    );
    expect(persistentStorage.crossComponentMounts).to.deep.equal({
      '/backups': { sourceComponent: 'web', source: 'backups', destination: '/backups' },
    });
  });

  it('parses cf: cross-component file mount', () => {
    const names = ['web', 'db'];
    const { persistentStorage } = parseContainerData(
      '/data|cf:0:cert.pem:/etc/ssl/cert.pem', 50, names, 1,
    );
    expect(persistentStorage.crossComponentMounts).to.deep.equal({
      '/etc/ssl/cert.pem': { sourceComponent: 'web', source: 'cert.pem', destination: '/etc/ssl/cert.pem', type: 'file' },
    });
  });

  it('parses a valid sibling reference (component 1 \u2192 0)', () => {
    const names = ['game', 'steamcmd'];
    const { persistentStorage } = parseContainerData(
      'g:/app/game|0:/steamcmd/game', 50, names, 1,
    );
    expect(persistentStorage.sync?.mode).to.equal('activeStandby');
    expect(persistentStorage.mounts['/app/game']).to.deep.equal({
      source: 'appdata', destination: '/app/game',
    });
    expect(persistentStorage.crossComponentMounts['/steamcmd/game']?.sourceComponent).to.equal('game');
  });

  // ── ml: a directory that does not replicate ─────────────────────────
  //
  // A legacy component's volume root is its syncthing folder, so every other
  // mount form costs the cluster a copy per instance. `ml:` is how a spec says
  // a directory is scratch - a game's content, a build cache. v9 says it as a
  // pattern in `persistentStorage.sync.exclude`, and that is what this parses to.

  it('parses ml: as a mount plus an anchored exclusion', () => {
    const { persistentStorage } = parseContainerData('g:/data|ml:cache:/steam', 50, [], 0);
    expect(persistentStorage.mounts['/steam']).to.deep.equal({
      source: 'cache', destination: '/steam',
    });
    expect(persistentStorage.sync).to.deep.equal({ mode: 'activeStandby', exclude: ['/cache'] });
  });

  it('excludes nothing for m: or f:', () => {
    // The control. Without it, an exclusion applied to every named mount would
    // pass the case above.
    const { persistentStorage } = parseContainerData(
      'g:/data|m:logs:/var/log|f:a.json:/a.json', 50, [], 0,
    );
    expect(persistentStorage.sync).to.deep.equal({ mode: 'activeStandby', exclude: [] });
  });

  it('carries every ml: segment, at any position among the non-primary ones', () => {
    const { persistentStorage } = parseContainerData(
      'g:/data|ml:a:/x|m:logs:/l|ml:b:/y', 50, [], 0,
    );
    expect(Object.keys(persistentStorage.mounts)).to.deep.equal(['/data', '/x', '/l', '/y']);
    expect(persistentStorage.sync?.exclude).to.deep.equal(['/a', '/b']);
  });

  it('leaves a component that replicates nothing with no exclusions to make', () => {
    const { persistentStorage } = parseContainerData('/data|ml:cache:/steam', 50, [], 0);
    expect(persistentStorage.mounts['/steam']?.source).to.equal('cache');
    expect(persistentStorage.sync).to.be.null;
  });

  it('refuses an ml: name syncthing would read as another', () => {
    for (const name of ['a[b', 'a]b', 'a{b', 'a}b', 'a\\b', 'a\tb', ' lead', 'trail ']) {
      expect(() => parseContainerData(`g:/data|ml:${name}:/x`, 50, [], 0), JSON.stringify(name)).to.throw('may not contain');
      expect(() => parseContainerData(`g:/data|m:${name}:/x`, 50, [], 0), `m: ${JSON.stringify(name)}`).to.not.throw();
    }
    expect(() => parseContainerData('g:/data|ml:a b!:/x', 50, [], 0)).to.not.throw();
  });

  it('refuses ml: as the primary mount', () => {
    // Pinned on its own rather than inherited from the arity check: the primary
    // is what carries the component's sync mode, so a local primary would be a
    // component with no replicated storage at all - which a flagless primary
    // already says.
    expect(() => parseContainerData('ml:cache:/steam', 50, [], 0))
      .to.throw('Invalid primary mount syntax');
  });

  it('refuses an ml: segment that is not three parts', () => {
    expect(() => parseContainerData('/data|ml:/steam', 50, [], 0))
      .to.throw('Invalid local directory mount syntax');
    expect(() => parseContainerData('/data|ml:a:b:/steam', 50, [], 0))
      .to.throw('Invalid local directory mount syntax');
  });

  it('holds an ml: subdir to the same names as m:', () => {
    expect(() => parseContainerData('/data|ml:appdata:/steam', 50, [], 0)).to.throw();
    expect(() => parseContainerData('/data|ml:cache:steam', 50, [], 0)).to.throw();
  });

  it('counts an ml: subdir in the duplicate check', () => {
    expect(() => parseContainerData('/data|m:cache:/a|ml:cache:/b', 50, [], 0))
      .to.throw();
  });

  it('handles empty containerData', () => {
    const { persistentStorage } = parseContainerData('', 5, [], 0);
    expect(persistentStorage.mounts).to.deep.equal({
      '/data': { source: 'appdata', destination: '/data' },
    });
  });

  it('an explicit name may repeat the primary path\'s last segment', () => {
    // The primary's host directory is not named after its path, so nothing
    // for an explicit name to collide with.
    const { persistentStorage } = parseContainerData(
      '/data|m:data:/other', 50, [], 0,
    );
    expect(persistentStorage.mounts['/data']?.source).to.equal('appdata');
    expect(persistentStorage.mounts['/other']?.source).to.equal('data');
  });

  // Strictness: everything the production mount parser and volume constructor
  // reject must throw here too, or nodes running this parser become the only
  // place on the network that installs invalid specs.

  it('rejects a self-reference (component 0 \u2192 0)', () => {
    const names = ['game', 'steamcmd'];
    expect(() => parseContainerData(
      'g:/app/game|0:/steamcmd/game', 50, names, 0,
    )).to.throw('Component 0 cannot reference component 0');
  });

  it('rejects a forward reference', () => {
    expect(() => parseContainerData(
      '/data|1:/shared', 50, ['web', 'db'], 0,
    )).to.throw('Component 0 cannot reference component 1');
  });

  it('rejects a sync flag on a non-primary segment', () => {
    expect(() => parseContainerData(
      '/data|g:/db', 50, [], 0,
    )).to.throw('Unknown mount syntax at index 1: g:/db');
  });

  it('rejects a plain path as a non-primary segment', () => {
    expect(() => parseContainerData(
      '/data|/other', 50, [], 0,
    )).to.throw('Unknown mount syntax at index 1: /other');
  });

  it('rejects an index reference as the primary segment', () => {
    expect(() => parseContainerData(
      '0:/rainloop/data', 50, ['a', 'b'], 1,
    )).to.throw('Invalid primary mount syntax: 0:/rainloop/data');
  });

  it('rejects extra arity on the primary segment', () => {
    expect(() => parseContainerData(
      'g:/listmonk/uploads:rw', 50, [], 0,
    )).to.throw('Invalid primary mount syntax: g:/listmonk/uploads:rw');
  });

  it('rejects extra arity on a component reference', () => {
    expect(() => parseContainerData(
      '/data|0:/etc/localtime:ro', 50, ['a', 'b'], 1,
    )).to.throw('Invalid component reference syntax: 0:/etc/localtime:ro');
  });

  it('rejects wrong arity on directory and file mounts', () => {
    expect(() => parseContainerData('/data|m:logs', 50, [], 0))
      .to.throw('Invalid directory mount syntax');
    expect(() => parseContainerData('/data|f:a:b:/c', 50, [], 0))
      .to.throw('Invalid file mount syntax');
  });

  it('rejects relative and traversal paths', () => {
    expect(() => parseContainerData('data', 50, [], 0))
      .to.throw('Mount path must be absolute');
    expect(() => parseContainerData('/data|m:logs:/var/../etc', 50, [], 0))
      .to.throw('directory traversal');
  });

  it('rejects reserved and invalid mount names', () => {
    expect(() => parseContainerData('/data|m:appdata:/x', 50, [], 0))
      .to.throw('reserved name');
    expect(() => parseContainerData('/data|m:bad*name:/x', 50, [], 0))
      .to.throw('invalid characters');
  });

  it('rejects duplicate destinations after canonicalization', () => {
    expect(() => parseContainerData('/data|m:other:/data/', 50, [], 0))
      .to.throw('Duplicate container paths found: /data');
  });

  it('rejects duplicate explicit mount names', () => {
    expect(() => parseContainerData('/data|m:logs:/a|m:logs:/b', 50, [], 0))
      .to.throw('Duplicate subdirectory/filename found: logs');
  });

  it('rejects an empty segment', () => {
    expect(() => parseContainerData('/data||m:logs:/l', 50, [], 0))
      .to.throw('Invalid mount definition at index 1');
  });
});

describe('parseContainerData — the platform\'s entries at the volume root', () => {
  it('refuses every platform entry, and the earlier per-operation staging shape, as a mount name', () => {
    const platform = [
      'backup', '.stfolder', '.stignore', 'lost+found', '.flux-op', 'io.runonflux',
      '.flux-op-0f1e2d3c-4b5a-4978-8877-66554433aabb',
    ];
    for (const name of platform) {
      expect(() => parseContainerData(`/data|m:${name}:/x`, 50, [], 0), name)
        .to.throw(`reserved name: ${name}`);
      expect(() => parseContainerData(`/data|c:0:${name}:/x`, 50, ['a', 'b'], 1), name)
        .to.throw(`reserved name: ${name}`);
    }
  });

  it('leaves the owner every name the platform does not use', () => {
    // 'backups' is on chain 11 times as an explicit mount, and a name that
    // merely starts with the staging prefix was never the platform's.
    for (const name of ['backups', '.flux-op-backups', '.flux-op-not-an-id', 'data']) {
      const { persistentStorage } = parseContainerData(`/data|m:${name}:/x`, 50, [], 0);
      expect(persistentStorage.mounts['/x']?.source, name).to.equal(name);
    }
  });
});

// ── fromLegacy() ─────────────────────────────────────────────────────
// Note: convertGeolocation has its own dedicated test file at geolocation.test.js

describe('fromLegacy', () => {
  describe('v8 → v9', () => {
    it('converts all v8 production fixtures', () => {
      for (const doc of specs.v8) {
        const oldSpec = FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
        const { spec } = fromLegacy(oldSpec, { confirmationHeight: doc.height });
        expect(spec.version).to.equal(9);
        expect(spec.name).to.equal(doc.name.toLowerCase());
        expect(spec.owner).to.equal(doc.owner);
      }
    });

    it('converts components with correct field mapping', () => {
      const doc = first(specs.v8);
      const oldSpec = FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
      const { spec } = fromLegacy(oldSpec, { confirmationHeight: doc.height });

      const compName = first(doc.compose).name.toLowerCase();
      const v9Comp = componentOf(spec, compName);
      expect(v9Comp.image).to.equal(first(doc.compose).repotag);
      expect(v9Comp.memory).to.equal(first(doc.compose).ram);
      expect(v9Comp.cpu).to.equal(first(doc.compose).cpu);
    });

    it('sets persistentStorage from hdd', () => {
      const doc = first(specs.v8);
      const oldSpec = FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
      const { spec } = fromLegacy(oldSpec, { confirmationHeight: doc.height });

      const comp = first(Object.values(spec.components));
      expect(comp.persistentStorage?.sizeGb).to.equal(first(doc.compose).hdd);
      expect(comp.rootFsGb).to.equal(10);
    });

    // The field is `swapGb`.
    it('carries the swap the legacy component reserves', () => {
      const doc = first(specs.v8);
      const oldSpec = FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
      const { spec } = fromLegacy(oldSpec, { confirmationHeight: doc.height });

      const legacyComp = first(Object.values(oldSpec.components));
      const comp = first(Object.values(spec.components));
      expect(legacyComp.swapGb).to.equal(2);
      expect(comp.swapGb).to.equal(legacyComp.swapGb);
    });

    it('converts to the host disk the app reserves today', () => {
      const doc = first(specs.v8);
      const oldSpec = FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
      const { spec } = fromLegacy(oldSpec, { confirmationHeight: doc.height });

      // Any dropped resource field moves this, not just swap. Summed off the
      // sparse draft, where an omitted field really is absent.
      const draftHostDisk = Object.values(spec.components).reduce(
        (total, c) => total
          + ((c.persistentStorage && c.persistentStorage.sizeGb) || 0)
          + (c.rootFsGb || 0)
          + (c.swapGb || 0),
        0,
      );
      expect(draftHostDisk).to.equal(oldSpec.resourceTotals()?.hostDiskGb);
    });

    it('converts ports to named tcp entries (no UDP doubling)', () => {
      const doc = first(specs.v8);
      const oldSpec = FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
      const { spec } = fromLegacy(oldSpec, { confirmationHeight: doc.height });

      const comp = first(Object.values(spec.components));
      const blob = first(doc.compose);
      for (let i = 0; i < blob.ports.length; i++) {
        const cp = blob.containerPorts[i];
        const hp = blob.ports[i];
        expect(comp.ports?.[`tcp_${hp}`]).to.deep.equal({ containerPort: cp, hostPort: hp });
        expect(comp.ports?.[`udp_${cp}`]).to.be.undefined;
      }
    });

    it('converts a component sharing a file from another into a spec v9 takes', () => {
      const doc = structuredClone(first(specs.v8));
      const component = first(doc.compose);
      doc.compose = [
        { ...component, name: 'web', ports: [31000], containerPorts: [80], domains: [''], containerData: '/data|f:app.conf:/app.conf' },
        { ...component, name: 'api', ports: [31001], containerPorts: [80], domains: [''], containerData: '/own|cf:0:app.conf:/shared.conf' },
      ];
      const { spec } = fromLegacy(FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN }), { confirmationHeight: doc.height });

      expect(componentOf(spec, 'api').persistentStorage?.crossComponentMounts).to.deep.equal({
        '/shared.conf': { sourceComponent: 'web', source: 'app.conf', destination: '/shared.conf' },
      });
      expect(() => FluxAppSpecV9.fromSubmission({ ...spec, contacts: { email: ['ops@example.com'] } }, { chain: Chain.MAIN })).to.not.throw();
    });

    it('converts two host ports on one container port into two v9 ports', () => {
      // A v9 port name has to be unique per port, not per container port, or
      // the conversion hands the owner a draft with a container missing a
      // published port they are paying for.
      const doc = structuredClone(first(specs.v8));
      doc.compose = [{
        ...first(doc.compose), ports: [34325, 35002, 37060, 39886], containerPorts: [25, 587, 587, 993], domains: ['', '', '', ''],
      }];
      const { spec } = fromLegacy(FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN }), { confirmationHeight: doc.height });
      const comp = first(Object.values(spec.components));
      expect(Object.keys(comp.ports ?? {})).to.have.lengthOf(4);
      expect(comp.ports?.['tcp_35002']).to.deep.equal({ containerPort: 587, hostPort: 35002 });
      expect(comp.ports?.['tcp_37060']).to.deep.equal({ containerPort: 587, hostPort: 37060 });
    });

    it('converts environmentParameters to env object', () => {
      const doc = first(specs.v8);
      const oldSpec = FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
      const { spec } = fromLegacy(oldSpec, { confirmationHeight: doc.height });

      const comp = first(Object.values(spec.components));
      for (const entry of first(doc.compose).environmentParameters) {
        const [key = '', ...rest] = entry.split('=');
        expect(comp.env?.[key]).to.equal(rest.join('='));
      }
    });

    it('keeps a variable named with dots and hyphens, and drops one v9 cannot name', () => {
      const doc = structuredClone(first(specs.v8));
      doc.compose = [{
        ...first(doc.compose), environmentParameters: ['discovery.type=single-node', 'my-setting=1', 'has space=x'],
      }];
      const { spec, warnings } = fromLegacy(FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN }), { confirmationHeight: doc.height });
      const comp = first(Object.values(spec.components));
      expect(comp.env).to.deep.equal({ 'discovery.type': 'single-node', 'my-setting': '1' });
      expect(warnings.join(' ')).to.match(/dropped invalid env key "has space"/);
      expect(() => FluxAppSpecV9.fromSubmission({ ...spec, contacts: { email: ['ops@example.com'] } }, { chain: Chain.MAIN })).to.not.throw();
    });

    it('converts contacts with F_S_CONTACTS to storageRef', () => {
      const doc = first(specs.v8);
      const oldSpec = FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
      const { spec } = fromLegacy(oldSpec, { confirmationHeight: doc.height });

      expect(spec.contacts?.storageRef).to.include('storage.runonflux.io');
    });

    it('converts expire to ttl at the block rate in force at that height', () => {
      // Read from `blockSecondsAt` rather than re-derived here: the rates are
      // pinned against literals once, in the spec package's expiry tests.
      const doc = first(specs.v8);
      const oldSpec = FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
      const { spec } = fromLegacy(oldSpec, { confirmationHeight: doc.height });

      expect(spec.ttl).to.equal(doc.expire * Chain.MAIN.blockSecondsAt(doc.height));
    });

    it('refuses to convert a stated term without the height it was confirmed at', () => {
      const oldSpec = FluxAppSpecV8.deserialize(first(specs.v8), { chain: Chain.MAIN });

      expect(() => fromLegacy(oldSpec)).to.throw(/confirmationHeight is required/);
    });

    it('converts the same expire differently either side of the fork', () => {
      // The control: a conversion that ignored the height would give one answer
      // for both, and one that read only its own constant would give the same.
      const doc = first(specs.v8);
      const oldSpec = FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
      const fork = 2_020_000;
      const before = fromLegacy(oldSpec, { confirmationHeight: fork - 1 }).spec.ttl;
      const after = fromLegacy(oldSpec, { confirmationHeight: fork }).spec.ttl;

      expect(before).to.equal(doc.expire * 120);
      expect(after).to.equal(doc.expire * 30);
      expect(before).to.not.equal(after);
    });

    it('does not emit a network field (v9 dropped network in favor of implicit isolated mode)', () => {
      const doc = first(specs.v8);
      const oldSpec = FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
      const { spec } = fromLegacy(oldSpec, { confirmationHeight: doc.height });
      expect(spec).to.not.have.property('network');
    });

    it('creates loadBalancing with managedCertificates for non-empty domains', () => {
      const doc = specs.v8.find((s) =>
        s.compose.some((c) => c.domains && c.domains.some((d) => d && d !== '')),
      );
      if (!doc) return; // skip if no fixture has domains
      const oldSpec = FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
      const { spec } = fromLegacy(oldSpec, { confirmationHeight: doc.height });

      const comp = first(Object.values(spec.components));
      const blob = first(doc.compose);
      const domain = blob.domains.find((d) => d && d !== '');
      if (domain) {
        const hp = blob.ports[blob.domains.indexOf(domain)];
        const lb = comp.loadBalancing?.[`tcp_${hp}`];
        assert.exists(lb);
        expect(lb.provider).to.equal('haproxy');
        expect(lb.mode).to.equal('http');
        expect('customDomains' in lb ? lb.customDomains : undefined).to.deep.equal([domain]);
        expect('managedCertificates' in lb ? lb.managedCertificates : undefined).to.equal(true);
      }
    });

    it('routes every port even with empty domain strings, with customDomains null', () => {
      const doc = specs.v8.find((s) =>
        first(s.compose).ports && first(s.compose).ports.length
        && first(s.compose).domains && first(s.compose).domains.every((d) => !d || d === ''),
      );
      if (!doc) return;
      const oldSpec = FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
      const { spec } = fromLegacy(oldSpec, { confirmationHeight: doc.height });

      const comp = first(Object.values(spec.components));
      const entries = Object.values(comp.loadBalancing ?? {});
      expect(entries.length).to.be.greaterThan(0);
      entries.forEach((lb) => expect('customDomains' in lb ? lb.customDomains : undefined).to.be.null);
    });

    it('creates loadBalancing only on the tcp port entry', () => {
      const doc = specs.v8.find((s) =>
        s.compose.some((c) => c.domains && c.domains.some((d) => d && d !== '')),
      );
      if (!doc) return;
      const oldSpec = FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
      const { spec } = fromLegacy(oldSpec, { confirmationHeight: doc.height });

      const comp = first(Object.values(spec.components));
      if (comp.loadBalancing) {
        for (const key of Object.keys(comp.loadBalancing)) {
          expect(key).to.match(/^tcp_/);
        }
      }
    });

    it('omits placement when all defaults (no staticip, no datacenter, no geo)', () => {
      const doc = specs.v8.find((s) => !s.staticip && !Reflect.get(s, 'datacenter'));
      if (!doc) return;
      const oldSpec = FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
      const { spec } = fromLegacy(oldSpec, { confirmationHeight: doc.height });

      // Sparse: placement omitted entirely when all values are defaults
      expect(spec.placement).to.be.undefined;
    });

    it('includes placement when staticip or datacenter is set', () => {
      const doc = specs.v8.find((s) => s.staticip || Reflect.get(s, 'datacenter'));
      if (!doc) return;
      const oldSpec = FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
      const { spec } = fromLegacy(oldSpec, { confirmationHeight: doc.height });

      expect(spec.placement).to.exist;
      if (doc.staticip) expect(spec.placement?.staticIp).to.be.true;
      if (Reflect.get(doc, 'datacenter')) expect(spec.placement?.dataCenter).to.be.true;
    });

    it('omits contacts field for empty contacts array (user must add before signing)', () => {
      const doc = specs.v8.find((s) => !s.contacts || s.contacts.length === 0);
      if (!doc) return;
      const oldSpec = FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
      const { spec, warnings } = fromLegacy(oldSpec, { confirmationHeight: doc.height });
      // contacts is required in v9; fromLegacy omits the field rather than
      // emitting null, so the submission schema reports a clean "Required"
      // error and prompts the user to add contacts.
      expect(spec.contacts).to.be.undefined;
      expect(warnings.some((w) => w.startsWith('contacts:'))).to.be.true;
    });

    it('omits marketplace (sparse output, default is null)', () => {
      const doc = first(specs.v8);
      const oldSpec = FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
      const { spec } = fromLegacy(oldSpec, { confirmationHeight: doc.height });
      expect(spec.marketplace).to.be.undefined;
    });

    it('warns when nodes are non-empty', () => {
      const doc = { ...first(specs.v8), nodes: ['10.0.0.1', '10.0.0.2'] };
      const oldSpec = FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
      const { warnings } = fromLegacy(oldSpec, { confirmationHeight: doc.height });
      expect(warnings.some((w) => w.includes('Node whitelist'))).to.be.true;
    });

    // A legacy node publishes every port on tcp and udp; the conversion keeps
    // tcp, so the owner is told before signing.
    it('warns, for each component with ports, that its UDP bindings are dropped', () => {
      const doc = first(specs.v8);
      const oldSpec = FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
      const { spec, warnings } = fromLegacy(oldSpec, { confirmationHeight: doc.height });
      const withPorts = doc.compose.filter((comp) => comp.ports.length > 0).map((comp) => comp.name);
      expect(withPorts).to.not.be.empty;
      for (const name of withPorts) {
        const { ports } = componentOf(spec, name);
        assert.exists(ports, name);
        expect(Object.values(ports).every((port) => (port.protocol ?? 'tcp') === 'tcp'), name).to.be.true;
        expect(warnings, name).to.include(`${name}: ports converted as TCP only. If your app requires UDP, edit port entries before signing.`);
      }
    });
  });

  describe('v7 → v9', () => {
    it('converts v7 production fixtures without secrets', () => {
      for (const doc of specs.v7) {
        const hasSecrets = doc.compose && doc.compose.some((c) => c.secrets && c.secrets !== '');
        // Specs whose components reference themselves or a later component
        // (one production fixture does) are rejected network-wide and
        // must refuse to convert the same way.
        const hasInvalidRef = doc.compose && doc.compose.some(
          (c, i) => (c.containerData || '').split('|').some((seg) => {
            const ref = seg.match(/^(\d+):/);
            return ref && parseInt(ref[1] ?? '', 10) >= i;
          }),
        );
        const oldSpec = FluxAppSpecV7.deserialize(doc, { chain: Chain.MAIN });
        if (hasSecrets) {
          expect(() => fromLegacy(oldSpec, { confirmationHeight: doc.height })).to.throw('secrets');
          continue;
        }
        if (hasInvalidRef) {
          expect(() => fromLegacy(oldSpec, { confirmationHeight: doc.height })).to.throw('cannot reference component');
          continue;
        }
        const { spec } = fromLegacy(oldSpec, { confirmationHeight: doc.height });
        expect(spec.version).to.equal(9);
        expect(spec.name).to.equal(doc.name.toLowerCase());
      }
    });

    it('handles sync modes from containerData', () => {
      const doc = specs.v7.find((s) =>
        s.compose.some((c) => c.containerData.startsWith('g:')),
      );
      if (doc) {
        const oldSpec = FluxAppSpecV7.deserialize(doc, { chain: Chain.MAIN });
        const { spec } = fromLegacy(oldSpec, { confirmationHeight: doc.height });
        const comp = first(Object.values(spec.components));
        expect(comp.persistentStorage?.sync?.mode).to.equal('activeStandby');
      }
    });

    it('converts pre-fork expire at 120s per block (clamped to 1 year)', () => {
      // h:1958598 — before PON fork at 2020000
      const doc = specs.v7.find((s) => s.height < 2020000 && s.expire);
      if (doc) {
        expect(doc.height).to.be.below(2020000);
        const oldSpec = FluxAppSpecV7.deserialize(doc, { chain: Chain.MAIN });
        const { spec, warnings } = fromLegacy(oldSpec, { confirmationHeight: doc.height });
        // Raw conversion may exceed v9's 1-year max (31536000); clamp applies.
        const raw = doc.expire * 120;
        if (raw > 31536000) {
          expect(spec.ttl).to.equal(31536000);
          expect(warnings.some((w) => w.startsWith('ttl:'))).to.be.true;
        } else {
          expect(spec.ttl).to.equal(raw);
        }
      }
    });

    it('converts post-fork expire at 30s per block (clamped to 1 year)', () => {
      const doc = specs.v7.find((s) => s.height >= 2020000 && s.expire);
      if (doc) {
        const oldSpec = FluxAppSpecV7.deserialize(doc, { chain: Chain.MAIN });
        const { spec, warnings } = fromLegacy(oldSpec, { confirmationHeight: doc.height });
        const raw = doc.expire * 30;
        if (raw > 31536000) {
          expect(spec.ttl).to.equal(31536000);
          expect(warnings.some((w) => w.startsWith('ttl:'))).to.be.true;
        } else {
          expect(spec.ttl).to.equal(raw);
        }
      }
    });
  });

  describe('v6 → v9', () => {
    it('converts all v6 production fixtures', () => {
      for (const doc of specs.v6) {
        const oldSpec = FluxAppSpecV6.deserialize(doc, { chain: Chain.MAIN });
        const { spec } = fromLegacy(oldSpec, { confirmationHeight: doc.height });
        expect(spec.version).to.equal(9);
      }
    });
  });

  describe('v5 → v9', () => {
    it('converts all v5 production fixtures', () => {
      for (const doc of specs.v5) {
        const oldSpec = FluxAppSpecV5.deserialize(doc, { chain: Chain.MAIN });
        const { spec } = fromLegacy(oldSpec);
        expect(spec.version).to.equal(9);
      }
    });

    it('converts geolocation DSL into placement.geoAllow/geoDeny', () => {
      const doc = specs.v5.find((s) => s.geolocation && s.geolocation.length > 0);
      if (doc) {
        const oldSpec = FluxAppSpecV5.deserialize(doc, { chain: Chain.MAIN });
        const { spec } = fromLegacy(oldSpec);
        // placement included because geolocation is non-empty
        expect(spec.placement).to.exist;
        const hasGeo = spec.placement?.geoAllow !== undefined || spec.placement?.geoDeny !== undefined;
        expect(hasGeo).to.be.true;
      }
    });
  });

  describe('v4 → v9', () => {
    it('converts all v4 production fixtures', () => {
      for (const doc of specs.v4) {
        const oldSpec = FluxAppSpecV4.deserialize(doc, { chain: Chain.MAIN });
        const { spec } = fromLegacy(oldSpec);
        expect(spec.version).to.equal(9);
      }
    });

    it('converts a v4 spec (no expire field) to the default lifetime the chain gives it', () => {
      // 22,000 blocks at the 120 s base rate, the same length after the fork
      // (88,000 blocks at 30 s): 30.56 days.
      const doc = first(specs.v4);
      const oldSpec = FluxAppSpecV4.deserialize(doc, { chain: Chain.MAIN });

      expect(fromLegacy(oldSpec).spec.ttl).to.equal(2_640_000);
      expect(fromLegacy(oldSpec, { confirmationHeight: 2_020_001 }).spec.ttl).to.equal(2_640_000);
      expect(fromLegacy(oldSpec, { confirmationHeight: doc.height }).spec.ttl).to.equal(oldSpec.termSeconds({ height: doc.height }));
    });
  });

  describe('v3 → v9', () => {
    it('converts all v3 production fixtures', () => {
      for (const doc of specs.v3) {
        const oldSpec = FluxAppSpecV3.deserialize(doc, { chain: Chain.MAIN });
        const { spec } = fromLegacy(oldSpec);
        expect(spec.version).to.equal(9);
        expect(spec.name).to.equal(doc.name.toLowerCase());
      }
    });
  });

  describe('v2 → v9', () => {
    it('converts all v2 production fixtures', () => {
      for (const doc of specs.v2) {
        const oldSpec = FluxAppSpecV2.deserialize(doc, { chain: Chain.MAIN });
        const { spec } = fromLegacy(oldSpec);
        expect(spec.version).to.equal(9);
      }
    });

    it('handles string ports', () => {
      const doc = first(specs.v2); // v2 has string ports
      const oldSpec = FluxAppSpecV2.deserialize(doc, { chain: Chain.MAIN });
      const { spec } = fromLegacy(oldSpec);
      const comp = first(Object.values(spec.components));
      // All port values should be numbers in v9
      assert.exists(comp.ports);
      for (const portEntry of Object.values(comp.ports)) {
        expect(portEntry.containerPort).to.be.a('number');
        expect(portEntry.hostPort).to.be.a('number');
      }
    });
  });

  describe('v1 → v9', () => {
    const v1Specs = messages.v1.map((m) => m.appSpecifications);

    it('converts all v1 production messages', () => {
      for (const doc of v1Specs) {
        const oldSpec = FluxAppSpecV1.deserialize(doc, { chain: Chain.MAIN });
        const { spec } = fromLegacy(oldSpec);
        expect(spec.version).to.equal(9);
        expect(spec.name).to.equal(doc.name.toLowerCase());
      }
    });

    it('converts singular port/containerPort', () => {
      const doc = first(v1Specs);
      const oldSpec = FluxAppSpecV1.deserialize(doc, { chain: Chain.MAIN });
      const { spec } = fromLegacy(oldSpec);
      const comp = first(Object.values(spec.components));
      expect(comp.ports?.[`tcp_${doc.port}`]).to.deep.equal({
        containerPort: doc.containerPort, hostPort: doc.port,
      });
    });
  });

  describe('the three settings v8 keeps in free text', () => {
    // v8 has no fields for inter-app linking, dependency-only life or a graceful
    // stop window, so owners write them as description tokens; the v8 classes
    // parse them into v9's shape, and the conversion carries them.
    /**
     * @param {string} appDescription
     * @param {string} componentDescription
     */
    const carrier = (appDescription, componentDescription) => FluxAppSpecV8.deserialize({
      version: 8,
      name: 'carrier',
      description: appDescription,
      owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
      compose: [{
        name: 'web',
        description: componentDescription,
        repotag: 'nginx:latest',
        ports: [31_000],
        domains: [''],
        environmentParameters: [],
        commands: [],
        containerPorts: [80],
        containerData: '/data',
        cpu: 0.5,
        ram: 500,
        hdd: 5,
        repoauth: '',
      }],
      instances: 3,
      contacts: ['ops@example.com'],
      geolocation: [],
      expire: 88_000,
      nodes: [],
      staticip: false,
    }, { chain: Chain.MAIN });
    /**
     * @param {string} appDescription
     * @param {string} [componentDescription]
     */
    const convert = (appDescription, componentDescription = 'a component') => fromLegacy(
      carrier(appDescription, componentDescription), { confirmationHeight: 2_500_000 },
    );

    it('emits none of them when the tokens are absent', () => {
      // The control. Without it a conversion that emitted these unconditionally
      // would satisfy every assertion below.
      const { spec } = convert('a normal app', 'a normal component');
      expect(spec.dependencies, 'dependencies').to.equal(undefined);
      expect(spec.activation, 'activation').to.equal(undefined);
      expect(componentOf(spec, 'web').shutdown, 'shutdown').to.equal(undefined);
    });

    it('carries networkWith across as v9 dependency edges', () => {
      const { spec } = convert('runs networkWith:[otherapp]');
      expect(spec.dependencies).to.deep.equal({
        otherapp: {
          strength: 'requires', after: false, condition: 'started', network: true, onRemove: 'detach',
        },
      });
    });

    it('says the edges may be refused rather than dropping them silently', () => {
      // Inter-app dependencies are feature-gated. Emitting them with a warning
      // beats omitting them: losing a setting without saying so is the defect.
      const { spec, warnings } = convert('runs networkWith:[otherapp]');
      expect(spec.dependencies).to.have.property('otherapp');
      expect(warnings.some((w) => /feature-gated/.test(w)), 'a gate warning').to.be.true;
    });

    it('carries dependencyOnly across as activation', () => {
      const { spec } = convert('a collector dependencyOnly:true');
      expect(spec.activation).to.deep.equal({ standalone: false, stopWhenUnneeded: true });
    });

    it('carries gracefulShutdownSec across onto the component', () => {
      const { spec } = convert('a normal app', 'api gracefulShutdownSec:45');
      expect(componentOf(spec, 'web').shutdown).to.deep.equal({ gracefulTimeout: 45 });
    });

    it('carries all three off one spec', () => {
      const { spec } = convert(
        'runs networkWith:[otherapp] dependencyOnly:true', 'api gracefulShutdownSec:45',
      );
      expect(spec.dependencies).to.have.property('otherapp');
      expect(spec.activation).to.deep.equal({ standalone: false, stopWhenUnneeded: true });
      expect(componentOf(spec, 'web').shutdown).to.deep.equal({ gracefulTimeout: 45 });
    });

    it('lowercases a dependency target, so the edge points at a name that exists', () => {
      // The target app converts under the same name rule. An edge keyed on the
      // original would point at an app that never exists under that spelling.
      const { spec, warnings } = convert('runs networkWith:[OtherApp]');
      expect(Object.keys(spec.dependencies ?? {})).to.deep.equal(['otherapp']);
      expect(warnings.some((w) => /lowercased to "otherapp"/.test(w))).to.be.true;
    });

    it('refuses more targets than v9 can hold', () => {
      // v9 caps dependencies at 5. Most on chain is 2.
      expect(() => convert('networkWith:[a1,b2,c3,d4,e5,f6]'))
        .to.throw(/at most 5/);
    });

    it('only reads the tokens on v8, which is the only version that has them', () => {
      // v7 and below never defined them, and their classes expose no such
      // getters — reading them unconditionally would throw on every older spec.
      const older = FluxAppSpecV5.deserialize({
        version: 5,
        name: 'older',
        description: 'runs networkWith:[otherapp] dependencyOnly:true',
        owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
        compose: [{
          name: 'web',
          description: 'api gracefulShutdownSec:45',
          repotag: 'nginx:latest',
          ports: [31_000],
          domains: [''],
          environmentParameters: [],
          commands: [],
          containerPorts: [80],
          containerData: '/data',
          cpu: 0.5,
          ram: 500,
          hdd: 5,
        }],
        instances: 3,
        contacts: ['ops@example.com'],
        geolocation: [],
      }, { chain: Chain.MAIN });
      const { spec } = fromLegacy(older, { confirmationHeight: 2_500_000 });
      expect(spec.dependencies).to.equal(undefined);
      expect(spec.activation).to.equal(undefined);
    });
  });

  describe('a component whose name changes in v9', () => {
    // A production v7 app whose one component is named with a capital.
    const doc = first(rawSpecs.v7);
    const minecraft = () => FluxAppSpecV7.deserialize(doc, { chain: Chain.MAIN });

    it('names the legacy component it continues, and says so', () => {
      expect(minecraft().componentNames(), 'the fixture this rests on').to.deep.equal(['Minecraft']);
      const { spec, warnings } = fromLegacy(minecraft(), { confirmationHeight: doc.height });
      expect(componentOf(spec, 'minecraft').renamedFrom).to.equal('Minecraft');
      expect(warnings.some((w) => w.includes('Minecraft') && w.includes('"minecraft"') && w.includes('renamedFrom'))).to.equal(true);
    });

    it('converts to an update the network accepts in place of the legacy spec', () => {
      const { spec } = fromLegacy(minecraft(), { confirmationHeight: doc.height });
      expect(spec.contacts, 'the fixture carries contacts, so the draft is submittable as it is').to.exist;
      const v9 = FluxAppSpecV9.fromSubmission(spec, { chain: Chain.MAIN });
      expect(() => UpdatePolicy.assertCompatible(minecraft(), v9)).to.not.throw();
    });

    it('leaves renamedFrom off a component whose name v9 keeps', () => {
      const { spec } = fromLegacy(FluxAppSpecV8.deserialize(first(rawSpecs.v8), { chain: Chain.MAIN }), { confirmationHeight: first(rawSpecs.v8).height });
      expect(Object.keys(spec.components)).to.deep.equal(['cloudgit']);
      expect(componentOf(spec, 'cloudgit')).to.not.have.property('renamedFrom');
    });
  });

  describe('component names that collide in v9', () => {
    // v9 keys components by name, so two legacy names that converge leave as one
    // component and the draft is a container short. The owner signs a spec
    // missing one, and the only warning says a name was lowercased.
    let nextPort = 31_000;
    /** @param {string} name */
    const component = (name) => ({
      name,
      description: name,
      repotag: 'nginx:latest',
      ports: [nextPort += 1],
      domains: [''],
      environmentParameters: [],
      commands: [],
      containerPorts: [80],
      containerData: '/data',
      cpu: 0.5,
      ram: 500,
      hdd: 5,
    });
    /**
     * @param {string} first
     * @param {string} second
     */
    const twoComponents = (first, second) => FluxAppSpecV5.deserialize({
      version: 5,
      name: 'collide',
      description: '',
      owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
      compose: [component(first), component(second)],
      instances: 3,
      contacts: [],
      geolocation: [],
    }, { chain: Chain.MAIN });
    // Built without a door: no door admits a component name outside
    // [a-zA-Z0-9], so the sanitizer's own rule is exercised on an instance the
    // doors would refuse.
    /**
     * @param {string} first
     * @param {string} second
     */
    const twoComponentsUnchecked = (first, second) => new FluxAppSpecV5({
      version: 5,
      name: 'collide',
      description: '',
      owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
      instances: 3,
      contacts: [],
      geolocation: [],
    }, [component(first), component(second)], Chain.MAIN);

    it('converts two names that stay distinct', () => {
      // The control, and the second pair matters: both are transformed, and a
      // rule that fired on transformation rather than collision would refuse it.
      expect(Object.keys(fromLegacy(twoComponents('alpha', 'beta')).spec.components))
        .to.have.members(['alpha', 'beta']);
      expect(Object.keys(fromLegacy(twoComponents('Web', 'Api')).spec.components))
        .to.have.members(['web', 'api']);
    });

    it('refuses two names that differ only in case', () => {
      expect(() => fromLegacy(twoComponents('Web', 'web')))
        .to.throw(/both become "web" in v9/);
    });

    it('refuses two names that collide once disallowed characters are replaced', () => {
      // Wider than case: the sanitizer maps anything outside [a-z0-9-] to a
      // hyphen, so these converge without either being a case variant.
      expect(() => fromLegacy(twoComponentsUnchecked('web_1', 'web.1')))
        .to.throw(/both become "web-1" in v9/);
    });

    it('names both components, so the owner knows which to rename', () => {
      // A refusal that named only the survivor would leave the owner guessing
      // which of their containers the conversion could not place.
      /** @type {unknown} */
      let caught;
      try { fromLegacy(twoComponents('Web', 'web')); } catch (e) { caught = e; }
      assert.instanceOf(caught, Error);
      expect(caught.message).to.include('"Web"');
      expect(caught.message).to.include('"web"');
      expect(caught.message).to.match(/rename one/i);
    });

    it('refuses rather than renaming one of them', () => {
      // Disambiguating to `web-2` would silently change a name that
      // cross-component mounts and the loadBalancing map reach for, and only the
      // owner knows which container is which.
      /** @type {unknown} */
      let caught;
      try { fromLegacy(twoComponents('Web', 'web')); } catch (e) { caught = e; }
      assert.instanceOf(caught, Error, 'the conversion must not succeed');
      expect(caught.message).to.not.match(/web-2|web2/);
    });
  });

  describe('hard failures', () => {
    it('rejects v9+ specs', () => {
      // Fake a v9 spec
      const fakeSpec = { version: 9, _fields: () => ({ version: 9 }) };
      Object.setPrototypeOf(fakeSpec, { version: 9 });
      // @ts-expect-error a caller in plain JavaScript can pass something that is not a spec
      expect(() => fromLegacy({ version: 9 })).to.throw('only converts v1-v8');
    });
  });
});

// ── conversion output is submittable ─────────────────────────────────
//
// The seam between the two halves of a migration: fromLegacy builds a v9 blob, and
// FluxAppSpecV9.fromSubmission decides whether the network would accept it. Each half
// is covered thoroughly on its own above and in the spec package — but a converter
// that emits a shape the schema rejects passes both suites while migrating nothing.
// This joins them over real chain specs.
//
// Only specs carrying contacts reach fromSubmission; it requires them, and a legacy
// spec that has none needs the owner to supply one before submitting either way.

describe('fromLegacy output passes fromSubmission', () => {
  /**
   * @type {Record<string, {deserialize(doc: import('@runonflux/flux-spec').SpecBlob, context?: {chain?: Chain}): import('../../src/conversion/fromLegacy.js').LegacySpec}|undefined>}
   */
  const CLASS_FOR_VERSION = {
    v2: FluxAppSpecV2,
    v3: FluxAppSpecV3,
    v4: FluxAppSpecV4,
    v5: FluxAppSpecV5,
    v6: FluxAppSpecV6,
    v7: FluxAppSpecV7,
    v8: FluxAppSpecV8,
  };

  // Apps the network would refuse on their own content, not on a shape the converter
  // chose. They are named rather than skipped so a spec that starts failing for a new
  // reason surfaces instead of being absorbed by a blanket allowance.
  /** @type {Record<string, string|RegExp>} */
  const REJECTED_ON_CONTENT = {};

  // Counted across versions, then asserted once: contacts only became a legacy field
  // late, so whole versions legitimately contribute nothing. What must not happen is
  // the whole suite going vacuous, which a per-version floor cannot distinguish.
  let totalReached = 0;

  for (const [version, docs] of Object.entries(specs)) {
    const SpecClass = CLASS_FOR_VERSION[version];
    if (!SpecClass || docs.length === 0) continue;

    it(`converts every ${version} production spec into a submittable v9 spec`, () => {
      for (const doc of docs) {
        let converted;
        try {
          converted = fromLegacy(SpecClass.deserialize(doc, { chain: Chain.MAIN }), { confirmationHeight: doc.height }).spec;
        } catch {
          // Specs fromLegacy declines outright (encrypted secrets, self-referencing
          // components) are its own documented rejections, covered above.
          continue;
        }
        // fromSubmission requires contacts; a legacy spec without them needs the owner
        // to supply one before submitting, whatever the converter produced.
        if (!converted.contacts) continue;
        totalReached += 1;

        const expectedRejection = REJECTED_ON_CONTENT[doc.name];
        if (expectedRejection) {
          expect(() => FluxAppSpecV9.fromSubmission(converted, { chain: Chain.MAIN }), doc.name)
            .to.throw(expectedRejection);
          continue;
        }

        expect(
          () => FluxAppSpecV9.fromSubmission(converted, { chain: Chain.MAIN }),
          `${version} "${doc.name}" converted to a v9 spec the network would reject`,
        ).to.not.throw();
      }
    });
  }

  it('actually exercised the seam on real specs', () => {
    expect(totalReached, 'no production fixture reached fromSubmission').to.be.greaterThan(0);
  });

  it('gives a port with no custom domain a route the schema accepts', () => {
    const doc = specs.v8.find((s) => first(s.compose).ports && first(s.compose).ports.length
      && first(s.compose).domains && first(s.compose).domains.every((d) => !d || d === ''));
    if (!doc) return;

    const { spec: converted } = fromLegacy(FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN }), { confirmationHeight: doc.height });
    const entries = Object.values(converted.components).flatMap((c) => Object.values(c.loadBalancing || {}));

    expect(entries.length).to.be.greaterThan(0);
    entries.forEach((lb) => expect('customDomains' in lb ? lb.customDomains : undefined).to.be.null);
    if (converted.contacts) expect(() => FluxAppSpecV9.fromSubmission(converted, { chain: Chain.MAIN })).to.not.throw();
  });
});

// ── Placement ───────────────────────────────────────────────────────────────

describe('fromLegacy carries a v8 spec\'s placement', () => {
  const legacyDoc = () => ({
    version: 8,
    name: 'geoapp',
    description: 'test',
    owner: '1abc',
    compose: [{
      name: 'web', description: 'test', repotag: 'nginx:latest', ports: [31000],
      domains: [''], environmentParameters: [], commands: [], containerPorts: [80],
      containerData: '/data', cpu: 0.5, ram: 300, hdd: 5, repoauth: '',
    }],
    instances: 3, contacts: [], geolocation: ['ac_EU_GB'], expire: 22000,
    nodes: [], staticip: false,
  });

  it('carries the geolocation through, so the read is not vacuously equal', () => {
    // Both sides would agree if geolocation were dropped entirely. The
    // conversion has to actually produce the placement it describes, or the
    // test above passes against a converter that reads nothing.
    const spec = FluxAppSpecV8.deserialize(legacyDoc(), { chain: Chain.MAIN });
    const { spec: v9 } = fromLegacy(spec, { confirmationHeight: 1000 });
    expect(JSON.stringify(v9)).to.contain('GB');
  });

  describe('a region the vocabulary cannot spell', () => {
    // Convert is a draft generator: a gap the owner can fix comes back on the
    // draft rather than failing the call, and only the owner knows which region
    // they meant. What must not happen is the pin converting to the whole
    // country, because the draft is what they sign.
    // A real v8 production fixture with its geolocation swapped, so everything
    // except the field under test is exactly what the network produced.
    const base = first(specs.v8);
    /** @param {string[]} geo */
    const legacyWith = (geo) => FluxAppSpecV8.deserialize({ ...base, geolocation: geo }, { chain: Chain.MAIN });

    it('reports the name and leaves the pin out of the draft', () => {
      const { spec, unresolvedRegions } = fromLegacy(legacyWith(['acEU_FI_NotAPlace']), { confirmationHeight: base.height });
      expect(unresolvedRegions).to.have.length(1);
      expect(unresolvedRegions[0]).to.include({ country: 'FI', region: 'NotAPlace' });
      // Absent from the list, not widened to all of Finland; and the list is
      // left empty, placeable nowhere, which the v9 schema refuses so the
      // draft cannot be signed until the region is restated.
      expect(spec.placement?.geoAllow).to.deep.equal([]);
    });

    it('converts a name the vocabulary does carry, and reports nothing', () => {
      // The companion. Without this, a fromLegacy that resolved no region at all
      // would satisfy the assertion above just as well.
      const { spec, unresolvedRegions } = fromLegacy(legacyWith(['acEU_FI_Uusimaa']), { confirmationHeight: base.height });
      expect(unresolvedRegions).to.be.empty;
      expect(spec.placement?.geoAllow).to.deep.equal([{ continent: 'EU', country: 'FI', region: 'FI-18' }]);
    });

    it('converts the rest of the spec regardless', () => {
      // The gap is one field. Refusing the whole conversion would leave the
      // owner with nothing to review and no way to fix the one thing wrong.
      const { spec } = fromLegacy(legacyWith(['acEU_FI_NotAPlace']), { confirmationHeight: base.height });
      expect(spec.name).to.equal(base.name.toLowerCase());
      expect(spec.version).to.equal(9);
    });
  });
});
