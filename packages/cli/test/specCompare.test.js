import { expect } from 'chai';
import { createRequire } from 'module';
import { Chain } from '@runonflux/flux-spec';
import { deserializeSpec } from '@runonflux/flux-spec-backend';
import { callJson, fixtureFile } from './helpers/callHandler.js';
import { specCompare } from '../src/commands/spec.js';

const require = createRequire(import.meta.url);
const v9 = require('../../spec/test/fixtures/synthetic-v9-specs.json');
const legacy = require('../../spec/test/fixtures/production-specs.json');

describe('spec compare', () => {
  const v8 = legacy.v8.find((/** @type {{enterprise?: string}} */ s) => !s.enterprise);
  const height = v8.height;

  /**
   * @param {object} oldDoc
   * @param {object} newDoc
   */
  const compare = async (oldDoc, newDoc) => {
    const { status, json } = await callJson(specCompare, fixtureFile(oldDoc, 'old.json'), fixtureFile(newDoc, 'new.json'), {
      json: true, height: String(height),
    });
    expect(status).to.equal(0);
    return json;
  };

  it('reads a longer v1-v8 term from its expire', async () => {
    const json = await compare(v8, { ...v8, expire: v8.expire + 1000 });
    expect(json.ttlIncreased).to.equal(true);
  });

  it('reads an equal v1-v8 term as not increased', async () => {
    expect((await compare(v8, v8)).ttlIncreased).to.equal(false);
  });

  describe('across versions, measured at the height given', () => {
    const v8Seconds = deserializeSpec(v8, { chain: Chain.named('main') }).termSeconds({ height });

    it('reads a v9 term equal to the v8 one as not increased', async () => {
      expect((await compare(v8, { ...v9.minimal, ttl: v8Seconds })).ttlIncreased).to.equal(false);
    });

    it('reads a longer v9 term as increased', async () => {
      expect((await compare(v8, { ...v9.minimal, ttl: v8Seconds + 1 })).ttlIncreased).to.equal(true);
    });
  });
});
