import { assert, expect } from 'chai';
import {
  Token, parseDictionary, parseItem, serializeDictionary, serializeItem, serializeBareItem,
} from '../src/structuredFields.js';
import { encodeBase64, decodeBase64, encodeBase64url, decodeBase64url } from '../src/base64.js';

describe('structured field values (RFC 8941)', () => {
  it('parses a Dictionary of Items, Inner Lists and bare keys, and serializes it back', () => {
    const text = 'a=1, b="x\\"y\\\\", c=tok/en:1, d=:AQID:, e=?0, f, g=("s" 2);p;q="r"';
    const dictionary = parseDictionary(text);
    assert.exists(dictionary);
    expect([...dictionary.keys()]).to.deep.equal(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
    expect(dictionary?.get('a')?.value).to.equal(1);
    expect(dictionary?.get('b')?.value).to.equal('x"y\\');
    const token = dictionary.get('c')?.value;
    assert.instanceOf(token, Token);
    expect(token.name).to.equal('tok/en:1');
    const bytes = dictionary.get('d')?.value;
    assert.instanceOf(bytes, Uint8Array);
    expect([...bytes]).to.deep.equal([1, 2, 3]);
    expect(dictionary?.get('e')?.value).to.equal(false);
    expect(dictionary?.get('f')?.value).to.equal(true);
    const inner = dictionary.get('g')?.value;
    assert(Array.isArray(inner), 'g is an Inner List');
    expect(inner.map((i) => i.value)).to.deep.equal(['s', 2]);
    /** @type {[string, boolean | string][]} */
    const innerParamEntries = [['p', true], ['q', 'r']];
    const innerParams = new Map(innerParamEntries);
    expect(dictionary.get('g')?.params).to.deep.equal(innerParams);
    expect(serializeDictionary(dictionary)).to.equal(text);
  });

  it('accepts optional whitespace around members, as §4.2.2 does, while the serialization is the strict one', () => {
    const dictionary = parseDictionary('  a=1 ,\tb=2');
    assert.exists(dictionary);
    expect(serializeDictionary(dictionary)).to.equal('a=1, b=2');
  });

  it('keeps the last of two members or parameters with one key (§4.2.2, §4.2.3.2)', () => {
    const dictionary = parseDictionary('a=1, a=2');
    assert.exists(dictionary);
    expect(serializeDictionary(dictionary)).to.equal('a=2');
    const item = parseItem('1;p=1;p=2');
    assert.exists(item);
    expect(serializeItem(item)).to.equal('1;p=2');
  });

  it('fails where §4.2 says parsing fails', () => {
    for (const bad of [
      'A=1', 'a=1,', 'a=1;', 'a="unterminated', 'a="\\x"', 'a=1.5', 'a=1234567890123456', 'a=:AQ!D:', 'a=?2',
      'a=(1 2', 'a=(1,2)', 'a=@', 'a=1 b=2', 'a="é"', 'a=:AQID',
    ]) {
      expect(parseDictionary(bad), bad).to.equal(null);
    }
  });

  it('serializes only values the format can carry', () => {
    expect(() => serializeBareItem(1.5)).to.throw(TypeError);
    expect(() => serializeBareItem(1e15)).to.throw(TypeError);
    expect(() => serializeBareItem('tab\t')).to.throw(TypeError);
    // @ts-expect-error a caller in plain JavaScript can pass a value that is not a bare item
    expect(() => serializeBareItem({})).to.throw(TypeError);
    expect(() => new Token('1abc')).to.throw(TypeError);
  });
});

describe('base64 with one spelling per byte string (RFC 4648)', () => {
  const bytes = Uint8Array.from([0xfb, 0xff, 0x00, 0x10]);

  it('round-trips padded base64 and unpadded base64url', () => {
    expect(encodeBase64(bytes)).to.equal('+/8AEA==');
    const decoded = decodeBase64('+/8AEA==');
    assert.exists(decoded);
    expect([...decoded]).to.deep.equal([...bytes]);
    expect(encodeBase64url(bytes)).to.equal('-_8AEA');
    const decodedUrl = decodeBase64url('-_8AEA');
    assert.exists(decodedUrl);
    expect([...decodedUrl]).to.deep.equal([...bytes]);
    const empty = decodeBase64url('');
    assert.exists(empty);
    expect([...empty]).to.deep.equal([]);
  });

  it('refuses every other spelling: missing or extra padding, the other alphabet, non-zero pad bits', () => {
    for (const bad of ['+/8AEA', '+/8AEA=', '-_8AEA==', '+/8AEB==', ' +/8AEA==']) {
      expect(decodeBase64(bad), bad).to.equal(null);
    }
    for (const bad of ['-_8AEA==', '+/8AEA', '-_8AEB', '-_8AE', 'A']) {
      expect(decodeBase64url(bad), bad).to.equal(null);
    }
  });
});
