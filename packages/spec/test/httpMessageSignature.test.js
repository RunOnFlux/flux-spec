import { assert, expect } from 'chai';
import crypto from 'node:crypto';
import { ed25519 } from '@noble/curves/ed25519.js';
import { p256 } from '@noble/curves/nist.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import {
  component, signatureBase, signatureParamsValue, serializeSignatureInput, serializeSignature,
  parseSignatureInput, parseSignature, SignatureBaseError,
} from '../src/httpMessageSignature.js';
import { decodeBase64, decodeBase64url } from '../src/base64.js';

// RFC 9421 Appendix B. Every expected string below is the RFC's own text with
// its RFC 8792 '\' line wrapping undone.

const TEST_REQUEST = {
  method: 'POST',
  scheme: 'https',
  authority: 'example.com',
  target: '/foo?param=Value&Pet=dog',
  headers: {
    Host: 'example.com',
    Date: 'Tue, 20 Apr 2021 02:07:55 GMT',
    'Content-Type': 'application/json',
    'Content-Digest': 'sha-512=:WZDPaVn/7XgHaAy8pmojAkGWoRx2UFChF41A2svX+TaPm+AbwAgBWnrIiYllu7BNNyealdVLvRwEmTHWXvJwew==:',
    'Content-Length': '18',
  },
};

const TEST_RESPONSE = {
  status: 200,
  headers: {
    Date: 'Tue, 20 Apr 2021 02:07:56 GMT',
    'Content-Type': 'application/json',
    'Content-Digest': 'sha-512=:mEWXIS7MaLRuGgxOBdODa3xqM1XdEvxoYhvlCFJ41QJgJc4GTsPp29l5oGX69wWdXymyU0rjJuahq4l5aGgfLQ==:',
    'Content-Length': '23',
  },
};

