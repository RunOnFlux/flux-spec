/**
 * Session grants: the texts a browser signs and a node verifies, built from
 * one source.
 *
 * A wallet signs a grant line naming a session key K; K signs each request as
 * an RFC 9421 HTTP message signature. A team change adds a wallet-signed
 * approval, a delegate adds the owner's delegation, and the wallet revokes
 * grants and delegations with lines of their own. A change to an app on every
 * node holding it is an app instruction, signed by a wallet and kept by each
 * node as the app's desired state. A node signs what it reports to a service
 * with a node report line, over the body it sends. This module builds and
 * parses every line, the `Authorization: FluxGrant` value that carries them,
 * and the request signature's profile. Verification is
 * `@runonflux/flux-spec-backend`'s.
 *
 * Every line is one ASCII line: `<type> v1` and then `name=value` fields in a
 * fixed order, separated by single spaces. A parser refuses any other order, an
 * unknown or repeated field, or a value outside its form, so a signed line has
 * one text.
 */

import { isValidSigningIdentity } from './signingIdentity.js';
import { decodeBase64url, encodeBase64url } from './base64.js';
import { parseContentDigest } from './contentDigest.js';
import { component, signatureBase, serializeSignatureInput, serializeSignature, parseSignatureInput, parseSignature } from './httpMessageSignature.js';
import { formDecode } from './formUrlencoded.js';
import { present } from './present.js';

/** @import { LineFields, LineFieldsByType, ParsedLine } from './types.js' */

/** @import { AuthorizationParams } from './types.js' */

/** @import { RequestSignatureParams } from './types.js' */

/** @import { UrlCredential } from './types.js' */

export const GRANT_LINE = 'flux-session-grant';
export const GRANT_REVOKE_LINE = 'flux-session-revoke';
export const TEAM_APPROVAL_LINE = 'flux-team-approval';
export const DELEGATION_LINE = 'flux-delegation';
export const DELEGATION_REVOKE_LINE = 'flux-delegation-revoke';
export const SOCKET_LINE = 'flux-socket';
export const APP_INSTRUCTION_LINE = 'flux-app-instruction';
export const NODE_REPORT_LINE = 'flux-node-report';

/** @import { SessionNetwork, DelegationScope, AppChange } from './types.js' */

/** The networks a line may name; a node accepts only its own. */
export const NETWORKS = Object.freeze(/** @type {const} */ (['mainnet', 'testnet', 'labnet']));

/** The delegation scopes, in the order a delegation lists them. */
export const DELEGATION_SCOPES = Object.freeze(/** @type {const} */ (['view', 'control', 'files', 'console']));

/**
 * What an app instruction changes: the run state (`running`, `stopped`), or a
 * one-off each node holding the app carries out once - `restart` (running, and
 * restarted), `bounce` (what runs is restarted, the run state untouched),
 * `redeploy` (new containers on the volumes it has), `reinstall` (removed with
 * its data and installed again on the same node) and `remove` (removed, to be
 * placed again wherever the network places it).
 */
export const APP_CHANGES = Object.freeze(/** @type {const} */ (['running', 'stopped', 'restart', 'bounce', 'redeploy', 'reinstall', 'remove']));

/**
 * @template {string} T
 * @param {readonly T[]} values
 * @param {unknown} value
 * @returns {value is T}
 */
function isOneOf(values, value) {
  return values.some((v) => v === value);
}

/**
 * Whether a value is a network a line may name.
 * @param {unknown} value
 * @returns {value is SessionNetwork}
 */
export function isSessionNetwork(value) {
  return isOneOf(NETWORKS, value);
}

/**
 * Whether a value is a delegation scope.
 * @param {unknown} value
 * @returns {value is DelegationScope}
 */
export function isDelegationScope(value) {
  return isOneOf(DELEGATION_SCOPES, value);
}

/**
 * Whether a value is a change an app instruction makes.
 * @param {unknown} value
 * @returns {value is AppChange}
 */
