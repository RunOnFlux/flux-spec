import { expect } from 'chai';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import {
  verifySessionRequest, verifySocketConnect, verifyGrantRevocation, verifyDelegationRevocation,
  verifySessionKeySignature, verifyDelegation, verifyAppInstruction, REFUSALS,
} from '../../src/signature/sessionGrant.js';
import {
  parseSessionKey, parseAuthorization, parseLine, SESSION_LIMITS, GRANT_LINE, DELEGATION_LINE,
} from '@runonflux/flux-spec';

const require = createRequire(import.meta.url);
const VECTORS = JSON.parse(fs.readFileSync(
  path.join(path.dirname(require.resolve('@runonflux/flux-spec/package.json')), 'vectors', 'sessionGrants.json'),
  'utf8',
));
const { context } = VECTORS;

function optionsFor(vector) {
  const o = vector.options ?? {};
  const cutoffs = o.revocationCutoffs ?? {};
  const revoked = new Set((o.revokedDelegations ?? []).map(([owner, id]) => `${owner} ${id}`));
  return {
    now: context.now,
    network: context.network,
    ownTarget: context.ownTarget,
    teamIds: context.teamIds,
    form: vector.form,
    requireApproval: o.requireApproval ?? false,
    delegable: o.delegable ?? null,
    revocationCutoff: async (fluxid) => cutoffs[fluxid] ?? null,
    isDelegationRevoked: async (owner, id) => revoked.has(`${owner} ${id}`),
  };
}

function plain(result) {
  return JSON.parse(JSON.stringify(result, (key, value) => (value instanceof Uint8Array ? Buffer.from(value).toString('hex') : value)));
}

describe('session grant verification over vectors/sessionGrants.json', () => {
  describe('accepted', () => {
    for (const v of VECTORS.accept) {
      it(v.name, async () => {
        const result = await verifySessionRequest(v.request, optionsFor(v));
        expect(result.ok, result.message).to.equal(true);
        for (const [key, value] of Object.entries(v.expect)) expect(plain(result)[key], key).to.deep.equal(value);
        const body = v.request.body ? Buffer.from(v.request.body, 'hex') : Buffer.alloc(0);
        expect(Buffer.from(result.contentDigest).equals(crypto.createHash('sha256').update(body).digest())).to.equal(true);
      });
    }
  });

  describe('refused, each for its reason', () => {
    for (const v of VECTORS.refuse) {
      it(v.name, async () => {
        const result = await verifySessionRequest(v.request, optionsFor(v));
        expect(result.ok).to.equal(false);
        expect(result.reason, result.message).to.equal(v.expect.reason);
        expect(REFUSALS).to.include(result.reason);
      });
    }
  });

  describe('accepted, then refused by the caller\'s replay table', () => {
    for (const v of VECTORS.replays) {
      it(v.name, async () => {
        const first = VECTORS.accept.find((a) => a.name === v.first);
        const seen = new Set();
        const record = (result) => {
          const id = JSON.stringify(v.key === 'approvalKey' ? [result.approvalKey.fluxid, result.approvalKey.id] : [result.replayKey.key, result.replayKey.nonce]);
          if (seen.has(id)) return false;
          seen.add(id);
          return true;
        };
        const a = await verifySessionRequest(first.request, optionsFor(first));
        expect(a.ok && record(a)).to.equal(true);
        const b = await verifySessionRequest(v.request, optionsFor(v));
        expect(b.ok, b.message).to.equal(true);
        expect(record(b)).to.equal(false);
      });
    }
  });

  describe('socket connections', () => {
    for (const v of VECTORS.sockets) {
      it(v.name, async () => {
        const result = await verifySocketConnect(v.auth, v.namespace, optionsFor(v));
        if (v.expect.ok) {
          expect(result.ok, result.message).to.equal(true);
          expect(result.fluxid).to.equal(v.expect.fluxid);
          expect(result.replayKey).to.deep.equal(v.expect.replayKey);
        } else {
          expect(result.reason, result.message).to.equal(v.expect.reason);
        }
      });
    }
  });

  describe('revocations', () => {
    for (const v of VECTORS.revocations) {
      it(v.name, async () => {
        const verify = v.kind === 'grant' ? verifyGrantRevocation : verifyDelegationRevocation;
        const result = await verify(v.line, v.sig, { network: context.network, now: context.now });
        if (v.expect.ok) {
          expect(result).to.deep.equal(v.expect);
        } else {
          expect(result.reason, result.message).to.equal(v.expect.reason);
        }
      });
    }
  });
});

