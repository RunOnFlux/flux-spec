import { expect } from 'chai';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DomainObject, Chain } from '@runonflux/flux-spec';
import { deserializeSpec } from '../../src/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const corpus = JSON.parse(fs.readFileSync(path.join(here, '../../../spec/test/fixtures/production-specs.json'), 'utf8'));

/**
 * Every getter a value's class chain declares, below Object, except `chain`: the
 * chain a spec was checked against says where its heights are, and is not part
 * of the document the spec is built of.
 * @param {object} value
 * @returns {string[]}
 */
function getterNames(value) {
  /** @type {Set<string>} */
  const names = new Set();
  for (let proto = Object.getPrototypeOf(value); proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
    for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(proto))) {
      if (typeof descriptor.get === 'function' && name !== 'chain') names.add(name);
    }
  }
  return [...names];
}

/** @param {object} value */
const isPlain = (value) => Array.isArray(value) || [Object.prototype, null].includes(Object.getPrototypeOf(value));

/**
 * @param {unknown} root
 * @returns {object[]}
 */
function reachableObjects(root) {
  /** @type {Set<object>} */
  const found = new Set();
  /** @param {unknown} value */
  const visit = (value) => {
    if (value === null || typeof value !== 'object' || found.has(value)) return;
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

describe('every object a legacy spec hands out is a domain object', () => {
  for (const [key, docs] of Object.entries(corpus)) {
    if (!Array.isArray(docs) || docs.length === 0) continue;
    it(`${key}: and none enters JSON as itself`, () => {
      const objects = docs.flatMap((doc) => reachableObjects(deserializeSpec(structuredClone(doc), { chain: Chain.MAIN })));
      expect(objects).to.not.be.empty;
      const offenders = [...new Set(objects.filter((object) => !(object instanceof DomainObject)).map((object) => object.constructor.name))];
      expect(offenders).to.deep.equal([]);
      for (const object of objects) {
        expect(() => JSON.stringify(object), object.constructor.name).to.throw(TypeError, /never JSON.stringify/);
      }
    });
  }
});