export function isAppChange(value) {
  return isOneOf(APP_CHANGES, value);
}

/** A nonce or line id: 16 random bytes. */
export const NONCE_BYTES = 16;

/** The label of the request signature in `Signature-Input` and `Signature`. */
export const SIGNATURE_LABEL = 'flux';

// consensus: session-request-components
/** The components a header-form request signature covers, in order. */
export const REQUEST_COMPONENTS = Object.freeze(['@method', '@path', '@query', 'flux-target', 'content-digest']);

/** The query parameters a signed URL carries its credential in. */
export const URL_CREDENTIAL_PARAMS = Object.freeze(['flux-grant', 'flux-grant-sig', 'flux-key', 'flux-sig-input', 'flux-sig']);

/** The query parameter a signed URL names its target in. */
export const URL_TARGET_PARAM = 'flux-target';

/** The `Authorization` scheme. */
export const AUTH_SCHEME = 'FluxGrant';

/** The `Authorization` parameters, in the order they are written. */
export const AUTH_PARAMS = Object.freeze(/** @type {const} */ (['grant', 'sig', 'key', 'delegation', 'delegation-sig', 'approval', 'approval-sig', 'proof']));

/**
 * The limits a node applies, each a FluxOS config value, in milliseconds. A
 * client builds within them, since a node refuses anything past them.
 */
export const SESSION_LIMITS = Object.freeze({
  // consensus: session-window
  /** How far a request's `created`, or a line's `issued`, may be from the node's clock. */
  window: 5 * 60 * 1000,
  // consensus: session-grant-lifetime
  /** A grant's longest lifetime: NIST SP 800-63B-4's AAL2 reauthentication ceiling. */
  grantLifetime: 24 * 60 * 60 * 1000,
  // consensus: session-team-grant-lifetime
  /** A team Flux ID's grant's longest lifetime. */
  teamGrantLifetime: 60 * 60 * 1000,
  // consensus: session-approval-lifetime
  /** A team approval's longest lifetime. */
  approvalLifetime: 15 * 60 * 1000,
  // consensus: session-delegation-lifetime
  /** A delegation's longest lifetime. */
  delegationLifetime: 30 * 24 * 60 * 60 * 1000,
  // consensus: session-revocation-grace
  /**
   * How long after a delegation's revocation a delegate's instruction still counts.
   * More than twice the window, for a revocation posted at the end of its window and
   * an instruction at the start of its own, and the time gossip takes to reach every
   * node: each node then holds the revocation before an instruction it cancels can
   * reach it.
   */
  revocationGrace: 11 * 60 * 1000,
});

// ── Field forms ──────────────────────────────────────────────────────

const MS = /^(?:0|[1-9][0-9]{0,15})$/;
const APP_NAME = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?$/;
const isAppName = (/** @type {string} */ v) => APP_NAME.test(v) && v.length <= 63;
const THUMBPRINT = /^[A-Za-z0-9_-]{43}$/;
const HEX_DIGEST = /^[0-9a-f]{64}$/;
const TARGET = /^[A-Za-z0-9.:[\]-]{1,255}$/;
const NAMESPACE = /^\/[a-z0-9-]{0,63}$/;
const REQUEST = /^"([A-Z]{1,16}) (\/[\x21\x23-\x5b\x5d-\x7e]*)"$/;
// A collateral outpoint, the node it names: one spelling per node.
// consensus: node-report-outpoint-spelling
const OUTPOINT = /^[0-9a-f]{64}:(?:0|[1-9][0-9]{0,4})$/;

/**
 * @param {string} value
 * @returns {boolean}
 */
function isTimestamp(value) {
  return MS.test(value) && Number(value) <= Number.MAX_SAFE_INTEGER;
}

/**
 * Whether a text is a nonce or line id: 16 bytes as unpadded base64url.
 *
 * @param {string} value
 * @returns {boolean}
 */
