import { assert, expect } from 'chai';
import { createRequire } from 'module';
import {
  CODES, SyncMode, Chain, ValidationError,
} from '@runonflux/flux-spec';
import * as backend from '../../src/index.js';
import { declaredSyncMode } from '../../src/conversion/containerData.js';

const require = createRequire(import.meta.url);
const productionMessages = require('../../../spec/test/fixtures/production-messages.json');

/**
 * @template T
 * @param {T} o
 * @returns {T}
 */
const clone = (o) => JSON.parse(JSON.stringify(o));

/**
 * @template T
 * @param {T|null|undefined} value
 * @returns {T}
 */
const found = (value) => {
  assert.exists(value, 'the corpus holds the document the first test asserts');
  return value;
};

/** @type {Record<string, Array<{appSpecifications?: import('@runonflux/flux-spec').SpecBlob}>|undefined>} */
const messagesByVersion = productionMessages;

/**
 * A v1-v8 class, read for what these tests ask of it.
 * @typedef {{
 *   deserialize(doc: import('@runonflux/flux-spec').SpecBlob, context?: {chain?: Chain}): import('@runonflux/flux-spec').FluxAppSpecBase,
 *   fromSubmission(blob: import('@runonflux/flux-spec').SpecBlob, context?: {chain?: Chain}): unknown,
 *   deprecatedKeys?: Iterable<string>,
 *   deprecatedComponentKeys?: Iterable<string>,
 * }} LegacyClass
 */
/** @type {Array<[number, LegacyClass]>} */
const LEGACY_CLASS_ENTRIES = [
  [1, backend.FluxAppSpecV1], [2, backend.FluxAppSpecV2], [3, backend.FluxAppSpecV3], [4, backend.FluxAppSpecV4],
  [5, backend.FluxAppSpecV5], [6, backend.FluxAppSpecV6], [7, backend.FluxAppSpecV7], [8, backend.FluxAppSpecV8],
];
const LEGACY_CLASSES = new Map(LEGACY_CLASS_ENTRIES);

/** @param {number} version */
const legacyClass = (version) => found(LEGACY_CLASSES.get(version));

/**
 * The refusals a door threw.
 * @param {unknown} caught
 */
const refusalsOf = (caught) => (ValidationError.isValidationError(caught) ? caught.errors : []);

/**
 * `containerData` carries a mount DSL in a field the document validator can
 * only length-check, so the grammar is enforced by reading it. The chain has
 * accepted documents that do not meet it, and a node that refuses to read a
 * permanent message forks off the network — so the two doors have to answer
 * differently, and a caller that wants a number rather than a layout has to
 * be answered either way.
 *
 * The documents here are real messages rather than hand-built ones: a fixture
 * written to fail this grammar would be refused by whichever rule the author
 * had in mind, which is not the same as the rule under test.
 */
