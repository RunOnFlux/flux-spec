import {
  GRANT_LINE, GRANT_REVOKE_LINE, TEAM_APPROVAL_LINE, DELEGATION_LINE, DELEGATION_REVOKE_LINE, APP_INSTRUCTION_LINE,
  DELEGATION_SCOPES, SESSION_LIMITS, NONCE_BYTES, EMPTY_CONTENT_DIGEST, buildLine, approvalRequest,
  contentDigest, encodeBase64url, targetsRoot, targetsProofs, encodeTargetProof,
} from '@runonflux/flux-spec';
import { privateKeyFromWif, p2pkhAddressOf } from './messageSigning.js';

/**
 * The lines a wallet signs for session grants, built with their times and ids
 * filled in and within the limits a node applies.
 *
 * Each builder answers the line; the wallet signs it (`signLine` for a key held
 * here, the user's wallet in a browser).
 */

/** @typedef {import('./types.js').Network} Network */
/** @typedef {import('./types.js').DelegationScope} DelegationScope */
/** @typedef {import('./types.js').AppChange} AppChange */
/** @typedef {import('./types.js').GrantLine} GrantLine */
/** @typedef {import('./types.js').DelegationLine} DelegationLine */
/** @typedef {import('./types.js').ApprovalLine} ApprovalLine */
/** @typedef {import('./types.js').ApprovalCredential} ApprovalCredential */
/** @typedef {import('./types.js').WifWallet} WifWallet */

