import { expect } from 'chai';
import { createRequire } from 'module';
import { HostedInstance, HOSTED_FIELDS } from '../../src/domain/HostedInstance.js';
import { RegisteredSpec } from '../../src/domain/RegisteredSpec.js';
import { METADATA_KEYS, PAYLOAD_KEYS } from '../../src/domain/SealedSpecV9.js';
import { versionClassFor } from '../../src/index.js';
import { Chain } from '@runonflux/flux-spec';
import { isRecord, present } from './helpers/spec-test-helpers.js';

const require = createRequire(import.meta.url);
const specs = require('../../../spec/test/fixtures/production-specs.json');
const sealedV9 = require('../fixtures/sealed-v9-specs.json');

const HEIGHT = 3_000_000;
const REGISTERED_AT = 1_750_000_000;

/**
 * A registered record of `spec` at HEIGHT, with `overrides` laid over it.
 * @param {{name: string, version: number} & Record<string, unknown>} spec
 * @param {Record<string, unknown>} [overrides]
 */
function registered(spec, overrides = {}) {
  return {
    ...spec,
    hash: `h-${spec.name}`,
    height: HEIGHT,
    registeredAt: spec.version >= 9 ? REGISTERED_AT : null,
    identity: `id-${spec.name}`,
    ...overrides,
  };
}

