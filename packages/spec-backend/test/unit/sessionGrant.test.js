import { assert, expect } from 'chai';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import {
  verifySessionRequest, verifySocketConnect, verifyGrantRevocation, verifyDelegationRevocation,
  verifySessionKeySignature, verifyDelegation, verifyAppInstruction, verifyNodeReport, REFUSALS,
} from '../../src/signature/sessionGrant.js';
import {
  parseSessionKey, parseAuthorization, parseLine, SESSION_LIMITS, GRANT_LINE, DELEGATION_LINE, contentDigestFromHash,
} from '@runonflux/flux-spec';

const require = createRequire(import.meta.url);
const VECTORS = JSON.parse(fs.readFileSync(
  path.join(path.dirname(require.resolve('@runonflux/flux-spec/package.json')), 'vectors', 'sessionGrants.json'),
  'utf8',
));
const { context } = VECTORS;

/** @typedef {import('../../src/signature/types.js').SessionAcceptance} SessionAcceptance */

/**
 * What a refusal says, for an assertion's message; nothing for an acceptance.
 * @param {{ok: boolean, message?: string}} result
 */
const why = (result) => result.message;

/**
 * The reason a refusal names; nothing for an acceptance.
 * @param {{ok: boolean, reason?: string}} result
 */
const reasonOf = (result) => result.reason;

/**
 * @param {{
 *   form?: 'header'|'url',
 *   options?: {
 *     revocationCutoffs?: Record<string, number>, revokedDelegations?: Array<[string, string]>,
 *     requireApproval?: boolean, delegable?: import('../../src/signature/types.js').Delegable|null,
 *   },
 * }} vector
 * @returns {import('../../src/signature/types.js').SessionVerifyOptions}
 */
function optionsFor(vector) {
  const o = vector.options ?? {};
  const cutoffs = o.revocationCutoffs ?? {};
  const revoked = new Set((o.revokedDelegations ?? []).map(([owner, id]) => `${owner} ${id}`));
  return {
    now: context.now,
    network: context.network,
    ownTarget: context.ownTarget,
    teamIds: context.teamIds,
    ...(vector.form === undefined ? {} : { form: vector.form }),
    requireApproval: o.requireApproval ?? false,
    delegable: o.delegable ?? null,
    revocationCutoff: async (fluxid) => cutoffs[fluxid] ?? null,
    isDelegationRevoked: async (owner, id) => revoked.has(`${owner} ${id}`),
  };
}

/** @param {unknown} result */
function plain(result) {
  return JSON.parse(JSON.stringify(result, (key, value) => (value instanceof Uint8Array ? Buffer.from(value).toString('hex') : value)));
}

describe('session grant verification over vectors/sessionGrants.json', () => {
  describe('accepted', () => {
    for (const v of VECTORS.accept) {
      it(v.name, async () => {
        const result = await verifySessionRequest(v.request, optionsFor(v));
        assert(result.ok, why(result));
        for (const [key, value] of Object.entries(v.expect)) expect(plain(result)[key], key).to.deep.equal(value);
        const body = v.request.body ? Buffer.from(v.request.body, 'hex') : Buffer.alloc(0);
        assert.exists(result.contentDigest, 'a request carries its signed digest');
        expect(Buffer.from(result.contentDigest).equals(crypto.createHash('sha256').update(body).digest())).to.equal(true);
      });
    }
  });

  describe('refused, each for its reason', () => {
    for (const v of VECTORS.refuse) {
      it(v.name, async () => {
        const result = await verifySessionRequest(v.request, optionsFor(v));
        expect(result.ok).to.equal(false);
        expect(reasonOf(result), why(result)).to.equal(v.expect.reason);
        expect(REFUSALS).to.include(reasonOf(result));
      });
    }
  });

  describe('accepted, then refused by the caller\'s replay table', () => {
    for (const v of VECTORS.replays) {
      it(v.name, async () => {
        const first = VECTORS.accept.find((/** @type {{name: string}} */ a) => a.name === v.first);
        /** @type {Set<string>} */
        const seen = new Set();
        /** @param {SessionAcceptance} result */
        const record = (result) => {
          const { approvalKey } = result;
          if (v.key === 'approvalKey') assert.exists(approvalKey, 'a team change carries its approval key');
          const id = JSON.stringify(v.key === 'approvalKey' && approvalKey ? [approvalKey.fluxid, approvalKey.id] : [result.replayKey.key, result.replayKey.nonce]);
          if (seen.has(id)) return false;
          seen.add(id);
          return true;
        };
        const a = await verifySessionRequest(first.request, optionsFor(first));
        expect(a.ok && record(a)).to.equal(true);
        const b = await verifySessionRequest(v.request, optionsFor(v));
        assert(b.ok, why(b));
        expect(record(b)).to.equal(false);
      });
    }
  });

  describe('socket connections', () => {
    for (const v of VECTORS.sockets) {
      it(v.name, async () => {
        const result = await verifySocketConnect(v.auth, v.namespace, optionsFor(v));
        if (v.expect.ok) {
          assert(result.ok, why(result));
          expect(result.fluxid).to.equal(v.expect.fluxid);
          expect(result.replayKey).to.deep.equal(v.expect.replayKey);
        } else {
          expect(reasonOf(result), why(result)).to.equal(v.expect.reason);
        }
      });
    }
  });

  describe('revocations', () => {
    for (const v of VECTORS.revocations) {
      it(v.name, async () => {
        const verify = v.kind === 'grant' ? verifyGrantRevocation : verifyDelegationRevocation;
        const result = await verify(v.line, v.sig, { network: context.network, now: context.now, catchingUp: v.catchingUp ?? false });
        if (v.expect.ok) {
          expect(result).to.deep.equal(v.expect);
        } else {
          expect(reasonOf(result), why(result)).to.equal(v.expect.reason);
        }
      });
    }
  });
});

