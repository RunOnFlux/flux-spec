import { assert, expect } from 'chai';
import { createRequire } from 'module';
import {
  Chain, FluxAppSpecV9, OpenedSpec, VIEW_MECHANISM,
} from '@runonflux/flux-spec';
import { FluxAppSpecV8 } from '../../src/index.js';

const require = createRequire(import.meta.url);
const messages = require('../../../spec/test/fixtures/production-messages.json');

const v9Document = () => ({
  version: 9,
  name: 'privateapp',
  description: 'A private app',
  owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
  instances: 3,
  ttl: 2592000,
  contacts: { email: ['ops@example.com'] },
  components: {
    web: {
      name: 'web',
      description: 'Web',
      image: 'nginx:latest',
      cpu: 0.5,
      memory: 300,
      rootFsGb: 2,
      imageAuth: 'registryuser:hunter2',
      ports: { http: { containerPort: 80, hostPort: 31000 } },
    },
  },
});
const v8Document = () => {
  const message = messages.v8.find((m) => !m.appSpecifications.enterprise);
  assert.exists(message, 'the corpus holds a cleartext v8 message');
  return { ...message.appSpecifications, nodes: ['1.2.3.4'] };
};

describe('a private spec, from its owner', () => {
  it('is an encrypted app, readable, with no wire form', () => {
    const spec = FluxAppSpecV9.fromPrivateSubmission(v9Document(), { chain: Chain.MAIN });
    expect(spec.isEncrypted).to.equal(true);
    expect(spec.sealed).to.equal(false);
    expect(spec.viewMechanism).to.equal(VIEW_MECHANISM.HPKE_VIEW);
    expect(Reflect.get(spec, 'serialize')).to.equal(undefined);
    expect(Reflect.get(spec, 'allSerializations')).to.equal(undefined);
    expect(spec.getComponent('web')?.imageAuth).to.equal('registryuser:hunter2');
  });

  it('is the only door to the private rules, for v8 as for v9', () => {
    expect(() => FluxAppSpecV9.fromSubmission(v9Document(), { chain: Chain.MAIN, encrypted: true }))
      .to.throw(/validated by its version class's fromPrivateSubmission/);
    expect(() => FluxAppSpecV8.fromSubmission(v8Document(), { chain: Chain.MAIN, encrypted: true }))
      .to.throw(/validated by its version class's fromPrivateSubmission/);
    expect(FluxAppSpecV8.fromPrivateSubmission(v8Document(), { chain: Chain.MAIN }).nodes).to.deep.equal(['1.2.3.4']);
  });

  it('equals a readable spec of the same contents, either way round', () => {
    const opened = FluxAppSpecV9.fromPrivateSubmission(v9Document(), { chain: Chain.MAIN });
    const readable = FluxAppSpecV9.fromCanonical(opened.toCanonical(), { chain: Chain.MAIN });
    expect(readable.equals(opened), 'readable to opened').to.equal(true);
    expect(opened.equals(readable), 'opened to readable').to.equal(true);
    expect(readable.equalsIgnoring(opened, ['description']), 'ignoring, readable to opened').to.equal(true);
    const other = FluxAppSpecV9.fromCanonical({ ...opened.toCanonical(), description: 'another' }, { chain: Chain.MAIN });
    expect(other.equals(opened)).to.equal(false);
    expect(opened.equals(other)).to.equal(false);
  });

  it('cancels into a spec as private as itself', () => {
    const cancelled = FluxAppSpecV9.fromPrivateSubmission(v9Document(), { chain: Chain.MAIN }).cancellation();
    expect(cancelled).to.be.instanceOf(OpenedSpec);
    expect(cancelled.ttl).to.equal(0);
    expect(Reflect.get(cancelled, 'serialize')).to.equal(undefined);
  });

  it('checks its contents and hands no spec back', () => {
    const spec = FluxAppSpecV9.fromPrivateSubmission(v9Document(), { chain: Chain.MAIN });
    expect(spec.validateContents({ purpose: 'submission' })).to.equal(undefined);
    expect(spec.validateContents({ purpose: 'gossip' })).to.equal(undefined);
  });
});
