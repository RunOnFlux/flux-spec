// A load-balancing entry means different things either side of v9. A v9 owner opts in
// per port, so an entry is a deliberate request to publish it. Legacy specs cannot
// express that and synthesize an entry for every port they declare, so an entry there
// means only "a port exists".
//
// routes() tags each route with `inferred` so a load balancer can drop internal ports a
// legacy spec published by default without ever overruling an owner who asked for them.
import { expect } from 'chai';
import { FluxAppSpecV9, Chain } from '@runonflux/flux-spec';
import { DeploymentSpec } from '../../src/domain/DeploymentSpec.js';
import { FluxAppSpecV8 } from '../../src/spec/FluxAppSpecV8.js';
import { firstOf, present } from './helpers/spec-test-helpers.js';

const APPS_FOLDER = '/dat/var/lib/fluxos/flux-apps';

const v8spec = () => FluxAppSpecV8.deserialize({
  version: 8,
  name: 'legacyapp',
  description: 'x',
  owner: '19z6SjrVrWqBTLiCXWLRjcu9ydnzWNz3UD',
  compose: [{
    name: 'operator',
    description: 'operator',
    repotag: 'runonflux/shared-db:latest',
    ports: [36477, 38451, 32069],
    domains: ['', '', ''],
    environmentParameters: [],
    commands: [],
    containerPorts: [3307, 7071, 8008],
    containerData: '/data',
    cpu: 0.1,
    ram: 100,
    hdd: 1,
    repoauth: '',
  }],
  instances: 3,
  contacts: [],
  geolocation: [],
  expire: 88000,
  nodes: [],
  staticip: false,
}, { chain: Chain.MAIN });

const v9spec = () => FluxAppSpecV9.fromSubmission({
  version: 9,
  name: 'moderapp',
  description: 'x',
  owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
  ttl: 2592000,
  instances: 3,
  contacts: { email: ['a@b.com'] },
  components: {
    operator: {
      name: 'operator',
      description: 'x',
      image: 'runonflux/shared-db:latest',
      cpu: 0.5,
      memory: 300,
      rootFsGb: 2,
      ports: {
        internal: { containerPort: 7071, hostPort: 31002 },
        api: { containerPort: 8008, hostPort: 31003 },
      },
      loadBalancing: { api: { provider: 'haproxy', mode: 'http' } },
    },
  },
}, { chain: Chain.MAIN });

/** @param {ReturnType<typeof v8spec>|ReturnType<typeof v9spec>} spec */
const routesOf = (spec) => DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null }).routes('haproxy');

describe('DeploymentSpec.routes() — inferred vs declared', () => {
  it('marks every legacy route inferred: the spec routes each port it declares', () => {
    const routes = routesOf(v8spec());
    expect(routes).to.have.lengthOf(3);
    expect(routes.every((r) => r.inferred === true)).to.equal(true);
  });

  it('marks a v9 route declared: the owner opted that port in', () => {
    const routes = routesOf(v9spec());
    expect(routes).to.have.lengthOf(1);
    expect(firstOf(routes).portKey).to.equal('api');
    expect(firstOf(routes).inferred).to.equal(false);
  });

  it('does not route a v9 port the owner left out', () => {
    expect(routesOf(v9spec()).map((r) => r.portKey)).to.not.include('internal');
  });

  it('reports the same on the component itself', () => {
    const legacy = DeploymentSpec.fromSpec(v8spec(), APPS_FOLDER, { replica: null });
    const modern = DeploymentSpec.fromSpec(v9spec(), APPS_FOLDER, { replica: null });
    expect(present(legacy.getComponent('operator')).routesEveryPort).to.equal(true);
    expect(present(modern.getComponent('operator')).routesEveryPort).to.equal(false);
  });
});
