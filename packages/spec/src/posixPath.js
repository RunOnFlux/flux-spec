// POSIX path normalization without `node:path`, so @runonflux/flux-spec stays
// browser-bundlable. Resolves '.'/'..' segments and collapses duplicate
// slashes; matches node:path.posix.normalize for the absolute mount
// destinations the spec validates. Parity is covered by a test table.

/**
 * @param {string} p
 * @returns {string}
 */
export function posixNormalize(p) {
  if (typeof p !== 'string') {
    throw new TypeError('posixNormalize: path must be a string');
  }
  if (p.length === 0) return '.';

  const isAbsolute = p.charCodeAt(0) === 47; // '/'
  const hasTrailingSlash = p.charCodeAt(p.length - 1) === 47;

  const out = [];
  for (const segment of p.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (out.length > 0 && out[out.length - 1] !== '..') {
        out.pop();
      } else if (!isAbsolute) {
        out.push('..'); // a relative path may climb above its start
      }
      // an absolute path cannot climb above root — drop the '..'
    } else {
      out.push(segment);
    }
  }

  let result = out.join('/');
  if (result === '') return isAbsolute ? '/' : '.';
  if (isAbsolute) result = `/${result}`;
  if (hasTrailingSlash && result[result.length - 1] !== '/') result += '/';
  return result;
}
