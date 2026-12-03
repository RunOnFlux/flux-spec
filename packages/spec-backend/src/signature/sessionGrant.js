import crypto from 'node:crypto';
import {
  GRANT_LINE, GRANT_REVOKE_LINE, TEAM_APPROVAL_LINE, DELEGATION_LINE, DELEGATION_REVOKE_LINE, SOCKET_LINE,
  APP_INSTRUCTION_LINE, EMPTY_CONTENT_DIGEST, parseLine, parseAuthorization, parseSessionKey, parseRequestSignature,
  requestSignatureBase, parseContentDigest, parseTargetProof, verifyTargetProof, splitSignedUrl,
  approvalRequest, formDecode, verifyEd25519, URL_TARGET_PARAM, SESSION_LIMITS, NETWORKS,
} from '@runonflux/flux-spec';
import { verifySignature, signerAddress } from './verify.js';

/** @typedef {import('@runonflux/flux-spec').AuthorizationParams} AuthorizationParams */
/** @typedef {import('./types.js').RefusalReason} RefusalReason */
/** @typedef {import('./types.js').Refusal} Refusal */
/** @typedef {import('./types.js').GrantFields} GrantFields */
/** @typedef {import('./types.js').Delegable} Delegable */
/** @typedef {import('./types.js').RecoveryCurve} RecoveryCurve */
/** @typedef {import('./types.js').SessionNetwork} SessionNetwork */
/** @typedef {import('./types.js').SessionAcceptance} SessionAcceptance */
/** @typedef {import('./types.js').VerifiedDelegation} VerifiedDelegation */
/** @typedef {NonNullable<ReturnType<typeof parseSessionKey>>} SessionKey */

/**
 * What a delegation is checked against.
 * @typedef {Object} DelegationContext
 * @property {number} now
 * @property {SessionNetwork} network
 * @property {typeof SESSION_LIMITS} limits
 * @property {Delegable|null} delegable
 * @property {(owner: string, id: string) => (boolean|Promise<boolean>)} isDelegationRevoked
 * @property {number|null} issuedFrom
 * @property {RecoveryCurve} [curve]
 */

/**
 * What a request or connection is checked against.
 * @typedef {DelegationContext & {
 *   ownTarget: string, teamIds: string[],
 *   revocationCutoff: (fluxid: string) => (number|null|Promise<number|null>),
 *   deferDelegation: boolean, requireApproval: boolean}} SessionContext
 */

/**
 * A grant, checked.
 * @typedef {{ok: true, grant: GrantFields, key: SessionKey, team: boolean}} GrantCheck
 */

/**
 * Session grant verification: everything a node or Flux storage checks about
 * a grant-authenticated request that needs no state of its own.
 *
 * The caller holds the state and passes in what it knows: its own target, the
 * team's Flux IDs, the revocation cutoff of a Flux ID, whether a delegation is
 * revoked, and for an app route the app, its scope and its current owner. The
 * caller records the returned replay keys (the request's `(key, nonce)` and a
 * team approval's `(fluxid, id)`) before acting, refusing one it already holds.
 *
 * Every function answers `{ ok: true, ... }` or `{ ok: false, reason, message }`;
 * `reason` is one of REFUSALS.
 */


/** @type {readonly RefusalReason[]} */
export const REFUSALS = Object.freeze([
  'malformed', 'network', 'grant-signature', 'grant-expired', 'grant-lifetime', 'grant-issued-ahead',
  'grant-revoked', 'grant-before-log', 'key', 'request-signature', 'clock', 'target', 'approval-required', 'approval',
  'delegation-refused', 'delegation', 'instruction', 'instruction-signature', 'instruction-signer',
]);

// consensus: instruction-delegation-scope
/** The delegation scope that lets a delegate sign an app instruction. */
const INSTRUCTION_SCOPE = 'control';

/**
 * The start of a network's session log, ms: nothing issued before it is valid.
 * @param {unknown} issuedFrom
 */