describe('HostedInstance', () => {
  const v8 = present(specs.v8.find((s) => !s.enterprise));

  it('holds the registered record, the replica and the removal owed', () => {
    const owed = { since: 1, reason: 'expired', force: false, broadcast: true };
    const record = HostedInstance.deserialize({ ...registered(v8), replica: 'r1', owed }, { chain: Chain.MAIN });
    expect(record.record).to.be.instanceOf(RegisteredSpec);
    expect(record.name).to.equal(v8.name);
    expect(record.identity).to.equal(`id-${v8.name}`);
    expect(record.hash).to.equal(`h-${v8.name}`);
    expect(record.replica).to.equal('r1');
    expect(record.owed).to.deep.equal(owed);
  });

  it('reads a removal stored without a reason, with the host\'s own facts beside it, as stored', () => {
    const owed = {
      since: 1, reason: null, force: true, broadcast: false, budgetSeconds: 30, attempts: 2,
    };
    expect(HostedInstance.deserialize({ ...registered(v8), owed }, { chain: Chain.MAIN }).owed).to.deep.equal(owed);
  });

  it('refuses a stored removal that does not say how to remove', () => {
    expect(() => HostedInstance.deserialize({ ...registered(v8), owed: { since: 1, reason: null } }, { chain: Chain.MAIN }))
      .to.throw('owed of the wrong type');
  });

  it('reads a record stored without a replica or a removal as a loose instance with none', () => {
    const record = HostedInstance.deserialize(registered(v8), { chain: Chain.MAIN });
    expect(record.replica).to.equal(null);
    expect(record.owed).to.equal(null);
  });

  it('serializes its own document: the registered form and its own fields, flat', () => {
    const doc = registered(v8);
    const record = HostedInstance.deserialize({
      ...doc, replica: 'r1', owed: { since: 1, reason: null, force: true, broadcast: false }, componentKeys: { cloudgit: 'cloudgit' },
    }, { chain: Chain.MAIN });
    expect(record.serialize()).to.deep.equal({
      ...RegisteredSpec.deserialize(doc, { chain: Chain.MAIN }).serialize(), replica: 'r1', owed: { since: 1, reason: null, force: true, broadcast: false }, componentKeys: { cloudgit: 'cloudgit' },
    });
    expect(HostedInstance.deserialize(record.serialize(), { chain: Chain.MAIN }).serialize()).to.deep.equal(record.serialize());
  });

  it('serves nothing of its own: the registered form carries none of its fields', () => {
    const record = HostedInstance.deserialize({
      ...registered(v8), replica: 'r1', owed: { since: 1, reason: null, force: true, broadcast: false }, componentKeys: { cloudgit: 'cloudgit' },
    }, { chain: Chain.MAIN });
    for (const field of HOSTED_FIELDS) expect(record.record.serialize(), field).to.not.have.property(field);
  });

  it('round-trips a sealed v9 record', () => {
    const doc = registered(sealedV9.maximal);
    const record = HostedInstance.deserialize({ ...doc, replica: 'r1' }, { chain: Chain.MAIN });
    expect(record.isEncrypted).to.equal(true);
    expect(record.replica).to.equal('r1');
    expect(record.record.serialize()).to.deep.equal(RegisteredSpec.deserialize(doc, { chain: Chain.MAIN }).serialize());
    expect(HostedInstance.deserialize(record.serialize(), { chain: Chain.MAIN }).serialize()).to.deep.equal(record.serialize());
  });

  describe('componentKeys', () => {
    const KEYS = new Map([['web', `c${'b'.repeat(51)}a`], ['db', 'db']]);
    /** @param {?Map<string, string>} componentKeys */
    const build = (componentKeys) => new HostedInstance({
      record: RegisteredSpec.deserialize(registered(v8), { chain: Chain.MAIN }), componentKeys,
    });

    it('is null when this node derived none, and then not written', () => {
      const record = HostedInstance.deserialize(registered(v8), { chain: Chain.MAIN });
      expect(record.componentKeys).to.equal(null);
      expect(record.serialize()).to.not.have.property('componentKeys');
    });

    it('is written as a plain record and read back as the same keys', () => {
      const read = HostedInstance.deserialize(build(KEYS).serialize(), { chain: Chain.MAIN });
      expect(read.componentKeys).to.be.instanceOf(Map);
      expect([...present(read.componentKeys)]).to.deep.equal([...KEYS]);
    });

    it('cannot be changed through what it is given or what it hands out', () => {
      const given = new Map(KEYS);
      const record = build(given);
      given.set('web', 'web');
      expect(present(record.componentKeys).get('web'), 'the map it was given').to.equal(KEYS.get('web'));
      present(record.componentKeys).set('web', 'web');
      expect(present(record.componentKeys).get('web'), 'the map it handed out').to.equal(KEYS.get('web'));
    });

    it('refuses keys that are not a Map of name to non-empty key', () => {
      // @ts-expect-error a caller in plain JavaScript can pass the keys as an object
      expect(() => build({ web: 'web' })).to.throw(TypeError, /componentKeys is a Map/);
      expect(() => build(new Map([['web', '']]))).to.throw(TypeError, /componentKeys.*web/);
      // @ts-expect-error a caller in plain JavaScript can pass a key that is not text
      expect(() => build(new Map([['web', 7]]))).to.throw(TypeError, /componentKeys.*web/);
    });
  });

  describe('formerNames', () => {
    const WEB = `c${'b'.repeat(51)}a`;
    const KEYS = new Map([['site', WEB], ['db', 'db']]);
    const FORMER = new Map([[WEB, ['web', 'www']]]);
    /** @param {{componentKeys?: Map<string, string>, formerNames?: Map<string, string[]>}} opts */
    const build = (opts) => new HostedInstance({
      record: RegisteredSpec.deserialize(registered(v8), { chain: Chain.MAIN }), ...opts,
    });

    it('is empty when none are given, and then not written', () => {
      const record = HostedInstance.deserialize(registered(v8), { chain: Chain.MAIN });
      expect([...record.formerNames]).to.deep.equal([]);
      expect(record.serialize()).to.not.have.property('formerNames');
    });

    it('is written as a plain record and read back as the same names', () => {
      const read = HostedInstance.deserialize(build({ componentKeys: KEYS, formerNames: FORMER }).serialize(), { chain: Chain.MAIN });
      expect(read.formerNames).to.be.instanceOf(Map);
      expect([...read.formerNames]).to.deep.equal([...FORMER]);
    });

    it('cannot be changed through what it is given or what it hands out', () => {
      const given = new Map([[WEB, ['web']]]);
      const record = build({ componentKeys: KEYS, formerNames: given });
      present(given.get(WEB)).push('www');
      given.set('db', ['database']);
      expect([...record.formerNames], 'the map it was given').to.deep.equal([[WEB, ['web']]]);
      present(record.formerNames.get(WEB)).push('www');
      expect([...record.formerNames], 'the map it handed out').to.deep.equal([[WEB, ['web']]]);
    });

    it('answers a component\'s former names by its current name, through its key', () => {
      const record = build({ componentKeys: KEYS, formerNames: FORMER });
      expect(record.formerNamesOf('site')).to.deep.equal(['web', 'www']);
      expect(record.formerNamesOf('db')).to.deep.equal([]);
      expect(record.formerNamesOf('web'), 'a former name is not a component').to.deep.equal([]);
    });

    it('answers by name where no keys were derived, each component being keyed by its name', () => {
      const record = build({ formerNames: new Map([['cloudgit', ['git']]]) });
      expect(record.formerNamesOf('cloudgit')).to.deep.equal(['git']);
    });

    it('refuses names that are not a Map of key to a list of names', () => {
      // @ts-expect-error a caller in plain JavaScript can pass the names as an object
      expect(() => build({ formerNames: { [WEB]: ['web'] } })).to.throw(TypeError, /formerNames is a Map/);
      expect(() => build({ formerNames: new Map([[WEB, []]]) })).to.throw(TypeError, /formerNames.*c/);
      // @ts-expect-error a caller in plain JavaScript can pass a name list that is not a list
      expect(() => build({ formerNames: new Map([[WEB, 'web']]) })).to.throw(TypeError, /formerNames.*c/);
      expect(() => build({ formerNames: new Map([[WEB, ['']]]) })).to.throw(TypeError, /formerNames.*c/);
    });
  });

  it('keeps the removal as it was given it', () => {
    const record = HostedInstance.deserialize({ ...registered(v8), owed: { since: 1, reason: 'expired', force: false, broadcast: true } }, { chain: Chain.MAIN });
    // @ts-expect-error a caller in plain JavaScript can write to the removal it is handed
    expect(() => { present(record.owed).reason = 'other'; }).to.throw();
    expect(present(record.owed).reason).to.equal('expired');
  });

  it('requires a registered record', () => {
    // @ts-expect-error a caller in plain JavaScript can pass any record
    expect(() => new HostedInstance({ record: { name: 'x' } })).to.throw(/RegisteredSpec/);
  });

  describe('record fields', () => {
    function specFieldNames() {
      /** @type {Set<string>} */
      const names = new Set([...METADATA_KEYS, ...PAYLOAD_KEYS, 'encrypted', 'resources', 'features', 'enterprise']);
      for (let version = 1; version <= 9; version += 1) {
        const VersionClass = present(versionClassFor(version));
        const knownKeys = Reflect.get(VersionClass, 'knownKeys');
        (knownKeys instanceof Set ? knownKeys : []).forEach((key) => names.add(key));
        for (const schema of [VersionClass.canonicalSchema, VersionClass.submissionSchema]) {
          const properties = schema?.['properties'];
          Object.keys(isRecord(properties) ? properties : {}).forEach((key) => names.add(key));
        }
      }
      return names;
    }

    it('shares no name with a field of any spec version, nor with the registered record\'s', () => {
      const names = specFieldNames();
      expect(names.has('resources'), 'the sealed v9 form\'s resource summary is read').to.equal(true);
      for (const field of HOSTED_FIELDS) expect(names.has(field), field).to.equal(false);
      const registeredFields = Object.keys(RegisteredSpec.deserialize(registered(v8), { chain: Chain.MAIN }).serialize());
      for (const field of HOSTED_FIELDS) expect(registeredFields, field).to.not.include(field);
    });
  });
});
