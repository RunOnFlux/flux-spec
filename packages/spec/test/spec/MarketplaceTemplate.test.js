import { assert, expect } from 'chai';
import { MarketplaceTemplate } from '../../src/spec/MarketplaceTemplate.js';
import { FluxAppSpecV9 } from '../../src/spec/FluxAppSpecV9.js';
import { ValidationError } from '../../src/ValidationError.js';
import { CODES } from '../../src/errorCodes.js';
import { Chain } from '../../src/Chain.js';

const UUID = '0b7c1a52-3f0e-4c8e-9a51-2d6f0e7b9c11';
const TIER = '5d2e8f10-1b3a-4c6d-8e9f-a0b1c2d3e4f5';
const OTHER_TIER = '6e3f9a21-2c4b-4d7e-9fa0-b1c2d3e4f5a6';
const OWNER = '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm';
const DEPLOYER = {
  name: 'my-app', owner: OWNER, contacts: { email: ['admin@example.com'], storageRef: null }, chain: Chain.MAIN,
};

/** The template's spec: a v9 submission without owner or contacts. */
const templateSpec = () => ({
  version: 9,
  name: 'template-app',
  description: 'Template app',
  instances: 3,
  ttl: 2592000,
  components: {
    web: {
      name: 'web',
      description: 'Web server',
      image: 'nginx:latest',
      cpu: 0.5,
      memory: 300,
      rootFsGb: 2,
      ports: { http: { containerPort: 80, hostPort: 31000 } },
      env: { NODE_ENV: 'production', USER: 'default' },
    },
  },
});

/** @param {Record<string, unknown>} [extra] */
const untiered = (extra = {}) => ({
  uuid: UUID, templateVersion: 2, spec: templateSpec(), userConfigurable: ['components.web.env.USER'], ...extra,
});

/** @param {Record<string, unknown>} [extra] */
const tiered = (extra = {}) => untiered({
  useConfig: true,
  configs: [
    { id: TIER, overrides: { instances: 5, components: { web: { cpu: 2 } } } },
    { id: OTHER_TIER, overrides: {} },
  ],
  ...extra,
});

/**
 * A deployment of the template: its tier's spec, the deployer's identity, and a
 * marketplace field naming the template.
 * @param {?string} configId
 * @param {Record<string, unknown>} [changes]
 */
const deployment = (configId, changes = {}) => {
  const base = MarketplaceTemplate.from(configId ? tiered() : untiered()).specFor(configId, DEPLOYER).serialize();
  return /** @type {FluxAppSpecV9} */ (FluxAppSpecV9.fromSubmission({
    ...base,
    marketplace: { templateId: UUID, templateVersion: 2, configId },
    ...changes,
  }, { chain: Chain.MAIN }));
};

/**
 * @param {() => unknown} fn
 * @returns {import('../../src/types.js').ErrorEntry[]}
 */
const refusal = (fn) => {
  try {
    fn();
  } catch (error) {
    if (error instanceof ValidationError) return error.errors;
    throw error;
  }
  throw new Error('expected a ValidationError');
};