function checkIssuedFrom(issuedFrom) {
  if (issuedFrom !== null && !Number.isSafeInteger(issuedFrom)) {
    throw new TypeError('issuedFrom is the start of the session log in milliseconds, or null');
  }
}

/**
 * @param {RefusalReason} reason
 * @param {string} message
 * @returns {Refusal}
 */
function refuse(reason, message) {
  return { ok: false, reason, message };
}

/**
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function sameIdentity(a, b) {
  const x = signerAddress(a);
  return x !== null && x === signerAddress(b);
}

// ── Signatures by K ──────────────────────────────────────────────────

// P-256 group order, and half of it: a low-S signature has s <= n/2.
const P256_N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
// consensus: p256-half-n
const P256_HALF_N = P256_N >> 1n;

/**
 * @param {Uint8Array} bytes
 * @returns {bigint}
 */
function bigFrom(bytes) {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  return n;
}

/**
 * Verify K's signature over a message, under the key's own algorithm: Ed25519
 * under the network's strict rule, or P-256 with SHA-256 and a low S.
 *
 * @param {{crv: string, publicKey: Uint8Array}} key - from `parseSessionKey`
 * @param {Uint8Array} message
 * @param {Uint8Array} signature - 64 bytes
 * @returns {boolean}
 */
export function verifySessionKeySignature(key, message, signature) {
  if (!(signature instanceof Uint8Array) || signature.length !== 64) return false;
  if (key.crv === 'Ed25519') return verifyEd25519(signature, message, key.publicKey);
  if (key.crv === 'P-256') {
    const s = bigFrom(signature.subarray(32));
    if (s === 0n || s > P256_HALF_N) return false;
    try {
      const publicKey = crypto.createPublicKey({
        key: { kty: 'EC', crv: 'P-256', x: Buffer.from(key.publicKey.subarray(1, 33)).toString('base64url'), y: Buffer.from(key.publicKey.subarray(33)).toString('base64url') },
        format: 'jwk',
      });
      return crypto.verify('sha256', message, { key: publicKey, dsaEncoding: 'ieee-p1363' }, signature);
    } catch {
      return false;
    }
  }
  return false;
}

// ── The grant ────────────────────────────────────────────────────────

/**
 * @param {{grant: string, sig: string, key: string}} credential
 * @param {SessionContext} ctx
 * @returns {Promise<GrantCheck|Refusal>}
 */
async function checkGrant(credential, ctx) {
  const {
    now, network, limits, teamIds, revocationCutoff, issuedFrom, curve,
  } = ctx;
  const grant = parseLine(credential.grant, GRANT_LINE);
  if (!grant) return refuse('malformed', 'the grant is not a grant line');
  // A grant line parses only with every grant field in its form.
  const g = /** @type {GrantFields} */ (grant.fields);
  if (g.network !== network) return refuse('network', `the grant is for ${g.network}, this node is on ${network}`);
  const key = parseSessionKey(credential.key);
  if (!key) return refuse('malformed', 'the key is not a canonical Ed25519 or P-256 JWK');
  if (key.thumbprint !== g.key) return refuse('key', 'the key is not the one the grant names');
  if (!(await verifySignature(credential.grant, g.fluxid, credential.sig, { curve }))) {
    return refuse('grant-signature', 'the grant is not signed by its Flux ID');
  }
  const team = teamIds.some((id) => sameIdentity(id, g.fluxid));
  const cap = team ? limits.teamGrantLifetime : limits.grantLifetime;
  if (g.expires <= g.issued || g.expires - g.issued > cap) {
    return refuse('grant-lifetime', `a grant lasts at most ${cap / 3_600_000} hours`);
  }
  if (g.issued > now + limits.window) return refuse('grant-issued-ahead', `the grant is issued ${g.issued - now} ms ahead of this node's clock`);
  if (g.expires <= now) return refuse('grant-expired', 'the grant has expired');
  // consensus: grant-issued-from
  if (issuedFrom !== null && g.issued < issuedFrom) return refuse('grant-before-log', 'the grant is issued before this network\'s session log starts');
  const cutoff = await revocationCutoff(g.fluxid);
  if (cutoff != null && g.issued < cutoff) return refuse('grant-revoked', 'the grant was issued before its Flux ID revoked its grants');
  return { ok: true, grant: g, key, team };
}

