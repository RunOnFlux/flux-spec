import { expect } from 'chai';
import { platformEnvTokenRe, substitutePlatformEnv, platformEnvNames } from '../src/platformEnv.js';
import * as index from '../src/index.js';

/**
 * The token regex is handed out as a factory, not as a constant.
 *
 * `matchAll` requires the global flag and a global regex carries `lastIndex` —
 * state on the object, surviving the call. Exported as one shared instance it is
 * mutable state with a public setter: any consumer's `.test()` leaves it
 * non-zero, and our next scan starts mid-string and finds nothing, so a
 * substitution the spec declares silently does not happen.
 *
 * These pin the shape rather than the symptom. A future export of a bare RegExp
 * would pass a test that only checked matching.
 */
describe('platform env token regex', () => {
  const VALUE = 'listen on ${FLUX_APP_NAME} now';

  it('hands out a new regex each call', () => {
    expect(platformEnvTokenRe()).to.not.equal(platformEnvTokenRe());
  });

  it('is a factory, not a regex — the whole point', () => {
    expect(platformEnvTokenRe).to.be.a('function');
    expect(platformEnvTokenRe()).to.be.an.instanceOf(RegExp);
    expect(index.platformEnvTokenRe).to.equal(platformEnvTokenRe);
  });

  it('keeps the global flag, which matchAll requires', () => {
    expect(platformEnvTokenRe().global).to.equal(true);
  });

  it('a caller who dirties their own copy cannot affect the next scan', () => {
    const theirs = platformEnvTokenRe();
    expect(theirs.test(VALUE)).to.equal(true);
    expect(theirs.lastIndex, 'a global regex remembers where it matched').to.be.greaterThan(0);

    expect([...VALUE.matchAll(platformEnvTokenRe())].map((m) => m[1]))
      .to.deep.equal(['FLUX_APP_NAME']);
  });

  it('substitution is unaffected by a dirtied copy', () => {
    platformEnvTokenRe().test(VALUE);
    expect(substitutePlatformEnv(VALUE, { FLUX_APP_NAME: 'myapp' }))
      .to.equal('listen on myapp now');
  });

  it('every occurrence is found, not just the first', () => {
    const twice = '${FLUX_APP_NAME}:${FLUX_REPLICA}';
    expect([...twice.matchAll(platformEnvTokenRe())].map((m) => m[1]))
      .to.deep.equal(['FLUX_APP_NAME', 'FLUX_REPLICA']);
    expect(substitutePlatformEnv(twice, { FLUX_APP_NAME: 'a', FLUX_REPLICA: 'b' }))
      .to.equal('a:b');
  });

  it('still names what a component can resolve', () => {
    // Guards the export list this file reaches through, so a rename here is not
    // silently a rename of the vocabulary.
    expect(platformEnvNames({ namedPorts: {} }).size, 'the resolvable set').to.be.greaterThan(0);
    expect(platformEnvNames({ namedPorts: { http: { hostPort: 31000 } } }).has('FLUX_PORT_http')).to.equal(true);
    // A port map keyed by labels the library made up names no variable.
    // @ts-expect-error a caller in plain JavaScript can pass the ports under another name
    expect(platformEnvNames({ ports: { tcp_31000: { hostPort: 31000 } } }).has('FLUX_PORT_tcp_31000')).to.equal(false);
  });
});
