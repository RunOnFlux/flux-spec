import { assert, expect } from 'chai';
import { createRequire } from 'module';
import { Chain } from '@runonflux/flux-spec';
import { versionClassFor } from '../../src/index.js';

const require = createRequire(import.meta.url);
const productionMessages = require('../../../spec/test/fixtures/production-messages.json');

/** @type {Record<string, Array<{appSpecifications?: import('@runonflux/flux-spec').SpecBlob}>|undefined>} */
const messagesByVersion = productionMessages;

/**
 * The host ports a v1-v8 document lists, read straight off the wire form: v1's
 * one `port`, v2-v3's `ports`, each v4-v8 compose entry's `ports` in compose
 * order; within a component, each port once, ascending.
 * @param {import('@runonflux/flux-spec').SpecBlob} doc
 * @returns {number[]}
 */
function listedPorts(doc) {
  /** @param {unknown} list */
  const numbers = (list) => (Array.isArray(list) ? [...new Set(list.map(Number))].sort((a, b) => a - b) : []);
  if (Array.isArray(doc.compose)) {
    return doc.compose.flatMap((/** @type {{ports?: unknown}} */ component) => numbers(component.ports));
  }
  if (doc.version === 1) return [Number(doc.port)];
  return numbers(doc.ports);
}

describe('a readable v1-v8 spec answers the host ports its document lists', () => {
  for (const version of [1, 2, 3, 4, 5, 6, 7, 8]) {
    it(`every cleartext v${version} spec in the production corpus`, () => {
      const docs = (messagesByVersion[`v${version}`] ?? [])
        .flatMap(({ appSpecifications: doc }) => (doc === undefined || doc.enterprise ? [] : [doc]));
      assert.isNotEmpty(docs, `the corpus holds a cleartext v${version} spec`);
      const VersionClass = versionClassFor(version);
      assert.exists(VersionClass, `a class reads v${version}`);
      for (const doc of docs) {
        const spec = VersionClass.deserialize(structuredClone(doc), { chain: Chain.MAIN });
        expect(spec.hostPorts(), `${doc.name}`).to.deep.equal(listedPorts(doc));
      }
    });
  }
});