/**
 * @param {number} createdSeconds
 * @param {number} now
 * @param {typeof SESSION_LIMITS} limits
 * @returns {Refusal|null}
 */
function checkClock(createdSeconds, now, limits) {
  const skew = createdSeconds * 1000 - now;
  if (Math.abs(skew) > limits.window) {
    return refuse('clock', `the request was signed ${Math.round(Math.abs(skew) / 1000)} s ${skew < 0 ? 'before' : 'after'} this node's clock; the window is ${limits.window / 1000} s`);
  }
  return null;
}

// ── Team approval ────────────────────────────────────────────────────

/**
 * @param {AuthorizationParams} credential
 * @param {SessionContext} ctx
 * @param {GrantFields} grant
 * @param {SessionKey} key
 * @param {{method: string, target: string}} request
 * @param {string} contentDigestValue
 * @returns {Promise<{ok: true, approvalKey: {fluxid: string, id: string, expires: number}}|Refusal>}
 */
async function checkApproval(credential, ctx, grant, key, request, contentDigestValue) {
  const { now, network, limits, ownTarget, curve } = ctx;
  // parseLine refuses an absent line.
  const approval = parseLine(/** @type {string} */ (credential.approval), TEAM_APPROVAL_LINE);
  if (!approval) return refuse('approval', 'the approval is not an approval line');
  // An approval line parses only with every approval field in its form.
  const a = /** @type {import('./types.js').TeamApprovalFields} */ (approval.fields);
  if (a.network !== network) return refuse('approval', `the approval is for ${a.network}`);
  if (!sameIdentity(a.fluxid, grant.fluxid)) return refuse('approval', 'the approval is not by the grant\'s Flux ID');
  if (a.key !== key.thumbprint) return refuse('approval', 'the approval names another session key');
  if (a.request !== approvalRequest(request.method, request.target)) return refuse('approval', 'the approval is for another request');
  if ((a.digest ?? EMPTY_CONTENT_DIGEST) !== contentDigestValue) return refuse('approval', 'the approval is for another body');
  if (a.expires <= a.issued || a.expires - a.issued > limits.approvalLifetime) {
    return refuse('approval', `an approval lasts at most ${limits.approvalLifetime / 60_000} minutes`);
  }
  if (a.issued > now + limits.window) return refuse('approval', 'the approval is issued ahead of this node\'s clock');
  if (a.expires <= now) return refuse('approval', 'the approval has expired');
  const proof = parseTargetProof(/** @type {string} */ (credential.proof));
  if (!proof || !verifyTargetProof(ownTarget, proof, a.targets, Buffer.from(a.root, 'hex'))) {
    return refuse('approval', 'the approval does not name this node');
  }
  if (!(await verifySignature(/** @type {string} */ (credential.approval), a.fluxid, /** @type {string} */ (credential['approval-sig']), { curve }))) {
    return refuse('approval', 'the approval is not signed by its Flux ID');
  }
  return { ok: true, approvalKey: { fluxid: a.fluxid, id: a.id, expires: a.expires } };
}

// ── Delegation ───────────────────────────────────────────────────────

/**
 * @param {{delegation?: string, 'delegation-sig'?: string}} credential
 * @param {DelegationContext} ctx
 * @param {{fluxid: string}} grant - the Flux ID the request's grant is for
 * @returns {Promise<{ok: true, delegation: VerifiedDelegation}|Refusal>}
 */
