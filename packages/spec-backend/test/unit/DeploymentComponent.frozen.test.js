/**
 * A resolved component hands out nothing a caller can change: no array, map or
 * mount object reachable from a getter is writable. Consumers cache these and
 * share them, so a write would reach every reader.
 *
 * The getters are discovered rather than listed, so one added later is covered.
 */
import { expect } from 'chai';
import { FluxAppSpecV9, Chain } from '@runonflux/flux-spec';
import { DeploymentSpec } from '../../src/domain/DeploymentSpec.js';
import { firstOf, present } from './helpers/spec-test-helpers.js';

const APPS_FOLDER = '/dat/var/lib/fluxos/flux-apps';

function component() {
  const spec = FluxAppSpecV9.fromSubmission({
    version: 9,
    name: 'frozenprobe',
    description: 'fixture',
    owner: '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm',
    instances: 3,
    ttl: 2592000,
    contacts: { email: ['t@e.com'] },
    components: {
      web: {
        name: 'web',
        description: 'fixture',
        image: 'nginx:latest',
        cpu: 0.5,
        memory: 500,
        rootFsGb: 2,
        persistentStorage: {
          sizeGb: 5,
          mounts: { '/data': { source: 'data', destination: '/data' } },
        },
        ports: { tcp_80: { containerPort: 80, hostPort: 31000, protocol: 'tcp' } },
        loadBalancing: { tcp_80: { provider: 'haproxy', mode: 'http' } },
        env: { NODE_ENV: 'production' },
      },
    },
  }, { chain: Chain.MAIN });
  return present(DeploymentSpec.fromSpec(spec, APPS_FOLDER, { replica: null }).getComponent('web'));
}

/** Every getter that answers with an object of some kind, found by asking. */
/** @param {import('../../src/domain/DeploymentComponent.js').DeploymentComponent} comp */
function objectMembers(comp) {
  const proto = Object.getPrototypeOf(comp);
  /** @type {Array<{name: string, value: object}>} */
  const found = [];
  for (const name of Object.getOwnPropertyNames(proto)) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, name);
    if (!descriptor || typeof descriptor.get !== 'function') continue;
    let value;
    try { value = Reflect.get(comp, name); } catch { continue; }
    if (value !== null && typeof value === 'object') found.push({ name, value });
  }
  return found;
}

describe('a resolved component is frozen through, not only at the shell', () => {
  const comp = component();

  it('the instance itself is frozen', () => {
    expect(Object.isFrozen(comp)).to.equal(true);
  });

  it('found members worth checking', () => {
    // Without this the loop below can pass by finding nothing.
    const members = objectMembers(comp);
    expect(members.length, 'no object-valued members were found').to.be.greaterThan(6);
  });

  it('every object-valued member is frozen', () => {
    const thawed = objectMembers(comp)
      .filter(({ value }) => !Object.isFrozen(value))
      .map(({ name }) => name);
    expect(thawed, `these members are still mutable: ${thawed.join(', ')}`).to.deep.equal([]);
  });

  it('the elements inside an array member are frozen too', () => {
    // The array being frozen stops push and splice; it does not stop
    // `mounts[0].Source = '/elsewhere'`, which is the version that changes what
    // a container is given without changing the array at all.
    for (const { name, value } of objectMembers(comp)) {
      if (!Array.isArray(value)) continue;
      for (const [i, element] of value.entries()) {
        if (element === null || typeof element !== 'object') continue;
        expect(Object.isFrozen(element), `${name}[${i}] is mutable`).to.equal(true);
      }
    }
  });

  it('refuses a push, a write and an element write', () => {
    // Stated as the three shapes a caller actually reaches for, and asserted as
    // throws: these tests run as ES modules, which are strict. In sloppy mode
    // every one of these is a silent no-op.
    // @ts-expect-error a caller in plain JavaScript can push any element
    expect(() => comp.mounts.push({ smuggled: true })).to.throw(TypeError);
    // @ts-expect-error a caller in plain JavaScript can write any element
    expect(() => { comp.mounts[0] = { smuggled: true }; }).to.throw(TypeError);
    expect(() => { firstOf(comp.mounts).Source = '/elsewhere'; }).to.throw(TypeError);
  });

  it('the method-shaped content members are frozen as well', () => {
    // contentBlobMounts and friends are methods rather than getters, so the
    // sweep above does not reach them. They return the stored field when there
    // is one, so they need the same guarantee.
    /** @type {Array<'contentBlobMounts'|'contentSlotMounts'|'injectedSyncExcludes'|'injectedContentFiles'>} */
    const methods = ['contentBlobMounts', 'contentSlotMounts', 'injectedSyncExcludes', 'injectedContentFiles'];
    for (const name of methods) {
      expect(typeof comp[name], `${name} is not a method any more`).to.equal('function');
      expect(Object.isFrozen(comp[name]()), `${name}() is mutable`).to.equal(true);
    }
  });
});
