/**
 * HTTP Message Signatures (RFC 9421): the signature base, and the
 * `Signature-Input` and `Signature` fields that carry a signature.
 *
 * Signing and verifying are the caller's: this module builds the exact bytes
 * a signature covers, from a message and a list of covered components, so the
 * signer and the verifier build them from one source.
 *
 * Supported components: HTTP fields (no field parameters), and the derived
 * components `@method`, `@target-uri`, `@authority`, `@scheme`,
 * `@request-target`, `@path`, `@query`, `@query-param` (with `name`) and
 * `@status`. Any other component, or any other parameter on one, is an error,
 * as RFC 9421 §2.5 requires of a component an implementation does not
 * understand.
 *
 * A message is:
 *   {
 *     method?: string,          // a request's method, as sent
 *     scheme?: string,          // 'http' or 'https'
 *     authority?: string,       // host[:port] the request was addressed to
 *     target?: string,          // the origin-form request target: path and query, undecoded
 *     status?: number,          // a response's status code
 *     headers?: {[name: string]: string|string[]}  // field values, by field name
 *   }
 */

import { parseDictionary, serializeDictionary, serializeInnerList, serializeItem } from './structuredFields.js';
import { formDecode, formEncode } from './formUrlencoded.js';

/** @typedef {import('./structuredFields.js').BareItem} BareItem */
/** @typedef {import('./structuredFields.js').Params} Params */

/**
 * A message a signature base is built from (see the module comment).
 * @typedef {object} HttpMessage
 * @property {string} [method] - a request's method, as sent
 * @property {string} [scheme] - 'http' or 'https'
 * @property {string} [authority] - host[:port] the request was addressed to
 * @property {string} [target] - the origin-form request target: path and query, undecoded
 * @property {number} [status] - a response's status code
 * @property {Record<string, string | string[]>} [headers] - field values, by field name
 */

/**
 * A component identifier: a component name and its parameters.
 * @typedef {{value: string, params: Params}} ComponentIdentifier
 */

/** Thrown when a signature base cannot be built for a message. */
export class SignatureBaseError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'SignatureBaseError';
  }
}

/**
 * @param {string} why
 * @returns {never}
 */
function refuse(why) {
  throw new SignatureBaseError(why);
}

/**
 * A component identifier: a component name and its parameters.
 *
 * @param {string} name - a lowercase field name, or a derived component name starting with "@"
 * @param {Params|Record<string, BareItem>} [params]
 * @returns {ComponentIdentifier}
 */
export function component(name, params = new Map()) {
  return { value: name, params: params instanceof Map ? params : new Map(Object.entries(params)) };
}

/**
 * @param {HttpMessage} message
 * @param {string} name - a lowercase field name
 * @returns {string}
 */
function headerValue(message, name) {
  const headers = message.headers ?? {};
  let raw;
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === name) {
      if (raw !== undefined) refuse(`field ${name} is given under two names`);
      raw = headers[key];
    }
  }
  if (raw === undefined) refuse(`the message has no ${name} field`);
  const values = Array.isArray(raw) ? raw : [raw];
  if (values.length === 0) refuse(`the message has no ${name} field`);
  // RFC 9421 §2.1: each value trimmed, obsolete line folding replaced by one
  // space, and the values joined with ", ".
  return values.map((v) => {
    if (typeof v !== 'string') refuse(`field ${name} has a non-string value`);
    return v.trim().replace(/\r?\n[ \t]+/g, ' ');
  }).join(', ');
}

/**
 * @param {HttpMessage} message
 * @returns {{path: string, query: string}}
 */
function splitTarget(message) {
  const { target } = message;
  if (typeof target !== 'string' || !target.startsWith('/')) refuse('the message has no origin-form request target');
  const q = target.indexOf('?');
  return q < 0 ? { path: target, query: '' } : { path: target.slice(0, q), query: target.slice(q + 1) };
}

/**
 * @param {HttpMessage} message
 * @returns {string}
 */