export function isNonce(value) {
  const bytes = decodeBase64url(value);
  return bytes !== null && bytes.length === NONCE_BYTES;
}

/**
 * A Flux ID as a line names it: a P2PKH address, or an Ethereum address in lowercase.
 *
 * @param {string} value
 * @returns {boolean}
 */
function isLineIdentity(value) {
  return isValidSigningIdentity(value) && (!value.startsWith('0x') || value === value.toLowerCase());
}

/**
 * @param {string} value
 * @returns {boolean}
 */
function isScope(value) {
  const scopes = value.split(',');
  if (!scopes.every(isDelegationScope)) return false;
  const ordered = DELEGATION_SCOPES.filter((s) => scopes.includes(s));
  return ordered.length === scopes.length && ordered.join(',') === value;
}

/** @satisfies {Record<string, (value: string) => boolean>} */
const FORMS = {
  network: isSessionNetwork,
  fluxid: isLineIdentity,
  to: isLineIdentity,
  key: (v) => THUMBPRINT.test(v),
  issued: isTimestamp,
  expires: isTimestamp,
  before: isTimestamp,
  id: isNonce,
  nonce: isNonce,
  app: isAppName,
  registration: (v) => HEX_DIGEST.test(v),
  component: isAppName,
  change: isAppChange,
  force: (v) => v === 'true',
  date: isTimestamp,
  scope: isScope,
  request: (v) => REQUEST.test(v),
  digest: (v) => parseContentDigest(v) !== null,
  targets: (v) => /^[1-9][0-9]{0,6}$/.test(v),
  root: (v) => HEX_DIGEST.test(v),
  target: (v) => TARGET.test(v),
  node: (v) => OUTPOINT.test(v),
  namespace: (v) => NAMESPACE.test(v),
};

const NUMERIC = new Set(['issued', 'expires', 'before', 'targets', 'date']);
// A flag is written only when true.
const BOOLEAN = new Set(['force']);

// `force` qualifies only a stop. A remove takes the whole app off a node, to be placed
// again elsewhere: an app's components run together, so none is removed alone.
/**
 * @param {string} type
 * @param {Record<string, unknown> & Partial<Record<'force'|'change'|'component', unknown>>} fields
 * @returns {boolean}
 */
function consistentFields(type, fields) {
  if (type !== APP_INSTRUCTION_LINE) return true;
  // consensus: instruction-remove-whole-app
  return (fields.force === undefined || fields.change === 'stopped')
    && (fields.component === undefined || fields.change !== 'remove');
}

/** @typedef {keyof typeof FORMS} FieldName */

/** @typedef {FieldName | {optional: FieldName}} LineEntry - a field every line holds, or one it may leave out */

/** @param {LineEntry} entry @returns {FieldName} */
const nameOf = (entry) => (typeof entry === 'string' ? entry : entry.optional);

// Each line's fields in order. A Map, so a line type is only one listed here: a type read
// from a line is untrusted text.
/** @type {ReadonlyMap<string, readonly LineEntry[]>} */
const LINES = new Map([
  [GRANT_LINE, ['network', 'fluxid', 'key', 'issued', 'expires']],
  [GRANT_REVOKE_LINE, ['network', 'fluxid', 'before']],
  [TEAM_APPROVAL_LINE, ['network', 'fluxid', 'key', 'id', 'request', { optional: 'digest' }, 'targets', 'root', 'issued', 'expires']],
  [DELEGATION_LINE, ['network', 'fluxid', 'to', 'app', 'scope', 'id', 'issued', 'expires']],
  [DELEGATION_REVOKE_LINE, ['network', 'fluxid', 'id', 'issued', 'expires']],
  [SOCKET_LINE, ['target', 'namespace', 'issued', 'nonce']],
  [APP_INSTRUCTION_LINE, ['network', 'fluxid', 'app', 'registration', { optional: 'component' }, 'change', { optional: 'force' }, 'date']],
  [NODE_REPORT_LINE, ['network', 'node', 'issued', 'nonce', 'digest']],
]);