async function checkDelegation(credential, ctx, grant) {
  const {
    now, network, limits, delegable, isDelegationRevoked, issuedFrom, curve,
  } = ctx;
  if (!delegable) return refuse('delegation-refused', 'this route cannot be delegated');
  // parseLine refuses an absent line.
  const delegation = parseLine(/** @type {string} */ (credential.delegation), DELEGATION_LINE);
  if (!delegation) return refuse('delegation', 'the delegation is not a delegation line');
  // A delegation line parses only with every delegation field in its form.
  const d = /** @type {import('./types.js').DelegationFields} */ (delegation.fields);
  if (d.network !== network) return refuse('delegation', `the delegation is for ${d.network}`);
  if (!sameIdentity(d.fluxid, delegable.owner)) return refuse('delegation', 'the delegation is not by the app\'s owner');
  if (!sameIdentity(d.to, grant.fluxid)) return refuse('delegation', 'the delegation names another Flux ID');
  if (d.app.toLowerCase() !== String(delegable.app).toLowerCase()) return refuse('delegation', 'the delegation is for another app');
  if (!d.scope.split(',').includes(delegable.scope)) return refuse('delegation', `the delegation does not include ${delegable.scope}`);
  if (d.expires <= d.issued || d.expires - d.issued > limits.delegationLifetime) {
    return refuse('delegation', `a delegation lasts at most ${limits.delegationLifetime / 86_400_000} days`);
  }
  if (d.issued > now + limits.window) return refuse('delegation', 'the delegation is issued ahead of this node\'s clock');
  // consensus: delegation-issued-from
  if (issuedFrom !== null && d.issued < issuedFrom) return refuse('delegation', 'the delegation is issued before this network\'s session log starts');
  if (d.expires <= now) return refuse('delegation', 'the delegation has expired');
  if (!(await verifySignature(/** @type {string} */ (credential.delegation), d.fluxid, /** @type {string} */ (credential['delegation-sig']), { curve }))) {
    return refuse('delegation', 'the delegation is not signed by its owner');
  }
  if (await isDelegationRevoked(d.fluxid, d.id)) return refuse('delegation', 'the delegation has been revoked');
  return { ok: true, delegation: { owner: d.fluxid, id: d.id, app: d.app, scope: d.scope.split(','), expires: d.expires } };
}

/**
 * The limits a verifier applies: SESSION_LIMITS, with any given limit tightened.
 * A deployment may refuse more than the protocol does, never less.
 *
 * @param {Partial<typeof SESSION_LIMITS>} limits
 * @returns {typeof SESSION_LIMITS}
 * @throws {TypeError} for an unknown limit, or one that is not a positive integer at most the protocol's
 */
function resolveLimits(limits) {
  if (limits === SESSION_LIMITS) return SESSION_LIMITS;
  if (limits === null || typeof limits !== 'object' || Array.isArray(limits)) {
    throw new TypeError('limits is an object of session limits');
  }
  for (const [name, value] of Object.entries(limits)) {
    if (!Object.hasOwn(SESSION_LIMITS, name)) throw new TypeError(`limits: "${name}" is not a session limit`);
    const most = SESSION_LIMITS[/** @type {keyof typeof SESSION_LIMITS} */ (name)];
    if (!Number.isSafeInteger(value) || value <= 0 || value > most) {
      throw new TypeError(`limits: ${name} is a positive integer of at most ${most}, got ${value}`);
    }
  }
  return Object.freeze({ ...SESSION_LIMITS, ...limits });
}

/**
 * @param {import('./types.js').SessionVerifyOptions} options
 * @returns {SessionContext}
 */
function contextFrom(options) {
  const {
    now, network, ownTarget, teamIds = [], revocationCutoff = () => null, isDelegationRevoked = () => false,
    delegable = null, deferDelegation = false, requireApproval = false, issuedFrom = null, limits = SESSION_LIMITS, curve,
  } = options;
  if (!Number.isSafeInteger(now)) throw new TypeError('now is the node\'s clock in milliseconds');
  if (!NETWORKS.includes(network)) throw new TypeError(`network is one of ${NETWORKS.join(', ')}`);
  checkIssuedFrom(issuedFrom);
  if (typeof ownTarget !== 'string' || ownTarget === '') throw new TypeError('ownTarget is this node\'s canonical address, or the service\'s name');
  return {
    now, network, ownTarget, teamIds, revocationCutoff, isDelegationRevoked, delegable, deferDelegation, requireApproval, issuedFrom, limits: resolveLimits(limits), curve,
  };
}