describe('legacy mount layout — the chain door reads, the submission door refuses', () => {
  const versions = [1, 2, 3, 4, 5, 6, 7, 8];

  /** The first production document its class reads but would not accept as new. */
  function unreadableLayoutDoc() {
    for (const version of versions) {
      const Cls = legacyClass(version);
      for (const message of messagesByVersion[`v${version}`] || []) {
        const doc = message.appSpecifications;
        if (!doc) continue;
        let spec;
        try { spec = Cls.deserialize(clone(doc), { chain: Chain.MAIN }); } catch { continue; }
        try {
          for (const comp of Object.values(spec.components)) void comp.persistentStorage.mounts;
        } catch {
          return { Cls, doc, spec };
        }
      }
    }
    return null;
  }

  /** The first production document that is valid at both doors. */
  function readableDoc() {
    for (const version of versions) {
      const Cls = legacyClass(version);
      for (const message of messagesByVersion[`v${version}`] || []) {
        const doc = message.appSpecifications;
        if (!doc) continue;
        const out = clone(doc);
        for (const key of Cls.deprecatedKeys || []) delete out[key];
        for (const component of Array.isArray(out.compose) ? out.compose : []) {
          for (const key of Cls.deprecatedComponentKeys || []) delete component[key];
        }
        try { Cls.fromSubmission(clone(out), { chain: Chain.MAIN }); return { Cls, doc: out }; } catch { /* next */ }
      }
    }
    return null;
  }

  const subject = unreadableLayoutDoc();
  const control = readableDoc();

  it('the fixture contains a document with a layout this library cannot read', () => {
    // Without this the assertions below pass over nothing at all.
    expect(subject, 'no production message has an unreadable mount layout — every '
      + 'assertion in this file would hold vacuously').to.not.equal(null);
    expect(control, 'no production message is valid at the submission door').to.not.equal(null);
  });

  it('the chain door reads it', () => {
    const spec = found(subject).Cls.deserialize(clone(found(subject).doc), { chain: Chain.MAIN });
    expect(spec.name).to.equal(found(subject).doc.name);
  });

  it('its storage is readable even though its layout is not', () => {
    const spec = found(subject).Cls.deserialize(clone(found(subject).doc), { chain: Chain.MAIN });

    // The number never came from the parse: `parseContainerData` returns the
    // `hdd` it was handed. This is the property pricing depends on.
    for (const comp of Object.values(spec.components)) {
      expect(comp.persistentStorage.sizeGb).to.be.a('number');
      expect(comp.persistentStorage.sizeGb).to.equal(Reflect.get(comp, 'hdd') ?? comp.persistentStorage.sizeGb);
    }
    expect(spec.resourceTotals()?.storageGb).to.be.a('number');
  });

  // The sync declaration is the first segment's leading letter and says
  // nothing about any path, so it is read whatever the layout does. These are
  // the shapes on chain that the layout parser refuses.
  it('the sync declaration is read from a string whose layout is not', () => {
    expect(declaredSyncMode('g:/listmonk/uploads:rw')).to.equal(SyncMode.ACTIVE_STANDBY);
    expect(declaredSyncMode('s:/root/cluster')).to.equal(SyncMode.SYNC);
    expect(declaredSyncMode('r:/primary:ro')).to.equal(SyncMode.SYNC_FIRST);
    expect(declaredSyncMode('0:/rainloop/data')).to.equal(null);
    expect(declaredSyncMode('/data')).to.equal(null);
    expect(declaredSyncMode('')).to.equal(null);
  });

  it('a declaration counts on the first segment only, and a letter inside a path is not one', () => {
    expect(declaredSyncMode('/data|g:/shared')).to.equal(null);
    expect(declaredSyncMode('cfg:/data')).to.equal(null);
    expect(declaredSyncMode('g:/data|0:/shared')).to.equal(SyncMode.ACTIVE_STANDBY);
  });

  // The same production document with a declaration added to its first
  // segment: what made the layout unreadable is untouched, so the storage
  // answers its mode and still refuses its layout.
  it('its replication mode is readable even though its layout is not', () => {
    const { Cls, doc } = found(unreadableLayoutDoc());
    const declared = clone(doc);
    const holder = Array.isArray(declared.compose) ? declared.compose[0] : declared;
    holder.containerData = `g:${holder.containerData.replace(/^[grs]:/, '')}`;
    const spec = Cls.deserialize(declared, { chain: Chain.MAIN });
    const [component] = Object.values(spec.components);
    assert.exists(component);

    expect(() => component.persistentStorage.mounts).to.throw();
    const { sync } = component.persistentStorage;
    assert.exists(sync);
    expect(sync.mode).to.equal(SyncMode.ACTIVE_STANDBY);
    expect(spec.hasActiveStandbySyncthing()).to.equal(true);
    expect(() => sync.exclude).to.throw();
  });

  it('asking for the layout still refuses, where the layout is what was wanted', () => {
    const spec = found(subject).Cls.deserialize(clone(found(subject).doc), { chain: Chain.MAIN });
    expect(() => {
      for (const comp of Object.values(spec.components)) void comp.persistentStorage.mounts;
    }).to.throw();
  });

  it('the submission door refuses the same document, against containerData', () => {
    const out = clone(found(subject).doc);
    for (const key of found(subject).Cls.deprecatedKeys || []) delete out[key];
    for (const component of Array.isArray(out.compose) ? out.compose : []) {
      for (const key of found(subject).Cls.deprecatedComponentKeys || []) delete component[key];
    }

    /** @type {unknown} */
    let caught = null;
    try { found(subject).Cls.fromSubmission(out, { chain: Chain.MAIN }); } catch (err) { caught = err; }

    expect(caught, 'the submission door accepted a document whose layout cannot be read')
      .to.not.equal(null);
    const mountErrors = refusalsOf(caught).filter(
      (e) => e.code === CODES.INVALID_VALUE && e.path[e.path.length - 1] === 'containerData',
    );
    expect(mountErrors.length).to.be.greaterThan(0);
  });

  it('a document with a readable layout passes both doors', () => {
    const spec = found(control).Cls.deserialize(clone(found(control).doc), { chain: Chain.MAIN });
    for (const comp of Object.values(spec.components)) {
      expect(comp.persistentStorage.mounts).to.be.an('object');
    }
    expect(() => found(control).Cls.fromSubmission(clone(found(control).doc), { chain: Chain.MAIN })).to.not.throw();
  });

  // A segment with whitespace at an end: this library reads it, the released
  // mount parser does not, so the chain door reads it and the submission door
  // refuses it before a new one can be written.
  /**
   * @param {import('@runonflux/flux-spec').SpecBlob} doc
   * @param {string} containerData
   */
  const withContainerData = (doc, containerData) => {
    const out = clone(doc);
    if (Array.isArray(out.compose)) out.compose[0].containerData = containerData;
    else out.containerData = containerData;
    return out;
  };

  /** @type {Array<[string, string]>} */
  const paddings = [
    ['a leading space on the primary segment', ' g:/data'],
    ['a leading space on a later segment', '/data| m:logs:/var/log'],
    ['a trailing space on a segment', '/data |m:logs:/var/log'],
    ['a string that is only whitespace', '  '],
  ];
  for (const [label, containerData] of paddings) {
    it(`the chain door reads ${label}, and the submission door refuses it against containerData`, () => {
      const doc = withContainerData(found(control).doc, containerData);
      const spec = found(control).Cls.deserialize(clone(doc), { chain: Chain.MAIN });
      for (const comp of Object.values(spec.components)) {
        expect(comp.persistentStorage.mounts).to.be.an('object');
      }

      /** @type {unknown} */
      let caught = null;
      try { found(control).Cls.fromSubmission(clone(doc), { chain: Chain.MAIN }); } catch (err) { caught = err; }
      expect(caught, 'the submission door accepted a padded mount segment').to.not.equal(null);
      const entry = refusalsOf(caught).find(
        (e) => e.code === CODES.INVALID_VALUE && e.path[e.path.length - 1] === 'containerData',
      );
      assert.exists(entry, JSON.stringify(refusalsOf(caught)));
      expect(entry.message).to.include('whitespace');
      expect(entry.meta?.['segment']).to.be.a('number');
    });
  }

  it('a segment padded only on the inside of a path is not whitespace at an end', () => {
    // The rule is about the ends of a segment, which is where the released
    // parser breaks; a space inside a path is the owner's own path.
    const doc = withContainerData(found(control).doc, '/my data');
    expect(() => found(control).Cls.fromSubmission(clone(doc), { chain: Chain.MAIN })).to.not.throw();
  });
});

