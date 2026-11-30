import { expect } from 'chai';
import crypto from 'node:crypto';
import { contentDigestFromHash, parseLine } from '@runonflux/flux-spec';
import {
  verifySessionRequest, verifySocketConnect, verifyGrantRevocation, verifyDelegationRevocation, verifyAppInstruction,
} from '@runonflux/flux-spec-backend';
import {
  generateSessionKey, webCryptoSessionSigner, SessionClient, signLine, buildGrant, buildGrantRevocation,
  buildDelegation, buildDelegationRevocation, buildApproval, approvalFor, walletFromWif, p2pkhAddressOf,
  ethAddressOf, instructionDate, buildAppInstruction,
} from '../src/index.js';

const NETWORK = 'mainnet';
const NODE = '203.0.113.7:16127';
const OWNER = { kind: 'btc', privateKey: new Uint8Array(32).fill(3) };
OWNER.address = p2pkhAddressOf(OWNER.privateKey);
const OWNER_ETH = { kind: 'eth', privateKey: new Uint8Array(32).fill(4) };
OWNER_ETH.address = ethAddressOf(OWNER_ETH.privateKey);
const TEAM = { kind: 'btc', privateKey: new Uint8Array(32).fill(5) };
TEAM.address = p2pkhAddressOf(TEAM.privateKey);

/** A fetch that answers 200 and keeps what it was asked. */
function recorder() {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return new Response('ok');
  };
  return { calls, fetchImpl };
}

/** What verifySessionRequest reads from a recorded call. */
function asReceived({ url, init }) {
  const u = new URL(url);
  return {
    method: init.method,
    target: u.pathname + u.search,
    headers: Object.fromEntries([...init.headers.entries()]),
  };
}

const verifyOn = (call, options = {}) => verifySessionRequest(asReceived(call), {
  now: Date.now(), network: NETWORK, ownTarget: NODE, teamIds: [TEAM.address], ...options,
});

async function clientFor(wallet, { lifetimeMs = 3_600_000, subtle, ...rest } = {}) {
  const keyPair = await generateSessionKey({ subtle });
  const signer = await webCryptoSessionSigner(keyPair, { subtle });
  const { line } = buildGrant({ network: NETWORK, fluxid: wallet.address, keyid: signer.keyid, lifetimeMs });
  const rec = recorder();
  const client = new SessionClient({ signer, grant: line, sig: signLine(line, wallet), fetch: rec.fetchImpl, ...rest });
  return { client, signer, keyPair, rec };
}

/** WebCrypto that refuses to make an Ed25519 key, as a browser without it does. */
const noEd25519 = {
  generateKey: (alg, ...rest) => (alg.name === 'Ed25519'
    ? Promise.reject(new DOMException('Unrecognized name', 'NotSupportedError'))
    : crypto.webcrypto.subtle.generateKey(alg, ...rest)),
  exportKey: (...args) => crypto.webcrypto.subtle.exportKey(...args),
  sign: (...args) => crypto.webcrypto.subtle.sign(...args),
};