describe('app instruction verification over vectors/sessionGrants.json', () => {
  for (const v of VECTORS.instructions) {
    it(v.name, async () => {
      const revoked = new Set((v.options.revokedDelegations ?? []).map(([owner, id]) => `${owner} ${id}`));
      const result = await verifyAppInstruction(v.instruction, {
        now: context.now,
        network: context.network,
        app: v.options.app,
        teamIds: context.teamIds,
        isDelegationRevoked: async (owner, id) => revoked.has(`${owner} ${id}`),
        issuedFrom: v.options.issuedFrom ?? null,
      });
      if (v.expect.ok) {
        expect(result, result.message).to.deep.equal(v.expect);
      } else {
        expect(result.reason, result.message).to.equal(v.expect.reason);
        expect(REFUSALS).to.include(result.reason);
      }
    });
  }

  it('refuses an instruction on a node of another network, and one for an app name in another case only by its registration', async () => {
    const accepted = VECTORS.instructions[0];
    const onTestnet = await verifyAppInstruction(accepted.instruction, { now: context.now, network: 'testnet', app: accepted.options.app });
    expect(onTestnet.reason).to.equal('network');
    const upper = await verifyAppInstruction(accepted.instruction, { now: context.now, network: context.network, app: { ...accepted.options.app, name: 'MYAPP' } });
    expect(upper.ok, upper.message).to.equal(true);
  });

  it('accepts a delegate whose delegation is issued as the session log starts', async () => {
    const before = VECTORS.instructions.find((v) => v.name === 'a delegate whose delegation is issued before the session log starts');
    const result = await verifyAppInstruction(before.instruction, {
      now: context.now, network: context.network, app: before.options.app, teamIds: context.teamIds, issuedFrom: before.options.issuedFrom - 1,
    });
    expect(result.ok, result.message).to.equal(true);
    expect(result.role).to.equal('delegate');
  });

  it('refuses a session log start that is not a time', async () => {
    const { instruction, options } = VECTORS.instructions[0];
    let thrown;
    try {
      await verifyAppInstruction(instruction, {
        now: context.now, network: context.network, app: options.app, issuedFrom: '0',
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).to.be.instanceOf(TypeError);
  });

  it('refuses to run without the node\'s clock, its network or the app it holds', async () => {
    const { instruction, options } = VECTORS.instructions[0];
    for (const bad of [
      { network: context.network, app: options.app },
      { now: context.now, network: 'regtest', app: options.app },
      { now: context.now, network: context.network, app: { name: 'myapp', owner: options.app.owner } },
    ]) {
      let thrown;
      try {
        await verifyAppInstruction(instruction, bad);
      } catch (error) {
        thrown = error;
      }
      expect(thrown, JSON.stringify(bad)).to.be.instanceOf(TypeError);
    }
  });
});

describe('session grant verification: the rules each vector does not reach', () => {
  const base = VECTORS.accept[0];

  it('names the clock difference when a request is outside the window', async () => {
    const result = await verifySessionRequest(base.request, { ...optionsFor(base), now: context.now + 400_000 });
    expect(result.reason).to.equal('clock');
    expect(result.message).to.match(/400 s before this node's clock/);
  });

  it('refuses a request on a node of another network', async () => {
    const result = await verifySessionRequest(base.request, { ...optionsFor(base), network: 'testnet' });
    expect(result.reason).to.equal('network');
  });

  it('runs on a labnet node, refusing a grant for another network', async () => {
    const result = await verifySessionRequest(base.request, { ...optionsFor(base), network: 'labnet' });
    expect(result.reason).to.equal('network');
  });

  it('refuses a grant issued before the session log starts, and accepts one issued at its start', async () => {
    const { issued } = parseLine(parseAuthorization(base.request.headers.authorization).grant, GRANT_LINE).fields;
    const before = await verifySessionRequest(base.request, { ...optionsFor(base), issuedFrom: issued + 1 });
    expect(before.reason).to.equal('grant-before-log');
    const at = await verifySessionRequest(base.request, { ...optionsFor(base), issuedFrom: issued });
    expect(at.ok, at.message).to.equal(true);
  });

  it('refuses a session log start that is not a number of milliseconds', async () => {
    let thrown;
    try {
      await verifySessionRequest(base.request, { ...optionsFor(base), issuedFrom: '0' });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).to.be.instanceOf(TypeError);
  });

  it('refuses a request whose Authorization, signature fields or Content-Digest are missing', async () => {
    for (const header of ['authorization', 'signature-input', 'signature', 'content-digest']) {
      const headers = { ...base.request.headers };
      delete headers[header];
      const result = await verifySessionRequest({ ...base.request, headers }, optionsFor(base));
      expect(result.reason, header).to.equal('malformed');
    }
  });

  it('applies a tighter limit the caller passes', async () => {
    const result = await verifySessionRequest(base.request, { ...optionsFor(base), limits: { grantLifetime: 60_000 } });
    expect(result.reason).to.equal('grant-lifetime');
  });

  it('keeps every limit the caller leaves out', async () => {
    const result = await verifySessionRequest(base.request, {
      ...optionsFor(base), now: context.now + 400_000, limits: { grantLifetime: SESSION_LIMITS.grantLifetime },
    });
    expect(result.reason).to.equal('clock');
  });

  it('refuses a limit looser than the protocol, unknown, or not a positive integer', async () => {
    for (const limits of [
      { window: SESSION_LIMITS.window + 1 }, { grantLifetime: 0 }, { window: -1 }, { window: 1.5 },
      { window: '300000' }, { windw: 1000 }, null, [],
    ]) {
      let thrown;
      try {
        await verifySessionRequest(base.request, { ...optionsFor(base), limits });
      } catch (err) {
        thrown = err;
      }
      expect(thrown, JSON.stringify(limits)).to.be.instanceOf(TypeError);
    }
  });

  it('of a P-256 signature\'s two forms, the low-S one verifies and the high-S twin does not', () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const jwk = publicKey.export({ format: 'jwk' });
    const key = { crv: 'P-256', publicKey: new Uint8Array([4, ...Buffer.from(jwk.x, 'base64url'), ...Buffer.from(jwk.y, 'base64url')]) };
    const n = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
    const message = Buffer.from('a request');
    const signature = new Uint8Array(crypto.sign('sha256', message, { key: privateKey, dsaEncoding: 'ieee-p1363' }));
    const s = BigInt(`0x${Buffer.from(signature.subarray(32)).toString('hex')}`);
    const withS = (value) => new Uint8Array([...signature.subarray(0, 32), ...Buffer.from(value.toString(16).padStart(64, '0'), 'hex')]);
    const low = s > n / 2n ? n - s : s;
    expect(verifySessionKeySignature(key, message, withS(low))).to.equal(true);
    expect(verifySessionKeySignature(key, message, withS(n - low))).to.equal(false);
    expect(verifySessionKeySignature({ crv: 'X25519', publicKey: new Uint8Array(32) }, message, withS(low))).to.equal(false);
  });
});

describe('session grant verification: a delegation checked once the app is known', () => {
  const v = VECTORS.accept.find((a) => a.expect.delegation);
  const { delegable } = v.options;

  it('a request accepted with deferDelegation carries its delegation unchecked', async () => {
    const result = await verifySessionRequest(v.request, { ...optionsFor(v), delegable: null, deferDelegation: true });
    expect(result.ok, result.message).to.equal(true);
    expect(result.delegation).to.equal(undefined);
    expect(result.delegationCredential.delegation).to.match(/^flux-delegation v1 /);
  });

  it('verifyDelegation then answers as the request check would have', async () => {
    const result = await verifySessionRequest(v.request, { ...optionsFor(v), delegable: null, deferDelegation: true });
    const options = { now: context.now, network: context.network };
    const ok = await verifyDelegation(result.delegationCredential, result.fluxid, { ...options, delegable });
    expect(ok.ok, ok.message).to.equal(true);
    expect(ok.delegation).to.deep.equal(v.expect.delegation);
    const wrongScope = await verifyDelegation(result.delegationCredential, result.fluxid, { ...options, delegable: { ...delegable, scope: 'console' } });
    expect(wrongScope.reason).to.equal('delegation');
    const otherOwner = await verifyDelegation(result.delegationCredential, result.fluxid, { ...options, delegable: { ...delegable, owner: context.teamIds[0] } });
    expect(otherOwner.reason).to.equal('delegation');
    const revoked = await verifyDelegation(result.delegationCredential, result.fluxid, { ...options, delegable, isDelegationRevoked: () => true });
    expect(revoked.reason).to.equal('delegation');
    const otherCaller = await verifyDelegation(result.delegationCredential, context.teamIds[0], { ...options, delegable });
    expect(otherCaller.reason).to.equal('delegation');
  });

  it('refuses a delegation issued before the session log starts, and accepts one issued at its start', async () => {
    const result = await verifySessionRequest(v.request, { ...optionsFor(v), delegable: null, deferDelegation: true });
    const { issued } = parseLine(result.delegationCredential.delegation, DELEGATION_LINE).fields;
    const options = { now: context.now, network: context.network, delegable };
    const before = await verifyDelegation(result.delegationCredential, result.fluxid, { ...options, issuedFrom: issued + 1 });
    expect(before.reason).to.equal('delegation');
    expect(before.message).to.match(/before this network's session log starts/);
    const at = await verifyDelegation(result.delegationCredential, result.fluxid, { ...options, issuedFrom: issued });
    expect(at.ok, at.message).to.equal(true);
  });
});
