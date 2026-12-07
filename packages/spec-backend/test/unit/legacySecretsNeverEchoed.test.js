import { assert, expect } from 'chai';
import { CODES, ValidationError, Chain } from '@runonflux/flux-spec';
import {
  FluxAppSpecV7,
  FluxAppSpecV8,
  SealedSpecV8,
  deserializeSpec,
} from '../../src/index.js';

/**
 * The legacy doors never echo a credential either.
 *
 * v7/v8 validation is hand-written — this package compiles no JSON schema — so
 * `x-secret` reaches none of it. What protects it is the entry mechanism:
 * `describeValue` redacts every non-scalar value and `normaliseEntry`
 * re-derives `value` for every entry on its way out, so a site cannot hand a
 * caller a container by writing one, and every legacy credential (`repoauth`,
 * `secrets`) reaches an error inside a container. A whole compose entry when
 * its type is wrong, the whole compose array when an encrypted spec wrongly
 * carries one.
 *
 * This is the canary over that mechanism at the legacy doors: it asserts on
 * what comes OUT, so it fails for a leak written any way at all, including
 * down a door added later. Each case names the rule it must reach, because a
 * case refused for another reason proves nothing about the rule it names.
 *
 * v8's `repoauth` is v9's `imageAuth` — the same registry credential, renamed
 * by the conversion — so it is covered here by shape and there by the mark.
 */

const CANARY = 'CANARY-3b70de-do-not-echo';

/**
 * A legacy document a case breaks one field of: any field may hold any value,
 * and the first component is a component.
 * @typedef {import('@runonflux/flux-spec').SpecBlob & {name: string}} BreakableComponent
 * @typedef {import('@runonflux/flux-spec').SpecBlob & {compose: [BreakableComponent, ...unknown[]]}} BreakableDoc
 */

/** @returns {BreakableComponent} */
function minimalV8Compose() {
  return {
    name: 'web',
    description: 'test',
    repotag: 'nginx:latest',
    ports: [31000],
    domains: [''],
    environmentParameters: [],
    commands: [],
    containerPorts: [80],
    containerData: '/data',
    cpu: 0.5,
    ram: 300,
    hdd: 5,
    repoauth: `${CANARY}-registry`,
  };
}

/** @returns {BreakableDoc} */
function minimalV8() {
  return {
    version: 8,
    name: 'test',
    description: 'test',
    owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
    compose: [minimalV8Compose()],
    instances: 3,
    contacts: [],
    geolocation: [],
    expire: 22000,
    nodes: [],
    staticip: false,
  };
}

/** @returns {BreakableDoc} */
function minimalV7() {
  const doc = minimalV8();
  doc.version = 7;
  doc.compose = [{ ...minimalV8Compose(), tiered: false, secrets: `${CANARY}-secrets` }];
  return doc;
}

/**
 * Everything a caller could read off a rejection, and the entries themselves.
 * @param {() => void} fn
 */
function caught(fn) {
  try {
    fn();
    return null;
  } catch (err) {
    const errors = ValidationError.isValidationError(err) ? err.errors : undefined;
    const message = err instanceof Error ? err.message : undefined;
    return { reported: JSON.stringify({ message, errors }), errors };
  }
}