/**
 * @param {{delegation?: string, 'delegation-sig'?: string}} credential
 * @param {SessionContext} ctx
 * @param {GrantCheck} grantCheck
 * @param {Pick<SessionAcceptance, 'replayKey'|'contentDigest'|'approvalKey'>} extra
 * @returns {Promise<SessionAcceptance|Refusal>}
 */
async function finish(credential, ctx, grantCheck, extra) {
  /** @type {SessionAcceptance} */
  const out = {
    ok: true,
    fluxid: grantCheck.grant.fluxid,
    team: grantCheck.team,
    grant: grantCheck.grant,
    ...extra,
  };
  if (credential.delegation !== undefined || credential['delegation-sig'] !== undefined) {
    if (ctx.deferDelegation) {
      out.delegationCredential = { delegation: credential.delegation, 'delegation-sig': credential['delegation-sig'] };
      return out;
    }
    const d = await checkDelegation(credential, ctx, grantCheck.grant);
    if (!d.ok) return d;
    out.delegation = d.delegation;
  }
  return out;
}

/**
 * Verify a delegation carried by a request accepted with `deferDelegation`,
 * once the app it acts on, the route's scope and the app's current owner are
 * known.
 *
 * @param {{delegation: string, 'delegation-sig': string}} credential - the
 *   request's `delegationCredential`
 * @param {string} fluxid - the Flux ID the request's grant is for
 * @param {import('./types.js').DelegationVerifyOptions} options
 * @returns {Promise<{ok: true, delegation: VerifiedDelegation}|Refusal>}
 */
export async function verifyDelegation(credential, fluxid, options) {
  const {
    now, network, delegable, isDelegationRevoked = () => false, issuedFrom = null, limits = SESSION_LIMITS, curve,
  } = options;
  if (!Number.isSafeInteger(now)) throw new TypeError('now is the node\'s clock in milliseconds');
  checkIssuedFrom(issuedFrom);
  if (!credential || typeof credential.delegation !== 'string') return refuse('delegation', 'no delegation to verify');
  return checkDelegation(credential, {
    now, network, limits: resolveLimits(limits), delegable, isDelegationRevoked, issuedFrom, curve,
  }, { fluxid });
}

/**
 * Verify a grant-authenticated HTTP request.
 *
 * @param {{method: string, target: string, headers?: Record<string, string|string[]|undefined>}} request - `target`
 *   is the path and query as received; `headers` by lowercase name, holding
 *   `authorization`, `signature-input`, `signature`, `flux-target` and
 *   `content-digest` (header form), or nothing of these (URL form, where the
 *   credential is in the query)
 * @param {import('./types.js').SessionVerifyOptions} options
 * @returns {Promise<SessionAcceptance|Refusal>} on success: `fluxid` (the caller), `team`, `grant`,
 *   `replayKey` `{key, nonce, created}`, `contentDigest` (the signed SHA-256,
 *   header form), and `approvalKey` / `delegation` when present
 */
