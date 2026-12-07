import { expect } from 'chai';
import {
  Activation,
  CODES,
  ComponentPersistentStorage,
  Placement,
  ValidationError,
  appNetworkNameFor,
  boundHostPorts,
  canonicalJwk,
  componentDependencyEdges,
  componentHostDiskGb,
  containerHostnameFor,
  manifestPutDigest,
  networkAliasesFor,
  platformEnvNames,
  qualifiedNetworkAliasesFor,
  requestSignatureBase,
  serializeInnerList,
  serializeItem,
  signatureBase,
  standingNames,
  standingNamesRefusal,
  v7SecretsRefusal,
} from '../src/index.js';
import { component } from '../src/httpMessageSignature.js';

// An optional field of an input object reads the same left out or passed as
// undefined. Each case passes undefined for every optional field it names and
// expects the answer given with the field left out; the type check of this
// file holds the declarations to it.

const alice = '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm';
const bob = '196GJWyLxzAw3MirTT7Bqs2iGpUQio29GH';

describe('an optional input field passed as undefined reads as left out', () => {
  it('a session key without y', () => {
    const x = new Uint8Array(32).fill(7);
    expect(canonicalJwk({ crv: 'Ed25519', x, y: undefined })).to.equal(canonicalJwk({ crv: 'Ed25519', x }));
  });

  it('a manifest put without a pending message', () => {
    const fields = {
      identity: 'app', ownedFrom: 0, version: 1, timestamp: 1, keptLocators: [],
    };
    expect(manifestPutDigest({ ...fields, pendingMessageHash: undefined })).to.equal(manifestPutDigest(fields));
  });

  it('a component without edges', () => {
    const plain = { a: {}, b: {} };
    expect(componentDependencyEdges({ a: { dependsOn: undefined, persistentStorage: undefined }, b: {} }))
      .to.deep.equal(componentDependencyEdges(plain));
    expect(componentDependencyEdges({
      a: { persistentStorage: { referencedComponents: undefined, crossComponentMounts: undefined } }, b: {},
    })).to.deep.equal(componentDependencyEdges(plain));
  });

  it('a component without ports', () => {
    expect(boundHostPorts({ ports: undefined, effectiveForReplica: undefined }, [])).to.deep.equal(boundHostPorts({}, []));
  });

  it('a component without persistent storage', () => {
    expect(componentHostDiskGb({ persistentStorage: undefined, storage: 5 })).to.equal(componentHostDiskGb({ storage: 5 }));
  });

  it('persistent storage without mounts or sync', () => {
    const left = new ComponentPersistentStorage({
      sizeGb: 1, mounts: undefined, crossComponentMounts: undefined, sync: undefined,
    });
    expect(left.equals(new ComponentPersistentStorage({ sizeGb: 1 }))).to.equal(true);
  });

  it('a message without its optional parts, and a request without headers', () => {
    const ids = [component('@method'), component('@path')];
    const given = {
      method: 'GET', scheme: undefined, authority: undefined, target: '/x', status: undefined, headers: undefined,
    };
    expect(signatureBase(given, ids, new Map())).to.equal(signatureBase({ method: 'GET', target: '/x' }, ids, new Map()));
    const params = {
      created: 1764316800, nonce: 'AAECAwQFBgcICQoLDA0ODw', keyid: 'kPrK_qmxVWaYVA9wwBF6Iuo3vVzz7TxHCTwXBygrS4k', alg: 'ed25519',
    };
    expect(requestSignatureBase({ method: 'GET', target: '/x?flux-target=1.2.3.4', headers: undefined }, params, 'url'))
      .to.equal(requestSignatureBase({ method: 'GET', target: '/x?flux-target=1.2.3.4' }, params, 'url'));
  });

  it('a structured field item without parameters', () => {
    expect(serializeItem({ value: 1, params: undefined })).to.equal(serializeItem({ value: 1 }));
    expect(serializeInnerList({ value: [{ value: 1 }], params: undefined })).to.equal(serializeInnerList({ value: [{ value: 1 }] }));
  });

  it('a validation entry not marked redacted', () => {
    const entry = { path: ['a'], code: CODES.INVALID_VALUE, message: 'bad' };
    expect(new ValidationError([{ ...entry, redacted: undefined }]).errors).to.deep.equal(new ValidationError([entry]).errors);
  });

  it('a component view without named ports, and an app without named replicas', () => {
    expect([...platformEnvNames({ namedPorts: undefined }, { namedReplica: undefined })]).to.deep.equal([...platformEnvNames({})]);
  });

  it('an activation without a name or a predecessor', () => {
    const given = new Activation({ main: 1 }, { name: undefined, notBefore: undefined });
    expect(given.name).to.equal(new Activation({ main: 1 }).name);
  });

  it('a container without a replica, and an app without an identity', () => {
    const parts = { component: 'web', appName: 'app' };
    expect(networkAliasesFor({ ...parts, replica: undefined })).to.deep.equal(networkAliasesFor(parts));
    expect(qualifiedNetworkAliasesFor({ ...parts, replica: undefined })).to.deep.equal(qualifiedNetworkAliasesFor(parts));
    expect(containerHostnameFor({ component: 'web', replica: undefined })).to.equal(containerHostnameFor({ component: 'web' }));
    expect(appNetworkNameFor({ identity: undefined, appName: 'app' })).to.equal(appNetworkNameFor({ appName: 'app' }));
  });

  it('a node without a known identity or region', () => {
    const targeted = new Placement({
      staticIp: false, dataCenter: false, geoAllow: [{ continent: 'EU', country: 'DE' }], geoDeny: null, mode: 'candidate', targetIps: ['1.2.3.4'], targetOutpoints: [], targetOperators: [],
    });
    expect(targeted.matchesTarget({ ip: undefined, outpoint: undefined, operator: undefined })).to.equal(targeted.matchesTarget({}));
    const node = { hasStaticIp: false, isDataCenter: false };
    expect(targeted.matches({ ...node, location: { continent: 'EU', country: undefined, region: undefined } }))
      .to.equal(targeted.matches({ ...node, location: { continent: 'EU' } }));
  });

  it('an update and a standing without the parts it may leave out', () => {
    const given = {
      version: 9, owner: undefined, components: undefined, content: undefined, grants: undefined,
    };
    const standing = { listed: undefined, manifest: undefined, records: undefined };
    expect(standingNames(given, standing)).to.deep.equal(standingNames({ version: 9 }, {}));
    expect(standingNamesRefusal(given, standing)).to.deep.equal(standingNamesRefusal({ version: 9 }, {}));
    const slotless = { version: 9, components: { web: { persistentStorage: { getMountsWithContentSlot: undefined } } }, content: { manifest: undefined } };
    expect(standingNamesRefusal(slotless, { manifest: { hash: 'h', specOwnerSigned: false, ownedFrom: 0, slots: undefined } }))
      .to.deep.equal(standingNamesRefusal({ version: 9, components: { web: {} }, content: {} }, { manifest: { hash: 'h', specOwnerSigned: false, ownedFrom: 0 } }));
  });

  it('a sealed field submission and uses without the parts they may leave out', () => {
    const submission = {
      appName: 'app', owner: alice, isRegistration: true, secrets: 'x',
    };
    const earlier = { owner: bob, secrets: 'x' };
    const refused = v7SecretsRefusal(submission, { live: [], earlier: [earlier] });
    expect(refused).to.not.equal(null);
    expect(v7SecretsRefusal({ ...submission, componentName: undefined }, {
      live: [], earlier: [{ ...earlier, appName: undefined, repoauth: undefined }],
    })).to.deep.equal(refused);
  });
});