describe('session key and client', () => {
  it('makes a non-extractable Ed25519 key, whose requests a node accepts', async () => {
    const { client, signer, keyPair, rec } = await clientFor(OWNER);
    expect(signer.alg).to.equal('ed25519');
    let exported = true;
    await crypto.webcrypto.subtle.exportKey('jwk', keyPair.privateKey).catch(() => { exported = false; });
    expect(exported).to.equal(false);
    await client.fetch('https://203-0-113-7-16127.node.api.runonflux.io/flux/infolog?lines=10', {}, { target: NODE });
    const result = await verifyOn(rec.calls[0]);
    expect(result.ok, result.message).to.equal(true);
    expect(result.fluxid).to.equal(OWNER.address);
    expect(rec.calls[0].init.headers.get('flux-target')).to.equal(NODE);
  });

  it('makes a P-256 key where Ed25519 is refused, and every signature it sends is low-S', async () => {
    const { client, signer, rec } = await clientFor(OWNER_ETH, { subtle: noEd25519 });
    expect(signer.alg).to.equal('ecdsa-p256-sha256');
    for (let i = 0; i < 24; i += 1) {
      await client.fetch(`https://n.example/apps/appexec?i=${i}`, { method: 'post', body: `{"i":${i}}` }, { target: NODE });
    }
    for (const call of rec.calls) {
      const result = await verifyOn(call);
      expect(result.ok, result.message).to.equal(true);
      expect(result.fluxid).to.equal(OWNER_ETH.address);
    }
  });

  it('renews a grant close to expiry once, however many requests are waiting, and keeps K', async () => {
    let renewals = 0;
    let now = Date.now();
    const keyPair = await generateSessionKey();
    const signer = await webCryptoSessionSigner(keyPair);
    const first = buildGrant({ network: NETWORK, fluxid: OWNER.address, keyid: signer.keyid, lifetimeMs: 3_600_000, now });
    const rec = recorder();
    const client = new SessionClient({
      signer,
      grant: first.line,
      sig: signLine(first.line, OWNER),
      fetch: rec.fetchImpl,
      now: () => now,
      renew: async () => {
        renewals += 1;
        await new Promise((r) => { setTimeout(r, 20); });
        const next = buildGrant({ network: NETWORK, fluxid: OWNER.address, keyid: signer.keyid, lifetimeMs: 3_600_000, now });
        return { grant: next.line, sig: signLine(next.line, OWNER) };
      },
    });
    now += 3_600_000 - 60_000;
    await Promise.all(Array.from({ length: 5 }, (_, i) => client.fetch(`https://n.example/a?i=${i}`, {}, { target: NODE })));
    expect(renewals).to.equal(1);
    expect(client.expires).to.equal(now + 3_600_000);
    for (const call of rec.calls) {
      const result = await verifyOn(call, { now });
      expect(result.ok, result.message).to.equal(true);
      expect(result.grant.issued).to.equal(now);
    }
  });

  it('refuses a renewal that names another key', async () => {
    const other = await webCryptoSessionSigner(await generateSessionKey());
    const { client } = await clientFor(OWNER, {
      lifetimeMs: 60_000,
      renew: async () => {
        const next = buildGrant({ network: NETWORK, fluxid: OWNER.address, keyid: other.keyid, lifetimeMs: 3_600_000 });
        return { grant: next.line, sig: signLine(next.line, OWNER) };
      },
    });
    let error;
    await client.fetch('https://n.example/a', {}, { target: NODE }).catch((e) => { error = e; });
    expect(error?.message).to.match(/another session key/);
  });

  it('a body hashed in pieces by the caller is signed as the same digest as the body held whole', async () => {
    const { client, rec } = await clientFor(OWNER);
    const content = crypto.randomBytes(300_000);
    const hash = crypto.createHash('sha256');
    for (let i = 0; i < content.length; i += 65_536) hash.update(content.subarray(i, i + 65_536));
    const digest = contentDigestFromHash(new Uint8Array(hash.digest()));
    await client.fetch('https://n.example/ioutils/fileupload/volume/myapp', { method: 'POST', body: new Blob([content]) }, { target: NODE, contentDigest: digest });
    await client.fetch('https://n.example/ioutils/fileupload/volume/myapp', { method: 'POST', body: new Uint8Array(content) }, { target: NODE });
    expect(rec.calls[0].init.headers.get('content-digest')).to.equal(rec.calls[1].init.headers.get('content-digest'));
    const result = await verifyOn(rec.calls[0]);
    expect(Buffer.from(result.contentDigest).equals(crypto.createHash('sha256').update(content).digest())).to.equal(true);
    let error;
    await client.fetch('https://n.example/x', { method: 'POST', body: new Blob([content]) }, { target: NODE }).catch((e) => { error = e; });
    expect(error).to.be.instanceOf(TypeError);
  });

  it('a delegate acts on the owner\'s app within the delegated scopes', async () => {
    const delegate = walletFromWif('KwdMAjGmerYanjeui5SHS7JkmpZvVipYvB2LJGU1ZxJwYvP98617');
    const { client, rec } = await clientFor(delegate);
    const delegation = buildDelegation({ network: NETWORK, fluxid: OWNER_ETH.address, to: delegate.address, app: 'myapp', scopes: ['control', 'view'], lifetimeMs: 86_400_000 });
    expect(parseLine(delegation.line).fields.scope).to.equal('view,control');
    const credential = { delegation: delegation.line, 'delegation-sig': signLine(delegation.line, OWNER_ETH) };
    await client.fetch('https://n.example/apps/apprestart/myapp', {}, { target: NODE, delegation: credential });
    const result = await verifyOn(rec.calls[0], { delegable: { app: 'myapp', scope: 'control', owner: OWNER_ETH.address } });
    expect(result.ok, result.message).to.equal(true);
    expect(result.delegation.id).to.equal(delegation.id);
    const outside = await verifyOn(rec.calls[0], { delegable: { app: 'myapp', scope: 'console', owner: OWNER_ETH.address } });
    expect(outside.reason).to.equal('delegation');
  });

  it('one approval covers a team job on three nodes, each accepting it once', async () => {
    const { client, signer, rec } = await clientFor(TEAM, { lifetimeMs: 1_800_000 });
    const nodes = [NODE, '203.0.113.8:16127', '198.51.100.1:16137'];
    const approval = buildApproval({ network: NETWORK, fluxid: TEAM.address, keyid: signer.keyid, method: 'GET', target: '/flux/restart', targets: nodes });
    const sig = signLine(approval.line, TEAM);
    for (const node of nodes) {
      await client.fetch('https://n.example/flux/restart', {}, { target: node, approval: approvalFor(approval, sig, node) });
    }
    for (const [i, node] of nodes.entries()) {
      const result = await verifyOn(rec.calls[i], { ownTarget: node, requireApproval: true });
      expect(result.ok, `${node}: ${result.message}`).to.equal(true);
      expect(result.approvalKey.id).to.equal(approval.id);
    }
    const elsewhere = await verifyOn(rec.calls[0], { ownTarget: '203.0.113.9:16127', requireApproval: true });
    expect(elsewhere.reason).to.equal('target');
    expect(() => approvalFor(approval, sig, '203.0.113.9:16127')).to.throw(RangeError);
  });

  it('a signed download URL and a socket handshake are accepted on the node they name', async () => {
    const { client } = await clientFor(OWNER);
    const target = await client.signedUrl('/apps/downloadfile/myapp/web/report.csv', { target: NODE });
    const url = await verifySessionRequest({ method: 'GET', target, headers: {} }, { now: Date.now(), network: NETWORK, ownTarget: NODE, form: 'url' });
    expect(url.ok, url.message).to.equal(true);
    const auth = await client.socketAuth('/terminal', { target: NODE });
    const socket = await verifySocketConnect(auth, '/terminal', { now: Date.now(), network: NETWORK, ownTarget: NODE });
    expect(socket.ok, socket.message).to.equal(true);
    expect(socket.fluxid).to.equal(OWNER.address);
  });

  it('builds within the limits, and revocations a node verifies', async () => {
    expect(() => buildGrant({ network: NETWORK, fluxid: OWNER.address, keyid: 'kPrK_qmxVWaYVA9wwBF6Iuo3vVzz7TxHCTwXBygrS4k', lifetimeMs: 86_400_001 })).to.throw(RangeError);
    expect(() => buildDelegation({ network: NETWORK, fluxid: OWNER.address, to: TEAM.address, app: 'a', scopes: ['view'], lifetimeMs: 30 * 86_400_000 + 1 })).to.throw(RangeError);
    expect(() => buildDelegation({ network: NETWORK, fluxid: OWNER.address, to: TEAM.address, app: 'a', scopes: ['admin'], lifetimeMs: 1 })).to.throw(TypeError);
    const now = Date.now();
    const revoke = buildGrantRevocation({ network: NETWORK, fluxid: OWNER.address, now });
    expect(await verifyGrantRevocation(revoke, signLine(revoke, OWNER), { network: NETWORK, now })).to.deep.equal({ ok: true, fluxid: OWNER.address, before: now });
    const d = buildDelegation({ network: NETWORK, fluxid: OWNER.address, to: TEAM.address, app: 'a', scopes: ['view'], lifetimeMs: 86_400_000, now });
    const revokeD = buildDelegationRevocation({ network: NETWORK, fluxid: OWNER.address, id: d.id, expires: d.expires });
    expect((await verifyDelegationRevocation(revokeD, signLine(revokeD, OWNER), { network: NETWORK, now })).ok).to.equal(true);
  });

  it('dates an app instruction by the node\'s clock, past the latest one the node applied', () => {
    expect(instructionDate(1000, null)).to.equal(1000);
    expect(instructionDate(1000, 400)).to.equal(1000);
    expect(instructionDate(1000, 1000)).to.equal(1001);
    expect(instructionDate(1000, 5000)).to.equal(5001);
    expect(() => instructionDate(Date.now() / 3, null)).to.throw(TypeError);
    expect(() => instructionDate(1000, '400')).to.throw(TypeError);
  });

  it('builds app instructions a node verifies: the owner\'s, and a delegate\'s beside the owner\'s delegation', async () => {
    const now = Date.now();
    const app = { name: 'myapp', registration: 'ab'.repeat(32), owner: OWNER.address };
    const line = buildAppInstruction({ network: NETWORK, fluxid: OWNER.address, app: 'myapp', registration: app.registration, change: 'stopped', force: true, date: instructionDate(now, null) });
    expect(await verifyAppInstruction({ line, sig: signLine(line, OWNER) }, { network: NETWORK, now, app })).to.include({ ok: true, role: 'owner', change: 'stopped', force: true });
    const d = buildDelegation({ network: NETWORK, fluxid: OWNER.address, to: TEAM.address, app: 'myapp', scopes: ['control'], lifetimeMs: 86_400_000, now });
    const restart = buildAppInstruction({ network: NETWORK, fluxid: TEAM.address, app: 'myapp', registration: app.registration, component: 'web', change: 'restart', date: now });
    const result = await verifyAppInstruction(
      { line: restart, sig: signLine(restart, TEAM), delegation: d.line, 'delegation-sig': signLine(d.line, OWNER) },
      { network: NETWORK, now, app },
    );
    expect(result).to.include({ ok: true, role: 'delegate', component: 'web', change: 'restart' });
    expect(() => buildAppInstruction({ network: NETWORK, fluxid: OWNER.address, app: 'myapp', registration: app.registration, change: 'running', force: true, date: now })).to.throw(TypeError);
  });
});
