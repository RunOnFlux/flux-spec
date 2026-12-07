/**
 * Structured Field Values for HTTP (RFC 8941): the subset HTTP message
 * signatures and digest fields use — Dictionaries, Inner Lists, Items and
 * Parameters, with Integer, String, Token, Byte Sequence and Boolean values.
 *
 * Decimals are not supported: parsing one fails, and serializing a non-integer
 * number throws.
 *
 * Values:
 *   - Integer: a JS number (integer, |n| <= 999,999,999,999,999)
 *   - String: a JS string
 *   - Token: a `Token`
 *   - Byte Sequence: a Uint8Array
 *   - Boolean: a JS boolean
 *
 * An Item is `{ value, params }`; an Inner List is `{ value: Item[], params }`;
 * `params` is a Map from key to value. A Dictionary is a Map from key to Item
 * or Inner List.
 *
 * The parsers follow RFC 8941 §4.2 and return null where it says parsing fails.
 */

import { encodeBase64 } from './base64.js';
import { base64ToBytes } from './bytes.js';

/** @import { BareItem } from './types.js' */

/** @import { Params } from './types.js' */

/** @import { Item } from './types.js' */

/** @import { InnerList } from './types.js' */

/** @import { ParsedItem } from './types.js' */

/** @import { ParsedInnerList } from './types.js' */

/** @import { ParsedDictionary } from './types.js' */

/** An RFC 8941 Token: an unquoted identifier, distinct from a String. */
export class Token {
  /** @param {string} name */
  constructor(name) {
    if (typeof name !== 'string' || !TOKEN.test(name)) throw new TypeError(`not an sf-token: ${JSON.stringify(name)}`);
    this.name = name;
    Object.freeze(this);
  }
}