function authorityOf(message) {
  const { authority, scheme } = message;
  if (typeof authority !== 'string' || authority === '') refuse('the message has no authority');
  // RFC 9110 §4.2.3: the host lowercase and the scheme's default port omitted.
  const lower = authority.toLowerCase();
  const defaultPort = /** @type {Record<string, string | undefined>} */ ({ http: ':80', https: ':443' })[String(scheme).toLowerCase()];
  return defaultPort && lower.endsWith(defaultPort) ? lower.slice(0, -defaultPort.length) : lower;
}

/**
 * @param {HttpMessage} message
 * @returns {string}
 */
function schemeOf(message) {
  if (typeof message.scheme !== 'string' || message.scheme === '') refuse('the message has no scheme');
  return message.scheme.toLowerCase();
}

/**
 * @param {string} query
 * @returns {Array<[string, string]>} each name and value, decoded and re-encoded
 */
function queryParams(query) {
  /** @type {Array<[string, string]>} */
  const out = [];
  for (const part of query.split('&')) {
    if (part === '') continue;
    const eq = part.indexOf('=');
    const name = eq < 0 ? part : part.slice(0, eq);
    const value = eq < 0 ? '' : part.slice(eq + 1);
    out.push([formEncode(formDecode(name)), formEncode(formDecode(value))]);
  }
  return out;
}

// ── Component values (RFC 9421 §2.1, §2.2) ───────────────────────────

/**
 * @param {ComponentIdentifier} id
 * @param {string[]} allowed - the parameter names the component takes
 */
function assertOnlyParams(id, allowed) {
  for (const key of id.params.keys()) {
    if (!allowed.includes(key)) refuse(`component ${id.value} has parameter ${key}, which is not supported`);
  }
}

/**
 * @param {HttpMessage} message
 * @param {ComponentIdentifier} id
 * @returns {string}
 */
function derivedValue(message, id) {
  const name = id.value;
  assertOnlyParams(id, name === '@query-param' ? ['name'] : []);
  switch (name) {
    case '@method':
      if (typeof message.method !== 'string' || message.method === '') refuse('the message has no method');
      return message.method;
    case '@target-uri':
      return `${schemeOf(message)}://${authorityOf(message)}${message.target ?? refuse('the message has no target')}`;
    case '@authority':
      return authorityOf(message);
    case '@scheme':
      return schemeOf(message);
    case '@request-target':
      splitTarget(message);
      return /** @type {string} */ (message.target);
    case '@path': {
      const { path } = splitTarget(message);
      return path === '' ? '/' : path;
    }
    case '@query':
      return `?${splitTarget(message).query}`;
    case '@query-param': {
      const wanted = id.params.get('name');
      if (typeof wanted !== 'string') refuse('@query-param needs a String name parameter');
      const matches = queryParams(splitTarget(message).query).filter(([n]) => n === wanted);
      if (matches.length === 0) refuse(`the query has no parameter ${wanted}`);
      if (matches.length > 1) refuse(`the query has parameter ${wanted} more than once`);
      return matches[0][1];
    }
    case '@status':
      if (!Number.isInteger(message.status) || /** @type {number} */ (message.status) < 100 || /** @type {number} */ (message.status) > 999) {
        refuse('the message has no status code');
      }
      return String(message.status);
    default:
      return refuse(`derived component ${name} is not supported`);
  }
}

/**
 * @param {HttpMessage} message
 * @param {ComponentIdentifier} id
 * @returns {string}
 */
function componentValue(message, id) {
  if (typeof id.value !== 'string') refuse('a component name must be a String');
  if (id.value.startsWith('@')) {
    const value = derivedValue(message, id);
    // RFC 9421 §2.2: printable characters and spaces, no surrounding whitespace.
    if (!/^[\x20-\x7e]*$/.test(value) || value !== value.trim()) refuse(`${id.value} has a value that cannot be signed`);
    return value;
  }
  if (id.value !== id.value.toLowerCase()) refuse(`field name ${id.value} must be lowercase`);
  assertOnlyParams(id, []);
  const value = headerValue(message, id.value);
  if (/[\r\n]/.test(value)) refuse(`field ${id.value} has a newline`);
  return value;
}