export async function verifySessionRequest(request, options) {
  const ctx = contextFrom(options);
  const form = options.form ?? 'header';
  const headers = request.headers ?? {};
  /** @type {AuthorizationParams} */
  let credential;
  /** @type {ReturnType<typeof parseRequestSignature>} */
  let signed;
  /** @type {string} */
  let target;
  /** @type {string} */
  let contentDigestValue;
  if (form === 'header') {
    // Each parser, and the target check below, refuses an absent or repeated field.
    const authorization = parseAuthorization(/** @type {string} */ (headers.authorization));
    if (!authorization) return refuse('malformed', 'Authorization is not a FluxGrant credential');
    credential = authorization;
    signed = parseRequestSignature(/** @type {string} */ (headers['signature-input']), /** @type {string} */ (headers.signature), 'header');
    target = /** @type {string} */ (headers['flux-target']);
    contentDigestValue = /** @type {string} */ (headers['content-digest']);
    if (parseContentDigest(contentDigestValue) === null) return refuse('malformed', 'Content-Digest is not one sha-256 member');
    request = { method: request.method, target: request.target, headers: { 'flux-target': target, 'content-digest': contentDigestValue } };
  } else if (form === 'url') {
    const split = splitSignedUrl(request.target);
    if (!split) return refuse('malformed', 'the URL does not carry each credential parameter once');
    credential = { grant: split.credential.grant, sig: split.credential.sig, key: split.credential.key };
    signed = parseRequestSignature(split.credential.signatureInput, split.credential.signature, 'url');
    const q = split.target.indexOf('?');
    const targets = q < 0 ? [] : split.target.slice(q + 1).split('&')
      // split yields at least one part
      .filter((p) => formDecode(/** @type {string} */ (p.split('=')[0])) === URL_TARGET_PARAM)
      .map((p) => formDecode(p.slice(p.indexOf('=') + 1)));
    if (targets.length !== 1) return refuse('malformed', 'the URL names its target once');
    [target] = /** @type {[string]} */ (targets);
    contentDigestValue = EMPTY_CONTENT_DIGEST;
    request = { method: request.method, target: split.target };
  } else {
    throw new TypeError(`form is header or url, not ${form}`);
  }
  if (!signed) return refuse('malformed', 'Signature-Input and Signature are not the session profile');
  if (target !== ctx.ownTarget) return refuse('target', `the request is for ${target}, this is ${ctx.ownTarget}`);
  const clock = checkClock(signed.params.created, ctx.now, ctx.limits);
  if (clock) return clock;

  const g = await checkGrant(credential, ctx);
  if (!g.ok) return g;
  if (signed.params.keyid !== g.key.thumbprint || signed.params.alg !== g.key.alg) {
    return refuse('key', 'the request is signed under another key or algorithm');
  }
  let base;
  try {
    // The request is rebuilt above from the fields the signature covers.
    base = requestSignatureBase(/** @type {{method: string, target: string, headers?: Record<string, string>}} */ (request), signed.params, form);
  } catch (e) {
    return refuse('malformed', /** @type {Error} */ (e).message);
  }
  if (!verifySessionKeySignature(g.key, new TextEncoder().encode(base), signed.signature)) {
    return refuse('request-signature', 'the request is not signed by the grant\'s key');
  }

  /** @type {Pick<SessionAcceptance, 'replayKey'|'contentDigest'|'approvalKey'>} */
  const extra = {
    replayKey: { key: g.key.thumbprint, nonce: signed.params.nonce, created: signed.params.created },
    contentDigest: parseContentDigest(contentDigestValue),
  };
  if (ctx.requireApproval) {
    if (credential.approval === undefined) return refuse('approval-required', 'a team change needs a wallet-signed approval');
    const a = await checkApproval(credential, ctx, g.grant, g.key, request, contentDigestValue);
    if (!a.ok) return a;
    extra.approvalKey = a.approvalKey;
  }
  return finish(credential, ctx, g, extra);
}

/**
 * Verify the credential of a socket.io connection: the handshake `auth`
 * payload carries the grant, its signature, the key, an optional delegation,
 * and K's signature over a socket connect line.
 *
 * @param {{grant: string, sig: string, key: string, delegation?: string, 'delegation-sig'?: string,
 *   connect: string, 'connect-sig': string}} auth - `connect-sig` base64url
 * @param {string} namespace - the namespace connected to
 * @param {Omit<import('./types.js').SessionVerifyOptions, 'form'|'requireApproval'>} options
 * @returns {Promise<SessionAcceptance|Refusal>} on success: `fluxid`, `team`, `grant`, `replayKey`, and `delegation` when present
 */