describe('the legacy doors never echo a credential', () => {
  // Each case makes a DIFFERENT rule fail, chosen so the credential is not the
  // thing that failed — that is the shape the container leak takes, and the
  // reason a rule about secret fields alone would not have caught it.
  /** @type {Array<[string, string, Array<string|number>, () => void]>} */
  const cases = [
    ['a compose entry of the wrong type carries the whole entry', CODES.WRONG_TYPE, ['compose', 1], () => {
      const doc = minimalV8();
      doc.compose = [minimalV8Compose(), 'not-an-object'];
      FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
    }],
    ['an unknown component key carries the component', CODES.UNKNOWN_FIELD, ['compose', 'web'], () => {
      const doc = minimalV8();
      doc.compose[0]['bogus'] = 1;
      FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
    }],
    ['a bad instances count on a spec holding a credential', CODES.WRONG_TYPE, ['instances'], () => {
      const doc = minimalV8();
      doc.instances = 'three';
      FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
    }],
    ['a bad expire on a spec holding a credential', CODES.WRONG_TYPE, ['expire'], () => {
      const doc = minimalV8();
      doc.expire = 'never';
      FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
    }],
    // `deserialize` reads what is already on chain and `fromSubmission` admits
    // what is new, so the two enforce different rules — unknown keys are
    // refused only by the submission door. Both are driven here: a leak on
    // either reaches a caller.
    ['an unknown top-level key, at the submission door', CODES.UNKNOWN_FIELD, [], () => {
      const doc = minimalV8();
      doc['bogus'] = 1;
      FluxAppSpecV8.fromSubmission(doc, { chain: Chain.MAIN });
    }],
    ['an unknown component key, at the submission door', CODES.UNKNOWN_FIELD, ['compose', 'web'], () => {
      const doc = minimalV8();
      doc.compose[0]['bogus'] = 1;
      FluxAppSpecV8.fromSubmission(doc, { chain: Chain.MAIN });
    }],
    ['a v7 spec carrying secrets, rejected on another ground', CODES.WRONG_TYPE, ['instances'], () => {
      const doc = minimalV7();
      doc.instances = 'three';
      FluxAppSpecV7.deserialize(doc, { chain: Chain.MAIN });
    }],
    ['an encrypted v8 whose compose is not the empty sentinel', CODES.ENCRYPTED_SENTINEL_NOT_EMPTY, ['compose'], () => {
      SealedSpecV8.fromSubmission({
        version: 8,
        name: 'test',
        description: 'test',
        owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
        enterprise: 'blob',
        compose: [minimalV8Compose()],
        contacts: [],
        geolocation: [],
        instances: 3,
        expire: 22000,
        nodes: [],
        staticip: false,
      }, { chain: Chain.MAIN });
    }],
    ['the version-dispatching door', CODES.WRONG_TYPE, ['instances'], () => {
      const doc = minimalV8();
      doc.instances = 'three';
      deserializeSpec(doc, { chain: Chain.MAIN });
    }],
    // The bounds on the credentials themselves: the one place the credential
    // IS what failed, so shape alone would not protect it.
    ['a v8 registry credential over its length bound', CODES.OUT_OF_RANGE, ['compose', minimalV8().compose[0].name, 'repoauth'], () => {
      const doc = minimalV8();
      doc.compose[0].repoauth = `${CANARY}${'x'.repeat(15001)}`;
      FluxAppSpecV8.deserialize(doc, { chain: Chain.MAIN });
    }],
    ['a v7 secrets value over its length bound', CODES.OUT_OF_RANGE, ['compose', minimalV7().compose[0].name, 'secrets'], () => {
      const doc = minimalV7();
      doc.nodes = ['node1'];
      doc.compose[0].secrets = `${CANARY}${'x'.repeat(15001)}`;
      FluxAppSpecV7.deserialize(doc, { chain: Chain.MAIN });
    }],
    ['a v7 credential on an app that selects no nodes', CODES.UNSUPPORTED_COMBINATION, ['compose', minimalV7().compose[0].name, 'secrets'], () => {
      const doc = minimalV7();
      FluxAppSpecV7.deserialize(doc, { chain: Chain.MAIN });
    }],
  ];

  for (const [name, code, path, run] of cases) {
    it(name, () => {
      const result = caught(run);
      assert.exists(result, 'the case must actually fail, or it proves nothing');
      // The rule the case names must be the one that refused it; any other
      // refusal arrives before the entry under test is ever written.
      expect(result.errors, 'the refusal must be a validation error').to.be.an('array');
      expect(result.errors?.[0]?.code, `first refusal of: ${name}`).to.equal(code);
      expect(result.errors?.[0]?.path, `first refusal of: ${name}`).to.deep.equal(path);
      expect(result.reported, `leaked via: ${name}`).to.not.include(CANARY);
    });
  }

  it('a valid legacy spec carrying a credential is still accepted', () => {
    // Otherwise the cases above could be passing because a credential-bearing
    // spec is refused outright, which would prove nothing about echoing.
    expect(() => FluxAppSpecV8.deserialize(minimalV8(), { chain: Chain.MAIN })).to.not.throw();
  });
});
