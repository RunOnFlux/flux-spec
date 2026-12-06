import { expect } from 'chai';
import { createRequire } from 'module';
import { DomainObject } from '../src/DomainObject.js';
import { FluxAppSpecV9 } from '../src/spec/FluxAppSpecV9.js';
import { canonicalJson } from '../src/canonicalJson.js';
import { ValidationPurpose } from '../src/ValidationPurpose.js';
import { Chain } from '../src/Chain.js';

const require = createRequire(import.meta.url);
const fixtures = require('./fixtures/synthetic-v9-specs.json');

/**
 * Every getter a value's class chain declares, below Object.
 * @param {object} value
 */
function getterNames(value) {
  const names = new Set();
  for (let proto = Object.getPrototypeOf(value); proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
    for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(proto))) {
      if (typeof descriptor.get === 'function') names.add(name);
    }
  }
  return [...names];
}

/** @param {object} value */
const isPlain = (value) => Array.isArray(value) || [Object.prototype, null].includes(Object.getPrototypeOf(value));

/**
 * Every object a value hands out that is not plain data, found through its
 * getters and through the plain maps and lists they return.
 * @param {unknown} root
 * @returns {object[]}
 */
export function reachableObjects(root) {
  /** @type {Set<object>} */
  const found = new Set();
  /** @param {unknown} value */
  const visit = (value) => {
    if (value === null || typeof value !== 'object' || found.has(value)) return;
    // The network a spec is on is not part of it: it is in none of its forms.
    if (value instanceof Chain) return;
    if (isPlain(value)) {
      for (const member of Object.values(value)) visit(member);
      return;
    }
    found.add(value);
    for (const name of getterNames(value)) {
      let member;
      try { member = Reflect.get(value, name); } catch { continue; }
      visit(member);
    }
  };
  visit(root);
  return [...found];
}

describe('DomainObject', () => {
  // Built inside the tests, so a spec that fails to build fails them rather
  // than the whole run.
  /** @type {[string, FluxAppSpecV9][] | undefined} */
  let built;
  const specs = () => {
    built ??= Object.entries(fixtures).map(([name, doc]) => [name, FluxAppSpecV9.fromSubmission(structuredClone(doc), { chain: Chain.MAIN, purpose: ValidationPurpose.INSPECTION })]);
    return built;
  };

  it('every object a v9 spec hands out is a domain object', () => {
    const offenders = new Set();
    for (const [, spec] of specs()) {
      for (const object of reachableObjects(spec)) {
        if (!(object instanceof DomainObject)) offenders.add(object.constructor.name);
      }
    }
    expect([...offenders]).to.deep.equal([]);
  });

  it('the walk reaches every kind of part, so a part outside the base would be seen', () => {
    const kinds = new Set(specs().flatMap(([, spec]) => reachableObjects(spec).map((object) => object.constructor.name)));
    expect([...kinds]).to.include.members([
      'FluxAppSpecV9', 'Placement', 'Assignment', 'AppComponentV9', 'ComponentPersistentStorage', 'SyncSettings',
      'Mount', 'CrossComponentMount', 'Port', 'MeshPort', 'ShutdownSettings', 'PreStopHook', 'LivenessProbe',
      'Dependency', 'ReplicaOverride', 'HAProxyHttpLoadBalancer', 'HAProxyTcpLoadBalancer', 'PowerDnsLoadBalancer',
    ]);
  });

  it('no domain object enters JSON or a signed form as itself, and each defines its equality and forms', () => {
    const seen = new Map();
    for (const [, spec] of specs()) for (const object of reachableObjects(spec)) seen.set(object.constructor, object);
    for (const [cls, object] of seen) {
      expect(() => JSON.stringify(object), cls.name).to.throw(TypeError, /never JSON.stringify/);
      expect(() => canonicalJson({ part: object }), cls.name).to.throw(TypeError);
      for (const method of ['equals', 'toCanonical', 'serialize']) {
        expect(typeof object[method], `${cls.name}.${method}`).to.equal('function');
      }
      expect(object.equals(object), `${cls.name} equals itself`).to.equal(true);
    }
  });
});