const hex = (/** @type {Uint8Array} */ bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/**
 * A nonce or line id: 16 random bytes as unpadded base64url.
 *
 * @returns {string}
 */
export function newNonce() {
  return encodeBase64url(globalThis.crypto.getRandomValues(new Uint8Array(NONCE_BYTES)));
}

/**
 * @param {number} lifetimeMs
 * @param {number} cap
 * @param {string} what
 */
function assertLifetime(lifetimeMs, cap, what) {
  if (!Number.isSafeInteger(lifetimeMs) || lifetimeMs <= 0 || lifetimeMs > cap) {
    throw new RangeError(`${what} lasts more than 0 and at most ${cap} ms`);
  }
}

/**
 * A grant: key K is this Flux ID until `now + lifetimeMs`.
 *
 * @param {{network: Network, fluxid: string, keyid: string, lifetimeMs: number, now?: number}} options -
 *   `keyid` is K's thumbprint (a signer's `keyid`)
 * @returns {GrantLine}
 */
export function buildGrant({ network, fluxid, keyid, lifetimeMs, now = Date.now() }) {
  assertLifetime(lifetimeMs, SESSION_LIMITS.grantLifetime, 'a grant');
  const expires = now + lifetimeMs;
  return { line: buildLine(GRANT_LINE, { network, fluxid, key: keyid, issued: now, expires }), issued: now, expires };
}

/**
 * "Log out everywhere": every grant this Flux ID issued before now is refused.
 *
 * @param {{network: Network, fluxid: string, now?: number}} options
 * @returns {string}
 */
export function buildGrantRevocation({ network, fluxid, now = Date.now() }) {
  return buildLine(GRANT_REVOKE_LINE, { network, fluxid, before: now });
}

/**
 * A delegation: `to` may act on `app` within `scopes` until `now + lifetimeMs`.
 *
 * @param {{network: Network, fluxid: string, to: string, app: string, scopes: DelegationScope[],
 *   lifetimeMs: number, now?: number, id?: string}} options - `fluxid` is the app's owner
 * @returns {DelegationLine}
 */
export function buildDelegation({ network, fluxid, to, app, scopes, lifetimeMs, now = Date.now(), id = newNonce() }) {
  assertLifetime(lifetimeMs, SESSION_LIMITS.delegationLifetime, 'a delegation');
  if (!Array.isArray(scopes) || scopes.length === 0 || scopes.some((s) => !DELEGATION_SCOPES.includes(s))) {
    throw new TypeError(`scopes are one or more of ${DELEGATION_SCOPES.join(', ')}`);
  }
  const scope = DELEGATION_SCOPES.filter((s) => /** @type {readonly string[]} */ (scopes).includes(s)).join(',');
  const expires = now + lifetimeMs;
  return { line: buildLine(DELEGATION_LINE, { network, fluxid, to, app, scope, id, issued: now, expires }), id, expires };
}

/**
 * The revocation of one delegation, held by nodes until it would have expired.
 *
 * @param {{network: Network, fluxid: string, id: string, expires: number}} options - the
 *   delegation's owner, id and expiry
 * @returns {string}
 */
export function buildDelegationRevocation({ network, fluxid, id, expires }) {
  return buildLine(DELEGATION_REVOKE_LINE, { network, fluxid, id, expires });
}

/**
 * The date an app instruction carries: the node's time, or one millisecond past
 * the latest instruction the node has applied to the app when that is later.
 * The node's clock, never the browser's, so a wrong browser clock cannot order
 * an owner's latest change behind an earlier one.
 *
 * @param {number} nodeTime - the node's clock, ms
 * @param {number|null} latestDate - the date of the latest instruction the node
 *   has applied to the app, or null when it has none
 * @returns {number}
 */
export function instructionDate(nodeTime, latestDate) {
  if (!Number.isSafeInteger(nodeTime)) throw new TypeError('nodeTime is the node\'s clock in milliseconds');
  if (latestDate !== null && !Number.isSafeInteger(latestDate)) throw new TypeError('latestDate is a date in milliseconds, or null');
  return latestDate === null ? nodeTime : Math.max(nodeTime, latestDate + 1);
}

/**
 * An app instruction: a change to an app on every node holding it, signed by a
 * wallet - the app's owner, a flux team Flux ID, or a delegate with `control`,
 * who sends the owner's delegation beside it.
 *
 * @param {{network: Network, fluxid: string, app: string, registration: string,
 *   component?: string, change: AppChange, force?: boolean,
 *   date: number}} options - `fluxid` is the signer; `registration` the hash of
 *   the app's registration message; no `component` addresses the whole app;
 *   `date` from instructionDate
 * @returns {string}
 */
export function buildAppInstruction({
  network, fluxid, app, registration, component, change, force = false, date,
}) {
  return buildLine(APP_INSTRUCTION_LINE, {
    network, fluxid, app, registration, component, change, force, date,
  });
}

/**
 * A team approval: one request, sent by K, on each of a set of nodes, once each.
 *
 * @param {{network: Network, fluxid: string, keyid: string, method: string, target: string,
 *   body?: Uint8Array, contentDigest?: string, targets: string[], lifetimeMs?: number,
 *   now?: number, id?: string}} options - `target` is the request's path and query;
 *   `targets` the canonical addresses of the nodes it is sent to
 * @returns {ApprovalLine} the line to sign, and each node's encoded inclusion proof
 */
export function buildApproval({
  network, fluxid, keyid, method, target, body, contentDigest: digest, targets,
  lifetimeMs = 10 * 60 * 1000, now = Date.now(), id = newNonce(),
}) {
  assertLifetime(lifetimeMs, SESSION_LIMITS.approvalLifetime, 'an approval');
  const signedDigest = digest ?? (body ? contentDigest(body) : EMPTY_CONTENT_DIGEST);
  const expires = now + lifetimeMs;
  const line = buildLine(TEAM_APPROVAL_LINE, {
    network, fluxid, key: keyid, id, request: approvalRequest(method, target),
    digest: signedDigest === EMPTY_CONTENT_DIGEST ? undefined : signedDigest,
    targets: targets.length, root: hex(targetsRoot(targets)), issued: now, expires,
  });
  const proofs = new Map([...targetsProofs(targets)].map(([address, proof]) => [address, encodeTargetProof(proof)]));
  return { line, id, expires, proofs };
}

/**
 * The `Authorization` parameters an approval adds to the request sent to one node.
 *
 * @param {Pick<ApprovalLine, 'line' | 'proofs'>} approval - from `buildApproval`
 * @param {string} signature - the wallet's signature over the line
 * @param {string} node - the node's canonical address
 * @returns {ApprovalCredential}
 */
export function approvalFor(approval, signature, node) {
  const proof = approval.proofs.get(node);
  if (proof === undefined) throw new RangeError(`the approval does not name ${node}`);
  return { approval: approval.line, 'approval-sig': signature, proof };
}

/**
 * A wallet for `signLine` from a WIF private key.
 *
 * @param {string} wif
 * @returns {WifWallet}
 */
export function walletFromWif(wif) {
  const { privateKey, compressed } = privateKeyFromWif(wif);
  return { kind: 'btc', privateKey, compressed, address: p2pkhAddressOf(privateKey, { compressed }) };
}