describe('node report verification over vectors/sessionGrants.json', () => {
  for (const v of VECTORS.nodeReports) {
    it(v.name, async () => {
      const result = await verifyNodeReport(v.line, v.sig, { publicKey: v.publicKey, network: context.network, now: context.now });
      if (v.expect.ok) {
        assert(result.ok, why(result));
        expect({ ok: true, node: result.node, issued: result.issued, nonce: result.replayKey.nonce, digest: contentDigestFromHash(result.contentDigest) })
          .to.deep.equal(v.expect);
        expect(result.replayKey).to.deep.equal({ node: v.expect.node, nonce: v.expect.nonce, issued: v.expect.issued });
      } else {
        expect(reasonOf(result), why(result)).to.equal(v.expect.reason);
      }
    });
  }

  it('refuses to check a report against anything but a node public key', async () => {
    const v = VECTORS.nodeReports[0];
    for (const publicKey of [v.publicKey.toUpperCase(), v.publicKey.slice(2), '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2', undefined]) {
      let thrown = null;
      try {
        await verifyNodeReport(v.line, v.sig, { publicKey, network: context.network, now: context.now });
      } catch (error) {
        thrown = error;
      }
      expect(thrown, String(publicKey)).to.be.instanceOf(TypeError);
    }
  });
});

