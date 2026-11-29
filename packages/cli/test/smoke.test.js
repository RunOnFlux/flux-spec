import { expect } from 'chai';
import { createRequire } from 'module';
import { call, fixtureFile } from './helpers/callHandler.js';
import {
  specInspect, specValidate, specCanonical, specHash, specDeploy, specSignPayload,
  specPlacement, specConstraints, specConvert, specCompare,
} from '../src/commands/spec.js';
import {
  eventInspect, eventVerify, eventCanonical, eventHash,
} from '../src/commands/event.js';
import {
  policyInfo, policyTags, policyBits, policyGroups, policyClassifyPort,
  policyInputs, policyPrice, policyPriceUpdate,
} from '../src/commands/policy.js';
import { generateSpec } from '../src/commands/generate.js';
import { ingressKeygen } from '../src/commands/ingress.js';

const require = createRequire(import.meta.url);
const v9 = require('../../spec/test/fixtures/synthetic-v9-specs.json');
const legacy = require('../../spec/test/fixtures/production-specs.json');
const messages = require('../../spec/test/fixtures/production-messages.json');

// The CLI is a thick consumer of all three library packages. Nothing else exercises it,
// so a renamed method or changed return shape in flux-spec breaks it silently until
// someone runs a command by hand. These drive every subcommand against real fixtures and
// assert only that it completes and produces output — deliberately shallow, because the
// point is breadth: any API drift surfaces here as a thrown error rather than in
// production. Depth belongs in the per-command suites.
//
// In-process (~1ms/call). Spawned, this breadth would cost ~15s and buy nothing extra.
describe('every subcommand runs', () => {
  const v9File = fixtureFile(v9.httpLoadBalanced);
  const v9Minimal = fixtureFile(v9.minimal);
  const v8File = fixtureFile(legacy.v8.find((s) => !s.enterprise));
  const eventFile = fixtureFile(messages.v8.find((m) => m.appSpecifications && !m.appSpecifications.enterprise));

  // Handlers whose signature is (file, opts, w) and which accept a v9 spec.
  const SPEC_OVER_V9 = [
    ['inspect', specInspect],
    ['validate', specValidate],
    ['canonical', specCanonical],
    ['hash', specHash],
    ['deployment', specDeploy],
    ['sign-payload', specSignPayload],
    ['placement', specPlacement],
  ];

  describe('spec', () => {
    for (const [name, handler] of SPEC_OVER_V9) {
      for (const json of [false, true]) {
        it(`spec ${name}${json ? ' --json' : ''}`, async () => {
          const { status, stdout, error } = await call(handler, v9File, { json });
          expect(status, error?.message).to.equal(0);
          expect(stdout.trim(), 'produced no output').to.not.equal('');
        });
      }
    }

    it('spec constraints', async () => {
      const { status, stdout } = await call(specConstraints, {});
      expect(status).to.equal(0);
      expect(stdout.trim()).to.not.equal('');
    });

    it('spec convert (v8 → v9)', async () => {
      const { status, stdout, error } = await call(specConvert, v8File, { height: '1700000' });
      expect(status, error?.message).to.equal(0);
      expect(stdout).to.match(/version/);
    });

    it('spec compare', async () => {
      const { status, stdout, error } = await call(specCompare, v9Minimal, v9File, {});
      expect(status, error?.message).to.equal(0);
      expect(stdout.trim()).to.not.equal('');
    });
  });

  describe('event', () => {
    for (const [name, handler] of [
      ['inspect', eventInspect],
      ['verify', eventVerify],
      ['canonical', eventCanonical],
      ['hash', eventHash],
    ]) {
      it(`event ${name}`, async () => {
        // verify/hash legitimately exit non-zero on a fixture whose signature no longer
        // checks out — what matters here is that they ran and reported, not the verdict.
        const { stdout } = await call(handler, eventFile, {});
        expect(stdout.trim(), 'produced no output').to.not.equal('');
      });
    }
  });

  describe('policy', () => {
    for (const [name, handler] of [
      ['info', policyInfo],
      ['tags', policyTags],
      ['bits', policyBits],
      ['groups', policyGroups],
    ]) {
      for (const json of [false, true]) {
        it(`policy ${name}${json ? ' --json' : ''}`, async () => {
          const { status, stdout, error } = await call(handler, { json });
          expect(status, error?.message).to.equal(0);
          expect(stdout.trim()).to.not.equal('');
        });
      }
    }

    it('policy classify-port', async () => {
      const { status, stdout } = await call(policyClassifyPort, '8080', {});
      expect(status).to.equal(0);
      expect(stdout.trim()).to.not.equal('');
    });

    for (const [name, handler] of [['inputs', policyInputs], ['price', policyPrice]]) {
      it(`policy ${name}`, async () => {
        const { status, stdout, error } = await call(handler, v9File, { height: '0' });
        expect(status, error?.message).to.equal(0);
        expect(stdout.trim()).to.not.equal('');
      });
    }

    it('policy price-update', async () => {
      // The FLUX/USD rate is required — see policyPriceUpdate.test.js for why.
      const { status, stdout, error } = await call(
        policyPriceUpdate, v9Minimal, v9File, { height: '0', fluxUsdPriceE4: '691' },
      );
      expect(status, error?.message).to.equal(0);
      expect(stdout.trim()).to.not.equal('');
    });
  });

  describe('generate', () => {
    for (const profile of ['minimal', 'typical', 'full']) {
      it(`spec generate --profile ${profile}`, async () => {
        const { status, stdout, error } = await call(generateSpec, { owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm', profile });
        expect(status, error?.message).to.equal(0);
        expect(() => JSON.parse(stdout)).to.not.throw();
      });
    }
  });

  describe('ingress', () => {
    it('ingress keygen', async () => {
      const { status, stdout, error } = await call(ingressKeygen, { kid: 'ft-smoke', json: true });
      expect(status, error?.message).to.equal(0);
      const parsed = JSON.parse(stdout);
      expect(parsed.kid).to.equal('ft-smoke');
      expect(parsed.pub, 'public half').to.be.a('string');
      expect(parsed.priv, 'private half').to.be.a('string');
    });
  });
});