describe('MarketplaceTemplate', () => {
  describe('from', () => {
    it('reads a template, ignoring fields the marketplace adds for its listing', () => {
      const template = MarketplaceTemplate.from(tiered({ title: 'A listing', icon: 'x.png' }));
      expect(template.uuid).to.equal(UUID);
      expect(template.templateVersion).to.equal(2);
      expect(template.useConfig).to.equal(true);
      expect(template.configIds).to.deep.equal([TIER, OTHER_TIER]);
      expect(template.userConfigurable).to.deep.equal(['components.web.env.USER']);
    });

    it('treats an absent useConfig, configs and userConfigurable as untiered with nothing configurable', () => {
      const template = MarketplaceTemplate.from({ uuid: UUID, templateVersion: 1, spec: templateSpec() });
      expect(template.useConfig).to.equal(false);
      expect(template.configIds).to.deep.equal([]);
      expect(template.userConfigurable).to.deep.equal([]);
    });

    it('refuses a value that is not a template, naming each field that is wrong', () => {
      expect(refusal(() => MarketplaceTemplate.from([]))[0]?.code).to.equal(CODES.WRONG_TYPE);
      const errors = refusal(() => MarketplaceTemplate.from({
        uuid: 'NOT-A-UUID', templateVersion: 0, spec: [], useConfig: 'yes', configs: {}, userConfigurable: [1],
      }));
      expect(errors.map((e) => [e.field, e.code])).to.deep.equal([
        ['uuid', CODES.INVALID_VALUE],
        ['templateVersion', CODES.OUT_OF_RANGE],
        ['spec', CODES.WRONG_TYPE],
        ['useConfig', CODES.WRONG_TYPE],
        ['configs', CODES.WRONG_TYPE],
        ['userConfigurable', CODES.WRONG_TYPE],
      ]);
      expect(refusal(() => MarketplaceTemplate.from(untiered({ templateVersion: 1_000_001 })))[0]?.code).to.equal(CODES.OUT_OF_RANGE);
      expect(refusal(() => MarketplaceTemplate.from(untiered({ templateVersion: '2' })))[0]?.code).to.equal(CODES.OUT_OF_RANGE);
    });

    it('refuses a config with a bad id, an id listed twice, or overrides that are not an object', () => {
      const errors = refusal(() => MarketplaceTemplate.from(tiered({
        configs: [{ id: 'tier-1', overrides: {} }, { id: TIER }, { id: TIER }, { id: OTHER_TIER, overrides: [] }],
      })));
      expect(errors.map((e) => [e.field, e.code])).to.deep.equal([
        ['configs[0].id', CODES.INVALID_VALUE],
        ['configs[2].id', CODES.DUPLICATE_VALUE],
        ['configs[3].overrides', CODES.WRONG_TYPE],
      ]);
    });

    it('refuses a reserved property name anywhere in the template', () => {
      const hostile = JSON.parse(`{"uuid": "${UUID}", "templateVersion": 1, "spec": {"version": 9},
        "useConfig": true, "configs": [{"id": "${TIER}", "overrides": {"__proto__": {"instances": 64}}}]}`);
      const errors = refusal(() => MarketplaceTemplate.from(hostile));
      expect(errors.map((e) => [e.path, e.code])).to.deep.equal([
        [['configs', 0, 'overrides', '__proto__'], CODES.RESERVED_PROPERTY_NAME],
      ]);
    });

    it('keeps its own copy: changing the document afterwards changes nothing', () => {
      const overrides = { instances: 5, components: { web: { cpu: 2 } } };
      const document = tiered({ configs: [{ id: TIER, overrides }, { id: OTHER_TIER, overrides: {} }] });
      const template = MarketplaceTemplate.from(document);
      document.spec.instances = 9;
      overrides.instances = 9;
      document.userConfigurable.push('instances');
      expect(template.specFor(TIER, DEPLOYER).instances).to.equal(5);
      expect(template.specFor(OTHER_TIER, DEPLOYER).instances).to.equal(3);
      expect(template.userConfigurable).to.deep.equal(['components.web.env.USER']);
      expect(Object.isFrozen(template.userConfigurable)).to.equal(true);
    });
  });

  describe('the tier a deployment names', () => {
    it('an untiered template takes no configId', () => {
      const template = MarketplaceTemplate.from(untiered());
      expect(template.configIdProblem(null)).to.equal(null);
      expect(template.configIdProblem(TIER)).to.equal('the template is not tiered, so configId must be null');
    });

    it('a tiered template takes one of its tiers, and nothing else', () => {
      const template = MarketplaceTemplate.from(tiered());
      expect(template.configIdProblem(TIER)).to.equal(null);
      expect(template.configIdProblem(OTHER_TIER)).to.equal(null);
      expect(template.configIdProblem(null)).to.equal('the template is tiered, so a configId is required');
      const unknown = '7f4a0b32-3d5c-4e8f-a0b1-c2d3e4f5a6b7';
      expect(template.configIdProblem(unknown)).to.equal(`the template has no config ${unknown}`);
    });
  });

  describe('specFor', () => {
    it('gives the base spec, completed with the deployer, for an untiered template', () => {
      const spec = MarketplaceTemplate.from(untiered()).specFor(null, DEPLOYER);
      assert.instanceOf(spec, FluxAppSpecV9);
      expect([spec.name, spec.owner, spec.instances]).to.deep.equal(['my-app', OWNER, 3]);
      expect(spec.contacts).to.deep.equal(DEPLOYER.contacts);
    });

    it('merges the tier\'s overrides into the base spec', () => {
      const spec = MarketplaceTemplate.from(tiered()).specFor(TIER, DEPLOYER);
      expect(spec.instances).to.equal(5);
      expect(spec.components['web']?.cpu).to.equal(2);
      expect(spec.components['web']?.memory).to.equal(300);
    });

    it('refuses a configId the template does not accept, at the deployment\'s configId', () => {
      const errors = refusal(() => MarketplaceTemplate.from(tiered()).specFor(null, DEPLOYER));
      expect(errors.map((e) => [e.field, e.code, e.message])).to.deep.equal([
        ['marketplace.configId', CODES.INVALID_VALUE, 'the template is tiered, so a configId is required'],
      ]);
    });
  });

  describe('check', () => {
    it('matches a deployment of the template and its tier', () => {
      expect(MarketplaceTemplate.from(untiered()).check(deployment(null)))
        .to.deep.equal({ matches: true, mismatches: [], unresolved: [] });
      expect(MarketplaceTemplate.from(tiered()).check(deployment(TIER)))
        .to.deep.equal({ matches: true, mismatches: [], unresolved: [] });
    });

    it('allows a change only where userConfigurable says', () => {
      const template = MarketplaceTemplate.from(untiered());
      const base = deployment(null).serialize();
      const web = /** @type {Record<string, any>} */ (base.components)['web'];
      const configured = FluxAppSpecV9.fromSubmission({
        ...base, components: { web: { ...web, env: { ...web.env, USER: 'me' } } },
      }, { chain: Chain.MAIN });
      expect(template.check(/** @type {FluxAppSpecV9} */ (configured)).matches).to.equal(true);
      const changed = /** @type {FluxAppSpecV9} */ (FluxAppSpecV9.fromSubmission({ ...base, instances: 4 }, { chain: Chain.MAIN }));
      expect(template.check(changed)).to.deep.equal({ matches: false, mismatches: ['instances'], unresolved: [] });
    });

    it('judges a deployment against its own tier', () => {
      const template = MarketplaceTemplate.from(tiered());
      const onOther = deployment(TIER, { marketplace: { templateId: UUID, templateVersion: 2, configId: OTHER_TIER } });
      expect(template.check(onOther).matches).to.equal(false);
    });

    it('refuses a deployment naming a tier the template does not accept', () => {
      const unknown = '7f4a0b32-3d5c-4e8f-a0b1-c2d3e4f5a6b7';
      expect(MarketplaceTemplate.from(tiered()).check(deployment(TIER, {
        marketplace: { templateId: UUID, templateVersion: 2, configId: unknown },
      }))).to.deep.equal({ matches: false, mismatches: [`the template has no config ${unknown}`], unresolved: [] });
      expect(MarketplaceTemplate.from(tiered()).check(deployment(TIER, {
        marketplace: { templateId: UUID, templateVersion: 2, configId: null },
      }))).to.deep.equal({ matches: false, mismatches: ['the template is tiered, so a configId is required'], unresolved: [] });
      expect(MarketplaceTemplate.from(untiered()).check(deployment(null, {
        marketplace: { templateId: UUID, templateVersion: 2, configId: TIER },
      }))).to.deep.equal({ matches: false, mismatches: ['the template is not tiered, so configId must be null'], unresolved: [] });
    });

    it('refuses a deployment of another template or version, or of none', () => {
      const template = MarketplaceTemplate.from(untiered());
      expect(template.check(deployment(null, { marketplace: { templateId: UUID, templateVersion: 3, configId: null } })))
        .to.deep.equal({ matches: false, mismatches: [`the spec names template ${UUID} v3, not ${UUID} v2`], unresolved: [] });
      expect(template.check(deployment(null, { marketplace: null })))
        .to.deep.equal({ matches: false, mismatches: ['the spec names no marketplace template'], unresolved: [] });
    });
  });
});