const RSA_PSS_PUBLIC = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAr4tmm3r20Wd/PbqvP1s2
+QEtvpuRaV8Yq40gjUR8y2Rjxa6dpG2GXHbPfvMs8ct+Lh1GH45x28Rw3Ry53mm+
oAXjyQ86OnDkZ5N8lYbggD4O3w6M6pAvLkhk95AndTrifbIFPNU8PPMO7OyrFAHq
gDsznjPFmTOtCEcN2Z1FpWgchwuYLPL+Wokqltd11nqqzi+bJ9cvSKADYdUAAN5W
Utzdpiy6LbTgSxP7ociU4Tn0g5I6aDZJ7A8Lzo0KSyZYoA485mqcO0GVAdVw9lq4
aOT9v6d+nb4bnNkQVklLQ3fVAvJm+xdDOp9LCNCN48V2pnDOkFV6+U9nV5oyc6XI
2wIDAQAB
-----END PUBLIC KEY-----`;

const P256_JWK = {
  x: 'qIVYZVLCrPZHGHjP17CTW0_-D9Lfw0EkjqF7xB4FivA',
  y: 'Mc4nN9LTDOBhfoUeg8Ye9WedFRhnZXZJA12Qp0zZ6F0',
};

const ED25519_JWK = {
  d: 'n4Ni-HpISpVObnQMW0wOhCKROaIKqKtW_2ZYb2p9KcU',
  x: 'JrQLj5P_89iXES9-vFgrIy29clF9CC_oPPsw3c5D0bs',
};

const SHARED_SECRET = 'uzvJfB4u3N0Jy4T7NZ75MDVcr8zSTInedJtkgcu46YW4XByzNJjxBdtjUkdJPBtbmHhIDi6pcl8jsasjlTMtDQ==';

/** @param {string} s */
const utf8 = (s) => new TextEncoder().encode(s);
/** @param {[string, import('../src/types.js').BareItem][]} entries */
const params = (entries) => new Map(entries);
/** @param {...(string | import('../src/types.js').ComponentIdentifier)} names */
const ids = (...names) => names.map((n) => (typeof n === 'string' ? component(n) : n));

/**
 * The bytes of a base64url text the test knows to be well formed.
 * @param {string} text
 */
const decoded = (text) => {
  const bytes = decodeBase64url(text);
  assert.exists(bytes, `${text} is base64url`);
  return bytes;
};

const CASES = [
  {
    name: 'B.2.1 minimal, rsa-pss-sha512',
    message: TEST_REQUEST,
    label: 'sig-b21',
    components: [],
    params: params([['created', 1618884473], ['keyid', 'test-key-rsa-pss'], ['nonce', 'b3k2pp5k7z-50gnwp.yemd']]),
    base: '"@signature-params": ();created=1618884473;keyid="test-key-rsa-pss";nonce="b3k2pp5k7z-50gnwp.yemd"',
    input: 'sig-b21=();created=1618884473;keyid="test-key-rsa-pss";nonce="b3k2pp5k7z-50gnwp.yemd"',
    signature: 'sig-b21=:d2pmTvmbncD3xQm8E9ZV2828BjQWGgiwAaw5bAkgibUopemLJcWDy/lkbbHAve4cRAtx31Iq786U7it++wgGxbtRxf8Udx7zFZsckzXaJMkA7ChG52eSkFxykJeNqsrWH5S+oxNFlD4dzVuwe8DhTSja8xxbR/Z2cOGdCbzR72rgFWhzx2VjBqJzsPLMIQKhO4DGezXehhWwE56YCE+O6c0mKZsfxVrogUvA4HELjVKWmAvtl6UnCh8jYzuVG5WSb/QEVPnP5TmcAnLH1g+s++v6d4s8m0gCw1fV5/SITLq9mhho8K3+7EPYTU8IU1bLhdxO5Nyt8C8ssinQ98Xw9Q==:',
    alg: 'rsa-pss-sha512',
  },
  {
    name: 'B.2.2 selective components, rsa-pss-sha512',
    message: TEST_REQUEST,
    label: 'sig-b22',
    components: ids('@authority', 'content-digest', component('@query-param', { name: 'Pet' })),
    params: params([['created', 1618884473], ['keyid', 'test-key-rsa-pss'], ['tag', 'header-example']]),
    base: [
      '"@authority": example.com',
      '"content-digest": sha-512=:WZDPaVn/7XgHaAy8pmojAkGWoRx2UFChF41A2svX+TaPm+AbwAgBWnrIiYllu7BNNyealdVLvRwEmTHWXvJwew==:',
      '"@query-param";name="Pet": dog',
      '"@signature-params": ("@authority" "content-digest" "@query-param";name="Pet");created=1618884473;keyid="test-key-rsa-pss";tag="header-example"',
    ].join('\n'),
    input: 'sig-b22=("@authority" "content-digest" "@query-param";name="Pet");created=1618884473;keyid="test-key-rsa-pss";tag="header-example"',
    signature: 'sig-b22=:LjbtqUbfmvjj5C5kr1Ugj4PmLYvx9wVjZvD9GsTT4F7GrcQEdJzgI9qHxICagShLRiLMlAJjtq6N4CDfKtjvuJyE5qH7KT8UCMkSowOB4+ECxCmT8rtAmj/0PIXxi0A0nxKyB09RNrCQibbUjsLS/2YyFYXEu4TRJQzRw1rLEuEfY17SARYhpTlaqwZVtR8NV7+4UKkjqpcAoFqWFQh62s7Cl+H2fjBSpqfZUJcsIk4N6wiKYd4je2U/lankenQ99PZfB4jY3I5rSV2DSBVkSFsURIjYErOs0tFTQosMTAoxk//0RoKUqiYY8Bh0aaUEb0rQl3/XaVe4bXTugEjHSw==:',
    alg: 'rsa-pss-sha512',
  },
  {
    name: 'B.2.3 full coverage, rsa-pss-sha512',
    message: TEST_REQUEST,
    label: 'sig-b23',
    components: ids('date', '@method', '@path', '@query', '@authority', 'content-type', 'content-digest', 'content-length'),
    params: params([['created', 1618884473], ['keyid', 'test-key-rsa-pss']]),
    base: [
      '"date": Tue, 20 Apr 2021 02:07:55 GMT',
      '"@method": POST',
      '"@path": /foo',
      '"@query": ?param=Value&Pet=dog',
      '"@authority": example.com',
      '"content-type": application/json',
      '"content-digest": sha-512=:WZDPaVn/7XgHaAy8pmojAkGWoRx2UFChF41A2svX+TaPm+AbwAgBWnrIiYllu7BNNyealdVLvRwEmTHWXvJwew==:',
      '"content-length": 18',
      '"@signature-params": ("date" "@method" "@path" "@query" "@authority" "content-type" "content-digest" "content-length");created=1618884473;keyid="test-key-rsa-pss"',
    ].join('\n'),
    input: 'sig-b23=("date" "@method" "@path" "@query" "@authority" "content-type" "content-digest" "content-length");created=1618884473;keyid="test-key-rsa-pss"',
    signature: 'sig-b23=:bbN8oArOxYoyylQQUU6QYwrTuaxLwjAC9fbY2F6SVWvh0yBiMIRGOnMYwZ/5MR6fb0Kh1rIRASVxFkeGt683+qRpRRU5p2voTp768ZrCUb38K0fUxN0O0iC59DzYx8DFll5GmydPxSmme9v6ULbMFkl+V5B1TP/yPViV7KsLNmvKiLJH1pFkh/aYA2HXXZzNBXmIkoQoLd7YfW91kE9o/CCoC1xMy7JA1ipwvKvfrs65ldmlu9bpG6A9BmzhuzF8Eim5f8ui9eH8LZH896+QIF61ka39VBrohr9iyMUJpvRX2Zbhl5ZJzSRxpJyoEZAFL2FUo5fTIztsDZKEgM4cUA==:',
    alg: 'rsa-pss-sha512',
  },
  {
    name: 'B.2.4 a response, ecdsa-p256-sha256',
    message: TEST_RESPONSE,
    label: 'sig-b24',
    components: ids('@status', 'content-type', 'content-digest', 'content-length'),
    params: params([['created', 1618884473], ['keyid', 'test-key-ecc-p256']]),
    base: [
      '"@status": 200',
      '"content-type": application/json',
      '"content-digest": sha-512=:mEWXIS7MaLRuGgxOBdODa3xqM1XdEvxoYhvlCFJ41QJgJc4GTsPp29l5oGX69wWdXymyU0rjJuahq4l5aGgfLQ==:',
      '"content-length": 23',
      '"@signature-params": ("@status" "content-type" "content-digest" "content-length");created=1618884473;keyid="test-key-ecc-p256"',
    ].join('\n'),
    input: 'sig-b24=("@status" "content-type" "content-digest" "content-length");created=1618884473;keyid="test-key-ecc-p256"',
    signature: 'sig-b24=:wNmSUAhwb5LxtOtOpNa6W5xj067m5hFrj0XQ4fvpaCLx0NKocgPquLgyahnzDnDAUy5eCdlYUEkLIj+32oiasw==:',
    alg: 'ecdsa-p256-sha256',
  },
  {
    name: 'B.2.5 hmac-sha256',
    message: TEST_REQUEST,
    label: 'sig-b25',
    components: ids('date', '@authority', 'content-type'),
    params: params([['created', 1618884473], ['keyid', 'test-shared-secret']]),
    base: [
      '"date": Tue, 20 Apr 2021 02:07:55 GMT',
      '"@authority": example.com',
      '"content-type": application/json',
      '"@signature-params": ("date" "@authority" "content-type");created=1618884473;keyid="test-shared-secret"',
    ].join('\n'),
    input: 'sig-b25=("date" "@authority" "content-type");created=1618884473;keyid="test-shared-secret"',
    signature: 'sig-b25=:pxcQw6G3AjtMBQjwo8XzkZf/bws5LelbaMk5rGIGtE8=:',
    alg: 'hmac-sha256',
  },
  {
    name: 'B.2.6 ed25519',
    message: TEST_REQUEST,
    label: 'sig-b26',
    components: ids('date', '@method', '@path', '@authority', 'content-type', 'content-length'),
    params: params([['created', 1618884473], ['keyid', 'test-key-ed25519']]),
    base: [
      '"date": Tue, 20 Apr 2021 02:07:55 GMT',
      '"@method": POST',
      '"@path": /foo',
      '"@authority": example.com',
      '"content-type": application/json',
      '"content-length": 18',
      '"@signature-params": ("date" "@method" "@path" "@authority" "content-type" "content-length");created=1618884473;keyid="test-key-ed25519"',
    ].join('\n'),
    input: 'sig-b26=("date" "@method" "@path" "@authority" "content-type" "content-length");created=1618884473;keyid="test-key-ed25519"',
    signature: 'sig-b26=:wqcAqbmYJ2ji2glfAMaRy4gruYYnx2nEFN2HN6jrnDnQCK1u02Gb04v9EDgwUPiu4A0w6vuQv5lIp5WPpBKRCw==:',
    alg: 'ed25519',
  },
];

/**
 * @param {string} alg
 * @param {string} base
 * @param {Uint8Array} signature
 */
function verifies(alg, base, signature) {
  const message = utf8(base);
  switch (alg) {
    case 'rsa-pss-sha512':
      return crypto.verify('sha512', message, {
        key: RSA_PSS_PUBLIC, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 64,
      }, signature);
    case 'ecdsa-p256-sha256': {
      const publicKey = new Uint8Array([4, ...decoded(P256_JWK.x), ...decoded(P256_JWK.y)]);
      return p256.verify(signature, message, publicKey, { prehash: true, lowS: false });
    }
    case 'hmac-sha256': {
      const secret = decodeBase64(SHARED_SECRET);
      assert.exists(secret, 'the shared secret is base64');
      return Buffer.from(hmac(sha256, secret, message)).equals(Buffer.from(signature));
    }
    case 'ed25519':
      return ed25519.verify(signature, message, decoded(ED25519_JWK.x));
    default:
      throw new Error(alg);
  }
}

describe('HTTP message signatures (RFC 9421 Appendix B)', () => {
  for (const c of CASES) {
    describe(c.name, () => {
      it('builds the RFC\'s signature base', () => {
        expect(signatureBase(c.message, c.components, c.params)).to.equal(c.base);
      });

      it('serializes the RFC\'s Signature-Input, and parses it back to the same components and parameters', () => {
        expect(serializeSignatureInput(c.label, c.components, c.params)).to.equal(c.input);
        const parsed = parseSignatureInput(c.input)?.get(c.label);
        assert.exists(parsed);
        expect(signatureParamsValue(parsed.components, parsed.params))
          .to.equal(signatureParamsValue(c.components, c.params));
      });

      it('the RFC\'s signature verifies over the base, and over no other', () => {
        const signature = parseSignature(c.signature)?.get(c.label);
        assert.exists(signature);
        expect(serializeSignature(c.label, signature)).to.equal(c.signature);
        expect(verifies(c.alg, c.base, signature)).to.equal(true);
        expect(verifies(c.alg, `${c.base} `, signature)).to.equal(false);
      });
    });
  }

  it('B.2.6: Ed25519 is deterministic, so signing the base with the RFC\'s key reproduces its signature', () => {
    const c = CASES.find((x) => x.alg === 'ed25519');
    assert.exists(c);
    const signature = ed25519.sign(utf8(c.base), decoded(ED25519_JWK.d));
    expect(serializeSignature(c.label, signature)).to.equal(c.signature);
  });
});

describe('HTTP message signature components (RFC 9421 §2)', () => {
  it('§2.1: combines repeated fields with ", ", trims them and unfolds obsolete line folding', () => {
    const message = {
      headers: {
        'X-OWS-Header': '   Leading and trailing whitespace.   ',
        'X-Obs-Fold-Header': 'Obsolete\n    line folding.',
        'Cache-Control': ['max-age=60', '   must-revalidate'],
        'Example-Dict': ' a=1,    b=2;x=1;y=2,   c=(a   b   c)',
        'X-Empty-Header': '',
      },
    };
    const base = signatureBase(message, ids('x-ows-header', 'x-obs-fold-header', 'cache-control', 'example-dict', 'x-empty-header'), new Map());
    expect(base.split('\n').slice(0, 5)).to.deep.equal([
      '"x-ows-header": Leading and trailing whitespace.',
      '"x-obs-fold-header": Obsolete line folding.',
      '"cache-control": max-age=60, must-revalidate',
      '"example-dict": a=1,    b=2;x=1;y=2,   c=(a   b   c)',
      '"x-empty-header": ',
    ]);
  });

  it('§2.2: derives method, target URI, authority, scheme, request target, path and query', () => {
    const message = { method: 'POST', scheme: 'HTTPS', authority: 'WWW.Example.com:443', target: '/path?param=value&foo=bar&baz=bat%2Dman' };
    const base = signatureBase(message, ids('@method', '@target-uri', '@authority', '@scheme', '@request-target', '@path', '@query'), new Map());
    expect(base.split('\n').slice(0, 7)).to.deep.equal([
      '"@method": POST',
      '"@target-uri": https://www.example.com/path?param=value&foo=bar&baz=bat%2Dman',
      '"@authority": www.example.com',
      '"@scheme": https',
      '"@request-target": /path?param=value&foo=bar&baz=bat%2Dman',
      '"@path": /path',
      '"@query": ?param=value&foo=bar&baz=bat%2Dman',
    ]);
  });

  it('§2.2.7: an absent query is a lone "?"', () => {
    expect(signatureBase({ target: '/path' }, ids('@query'), new Map()).split('\n')[0]).to.equal('"@query": ?');
  });

  it('§2.2.8: decodes and re-encodes named query parameters', () => {
    const plain = { target: '/path?param=value&foo=bar&baz=batman&qux=' };
    /** @param {string} name */
    const q = (name) => component('@query-param', { name });
    expect(signatureBase(plain, [q('baz'), q('qux'), q('param')], new Map()).split('\n').slice(0, 3)).to.deep.equal([
      '"@query-param";name="baz": batman',
      '"@query-param";name="qux": ',
      '"@query-param";name="param": value',
    ]);
    const awkward = { target: '/parameters?var=this%20is%20a%20big%0Amultiline%20value&bar=with+plus+whitespace&fa%C3%A7ade%22%3A%20=something' };
    expect(signatureBase(awkward, [q('var'), q('bar'), q('fa%C3%A7ade%22%3A%20')], new Map()).split('\n').slice(0, 3)).to.deep.equal([
      '"@query-param";name="var": this%20is%20a%20big%0Amultiline%20value',
      '"@query-param";name="bar": with%20plus%20whitespace',
      '"@query-param";name="fa%C3%A7ade%22%3A%20": something',
    ]);
  });

  it('§2.5: refuses a component it cannot resolve, a parameter it does not support, or one covered twice', () => {
    /**
     * @param {import('../src/types.js').HttpMessage} message
     * @param {import('../src/types.js').ComponentIdentifier[]} components
     */
    const refused = (message, components) => expect(() => signatureBase(message, components, new Map())).to.throw(SignatureBaseError);
    refused(TEST_REQUEST, ids('x-missing'));
    refused(TEST_REQUEST, [component('content-type', { sf: true })]);
    refused(TEST_REQUEST, [component('@method', { req: true })]);
    refused(TEST_REQUEST, ids('@method', '@method'));
    refused(TEST_REQUEST, ids('@unknown'));
    refused(TEST_REQUEST, ids('Content-Type'));
    refused(TEST_REQUEST, ids('@signature-params'));
    refused(TEST_REQUEST, ids('@status'));
    refused({ target: '/p?a=1' }, [component('@query-param', { name: 'b' })]);
    refused({ target: '/p?a=1&a=2' }, [component('@query-param', { name: 'a' })]);
    refused({ headers: { 'x-nl': 'a\nb' } }, ids('x-nl'));
  });
});