export async function verifySocketConnect(auth, namespace, options) {
  const ctx = contextFrom({ ...options, requireApproval: false });
  if (!auth || typeof auth !== 'object') return refuse('malformed', 'the handshake carries no credential');
  const connect = parseLine(auth.connect, SOCKET_LINE);
  if (!connect) return refuse('malformed', 'connect is not a socket connect line');
  // A connect line parses only with every connect field in its form.
  const c = /** @type {import('./types.js').SocketFields} */ (connect.fields);
  if (c.target !== ctx.ownTarget) return refuse('target', `the connection is for ${c.target}, this is ${ctx.ownTarget}`);
  if (c.namespace !== namespace) return refuse('target', `the connection is for ${c.namespace}, not ${namespace}`);
  const clock = checkClock(c.created, ctx.now, ctx.limits);
  if (clock) return clock;
  const g = await checkGrant(auth, ctx);
  if (!g.ok) return g;
  const signature = typeof auth['connect-sig'] === 'string' ? Buffer.from(auth['connect-sig'], 'base64url') : null;
  if (!signature || Buffer.from(signature).toString('base64url') !== auth['connect-sig']
    || !verifySessionKeySignature(g.key, new TextEncoder().encode(auth.connect), new Uint8Array(signature))) {
    return refuse('request-signature', 'the connect line is not signed by the grant\'s key');
  }
  return finish(auth, ctx, g, { replayKey: { key: g.key.thumbprint, nonce: c.nonce, created: c.created } });
}

/**
 * Verify a grant revocation ("log out everywhere").
 *
 * A cutoff ahead of the node's clock by more than the window is refused: a
 * node keeps the cutoff until every grant issued before it has expired, so a
 * cutoff in the future would be held, and refuse new grants, for as long as
 * it named.
 *
 * @param {string} line
 * @param {string} signature - the wallet's
 * Takes no limits: every node judges a revocation by the protocol's, so every
 * node holds the same revocations.
 *
 * @param {import('./types.js').RevocationVerifyOptions} options
 * @returns {Promise<{ok: true, fluxid: string, before: number}|Refusal>}
 */
export async function verifyGrantRevocation(line, signature, { network, now, curve }) {
  const limits = SESSION_LIMITS;
  const parsed = parseLine(line, GRANT_REVOKE_LINE);
  if (!parsed) return refuse('malformed', 'not a grant revocation line');
  // A revocation line parses only with every revocation field in its form.
  const r = /** @type {import('./types.js').GrantRevokeFields} */ (parsed.fields);
  if (r.network !== network) return refuse('network', `the revocation is for ${r.network}`);
  if (r.before > now + limits.window) return refuse('clock', 'the revocation\'s cutoff is ahead of this node\'s clock');
  if (!(await verifySignature(line, r.fluxid, signature, { curve }))) return refuse('grant-signature', 'not signed by its Flux ID');
  return { ok: true, fluxid: r.fluxid, before: r.before };
}

/**
 * Verify a delegation revocation.
 *
 * The node keeps a revocation until `expires`, the expiry of the delegation it
 * revokes, so one naming an expiry past the longest a delegation can last is
 * refused.
 *
 * @param {string} line
 * @param {string} signature - the owner's wallet's
 * Takes no limits, as verifyGrantRevocation.
 *
 * @param {import('./types.js').RevocationVerifyOptions} options
 * @returns {Promise<{ok: true, owner: string, id: string, expires: number}|Refusal>}
 */
export async function verifyDelegationRevocation(line, signature, { network, now, curve }) {
  const limits = SESSION_LIMITS;
  const parsed = parseLine(line, DELEGATION_REVOKE_LINE);
  if (!parsed) return refuse('malformed', 'not a delegation revocation line');
  // A revocation line parses only with every revocation field in its form.
  const r = /** @type {import('./types.js').DelegationRevokeFields} */ (parsed.fields);
  if (r.network !== network) return refuse('network', `the revocation is for ${r.network}`);
  if (r.expires > now + limits.delegationLifetime + limits.window) {
    return refuse('delegation', 'the revocation names an expiry past the longest a delegation lasts');
  }
  if (!(await verifySignature(line, r.fluxid, signature, { curve }))) return refuse('delegation', 'not signed by its owner');
  return { ok: true, owner: r.fluxid, id: r.id, expires: r.expires };
}