/**
 * @param {ComponentIdentifier} a
 * @param {ComponentIdentifier} b
 * @returns {boolean}
 */
function sameIdentifier(a, b) {
  if (a.value !== b.value || a.params.size !== b.params.size) return false;
  for (const [key, value] of a.params) {
    if (!b.params.has(key) || serializeItem({ value: /** @type {BareItem} */ (b.params.get(key)) }) !== serializeItem({ value })) return false;
  }
  return true;
}

/**
 * The `@signature-params` value: the covered components as an Inner List of
 * Strings, with the signature parameters (RFC 9421 §2.3).
 *
 * @param {ComponentIdentifier[]} components
 * @param {Params} params - signature parameters, in order
 * @returns {string}
 */
export function signatureParamsValue(components, params) {
  return serializeInnerList({ value: components, params });
}

/**
 * The signature base (RFC 9421 §2.5).
 *
 * @param {HttpMessage} message - see the module comment
 * @param {ComponentIdentifier[]} components - covered, in order
 * @param {Params} params - signature parameters, in order
 * @returns {string}
 * @throws {SignatureBaseError} when a component cannot be resolved in the message
 */
export function signatureBase(message, components, params) {
  /** @type {string[]} */
  const lines = [];
  components.forEach((id, i) => {
    if (id.value === '@signature-params') refuse('@signature-params cannot be a covered component');
    if (components.slice(0, i).some((earlier) => sameIdentifier(earlier, id))) {
      refuse(`component ${serializeItem(id)} is covered twice`);
    }
    lines.push(`${serializeItem(id)}: ${componentValue(message, id)}`);
  });
  lines.push(`"@signature-params": ${signatureParamsValue(components, params)}`);
  const base = lines.join('\n');
  if (!/^[\x00-\x7f]*$/.test(base)) refuse('the signature base is not ASCII');
  return base;
}

/**
 * One member of a `Signature-Input` field (RFC 9421 §4.1).
 *
 * @param {string} label
 * @param {ComponentIdentifier[]} components
 * @param {Params} params
 * @returns {string}
 */
export function serializeSignatureInput(label, components, params) {
  return serializeDictionary(new Map([[label, { value: components, params }]]));
}

/**
 * One member of a `Signature` field (RFC 9421 §4.2).
 *
 * @param {string} label
 * @param {Uint8Array} signature
 * @returns {string}
 */
export function serializeSignature(label, signature) {
  return serializeDictionary(new Map([[label, { value: signature, params: new Map() }]]));
}

/**
 * The members of a `Signature-Input` field, by label.
 *
 * @param {string} fieldValue
 * @returns {Map<string, {components: ComponentIdentifier[], params: Params}>|null}
 *   null when the field is not a Dictionary of Inner Lists of Strings
 */
export function parseSignatureInput(fieldValue) {
  const dictionary = parseDictionary(fieldValue);
  if (dictionary === null) return null;
  /** @type {Map<string, {components: ComponentIdentifier[], params: Params}>} */
  const out = new Map();
  for (const [label, member] of dictionary) {
    if (!Array.isArray(member.value) || member.value.some((item) => typeof item.value !== 'string')) return null;
    out.set(label, { components: /** @type {ComponentIdentifier[]} */ (member.value), params: member.params });
  }
  return out;
}

/**
 * The members of a `Signature` field, by label.
 *
 * @param {string} fieldValue
 * @returns {Map<string, Uint8Array>|null} null when the field is not a Dictionary of Byte Sequences
 */
export function parseSignature(fieldValue) {
  const dictionary = parseDictionary(fieldValue);
  if (dictionary === null) return null;
  /** @type {Map<string, Uint8Array>} */
  const out = new Map();
  for (const [label, member] of dictionary) {
    if (!(member.value instanceof Uint8Array) || member.params.size !== 0) return null;
    out.set(label, member.value);
  }
  return out;
}