// ── Lines ────────────────────────────────────────────────────────────

/**
 * Build a line.
 *
 * @param {string} type - one of the *_LINE constants
 * @param {Record<string, string | number | boolean | undefined>} fields - by name; timestamps,
 *   `targets` and `date` as numbers, `force` as a boolean (written only when true)
 * @returns {string}
 * @throws {TypeError} when a field is missing, unknown or outside its form
 */
export function buildLine(type, fields) {
  const spec = LINES.get(type);
  if (!spec) throw new TypeError(`unknown line type ${type}`);
  const names = spec.map(nameOf);
  for (const name of Object.keys(fields)) {
    if (!names.some((known) => known === name)) throw new TypeError(`${type} has no field ${name}`);
  }
  const parts = [`${type} v1`];
  for (const entry of spec) {
    const name = nameOf(entry);
    const value = BOOLEAN.has(name) && fields[name] === false ? undefined : fields[name];
    if (BOOLEAN.has(name) && value !== undefined && value !== true) throw new TypeError(`${type} ${name} is true or absent`);
    if (value === undefined) {
      if (typeof entry !== 'string') continue;
      throw new TypeError(`${type} needs ${name}`);
    }
    if (NUMERIC.has(name) && !Number.isSafeInteger(value)) throw new TypeError(`${type} ${name} must be an integer`);
    const text = name === 'request' ? `"${value}"` : String(value);
    if (!FORMS[name](text)) throw new TypeError(`${type} ${name} is not in its form: ${text}`);
    parts.push(`${name}=${text}`);
  }
  const given = Object.fromEntries(Object.entries(fields).filter(([name, value]) => !(BOOLEAN.has(name) && value === false)));
  if (!consistentFields(type, given)) throw new TypeError(`${type}: force goes only with stopped, and remove names no component`);
  return parts.join(' ');
}

/**
 * Parse a line.
 *
 * @template {keyof LineFieldsByType} [T=keyof LineFieldsByType]
 * @param {unknown} text
 * @param {T} [expectedType] - refuse any other type
 * @returns {ParsedLine<T>|null} timestamps,
 *   `targets` and `date` as numbers, `force` as true when present,
 *   `request` without its quotes; null when the text is not exactly a line
 */
export function parseLine(text, expectedType) {
  if (typeof text !== 'string' || !/^[\x20-\x7e]+$/.test(text)) return null;
  const head = /^([a-z-]+) v1(?= |$)/.exec(text);
  if (!head) return null;
  const type = present(head[1], "a line's type");
  const spec = LINES.get(type);
  if (!spec || (expectedType && type !== expectedType)) return null;
  /** @type {Array<[string, string]>} */
  const tokens = [];
  const field = / ([a-z]+)=("[^"]*"|[^ "]+)/y;
  field.lastIndex = head[0].length;
  while (field.lastIndex < text.length) {
    const m = field.exec(text);
    if (!m) return null;
    tokens.push([present(m[1], "a field's name"), present(m[2], "a field's value")]);
  }
  /** @type {LineFields} */
  const fields = {};
  let i = 0;
  for (const entry of spec) {
    const name = nameOf(entry);
    const token = tokens[i];
    if (token && token[0] === name) {
      const value = token[1];
      if (!FORMS[name](value)) return null;
      if (NUMERIC.has(name)) fields[name] = Number(value);
      else if (BOOLEAN.has(name)) fields[name] = true;
      else fields[name] = name === 'request' ? value.slice(1, -1) : value;
      i += 1;
    } else if (typeof entry === 'string') {
      return null;
    }
  }
  // Each field was checked against its form and its line's order above.
  return i === tokens.length && consistentFields(type, fields) ? /** @type {ParsedLine<T>} */ ({ type, fields }) : null;
}