/**
 * Verify an app instruction: a change to an app on every node holding it.
 *
 * The signer is the app's current owner, a flux team Flux ID, or a delegate
 * whose owner's delegation, sent beside the instruction, includes `control` for
 * this app, is unexpired now, is not revoked and is issued no earlier than the
 * session log starts - so a delegate's instruction is accepted only while the
 * delegation lasts, however old the instruction is.
 * The instruction names the app's registration, so it never applies to a later
 * app registered under the same name. Its date may be at most the session
 * window ahead of the node's clock, so no instruction can outrank every later
 * one; any past date is accepted, for a node catching up. Ordering one
 * instruction against another is the caller's.
 *
 * @param {{line: string, sig: string, delegation?: string, 'delegation-sig'?: string}} instruction
 * @param {import('./types.js').InstructionVerifyOptions} options
 * @returns {Promise<import('./types.js').InstructionAcceptance|Refusal>} on success `{ ok: true, signer, role, app, registration,
 *   component, change, force, date }`, `role` one of `owner`, `team`,
 *   `delegate`, `component` null for the whole app, and `delegation` for a delegate
 */
export async function verifyAppInstruction(instruction, options) {
  const {
    now, network, app, teamIds = [], isDelegationRevoked = () => false, issuedFrom = null, curve,
  } = options;
  if (!Number.isSafeInteger(now)) throw new TypeError('now is the node\'s clock in milliseconds');
  checkIssuedFrom(issuedFrom);
  if (!NETWORKS.includes(network)) throw new TypeError(`network is one of ${NETWORKS.join(', ')}`);
  if (!app || typeof app.name !== 'string' || typeof app.registration !== 'string' || typeof app.owner !== 'string') {
    throw new TypeError('app is the app the instruction names: its name, registration hash and owner');
  }
  const limits = SESSION_LIMITS;
  const parsed = parseLine(instruction?.line, APP_INSTRUCTION_LINE);
  if (!parsed) return refuse('malformed', 'not an app instruction line');
  // An instruction line parses only with every instruction field in its form.
  const i = /** @type {import('./types.js').AppInstructionFields} */ (parsed.fields);
  if (i.network !== network) return refuse('network', `the instruction is for ${i.network}, this node is on ${network}`);
  if (i.app.toLowerCase() !== app.name.toLowerCase()) return refuse('instruction', 'the instruction is for another app');
  if (i.registration !== app.registration.toLowerCase()) return refuse('instruction', 'the instruction is for another registration of this app');
  if (i.date > now + limits.window) return refuse('clock', `the instruction is dated ${i.date - now} ms ahead of this node's clock`);
  if (typeof instruction.sig !== 'string' || !(await verifySignature(instruction.line, i.fluxid, instruction.sig, { curve }))) {
    return refuse('instruction-signature', 'the instruction is not signed by its Flux ID');
  }
  /** @type {Omit<import('./types.js').InstructionAcceptance, 'role'|'delegation'>} */
  const out = {
    ok: true,
    signer: i.fluxid,
    app: i.app,
    registration: i.registration,
    component: i.component ?? null,
    change: i.change,
    force: i.force === true,
    date: i.date,
  };
  if (sameIdentity(i.fluxid, app.owner)) return { ...out, role: 'owner' };
  if (teamIds.some((id) => sameIdentity(id, i.fluxid))) return { ...out, role: 'team' };
  if (instruction.delegation === undefined) return refuse('instruction-signer', 'the signer is not the app\'s owner, the flux team or a delegate');
  // consensus: instruction-delegation-issued-from
  const d = await checkDelegation(instruction, {
    now, network, limits, curve, isDelegationRevoked, issuedFrom,
    delegable: { app: app.name, scope: INSTRUCTION_SCOPE, owner: app.owner },
  }, { fluxid: i.fluxid });
  if (!d.ok) return d;
  return { ...out, role: 'delegate', delegation: d.delegation };
}
