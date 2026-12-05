import { expect } from 'chai';
import { createRequire } from 'module';
import { call, callJson, fixtureFile } from './helpers/callHandler.js';
import { specDeploy } from '../src/commands/spec.js';

const require = createRequire(import.meta.url);
const v9 = require('../../spec/test/fixtures/synthetic-v9-specs.json');

describe('spec deployment', () => {
  const file = fixtureFile(v9.httpLoadBalanced);

  it('shows each component as its container is built: image, resources, port bindings and environment', async () => {
    const { status, json } = await callJson(specDeploy, file, { json: true });
    expect(status).to.equal(0);
    const web = json.components.web;
    expect(web).to.include({ image: 'myapp/frontend:v2.1', cpu: v9.httpLoadBalanced.components.web.cpu });
    expect(web.portBindings).to.deep.equal({ '8080/tcp': [{ HostPort: '31500' }] });
    expect(web.env).to.include.members(['NODE_ENV=production', 'LOG_LEVEL=info']);
    expect(web.identifier).to.be.a('string').and.not.equal('');
  });

  it('prints the same view as text', async () => {
    const { status, stdout } = await call(specDeploy, file, {});
    expect(status).to.equal(0);
    expect(stdout).to.include('myapp/frontend:v2.1');
    expect(stdout).to.include('31500');
  });
});