// A legacy primary mount binds `<volume>/appdata` on every node that has ever
// run a legacy app. A node running this library binds the same directory, or
// the app comes up beside its own data.
describe('legacy mount layout — the primary binds the host directory every node writes', () => {
  const APPS = '/apps';
  /**
   * @param {string} name
   * @param {string} containerData
   * @param {string} port
   */
  const component = (name, containerData, port) => ({
    name, description: 'x', repotag: 'postgres:15', ports: [port], domains: [''],
    environmentParameters: [], commands: [], containerPorts: ['5432'], containerData,
    cpu: 1, ram: 1000, hdd: 20, repoauth: '',
  });
  /** @param {...object} compose */
  const v8 = (...compose) => backend.FluxAppSpecV8.deserialize({
    version: 8, name: 'legacyapp', description: 'l', owner: 'abc',
    instances: 3, contacts: [], geolocation: [], expire: 88000, nodes: [], staticip: false,
    compose,
  }, { chain: Chain.MAIN });
  /**
   * @param {Parameters<typeof backend.DeploymentSpec.fromSpec>[0]} spec
   * @param {string} comp
   * @param {string} target
   */
  const bind = (spec, comp, target) => {
    const deployed = backend.DeploymentSpec.fromSpec(spec, APPS, { replica: null }).getComponent(comp);
    assert.exists(deployed, `component ${comp}`);
    const mount = deployed.mounts.find((m) => m.Target === target);
    assert.exists(mount, `a mount at ${target}`);
    return mount.Source;
  };

  it('a plain and a synced primary both bind appdata', () => {
    expect(bind(v8(component('db', '/config', '31001')), 'db', '/config'))
      .to.equal(`${APPS}/db_legacyapp/appdata`);
    expect(bind(v8(component('db', 'g:/var/lib/postgresql/data', '31001')), 'db', '/var/lib/postgresql/data'))
      .to.equal(`${APPS}/db_legacyapp/appdata`);
  });

  it('a sibling reference binds the referenced component\'s appdata', () => {
    const spec = v8(component('db', '/config', '31001'), component('web', '/data|0:/shared', '31002'));
    expect(bind(spec, 'web', '/shared')).to.equal(`${APPS}/db_legacyapp/appdata`);
  });

  it('a flat spec binds appdata under its own directory', () => {
    const doc = clone(found(productionMessages.v3[0]).appSpecifications);
    doc.containerData = '/config';
    const spec = backend.FluxAppSpecV3.deserialize(doc, { chain: Chain.MAIN });
    const [name] = Object.keys(spec.components);
    const source = bind(spec, name, '/config');
    expect(source.endsWith('/appdata'), source).to.equal(true);
  });
});
