import { expect } from 'chai';
import path from 'node:path';
import { posixNormalize } from '../src/posixPath.js';

describe('posixNormalize', () => {
  // The implementation replaces node:path.posix.normalize so the library
  // carries no node:path dependency; this table proves byte-for-byte parity
  // with the Node implementation it stands in for.
  const cases = [
    '',
    '.',
    '/',
    '//',
    '/foo',
    '/foo/',
    'foo/',
    'foo/bar/..',
    '/foo/bar//baz/asdf/quux/..',
    '/foo/..',
    '/..',
    '/foo/../',
    '../foo',
    '../../foo',
    './foo/',
    'a//b',
    '/a/./b',
    '/mnt/data',
    '/mnt/data/',
    '/mnt/./data/../store',
    'relative/path/./here',
  ];

  for (const input of cases) {
    it(`matches node:path for ${JSON.stringify(input)}`, () => {
      expect(posixNormalize(input)).to.equal(path.posix.normalize(input));
    });
  }

  it('throws on a non-string input', () => {
    // @ts-expect-error a caller in plain JavaScript can pass null
    expect(() => posixNormalize(null)).to.throw(TypeError);
  });
});