describe('app instruction verification over vectors/sessionGrants.json', () => {
  for (const v of VECTORS.instructions) {
    it(v.name, async () => {
      /** @type {Map<string, number|undefined>} */
      const revoked = new Map((v.options.revokedDelegations ?? []).map((/** @type {[string, string, number?]} */ [owner, id, at]) => [`${owner} ${id}`, at]));
      const dated = [...revoked.values()].some((at) => at !== undefined);
      const result = await verifyAppInstruction(v.instruction, {
        now: context.now,
        network: context.network,
        app: v.options.app,
        teamIds: context.teamIds,
        isDelegationRevoked: async (/** @type {string} */ owner, /** @type {string} */ id) => revoked.has(`${owner} ${id}`),
        ...(dated ? { delegationRevokedAt: async (/** @type {string} */ owner, /** @type {string} */ id) => revoked.get(`${owner} ${id}`) ?? null } : {}),
        issuedFrom: v.options.issuedFrom ?? null,
        catchingUp: v.options.catchingUp ?? false,
      });
      if (v.expect.ok) {
        expect(result, why(result)).to.deep.equal(v.expect);
      } else {
        expect(reasonOf(result), why(result)).to.equal(v.expect.reason);
        expect(REFUSALS).to.include(reasonOf(result));
      }
    });
  }

  it('refuses an instruction on a node of another network, and one for an app name in another case only by its registration', async () => {
    const accepted = VECTORS.instructions[0];
    const onTestnet = await verifyAppInstruction(accepted.instruction, { now: context.now, network: 'testnet', app: accepted.options.app });
    expect(reasonOf(onTestnet)).to.equal('network');
    const upper = await verifyAppInstruction(accepted.instruction, { now: context.now, network: context.network, app: { ...accepted.options.app, name: 'MYAPP' } });
    assert(upper.ok, why(upper));
  });

  it('accepts a delegate whose delegation is issued as the session log starts', async () => {
    const before = VECTORS.instructions.find((/** @type {{name: string}} */ v) => v.name === 'a delegate whose delegation is issued before the session log starts');
    const result = await verifyAppInstruction(before.instruction, {
      now: context.now, network: context.network, app: before.options.app, teamIds: context.teamIds, issuedFrom: before.options.issuedFrom - 1,
    });
    assert(result.ok, why(result));
    expect(result.role).to.equal('delegate');
  });

  it('refuses a session log start that is not a time', async () => {
    const { instruction, options } = VECTORS.instructions[0];
    let thrown;
    try {
      await verifyAppInstruction(instruction, {
        // @ts-expect-error a caller in plain JavaScript can pass the log start as text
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
        // @ts-expect-error a caller in plain JavaScript can leave out the clock or name an unknown network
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
    expect(reasonOf(result)).to.equal('clock');
    expect(why(result)).to.match(/400 s before this node's clock/);
  });

  it('refuses a request on a node of another network', async () => {
    const result = await verifySessionRequest(base.request, { ...optionsFor(base), network: 'testnet' });
    expect(reasonOf(result)).to.equal('network');
  });

  it('runs on a labnet node, refusing a grant for another network', async () => {
    const result = await verifySessionRequest(base.request, { ...optionsFor(base), network: 'labnet' });
    expect(reasonOf(result)).to.equal('network');
  });

  it('refuses a grant issued before the session log starts, and accepts one issued at its start', async () => {
    const authorization = parseAuthorization(base.request.headers.authorization);
    assert.exists(authorization, 'the vector carries a grant');
    const grantLine = parseLine(authorization.grant, GRANT_LINE);
    assert.exists(grantLine, 'the vector\'s grant is a grant line');
    const { issued } = grantLine.fields;
    const before = await verifySessionRequest(base.request, { ...optionsFor(base), issuedFrom: issued + 1 });
    expect(reasonOf(before)).to.equal('grant-before-log');
    const at = await verifySessionRequest(base.request, { ...optionsFor(base), issuedFrom: issued });
    assert(at.ok, why(at));
  });

  it('refuses a session log start that is not a number of milliseconds', async () => {
    let thrown;
    try {
      // @ts-expect-error a caller in plain JavaScript can pass the log start as text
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
      expect(reasonOf(result), header).to.equal('malformed');
    }
  });

  it('applies a tighter limit the caller passes', async () => {
    const result = await verifySessionRequest(base.request, { ...optionsFor(base), limits: { grantLifetime: 60_000 } });
    expect(reasonOf(result)).to.equal('grant-lifetime');
  });

  it('keeps every limit the caller leaves out', async () => {
    const result = await verifySessionRequest(base.request, {
      ...optionsFor(base), now: context.now + 400_000, limits: { grantLifetime: SESSION_LIMITS.grantLifetime },
    });
    expect(reasonOf(result)).to.equal('clock');
  });

  it('refuses a limit looser than the protocol, unknown, or not a positive integer', async () => {
    for (const limits of [
      { window: SESSION_LIMITS.window + 1 }, { grantLifetime: 0 }, { window: -1 }, { window: 1.5 },
      { window: '300000' }, { windw: 1000 }, null, [],
    ]) {
      let thrown;
      try {
        // @ts-expect-error a caller in plain JavaScript can pass limits of any shape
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
    assert.exists(jwk.x);
    assert.exists(jwk.y);
    const key = { crv: 'P-256', publicKey: new Uint8Array([4, ...Buffer.from(jwk.x, 'base64url'), ...Buffer.from(jwk.y, 'base64url')]) };
    const n = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
    const message = Buffer.from('a request');
    const signature = new Uint8Array(crypto.sign('sha256', message, { key: privateKey, dsaEncoding: 'ieee-p1363' }));
    const s = BigInt(`0x${Buffer.from(signature.subarray(32)).toString('hex')}`);
    /** @param {bigint} value */
    const withS = (value) => new Uint8Array([...signature.subarray(0, 32), ...Buffer.from(value.toString(16).padStart(64, '0'), 'hex')]);
    const low = s > n / 2n ? n - s : s;
    expect(verifySessionKeySignature(key, message, withS(low))).to.equal(true);
    expect(verifySessionKeySignature(key, message, withS(n - low))).to.equal(false);
    expect(verifySessionKeySignature({ crv: 'X25519', publicKey: new Uint8Array(32) }, message, withS(low))).to.equal(false);
  });
});

describe('session grant verification: a delegation checked once the app is known', () => {
  const v = VECTORS.accept.find((/** @type {{expect: {delegation?: unknown}}} */ a) => a.expect.delegation);
  const { delegable } = v.options;

  it('a request accepted with deferDelegation carries its delegation unchecked', async () => {
    const result = await verifySessionRequest(v.request, { ...optionsFor(v), delegable: null, deferDelegation: true });
    assert(result.ok, why(result));
    expect(result.delegation).to.equal(undefined);
    expect(result.delegationCredential?.delegation).to.match(/^flux-delegation v1 /);
  });

  it('refuses half a delegation as the request is accepted, deferred or not', async () => {
    for (const name of ['a delegation without its signature', 'a delegation signature without its delegation']) {
      const half = VECTORS.refuse.find((/** @type {{name: string}} */ r) => r.name === name);
      assert.exists(half, name);
      for (const deferDelegation of [false, true]) {
        const result = await verifySessionRequest(half.request, { ...optionsFor(half), deferDelegation });
        expect(reasonOf(result), `${name}, deferred ${deferDelegation}`).to.equal('delegation');
      }
    }
  });

  it('verifyDelegation then answers as the request check would have', async () => {
    const result = await verifySessionRequest(v.request, { ...optionsFor(v), delegable: null, deferDelegation: true });
    assert(result.ok, why(result));
    const credential = result.delegationCredential;
    assert.exists(credential, 'the request carries its delegation unchecked');
    const options = { now: context.now, network: context.network };
    const ok = await verifyDelegation(credential, result.fluxid, { ...options, delegable });
    assert(ok.ok, why(ok));
    expect(ok.delegation).to.deep.equal(v.expect.delegation);
    const wrongScope = await verifyDelegation(credential, result.fluxid, { ...options, delegable: { ...delegable, scope: 'console' } });
    expect(reasonOf(wrongScope)).to.equal('delegation');
    const otherOwner = await verifyDelegation(credential, result.fluxid, { ...options, delegable: { ...delegable, owner: context.teamIds[0] } });
    expect(reasonOf(otherOwner)).to.equal('delegation');
    const revoked = await verifyDelegation(credential, result.fluxid, { ...options, delegable, isDelegationRevoked: () => true });
    expect(reasonOf(revoked)).to.equal('delegation');
    const otherCaller = await verifyDelegation(credential, context.teamIds[0], { ...options, delegable });
    expect(reasonOf(otherCaller)).to.equal('delegation');
  });

  it('refuses a delegation issued before the session log starts, and accepts one issued at its start', async () => {
    const result = await verifySessionRequest(v.request, { ...optionsFor(v), delegable: null, deferDelegation: true });
    assert(result.ok, why(result));
    const credential = result.delegationCredential;
    assert.exists(credential, 'the request carries its delegation unchecked');
    const { delegation } = credential;
    assert.isString(delegation, 'the delegation is a line');
    const delegationLine = parseLine(delegation, DELEGATION_LINE);
    assert.exists(delegationLine, 'the delegation is a delegation line');
    const { issued } = delegationLine.fields;
    const options = { now: context.now, network: context.network, delegable };
    const before = await verifyDelegation(credential, result.fluxid, { ...options, issuedFrom: issued + 1 });
    expect(reasonOf(before)).to.equal('delegation');
    expect(why(before)).to.match(/before this network's session log starts/);
    const at = await verifyDelegation(credential, result.fluxid, { ...options, issuedFrom: issued });
    assert(at.ok, why(at));
  });
});