/**
 * The `request` a team approval names: method and origin-form target.
 *
 * @param {string} method
 * @param {string} target - path and query, as sent
 * @returns {string}
 */
export function approvalRequest(method, target) {
  return `${method} ${target}`;
}

// ── Team approval targets ────────────────────────────────────────────

/**
 * A target inclusion proof as `Authorization`'s `proof` carries it:
 * `<leaf index>:<base64url of the path's hashes, concatenated>`.
 *
 * @param {{index: number, path: Uint8Array[]}} proof
 * @returns {string}
 */
export function encodeTargetProof({ index, path }) {
  const bytes = new Uint8Array(path.length * 32);
  path.forEach((h, i) => bytes.set(h, i * 32));
  return `${index}:${encodeBase64url(bytes)}`;
}

/**
 * @param {unknown} text
 * @returns {{index: number, path: Uint8Array[]}|null}
 */
export function parseTargetProof(text) {
  const m = /^(0|[1-9][0-9]{0,6}):([A-Za-z0-9_-]*)$/.exec(String(text));
  if (!m) return null;
  const bytes = decodeBase64url(present(m[2], "a target proof's path"));
  if (bytes === null || bytes.length % 32 !== 0 || bytes.length > 64 * 32) return null;
  /** @type {Uint8Array[]} */
  const path = [];
  for (let i = 0; i < bytes.length; i += 32) path.push(bytes.slice(i, i + 32));
  return { index: Number(m[1]), path };
}

// ── Authorization (RFC 9110 §11.6.2, auth-param syntax §11.2) ─────────

/**
 * @param {Record<string, string> & Partial<Record<'grant'|'sig'|'key', string>>} params
 * @returns {params is AuthorizationParams}
 */
function carriesCredential(params) {
  return params.grant !== undefined && params.sig !== undefined && params.key !== undefined;
}

/**
 * @param {unknown} value
 * @returns {string} the value as a quoted-string
 * @throws {TypeError} for a value that is not printable ASCII text
 */
