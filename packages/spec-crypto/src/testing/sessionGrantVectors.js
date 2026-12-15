import { sha256 } from '@noble/hashes/sha2.js';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import {
  GRANT_LINE, GRANT_REVOKE_LINE, TEAM_APPROVAL_LINE, DELEGATION_LINE, DELEGATION_REVOKE_LINE, SOCKET_LINE,
  APP_INSTRUCTION_LINE, NODE_REPORT_LINE, EMPTY_CONTENT_DIGEST, buildLine, encodeBase64url, targetsRoot, targetsProofs, encodeTargetProof,
  approvalRequest, requestSignatureBase, parseRequestSignature, parseAuthorization, buildAuthorization,
  requestSignatureFields, splitSignedUrl, contentDigest,
} from '@runonflux/flux-spec';
import { present } from '@runonflux/flux-spec/internal';
import { p2pkhAddressOf, ethAddressOf } from '../messageSigning.js';
import { rawSessionSigner, signLine, signSessionRequest, signSessionUrl } from '../sessionGrantSigning.js';

/**
 * The session grant test vectors (`@runonflux/flux-spec`'s
 * `vectors/sessionGrants.json`), built from fixed seeds so the file is remade
 * byte for byte.
 *
 * TEST-ONLY: every key here is public.
 */

/** @import { SessionSigner } from '../types.js' */
/** @import { GrantCredential } from '../types.js' */
/** @import { DelegationCredential } from '../types.js' */
/** @import { ApprovalCredential } from '../types.js' */
/** @import { SessionRequestHeaders } from '../types.js' */
/** @import { AppChange } from '@runonflux/flux-spec' */
/** @import { SessionNetwork } from '@runonflux/flux-spec' */
/** @import { AuthorizationParams } from '@runonflux/flux-spec' */
/** @import { SessionGrantVectors } from './types.js' */
/** @import { RequestVector } from './types.js' */
/** @import { ReplayVector } from './types.js' */
/** @import { SocketVector } from './types.js' */
/** @import { RevocationVector } from './types.js' */
/** @import { VectorDelegation } from './types.js' */
/** @import { InstructionVector } from './types.js' */
/** @import { NodeReportVector } from './types.js' */
/** @import { VectorRequest } from './types.js' */
/** @import { VectorOptions } from './types.js' */
/** @import { DelegableRoute } from './types.js' */
/** @import { ReplayKey } from './types.js' */
/** @import { Refused } from './types.js' */

/** @typedef {import('../types.js').Wallet & {address: string}} AddressedWallet */

/**
 * A value this module built and then parsed back, which the parser answers.
 *
 * @template T
 * @param {T|null} value
 * @param {string} what
 * @returns {T}
 * @throws {Error} when the parser refused it
 */
const parsed = (value, what) => {
  if (value === null) throw new Error(`${what} does not parse`);
  return value;
};
/** @typedef {{target?: string, namespace?: string, issued?: number}} SocketLineFields */
/**
 * @typedef {{network?: SessionNetwork, fluxid?: string, app?: string, registration?: string, component?: string,
 *   change?: AppChange, force?: boolean, date?: number}} InstructionFields
 */