const TOKEN = /^[A-Za-z*][!#$%&'*+\-.^_`|~0-9A-Za-z:/]*$/;
const KEY = /^[a-z*][a-z0-9_\-.*]*$/;
const MAX_INTEGER = 999_999_999_999_999;

class ParseFailure extends Error {}

/**
 * @param {string} why
 * @returns {never}
 */
function fail(why) {
  throw new ParseFailure(why);
}

// ── Serializing (RFC 8941 §4.1) ──────────────────────────────────────

/**
 * @param {string} key
 * @returns {string}
 */
export function serializeKey(key) {
  if (typeof key !== 'string' || !KEY.test(key)) throw new TypeError(`not an sf-key: ${JSON.stringify(key)}`);
  return key;
}

/**
 * @param {number|string|Token|Uint8Array|boolean} value
 * @returns {string}
 */
export function serializeBareItem(value) {
  if (typeof value === 'number') {
    if (!Number.isInteger(value) || Math.abs(value) > MAX_INTEGER) {
      throw new TypeError(`not an sf-integer: ${value}`);
    }
    return String(value);
  }
  if (typeof value === 'string') {
    for (let i = 0; i < value.length; i += 1) {
      const code = value.charCodeAt(i);
      if (code < 0x20 || code > 0x7e) throw new TypeError(`not an sf-string: character ${code} at index ${i}`);
    }
    return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  }
  if (value instanceof Token) return value.name;
  if (value instanceof Uint8Array) return `:${encodeBase64(value)}:`;
  if (typeof value === 'boolean') return value ? '?1' : '?0';
  throw new TypeError(`not a structured field value: ${typeof value}`);
}

/**
 * @param {?Params} [params]
 * @returns {string}
 */
export function serializeParams(params) {
  let out = '';
  for (const [key, value] of params ?? []) {
    out += `;${serializeKey(key)}`;
    if (value !== true) out += `=${serializeBareItem(value)}`;
  }
  return out;
}

/**
 * @param {Item} item
 * @returns {string}
 */
export function serializeItem(item) {
  return serializeBareItem(item.value) + serializeParams(item.params);
}

/**
 * @param {InnerList} innerList
 * @returns {string}
 */
export function serializeInnerList(innerList) {
  return `(${innerList.value.map(serializeItem).join(' ')})${serializeParams(innerList.params)}`;
}

/**
 * @param {Item | InnerList} member
 * @returns {member is InnerList}
 */
function isInnerList(member) {
  return Array.isArray(member.value);
}

/**
 * @param {Map<string, Item | InnerList>} dictionary - a member whose value is `true` is written
 *   as its key and parameters alone
 * @returns {string}
 */
export function serializeDictionary(dictionary) {
  const members = [];
  for (const [key, member] of dictionary) {
    if (isInnerList(member)) {
      members.push(`${serializeKey(key)}=${serializeInnerList(member)}`);
    } else if (member.value === true) {
      members.push(`${serializeKey(key)}${serializeParams(member.params)}`);
    } else {
      members.push(`${serializeKey(key)}=${serializeItem(member)}`);
    }
  }
  return members.join(', ');
}

// ── Parsing (RFC 8941 §4.2) ──────────────────────────────────────────

class Input {
  /** @param {string} text */
  constructor(text) {
    this.text = text;
    this.pos = 0;
  }

  /** @returns {boolean} */
  get empty() { return this.pos >= this.text.length; }

  /** @returns {string|undefined} the next character, undefined at the end */
  get next() { return this.text[this.pos]; }

  /** @returns {string|undefined} the next character, consumed; undefined at the end */
  take() { return this.text[this.pos++]; }

  /** @returns {string|undefined} the next character, read afresh after `take()` */
  peek() { return this.text[this.pos]; }

  skipSP() { while (this.next === ' ') this.pos += 1; }

  skipOWS() { while (this.next === ' ' || this.next === '\t') this.pos += 1; }
}

/** @param {string} c */
function isDigit(c) { return c >= '0' && c <= '9'; }

/** @param {string} c */
function isAlpha(c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z'); }

/**
 * @param {Input} input
 * @returns {string}
 */
function parseKey(input) {
  const c = input.next;
  if (c === undefined || !((c >= 'a' && c <= 'z') || c === '*')) fail('key');
  let out = '';
  while (input.next !== undefined && /[a-z0-9_\-.*]/.test(input.next)) out += input.take();
  return out;
}

/**
 * @param {Input} input
 * @returns {number}
 */
function parseInteger(input) {
  let sign = 1;
  if (input.next === '-') { input.take(); sign = -1; }
  if (input.next === undefined || !isDigit(input.next)) fail('integer');
  let digits = '';
  while (input.next !== undefined && isDigit(input.next)) {
    digits += input.take();
    if (digits.length > 15) fail('integer too long');
  }
  if (input.next === '.') fail('decimals are not supported');
  return sign * Number(digits);
}

/**
 * @param {Input} input
 * @returns {string}
 */
function parseString(input) {
  if (input.take() !== '"') fail('string');
  let out = '';
  for (let c = input.take(); c !== undefined; c = input.take()) {
    if (c === '\\') {
      if (input.empty) fail('string escape');
      const n = input.take();
      if (n !== '"' && n !== '\\') fail('string escape');
      out += n;
    } else if (c === '"') {
      return out;
    } else {
      const code = c.charCodeAt(0);
      if (code < 0x20 || code > 0x7e) fail('string character');
      out += c;
    }
  }
  return fail('unterminated string');
}

/**
 * @param {Input} input
 * @returns {Token}
 */
function parseToken(input) {
  const c = input.next;
  if (c === undefined || !(isAlpha(c) || c === '*')) fail('token');
  let out = '';
  while (input.next !== undefined && /[!#$%&'*+\-.^_`|~0-9A-Za-z:/]/.test(input.next)) out += input.take();
  return new Token(out);
}

/**
 * @param {Input} input
 * @returns {Uint8Array}
 */
function parseByteSequence(input) {
  if (input.take() !== ':') fail('byte sequence');
  const end = input.text.indexOf(':', input.pos);
  if (end < 0) fail('unterminated byte sequence');
  const content = input.text.slice(input.pos, end);
  input.pos = end + 1;
  if (!/^[A-Za-z0-9+/=]*$/.test(content)) fail('byte sequence character');
  try {
    const unpadded = content.replace(/=+$/, '');
    if (unpadded.includes('=') || unpadded.length % 4 === 1) fail('byte sequence padding');
    return base64ToBytes(unpadded + '='.repeat((4 - (unpadded.length % 4)) % 4));
  } catch (e) {
    if (e instanceof ParseFailure) throw e;
    return fail('byte sequence base64');
  }
}

/**
 * @param {Input} input
 * @returns {boolean}
 */
function parseBoolean(input) {
  if (input.take() !== '?') fail('boolean');
  const c = input.take();
  if (c === '1') return true;
  if (c === '0') return false;
  return fail('boolean');
}

/**
 * @param {Input} input
 * @returns {BareItem}
 */
function parseBareItem(input) {
  const c = input.next;
  if (c === undefined) return fail('item');
  if (c === '-' || isDigit(c)) return parseInteger(input);
  if (c === '"') return parseString(input);
  if (isAlpha(c) || c === '*') return parseToken(input);
  if (c === ':') return parseByteSequence(input);
  if (c === '?') return parseBoolean(input);
  return fail('item');
}

/**
 * @param {Input} input
 * @returns {Params}
 */
function parseParams(input) {
  /** @type {Params} */
  const params = new Map();
  while (!input.empty && input.next === ';') {
    input.take();
    input.skipSP();
    const key = parseKey(input);
    /** @type {BareItem} */
    let value = true;
    if (input.peek() === '=') {
      input.take();
      value = parseBareItem(input);
    }
    params.set(key, value);
  }
  return params;
}

/**
 * @param {Input} input
 * @returns {ParsedItem}
 */
function parseItemFrom(input) {
  const value = parseBareItem(input);
  return { value, params: parseParams(input) };
}

/**
 * @param {Input} input
 * @returns {ParsedInnerList}
 */
function parseInnerList(input) {
  if (input.take() !== '(') fail('inner list');
  /** @type {ParsedItem[]} */
  const items = [];
  while (!input.empty) {
    input.skipSP();
    if (input.next === ')') {
      input.take();
      return { value: items, params: parseParams(input) };
    }
    items.push(parseItemFrom(input));
    if (input.next !== ' ' && input.next !== ')') fail('inner list separator');
  }
  return fail('unterminated inner list');
}

/**
 * @param {Input} input
 * @returns {ParsedItem | ParsedInnerList}
 */
function parseItemOrInnerList(input) {
  return input.next === '(' ? parseInnerList(input) : parseItemFrom(input);
}

/**
 * @template T
 * @param {unknown} text
 * @param {(input: Input) => T} parse
 * @returns {T | null} null for a value that is not ASCII text, does not parse, or has text left over
 */
function parseTop(text, parse) {
  if (typeof text !== 'string') return null;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) > 0x7f) return null;
  }
  const input = new Input(text);
  try {
    input.skipSP();
    const out = parse(input);
    input.skipSP();
    return input.empty ? out : null;
  } catch (e) {
    if (e instanceof ParseFailure) return null;
    throw e;
  }
}

/**
 * @param {unknown} text - a field value; anything else answers null
 * @returns {ParsedDictionary|null} the Dictionary, or null when parsing fails
 */
export function parseDictionary(text) {
  return parseTop(text, (input) => {
    /** @type {ParsedDictionary} */
    const dictionary = new Map();
    while (!input.empty) {
      const key = parseKey(input);
      /** @type {ParsedItem | ParsedInnerList} */
      let member;
      if (input.next === '=') {
        input.take();
        member = parseItemOrInnerList(input);
      } else {
        member = { value: true, params: parseParams(input) };
      }
      dictionary.set(key, member);
      input.skipOWS();
      if (input.empty) return dictionary;
      if (input.take() !== ',') fail('dictionary separator');
      input.skipOWS();
      if (input.empty) fail('trailing comma');
    }
    return dictionary;
  });
}

/**
 * @param {unknown} text - a field value; anything else answers null
 * @returns {ParsedItem|null} the Item, or null when parsing fails
 */
export function parseItem(text) {
  return parseTop(text, parseItemFrom);
}
