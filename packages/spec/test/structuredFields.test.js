import { expect } from 'chai';
import {
  Token, parseDictionary, parseItem, serializeDictionary, serializeItem, serializeBareItem,
} from '../src/structuredFields.js';
import { encodeBase64, decodeBase64, encodeBase64url, decodeBase64url } from '../src/base64.js';

describe('structured field values (RFC 8941)', () => {
  it('parses a Dictionary of Items, Inner Lists and bare keys, and serializes it back', () => {
    const text = 'a=1, b="x\\"y\\\\", c=tok/en:1, d=:AQID:, e=?0, f, g=("s" 2);p;q="r"';
    const dictionary = parseDictionary(text);
    expect([...dictionary.keys()]).to.deep.equal(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
    expect(dictionary?.get('a')?.value).to.equal(1);
    expect(dictionary?.get('b')?.value).to.equal('x"y\\');
    expect(dictionary?.get('c')?.value).to.be.instanceOf(Token);
    expect(dictionary?.get('c')?.value.name).to.equal('tok/en:1');
    expect([...dictionary.get('d').value]).to.deep.equal([1, 2, 3]);
    expect(dictionary?.get('e')?.value).to.equal(false);
    expect(dictionary?.get('f')?.value).to.equal(true);
    expect(dictionary?.get('g')?.value.map((i) => i.value)).to.deep.equal(['s', 2]);
    expect(dictionary?.get('g')?.params).to.deep.equal(new Map([['p', true], ['q', 'r']]));
    expect(serializeDictionary(dictionary)).to.equal(text);
  });

  it('accepts optional whitespace around members, as §4.2.2 does, while the serialization is the strict one', () => {
    const dictionary = parseDictionary('  a=1 ,\tb=2');
    expect(serializeDictionary(dictionary)).to.equal('a=1, b=2');
  });

  it('keeps the last of two members or parameters with one key (§4.2.2, §4.2.3.2)', () => {
    expect(serializeDictionary(parseDictionary('a=1, a=2'))).to.equal('a=2');
    expect(serializeItem(parseItem('1;p=1;p=2'))).to.equal('1;p=2');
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
    expect(() => serializeBareItem({})).to.throw(TypeError);
    expect(() => new Token('1abc')).to.throw(TypeError);
  });
});

describe('base64 with one spelling per byte string (RFC 4648)', () => {
  const bytes = Uint8Array.from([0xfb, 0xff, 0x00, 0x10]);

  it('round-trips padded base64 and unpadded base64url', () => {
    expect(encodeBase64(bytes)).to.equal('+/8AEA==');
    expect([...decodeBase64('+/8AEA==')]).to.deep.equal([...bytes]);
    expect(encodeBase64url(bytes)).to.equal('-_8AEA');
    expect([...decodeBase64url('-_8AEA')]).to.deep.equal([...bytes]);
    expect([...decodeBase64url('')]).to.deep.equal([]);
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