const seed = (/** @type {string} */ label) => sha256(utf8ToBytes(`flux-spec session grant test key: ${label}`));
const hex = (/** @type {Uint8Array} */ bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const nonce = (/** @type {string} */ label) => encodeBase64url(sha256(utf8ToBytes(`flux-spec session grant test nonce: ${label}`)).subarray(0, 16));

const NOW = 1764316800000;
const CREATED = NOW / 1000;
const HOUR = 3_600_000;
const NETWORK = 'mainnet';
const OWN = '203.0.113.7:16127';
const OTHER = '203.0.113.8:16127';

/**
 * @param {string} label
 * @returns {AddressedWallet}
 */
function btcWallet(label) {
  const privateKey = seed(label);
  return { kind: 'btc', privateKey, address: p2pkhAddressOf(privateKey) };
}

/**
 * @param {string} label
 * @returns {AddressedWallet}
 */
function ethWallet(label) {
  const privateKey = seed(label);
  return { kind: 'eth', privateKey, address: ethAddressOf(privateKey) };
}

const P256_N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

/**
 * @param {Uint8Array} signature
 * @returns {Uint8Array}
 */
function complementaryP256(signature) {
  let s = 0n;
  for (const b of signature.subarray(32)) s = (s << 8n) | BigInt(b);
  let high = P256_N - s;
  const out = Uint8Array.from(signature);
  for (let i = 63; i >= 32; i -= 1) {
    out[i] = Number(high & 0xffn);
    high >>= 8n;
  }
  return out;
}

/**
 * @returns {Promise<SessionGrantVectors>} the vector file's contents
 */
export async function buildSessionGrantVectors() {
  const owner = btcWallet('owner');
  const ownerEth = ethWallet('owner-eth');
  const team = btcWallet('team');
  const delegate = btcWallet('delegate');
  const stranger = btcWallet('stranger');
  const ed = rawSessionSigner('Ed25519', seed('session-ed25519'));
  const p = rawSessionSigner('P-256', seed('session-p256'));
  const edOther = rawSessionSigner('Ed25519', seed('session-ed25519-other'));

  /**
   * @param {AddressedWallet} wallet
   * @param {SessionSigner} signer
   * @param {{issued?: number, expires?: number, network?: SessionNetwork, signedBy?: AddressedWallet}} [options]
   * @returns {GrantCredential}
   */
  const grantFor = (wallet, signer, { issued = NOW - HOUR, expires = NOW + HOUR, network = NETWORK, signedBy = wallet } = {}) => {
    const grant = buildLine(GRANT_LINE, { network, fluxid: wallet.address, key: signer.keyid, issued, expires });
    return { grant, sig: signLine(grant, signedBy) };
  };

  /**
   * @param {{method?: string, target: string, body?: Uint8Array, fluxTarget?: string, created?: number,
   *   wallet?: AddressedWallet, signer?: SessionSigner, grant?: GrantCredential,
   *   extra?: Omit<AuthorizationParams, 'grant' | 'sig' | 'key'>, id: string}} request
   * @returns {Promise<SessionRequestHeaders>}
   */
  const header = async ({
    method = 'GET', target, body, fluxTarget = OWN, created = CREATED, wallet = owner, signer = ed, grant, extra = {}, id,
  }) => signSessionRequest(
    { method, target, body, fluxTarget },
    { signer, created, nonce: nonce(id), credential: { ...(grant ?? grantFor(wallet, signer)), ...extra } },
  );

  /** @type {RequestVector[]} */
  const accept = [];
  /** @type {RequestVector[]} */
  const refuse = [];
  /** @type {ReplayVector[]} */
  const replays = [];
  /**
   * @param {RequestVector[]} list
   * @param {RequestVector} v
   * @returns {RequestVector}
   */
  const vector = (list, v) => { list.push(v); return v; };
  /**
   * @param {SessionSigner} signer
   * @param {string} id
   * @param {number} [issued] - ms
   * @returns {ReplayKey}
   */
  const replayKey = (signer, id, issued = NOW) => ({ key: signer.keyid, nonce: nonce(id), issued });

  /**
   * @param {VectorRequest} request
   * @param {'header' | 'url'} [form]
   * @returns {string}
   */
  const withBase = (request, form = 'header') => {
    const h = request.headers;
    if (form === 'header') {
      const { params } = parsed(parseRequestSignature(h['signature-input'], h.signature), 'a vector\'s Signature-Input and Signature');
      return requestSignatureBase({
        method: request.method,
        target: request.target,
        headers: {
          'flux-target': present(h['flux-target'], 'a vector\'s Flux-Target'),
          'content-digest': present(h['content-digest'], 'a vector\'s Content-Digest'),
        },
      }, params);
    }
    const split = parsed(splitSignedUrl(request.target), 'a vector\'s signed URL');
    const { params } = parsed(
      parseRequestSignature(split.credential.signatureInput, split.credential.signature, 'url'),
      'a vector\'s URL signature parameters',
    );
    return requestSignatureBase({ method: request.method, target: split.target }, params, 'url');
  };

  // ── Accepted ──
  const getLogs = { method: 'GET', target: '/flux/infolog' };
  const a1 = vector(accept, {
    name: 'a GET with an Ed25519 key, a Bitcoin wallet and no body',
    form: 'header',
    request: { ...getLogs, headers: await header({ ...getLogs, id: 'a1' }) },
    options: {},
    expect: { ok: true, fluxid: owner.address, replayKey: replayKey(ed, 'a1') },
  });
  a1.signatureBase = withBase(a1.request);

  const postBody = utf8ToBytes('{"appname":"myapp","cmd":["ls","-la"]}');
  const post = { method: 'POST', target: '/apps/appexec' };
  const a2 = vector(accept, {
    name: 'a POST with a body, a P-256 key and an Ethereum wallet',
    form: 'header',
    request: { ...post, headers: await header({ ...post, body: postBody, wallet: ownerEth, signer: p, id: 'a2' }), body: hex(postBody) },
    options: {},
    expect: { ok: true, fluxid: ownerEth.address, replayKey: replayKey(p, 'a2') },
  });
  a2.signatureBase = withBase(a2.request);

  const download = '/apps/downloadfile/myapp/web/a%20b.txt';
  const a3 = vector(accept, {
    name: 'a signed download URL',
    form: 'url',
    request: {
      method: 'GET',
      target: await signSessionUrl({ target: download, fluxTarget: OWN }, { signer: ed, created: CREATED, nonce: nonce('a3'), credential: grantFor(owner, ed) }),
      headers: {},
    },
    options: {},
    expect: { ok: true, fluxid: owner.address, replayKey: replayKey(ed, 'a3') },
  });
  a3.signatureBase = withBase(a3.request, 'url');

  const restart = { method: 'GET', target: '/flux/restart' };
  const targets = [OWN, OTHER, '198.51.100.1:16137'];
  /**
   * @param {{signer?: SessionSigner, request?: {method: string, target: string}, digest?: string, set?: string[],
   *   issued?: number, expires?: number, id?: string, wallet?: AddressedWallet, key?: string}} [options]
   * @returns {ApprovalCredential}
   */
  const approvalFor = ({ signer = ed, request = restart, digest, set = targets, issued = NOW - 60_000, expires = NOW + 600_000, id = 'approval', wallet = team, key } = {}) => {
    const approval = buildLine(TEAM_APPROVAL_LINE, {
      network: NETWORK, fluxid: wallet.address, key: key ?? signer.keyid, id: nonce(id),
      request: approvalRequest(request.method, request.target), digest, targets: set.length, root: hex(targetsRoot(set)), issued, expires,
    });
    return { approval, 'approval-sig': signLine(approval, wallet), proof: encodeTargetProof(present(targetsProofs(set).get(set.includes(OWN) ? OWN : present(set[0], 'an approval\'s first target')), 'the approval target\'s proof')) };
  };
  const teamGrant = grantFor(team, ed, { issued: NOW - 600_000, expires: NOW + 600_000 });
  const a4 = vector(accept, {
    name: 'a team change with an approval naming this node among three',
    form: 'header',
    request: { ...restart, headers: await header({ ...restart, grant: teamGrant, extra: approvalFor(), id: 'a4' }) },
    options: { requireApproval: true },
    expect: {
      ok: true, fluxid: team.address, replayKey: replayKey(ed, 'a4'),
      approvalKey: { fluxid: team.address, id: nonce('approval'), expires: NOW + 600_000 },
    },
  });
  a4.signatureBase = withBase(a4.request);

  const peerBody = utf8ToBytes('{"ip":"192.0.2.10:16127"}');
  const addPeer = { method: 'POST', target: '/flux/addpeer' };
  const many = Array.from({ length: 500 }, (_, i) => (i === 321 ? OWN : `10.${i >> 8}.${i & 255}.1:16127`));
  vector(accept, {
    name: 'a team change with a body, under an approval naming 500 nodes',
    form: 'header',
    request: {
      ...addPeer,
      headers: await header({
        ...addPeer, body: peerBody, grant: teamGrant, id: 'a5',
        extra: approvalFor({ request: addPeer, digest: contentDigest(peerBody), set: many, id: 'approval-500' }),
      }),
      body: hex(peerBody),
    },
    options: { requireApproval: true },
    expect: {
      ok: true, fluxid: team.address, replayKey: replayKey(ed, 'a5'),
      approvalKey: { fluxid: team.address, id: nonce('approval-500'), expires: NOW + 600_000 },
    },
  });

  const appStart = { method: 'GET', target: '/apps/appstart/myapp' };
  /**
   * @param {{to?: AddressedWallet, app?: string, scope?: string, id?: string, issued?: number, expires?: number,
   *   by?: AddressedWallet}} [options]
   * @returns {DelegationCredential}
   */
  const delegationFor = ({ to = delegate, app = 'myapp', scope = 'view,control', id = 'delegation', issued = NOW - HOUR, expires = NOW + 7 * 24 * HOUR, by = ownerEth } = {}) => {
    const delegation = buildLine(DELEGATION_LINE, { network: NETWORK, fluxid: by.address, to: to.address, app, scope, id: nonce(id), issued, expires });
    return { delegation, 'delegation-sig': signLine(delegation, by) };
  };
  /** @type {DelegableRoute} */
  const delegable = { app: 'myapp', scope: 'control', owner: ownerEth.address };
  vector(accept, {
    name: 'a delegate starts the owner\'s app',
    form: 'header',
    request: { ...appStart, headers: await header({ ...appStart, wallet: delegate, extra: delegationFor(), id: 'a6' }) },
    options: { delegable },
    expect: {
      ok: true, fluxid: delegate.address, replayKey: replayKey(ed, 'a6'),
      delegation: { owner: ownerEth.address, id: nonce('delegation'), app: 'myapp', scope: ['view', 'control'], expires: NOW + 7 * 24 * HOUR },
    },
  });

  // ── Refused ──
  /**
   * @param {string} name
   * @param {VectorRequest} request
   * @param {VectorOptions} options
   * @param {string} reason
   * @param {'header' | 'url'} [form]
   * @returns {RequestVector}
   */
  const no = (name, request, options, reason, form = 'header') => vector(refuse, { name, form, request, options, expect: { ok: false, reason } });

  no('a request for another node', { ...getLogs, headers: await header({ ...getLogs, fluxTarget: OTHER, id: 'r-target' }) }, {}, 'target');
  no('a request signed 301 s before the node\'s clock', { ...getLogs, headers: await header({ ...getLogs, created: CREATED - 301, id: 'r-stale' }) }, {}, 'clock');
  no('a request signed 301 s after the node\'s clock', { ...getLogs, headers: await header({ ...getLogs, created: CREATED + 301, id: 'r-ahead' }) }, {}, 'clock');

  const twin = { ...a2.request, headers: { ...a2.request.headers } };
  const sig = parsed(parseRequestSignature(twin.headers['signature-input'], twin.headers.signature), 'a2\'s signature');
  twin.headers.signature = requestSignatureFields(sig.params, complementaryP256(sig.signature)).signature;
  no('the complementary (high-S) form of a P-256 signature', twin, {}, 'request-signature');

  no('a grant for testnet', { ...getLogs, headers: await header({ ...getLogs, grant: grantFor(owner, ed, { network: 'testnet' }), id: 'r-net' }) }, {}, 'network');
  no('an expired grant', { ...getLogs, headers: await header({ ...getLogs, grant: grantFor(owner, ed, { issued: NOW - 2 * HOUR, expires: NOW - 1 }), id: 'r-expired' }) }, {}, 'grant-expired');
  no('a grant lasting longer than 24 hours', { ...getLogs, headers: await header({ ...getLogs, grant: grantFor(owner, ed, { issued: NOW - HOUR, expires: NOW + 23 * HOUR + 1 }), id: 'r-life' }) }, {}, 'grant-lifetime');
  no('a team grant lasting longer than 1 hour', { ...getLogs, headers: await header({ ...getLogs, grant: grantFor(team, ed, { issued: NOW - 600_000, expires: NOW + 3_000_001 }), id: 'r-team-life' }) }, {}, 'grant-lifetime');
  no('a grant issued more than 5 minutes ahead', { ...getLogs, headers: await header({ ...getLogs, grant: grantFor(owner, ed, { issued: NOW + 300_001, expires: NOW + HOUR }), id: 'r-issued' }) }, {}, 'grant-issued-ahead');
  no('a grant issued before its Flux ID revoked its grants', { ...getLogs, headers: await header({ ...getLogs, id: 'r-revoked' }) }, { revocationCutoffs: { [owner.address]: NOW - HOUR + 1 } }, 'grant-revoked');
  no('a grant signed by another wallet', { ...getLogs, headers: await header({ ...getLogs, grant: grantFor(owner, ed, { signedBy: stranger }), id: 'r-grant-sig' }) }, {}, 'grant-signature');

  const phrase = `${NOW}${ed.keyid}`;
  no('a grant shaped as a login phrase', { ...getLogs, headers: await header({ ...getLogs, grant: { grant: phrase, sig: signLine(phrase, owner) }, id: 'r-phrase' }) }, {}, 'malformed');

  const wrongKey = { ...getLogs, headers: await header({ ...getLogs, id: 'r-key' }) };
  wrongKey.headers.authorization = buildAuthorization({
    ...parsed(parseAuthorization(wrongKey.headers.authorization), 'a vector\'s Authorization'), key: edOther.key,
  });
  no('a key other than the one the grant names', wrongKey, {}, 'key');

  no('a signature whose keyid names a key other than the grant\'s', { ...getLogs, headers: await header({ ...getLogs, signer: { ...ed, keyid: edOther.keyid }, grant: grantFor(owner, ed), id: 'r-keyid' }) }, {}, 'key');
  no('a signature whose alg is not the key\'s algorithm', { ...getLogs, headers: await header({ ...getLogs, signer: { ...ed, alg: 'ecdsa-p256-sha256' }, grant: grantFor(owner, ed), id: 'r-alg' }) }, {}, 'key');

  const swappedBody = { ...a2.request, headers: { ...a2.request.headers, 'content-digest': contentDigest(utf8ToBytes('{"appname":"myapp","cmd":["rm","-rf","/"]}')) } };
  no('a body digest other than the signed one', swappedBody, {}, 'request-signature');
  no('a method other than the signed one', { ...a1.request, method: 'DELETE' }, {}, 'request-signature');

  no('a team change without an approval', { ...restart, headers: await header({ ...restart, grant: teamGrant, id: 'r-no-approval' }) }, { requireApproval: true }, 'approval-required');
  no('an approval for another request', { ...restart, headers: await header({ ...restart, grant: teamGrant, extra: approvalFor({ request: { method: 'GET', target: '/flux/reboot' } }), id: 'r-appr-req' }) }, { requireApproval: true }, 'approval');
  no('an approval naming another session key', { ...restart, headers: await header({ ...restart, grant: teamGrant, extra: approvalFor({ key: edOther.keyid }), id: 'r-appr-key' }) }, { requireApproval: true }, 'approval');
  no('an approval whose targets do not include this node', { ...restart, headers: await header({ ...restart, grant: teamGrant, extra: approvalFor({ set: [OTHER, '198.51.100.1:16137'] }), id: 'r-appr-node' }) }, { requireApproval: true }, 'approval');
  const tampered = approvalFor();
  tampered.proof = tampered.proof.replace(/.$/, (c) => (c === 'A' ? 'Q' : 'A'));
  no('an approval with a tampered inclusion proof', { ...restart, headers: await header({ ...restart, grant: teamGrant, extra: tampered, id: 'r-appr-proof' }) }, { requireApproval: true }, 'approval');
  no('an approval lasting longer than 15 minutes', { ...restart, headers: await header({ ...restart, grant: teamGrant, extra: approvalFor({ issued: NOW - 60_000, expires: NOW + 840_001 }), id: 'r-appr-life' }) }, { requireApproval: true }, 'approval');
  no('an approval by a Flux ID other than the grant\'s', { ...restart, headers: await header({ ...restart, grant: teamGrant, extra: approvalFor({ wallet: stranger }), id: 'r-appr-by' }) }, { requireApproval: true }, 'approval');
  no('an approval with no digest on a request with a body', { ...addPeer, body: hex(peerBody), headers: await header({ ...addPeer, body: peerBody, grant: teamGrant, extra: approvalFor({ request: addPeer }), id: 'r-appr-body' }) }, { requireApproval: true }, 'approval');

  no('a delegation outside its scope', { ...appStart, headers: await header({ ...appStart, wallet: delegate, extra: delegationFor({ scope: 'view' }), id: 'r-del-scope' }) }, { delegable }, 'delegation');
  no('a delegation for another app', { ...appStart, headers: await header({ ...appStart, wallet: delegate, extra: delegationFor({ app: 'otherapp' }), id: 'r-del-app' }) }, { delegable }, 'delegation');
  no('a delegation by someone other than the app\'s owner', { ...appStart, headers: await header({ ...appStart, wallet: delegate, extra: delegationFor({ by: stranger }), id: 'r-del-owner' }) }, { delegable }, 'delegation');
  no('a delegation naming another Flux ID', { ...appStart, headers: await header({ ...appStart, wallet: delegate, extra: delegationFor({ to: stranger }), id: 'r-del-to' }) }, { delegable }, 'delegation');
  no('a delegation lasting longer than 30 days', { ...appStart, headers: await header({ ...appStart, wallet: delegate, extra: delegationFor({ issued: NOW - HOUR, expires: NOW + 30 * 24 * HOUR - HOUR + 1 }), id: 'r-del-life' }) }, { delegable }, 'delegation');
  no('a revoked delegation', { ...appStart, headers: await header({ ...appStart, wallet: delegate, extra: delegationFor(), id: 'r-del-revoked' }) }, { delegable, revokedDelegations: [[ownerEth.address, nonce('delegation')]] }, 'delegation');
  no('a delegation without its signature', { ...appStart, headers: await header({ ...appStart, wallet: delegate, extra: { delegation: delegationFor().delegation }, id: 'r-del-nosig' }) }, { delegable }, 'delegation');
  no('a delegation signature without its delegation', { ...appStart, headers: await header({ ...appStart, wallet: delegate, extra: { 'delegation-sig': delegationFor()['delegation-sig'] }, id: 'r-del-noline' }) }, { delegable }, 'delegation');
  no('a delegation on a route that cannot be delegated', { ...restart, headers: await header({ ...restart, wallet: delegate, extra: delegationFor(), id: 'r-del-route' }) }, {}, 'delegation-refused');

  // ── Accepted, then refused by the caller's replay table ──
  replays.push({ name: 'the same request twice', first: a1.name, request: a1.request, form: 'header', options: {}, key: 'replayKey' });
  replays.push({ name: 'the same signed URL twice', first: a3.name, request: a3.request, form: 'url', options: {}, key: 'replayKey' });
  replays.push({
    name: 'an approval used on a second request',
    first: a4.name,
    request: { ...restart, headers: await header({ ...restart, grant: teamGrant, extra: approvalFor(), id: 'a4-again' }) },
    form: 'header',
    options: { requireApproval: true },
    key: 'approvalKey',
  });

  // ── Socket connections ──
  /**
   * @param {SocketLineFields} fields
   * @returns {string}
   */
  const connectLine = (fields) => buildLine(SOCKET_LINE, { target: OWN, namespace: '/terminal', issued: NOW, nonce: nonce('socket'), ...fields });
  /** @type {SocketVector[]} */
  const sockets = [];
  for (const [name, fields, expect, signer] of /** @satisfies {Array<[string, SocketLineFields, SocketVector['expect'], SessionSigner?]>} */ ([
    ['a terminal connection', {}, { ok: true, fluxid: owner.address, replayKey: replayKey(ed, 'socket') }],
    ['a connection for another node', { target: OTHER }, { ok: false, reason: 'target' }],
    ['a connection for another namespace', { namespace: '/logs' }, { ok: false, reason: 'target' }],
    ['a connection signed 301 s ago', { issued: NOW - 301_000 }, { ok: false, reason: 'clock' }],
    ['a connect line signed by another key', {}, { ok: false, reason: 'request-signature' }, edOther],
  ])) {
    const line = connectLine(fields);
    const signature = await (signer ?? ed).sign(utf8ToBytes(line));
    sockets.push({
      name,
      namespace: '/terminal',
      auth: { ...grantFor(owner, ed), key: ed.key, connect: line, 'connect-sig': encodeBase64url(signature) },
      options: {},
      expect,
    });
  }

  // ── Revocations ──
  const revokeGrant = buildLine(GRANT_REVOKE_LINE, { network: NETWORK, fluxid: owner.address, before: NOW - 60_000 });
  const revokeDelegation = buildLine(DELEGATION_REVOKE_LINE, { network: NETWORK, fluxid: ownerEth.address, id: nonce('delegation'), issued: NOW - 60_000, expires: NOW + 7 * 24 * HOUR });
  const revokeAhead = buildLine(GRANT_REVOKE_LINE, { network: NETWORK, fluxid: owner.address, before: NOW + 300_001 });
  const revokeLong = buildLine(DELEGATION_REVOKE_LINE, { network: NETWORK, fluxid: ownerEth.address, id: nonce('delegation'), issued: NOW - 60_000, expires: NOW + 31 * 24 * HOUR });
  const revokeDelegationOld = buildLine(DELEGATION_REVOKE_LINE, { network: NETWORK, fluxid: ownerEth.address, id: nonce('delegation'), issued: NOW - 300_001, expires: NOW + 7 * 24 * HOUR });
  const revokeDelegationAhead = buildLine(DELEGATION_REVOKE_LINE, { network: NETWORK, fluxid: ownerEth.address, id: nonce('delegation'), issued: NOW + 300_001, expires: NOW + 7 * 24 * HOUR });
  /** @type {RevocationVector[]} */
  const revocations = [
    { name: 'a grant revocation', kind: 'grant', line: revokeGrant, sig: signLine(revokeGrant, owner), expect: { ok: true, fluxid: owner.address, before: NOW - 60_000 } },
    { name: 'a grant revocation signed by another wallet', kind: 'grant', line: revokeGrant, sig: signLine(revokeGrant, stranger), expect: { ok: false, reason: 'grant-signature' } },
    { name: 'a grant revocation whose cutoff is ahead of the clock', kind: 'grant', line: revokeAhead, sig: signLine(revokeAhead, owner), expect: { ok: false, reason: 'clock' } },
    { name: 'a delegation revocation', kind: 'delegation', line: revokeDelegation, sig: signLine(revokeDelegation, ownerEth), expect: { ok: true, owner: ownerEth.address, id: nonce('delegation'), issued: NOW - 60_000, expires: NOW + 7 * 24 * HOUR } },
    { name: 'a delegation revocation past the longest delegation', kind: 'delegation', line: revokeLong, sig: signLine(revokeLong, ownerEth), expect: { ok: false, reason: 'delegation' } },
    { name: 'a delegation revocation dated past the session window before the clock, posted', kind: 'delegation', line: revokeDelegationOld, sig: signLine(revokeDelegationOld, ownerEth), expect: { ok: false, reason: 'clock' } },
    { name: 'a delegation revocation dated past the session window before the clock, for a node catching up', kind: 'delegation', line: revokeDelegationOld, sig: signLine(revokeDelegationOld, ownerEth), catchingUp: true, expect: { ok: true, owner: ownerEth.address, id: nonce('delegation'), issued: NOW - 300_001, expires: NOW + 7 * 24 * HOUR } },
    { name: 'a delegation revocation dated ahead of the clock', kind: 'delegation', line: revokeDelegationAhead, sig: signLine(revokeDelegationAhead, ownerEth), expect: { ok: false, reason: 'clock' } },
  ];

  // ── Node reports ──
  // A node key as nodes hold one (uncompressed, the form of most), and a compressed one.
  const nodeKey = { kind: /** @type {const} */ ('btc'), privateKey: seed('node'), compressed: false };
  const nodeKeyCompressed = { kind: /** @type {const} */ ('btc'), privateKey: seed('node-compressed'), compressed: true };
  const otherNodeKey = { kind: /** @type {const} */ ('btc'), privateKey: seed('node-other'), compressed: false };
  const publicKeyOf = (/** @type {{privateKey: Uint8Array, compressed: boolean}} */ key) => hex(secp256k1.getPublicKey(key.privateKey, key.compressed));
  const outpoint = `${hex(sha256(utf8ToBytes('flux-spec test collateral')))}:0`;
  const reportDigest = contentDigest(utf8ToBytes('[{"event":"login","fluxid":"test"}]'));
  /**
   * @param {{network?: SessionNetwork, issued?: number}} [fields]
   * @returns {string}
   */
  const reportLine = (fields = {}) => buildLine(NODE_REPORT_LINE, {
    network: NETWORK, node: outpoint, issued: NOW - 60_000, nonce: nonce('report'), digest: reportDigest, ...fields,
  });
  const report = reportLine();
  const acceptedReport = (/** @type {number} */ issued) => ({ ok: /** @type {const} */ (true), node: outpoint, issued, nonce: nonce('report'), digest: reportDigest });
  /** @type {NodeReportVector[]} */
  const nodeReports = [
    { name: 'a report signed with an uncompressed node key', line: report, sig: signLine(report, nodeKey), publicKey: publicKeyOf(nodeKey), expect: acceptedReport(NOW - 60_000) },
    { name: 'a report signed with a compressed node key', line: report, sig: signLine(report, nodeKeyCompressed), publicKey: publicKeyOf(nodeKeyCompressed), expect: acceptedReport(NOW - 60_000) },
    { name: 'a report issued the session window before the clock', line: reportLine({ issued: NOW - 300_000 }), sig: signLine(reportLine({ issued: NOW - 300_000 }), nodeKey), publicKey: publicKeyOf(nodeKey), expect: acceptedReport(NOW - 300_000) },
    { name: 'a report signed by another node', line: report, sig: signLine(report, otherNodeKey), publicKey: publicKeyOf(nodeKey), expect: { ok: false, reason: 'report-signature' } },
    { name: 'a report signed as the compressed form of an uncompressed node key', line: report, sig: signLine(report, { ...nodeKey, compressed: true }), publicKey: publicKeyOf(nodeKey), expect: { ok: false, reason: 'report-signature' } },
    { name: 'a report for another network', line: reportLine({ network: 'testnet' }), sig: signLine(reportLine({ network: 'testnet' }), nodeKey), publicKey: publicKeyOf(nodeKey), expect: { ok: false, reason: 'network' } },
    { name: 'a report issued past the session window before the clock', line: reportLine({ issued: NOW - 300_001 }), sig: signLine(reportLine({ issued: NOW - 300_001 }), nodeKey), publicKey: publicKeyOf(nodeKey), expect: { ok: false, reason: 'clock' } },
    { name: 'a report issued past the session window ahead of the clock', line: reportLine({ issued: NOW + 300_001 }), sig: signLine(reportLine({ issued: NOW + 300_001 }), nodeKey), publicKey: publicKeyOf(nodeKey), expect: { ok: false, reason: 'clock' } },
    { name: 'a grant revocation in place of a report', line: revokeGrant, sig: signLine(revokeGrant, nodeKey), publicKey: publicKeyOf(nodeKey), expect: { ok: false, reason: 'malformed' } },
  ];

  // ── App instructions ──
  const registration = hex(sha256(utf8ToBytes('flux-spec test registration: myapp')));
  const otherRegistration = hex(sha256(utf8ToBytes('flux-spec test registration: myapp, registered again')));
  const app = { name: 'myapp', registration, owner: ownerEth.address };
  /**
   * @param {InstructionFields} fields
   * @returns {string}
   */
  const instructionLine = (fields) => buildLine(APP_INSTRUCTION_LINE, {
    network: NETWORK, fluxid: ownerEth.address, app: 'myapp', registration, change: 'stopped', date: NOW - 60_000, ...fields,
  });
  /**
   * @param {InstructionFields} fields
   * @param {AddressedWallet} [wallet]
   * @param {DelegationCredential | {}} [extra]
   * @returns {InstructionVector['instruction']}
   */
  const signed = (fields, wallet = ownerEth, extra = {}) => {
    const line = instructionLine({ fluxid: wallet.address, ...fields });
    return { line, sig: signLine(line, wallet), ...extra };
  };
  /** @type {InstructionVector[]} */
  const instructions = [];
  /**
   * @param {string} name
   * @param {InstructionVector['instruction']} instruction
   * @param {InstructionVector['expect']} expect
   * @param {Omit<InstructionVector['options'], 'app'>} [options]
   */
  const instructionVector = (name, instruction, expect, options = {}) => {
    instructions.push({ name, instruction, options: { app, ...options }, expect });
  };
  /**
   * @param {AddressedWallet} wallet
   * @param {'owner' | 'team' | 'delegate'} role
   * @param {{component?: string, change?: AppChange, force?: boolean, date?: number}} [fields]
   * @returns {Extract<InstructionVector['expect'], {ok: true}>}
   */
  const expected = (wallet, role, fields = {}) => ({
    ok: true, signer: wallet.address, app: 'myapp', registration, component: null, change: 'stopped', force: false, date: NOW - 60_000, role, ...fields,
  });
  instructionVector('the owner stops the app', signed({}), expected(ownerEth, 'owner'));
  instructionVector('the owner restarts one component', signed({ component: 'web', change: 'restart' }),
    expected(ownerEth, 'owner', { component: 'web', change: 'restart' }));
  instructionVector('an instruction signed a year ago, for a node catching up', signed({ date: NOW - 365 * 24 * HOUR }),
    expected(ownerEth, 'owner', { date: NOW - 365 * 24 * HOUR }));
  instructionVector('an instruction dated the session window ahead', signed({ date: NOW + 300_000 }),
    expected(ownerEth, 'owner', { date: NOW + 300_000 }));
  instructionVector('the flux team stops the app with force', signed({ force: true }, team),
    expected(team, 'team', { force: true }));
  instructionVector('the owner removes the app', signed({ change: 'remove' }), expected(ownerEth, 'owner', { change: 'remove' }));
  instructionVector('a delegate with control reinstalls the app', signed({ change: 'reinstall' }, delegate, delegationFor()),
    { ...expected(delegate, 'delegate', { change: 'reinstall' }), delegation: { owner: ownerEth.address, id: nonce('delegation'), app: 'myapp', scope: ['view', 'control'], expires: NOW + 7 * 24 * HOUR } });
  const refused = (/** @type {string} */ reason) => /** @satisfies {Refused} */ ({ ok: false, reason });
  instructionVector('an instruction for another network', signed({ network: 'testnet' }), refused('network'));
  instructionVector('an instruction for another app', signed({ app: 'otherapp' }), refused('instruction'));
  instructionVector('an instruction for an earlier registration of the app', signed({ registration: otherRegistration }), refused('instruction'));
  instructionVector('an instruction dated past the session window ahead', signed({ date: NOW + 300_001 }), refused('clock'));
  const forged = instructionLine({});
  instructionVector('an instruction signed by another wallet', { line: forged, sig: signLine(forged, stranger) }, refused('instruction-signature'));
  instructionVector('an instruction by someone with no part in the app', signed({}, stranger), refused('instruction-signer'));
  instructionVector('an instruction by the app\'s owner before a transfer', signed({}, owner), refused('instruction-signer'));
  instructionVector('a delegate whose delegation is view only', signed({}, delegate, delegationFor({ scope: 'view' })), refused('delegation'));
  instructionVector('a delegate whose delegation has expired', signed({}, delegate, delegationFor({ issued: NOW - 2 * HOUR, expires: NOW - HOUR })), refused('delegation'));
  instructionVector('a delegate whose delegation is revoked', signed({}, delegate, delegationFor()), refused('delegation'),
    { revokedDelegations: [[ownerEth.address, nonce('delegation')]] });
  /**
   * The delegation an accepted delegate instruction names.
   * @param {number} expires
   * @returns {VectorDelegation}
   */
  const delegated = (expires) => ({ owner: ownerEth.address, id: nonce('delegation'), app: 'myapp', scope: ['view', 'control'], expires });
  instructionVector('a delegate\'s instruction dated before its delegation was revoked', signed({}, delegate, delegationFor()),
    { ...expected(delegate, 'delegate'), delegation: delegated(NOW + 7 * 24 * HOUR) },
    { revokedDelegations: [[ownerEth.address, nonce('delegation'), NOW - 30_000]] });
  instructionVector('a delegate\'s instruction dated within the revocation grace after its delegation was revoked', signed({}, delegate, delegationFor()),
    { ...expected(delegate, 'delegate'), delegation: delegated(NOW + 7 * 24 * HOUR) },
    { revokedDelegations: [[ownerEth.address, nonce('delegation'), NOW - 60_000 - 11 * 60_000 + 1]] });
  instructionVector('a delegate\'s instruction dated the revocation grace after its delegation was revoked', signed({}, delegate, delegationFor()), refused('delegation'),
    { revokedDelegations: [[ownerEth.address, nonce('delegation'), NOW - 60_000 - 11 * 60_000]] });
  instructionVector('a delegate\'s instruction within a delegation that has since expired, for a node catching up',
    signed({ date: NOW - 2 * HOUR }, delegate, delegationFor({ issued: NOW - 3 * HOUR, expires: NOW - HOUR })),
    { ...expected(delegate, 'delegate', { date: NOW - 2 * HOUR }), delegation: delegated(NOW - HOUR) },
    { catchingUp: true });
  instructionVector('a delegate\'s instruction dated past the session window before the clock, posted',
    signed({ date: NOW - 300_001 }, delegate, delegationFor()), refused('clock'));
  instructionVector('a delegate\'s instruction dated before its delegation was issued, for a node catching up',
    signed({ date: NOW - 2 * HOUR }, delegate, delegationFor()), refused('delegation'), { catchingUp: true });
  instructionVector('a delegate whose delegation carries no signature', signed({}, delegate, { delegation: delegationFor().delegation }), refused('delegation'));
  instructionVector('a delegate whose delegation is for another app', signed({}, delegate, delegationFor({ app: 'otherapp' })), refused('delegation'));
  instructionVector('a delegate whose delegation is issued before the session log starts', signed({}, delegate, delegationFor()), refused('delegation'),
    { issuedFrom: NOW - HOUR + 1 });
  const forceOnRestart = `${instructionLine({ change: 'restart' }).replace(' date=', ' force=true date=')}`;
  instructionVector('a force on anything but a stop', { line: forceOnRestart, sig: signLine(forceOnRestart, ownerEth) }, refused('malformed'));
  const removeComponent = `${instructionLine({ change: 'remove' }).replace(' change=', ' component=web change=')}`;
  instructionVector('a remove of one component', { line: removeComponent, sig: signLine(removeComponent, ownerEth) }, refused('malformed'));

  return {
    $comment: 'Session grant test vectors. Generated by @runonflux/flux-spec-crypto/testing buildSessionGrantVectors (npm run generate:session-grant-vectors in packages/spec-crypto); edit the generator, never this file. Every key is public: TEST-ONLY. Ed25519 and P-256 (RFC 6979) signatures are deterministic, so an implementation signing with these keys reproduces them; one signing with a random nonce (WebCrypto ECDSA) can only verify the P-256 ones.',
    context: { now: NOW, network: NETWORK, ownTarget: OWN, teamIds: [team.address], emptyContentDigest: EMPTY_CONTENT_DIGEST },
    keys: {
      wallets: Object.fromEntries(/** @satisfies {Array<[string, AddressedWallet]>} */ ([['owner', owner], ['ownerEth', ownerEth], ['team', team], ['delegate', delegate], ['stranger', stranger]])
        .map(([n, w]) => [n, { kind: w.kind, privateKey: hex(w.privateKey), address: w.address }])),
      session: Object.fromEntries(/** @satisfies {Array<[string, SessionSigner, string]>} */ ([['ed25519', ed, 'session-ed25519'], ['p256', p, 'session-p256'], ['ed25519Other', edOther, 'session-ed25519-other']])
        .map(([n, s, label]) => [n, { alg: s.alg, secretKey: hex(seed(label)), key: s.key, keyid: s.keyid }])),
    },
    accept,
    refuse,
    replays,
    sockets,
    revocations,
    instructions,
    nodeReports,
  };
}