function quote(value) {
  if (typeof value !== 'string' || !/^[\x20-\x7e]*$/.test(value)) throw new TypeError('an Authorization parameter is printable ASCII');
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/**
 * The `Authorization` field value.
 *
 * @param {AuthorizationParams} params
 * @returns {string}
 */
export function buildAuthorization(params) {
  for (const name of Object.keys(params)) {
    if (!AUTH_PARAMS.some((known) => known === name)) throw new TypeError(`Authorization has no parameter ${name}`);
  }
  for (const name of /** @type {const} */ (['grant', 'sig', 'key'])) {
    if (params[name] === undefined) throw new TypeError(`Authorization needs ${name}`);
  }
  const pairs = AUTH_PARAMS.filter((n) => params[n] !== undefined)
    .map((n) => `${n}=${quote(params[n])}`);
  return `${AUTH_SCHEME} ${pairs.join(', ')}`;
}

const TCHAR = /[!#$%&'*+\-.^_`|~0-9A-Za-z]/;

/**
 * Parse an `Authorization` field value under the FluxGrant scheme.
 *
 * Follows RFC 9110's auth-param grammar: the scheme and parameter names are
 * case-insensitive, a value is a token or a quoted-string. A repeated parameter
 * refuses the value; an unknown one is ignored (RFC 9110 §16.4.2).
 *
 * @param {unknown} fieldValue
 * @returns {AuthorizationParams|null} the parameters by lowercase name; null when the value
 *   is not a FluxGrant credential carrying grant, sig and key
 */
export function parseAuthorization(fieldValue) {
  if (typeof fieldValue !== 'string' || !/^[\x20-\x7e\t]*$/.test(fieldValue)) return null;
  const head = /^([!#$%&'*+\-.^_`|~0-9A-Za-z]+) +/.exec(fieldValue);
  if (!head || present(head[1], "a line's type").toLowerCase() !== AUTH_SCHEME.toLowerCase()) return null;
  let pos = head[0].length;
  const s = fieldValue;
  /** @type {Record<string, string>} */
  const out = {};
  const ows = () => { while (s[pos] === ' ' || s[pos] === '\t') pos += 1; };
  for (;;) {
    let name = '';
    while (pos < s.length && TCHAR.test(s.charAt(pos))) name += s[pos++];
    if (name === '') return null;
    ows();
    if (s[pos] !== '=') return null;
    pos += 1;
    ows();
    let value = '';
    if (s[pos] === '"') {
      pos += 1;
      for (;;) {
        if (pos >= s.length) return null;
        const c = s[pos++];
        if (c === '"') break;
        if (c === '\\') {
          if (pos >= s.length) return null;
          value += s[pos++];
        } else {
          value += c;
        }
      }
    } else {
      while (pos < s.length && TCHAR.test(s.charAt(pos))) value += s[pos++];
      if (value === '') return null;
    }
    const key = name.toLowerCase();
    if (Object.hasOwn(out, key)) return null;
    out[key] = value;
    ows();
    if (pos >= s.length) break;
    if (s[pos] !== ',') return null;
    pos += 1;
    ows();
  }
  for (const key of Object.keys(out)) {
    if (!AUTH_PARAMS.some((known) => known === key)) delete out[key];
  }
  return carriesCredential(out) ? out : null;
}

// ── Request signature profile (RFC 9421) ─────────────────────────────

/**
 * @param {RequestSignatureParams} params
 * @returns {import('./types.js').Params} in the profile's order
 * @throws {TypeError} for a parameter outside its form
 */
function signatureParams({ created, nonce, keyid, alg }) {
  if (!Number.isSafeInteger(created) || created < 0) throw new TypeError('created is a whole number of seconds');
  if (!isNonce(nonce)) throw new TypeError('nonce is 16 bytes as unpadded base64url');
  if (!THUMBPRINT.test(keyid)) throw new TypeError('keyid is the key\'s thumbprint');
  if (alg !== 'ed25519' && alg !== 'ecdsa-p256-sha256') throw new TypeError(`alg ${alg} is not a session key algorithm`);
  /** @type {Array<[string, string | number]>} */
  const entries = [['created', created], ['nonce', nonce], ['keyid', keyid], ['alg', alg]];
  return new Map(entries);
}

/**
 * @param {string} form - `header` or `url`
 * @returns {import('./types.js').ComponentIdentifier[]}
 * @throws {TypeError} for any other form
 */
function profileComponents(form) {
  if (form === 'header') return REQUEST_COMPONENTS.map((n) => component(n));
  if (form === 'url') return [component('@method'), component('@path'), component('@query'), component('@query-param', { name: URL_TARGET_PARAM })];
  throw new TypeError(`a request signature's form is header or url, not ${form}`);
}

/**
 * The signature base of a session request (RFC 9421 §2.5).
 *
 * @param {{method: string, target: string, headers?: Record<string, string | string[]>|undefined}} request - for the
 *   header form, `headers` holds `flux-target` and `content-digest`; for the URL
 *   form, `target` is the URL's path and query without the credential parameters
 * @param {RequestSignatureParams} params
 * @param {'header'|'url'} [form]
 * @returns {string}
 */
export function requestSignatureBase(request, params, form = 'header') {
  return signatureBase(request, profileComponents(form), signatureParams(params));
}

/**
 * The `Signature-Input` and `Signature` values for a session request.
 *
 * @param {RequestSignatureParams} params
 * @param {Uint8Array} signature - K's signature over `requestSignatureBase`
 * @param {'header'|'url'} [form]
 * @returns {{signatureInput: string, signature: string}}
 */
export function requestSignatureFields(params, signature, form = 'header') {
  return {
    signatureInput: serializeSignatureInput(SIGNATURE_LABEL, profileComponents(form), signatureParams(params)),
    signature: serializeSignature(SIGNATURE_LABEL, signature),
  };
}

/**
 * Read a session request's signature fields, refusing anything but the
 * profile: exactly the label `flux`, exactly the profile's covered components,
 * exactly `created`, `nonce`, `keyid` and `alg` in that order, a 64-byte
 * signature, each field in its one serialization.
 *
 * @param {unknown} signatureInput
 * @param {unknown} signature
 * @param {'header'|'url'} [form]
 * @returns {{params: RequestSignatureParams, signature: Uint8Array}|null}
 */
export function parseRequestSignature(signatureInput, signature, form = 'header') {
  const inputs = parseSignatureInput(signatureInput);
  const signatures = parseSignature(signature);
  if (!inputs || !signatures || inputs.size !== 1 || signatures.size !== 1) return null;
  const input = inputs.get(SIGNATURE_LABEL);
  const bytes = signatures.get(SIGNATURE_LABEL);
  if (!input || !bytes || bytes.length !== 64) return null;
  const p = input.params;
  if ([...p.keys()].join(',') !== 'created,nonce,keyid,alg') return null;
  const created = p.get('created');
  const nonce = p.get('nonce');
  const keyid = p.get('keyid');
  const alg = p.get('alg');
  if (typeof created !== 'number' || typeof nonce !== 'string' || typeof keyid !== 'string' || typeof alg !== 'string') return null;
  const params = { created, nonce, keyid, alg };
  let expected;
  try {
    // signatureParams refuses a `created` that is not a whole number.
    expected = requestSignatureFields(params, bytes, form);
  } catch {
    return null;
  }
  if (expected.signatureInput !== signatureInput || expected.signature !== signature) return null;
  return { params, signature: bytes };
}

// ── Signed URLs ──────────────────────────────────────────────────────

/**
 * Split a signed URL's request target into the target its signature covers and
 * its credential.
 *
 * Each of the five credential parameters must appear exactly once; they are
 * removed and the remaining query is kept as sent, in order.
 *
 * @param {unknown} target - the request's path and query, as sent
 * @returns {{target: string, credential: UrlCredential}|null}
 */
export function splitSignedUrl(target) {
  if (typeof target !== 'string' || !target.startsWith('/')) return null;
  const q = target.indexOf('?');
  if (q < 0) return null;
  /** @type {string[]} */
  const kept = [];
  /** @type {Record<string, string>} */
  const found = {};
  for (const part of target.slice(q + 1).split('&')) {
    const eq = part.indexOf('=');
    const name = formDecode(eq < 0 ? part : part.slice(0, eq));
    if (URL_CREDENTIAL_PARAMS.includes(name)) {
      if (Object.hasOwn(found, name)) return null;
      found[name] = formDecode(eq < 0 ? '' : part.slice(eq + 1));
    } else {
      kept.push(part);
    }
  }
  const grant = found['flux-grant'];
  const sig = found['flux-grant-sig'];
  const key = found['flux-key'];
  const signatureInput = found['flux-sig-input'];
  const signature = found['flux-sig'];
  if (grant === undefined || sig === undefined || key === undefined || signatureInput === undefined || signature === undefined) return null;
  const path = target.slice(0, q);
  return {
    target: kept.length > 0 ? `${path}?${kept.join('&')}` : path,
    credential: { grant, sig, key, signatureInput, signature },
  };
}

/**
 * Append a credential to a request target the signature already covers.
 *
 * @param {string} target - path and query, including `flux-target`
 * @param {UrlCredential} credential
 * @returns {string}
 */
export function signedUrl(target, credential) {
  const values = [credential.grant, credential.sig, credential.key, credential.signatureInput, credential.signature];
  const query = URL_CREDENTIAL_PARAMS.map((name, i) => `${name}=${encodeURIComponent(present(values[i], 'a credential value'))}`).join('&');
  return `${target}${target.includes('?') ? '&' : '?'}${query}`;
}
