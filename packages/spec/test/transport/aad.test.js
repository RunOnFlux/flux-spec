import { expect } from 'chai';
import { buildTransportAad, buildSpecViewAad, buildContentTransportAad } from '../../src/transport/aad.js';
import { TRANSPORT_PURPOSE } from '../../src/transport/constants.js';

describe('transport/aad', () => {
  it('produces UTF-8 bytes of a canonicalised JSON object', () => {
    const aad = buildTransportAad({
      contentHash: 'abc123',
      timestamp: 1776400000,
      type: 'fluxappregister',
    });
    const parsed = JSON.parse(Buffer.from(aad).toString('utf8'));
    expect(parsed).to.deep.equal({
      contentHash: 'abc123',
      timestamp: 1776400000,
      type: 'fluxappregister',
    });
  });

  it('is deterministic across input key order', () => {
    const a = buildTransportAad({
      contentHash: 'abc123', timestamp: 1, type: 'fluxappregister',
    });
    const b = buildTransportAad({
      type: 'fluxappregister', timestamp: 1, contentHash: 'abc123',
    });
    expect([...a]).to.deep.equal([...b]);
  });

  it('sorts keys lexicographically (contentHash < timestamp < type)', () => {
    const aad = buildTransportAad({
      type: 'fluxappregister', timestamp: 1, contentHash: 'h',
    });
    const s = Buffer.from(aad).toString('utf8');
    // keys appear in sorted order
    expect(s.indexOf('contentHash')).to.be.below(s.indexOf('timestamp'));
    expect(s.indexOf('timestamp')).to.be.below(s.indexOf('type'));
  });

  it('rejects non-string contentHash', () => {
    expect(() => buildTransportAad({
      // @ts-expect-error a caller in plain JavaScript can pass a hash that is not a string
      contentHash: 123, timestamp: 1, type: 'x',
    })).to.throw(/contentHash must be a non-empty string/);
  });

  it('rejects non-finite timestamp', () => {
    expect(() => buildTransportAad({
      contentHash: 'h', timestamp: NaN, type: 'x',
    })).to.throw(/timestamp must be a finite number/);
  });

  it('binds each purpose', () => {
    for (const type of Object.values(TRANSPORT_PURPOSE)) {
      const parsed = JSON.parse(Buffer.from(buildTransportAad({
        contentHash: 'h', timestamp: 1, type,
      })).toString('utf8'));
      expect(parsed.type).to.equal(type);
    }
  });

  it('rejects a type outside TRANSPORT_PURPOSE', () => {
    for (const type of ['', 'x', 'zelappregister', 'zelappupdate', 'fluxappPreflight', undefined]) {
      expect(() => buildTransportAad({
        // @ts-expect-error a caller in plain JavaScript can leave out the type
        contentHash: 'h', timestamp: 1, type,
      }), String(type)).to.throw(/type must be one of TRANSPORT_PURPOSE/);
    }
  });
});

describe('transport/buildSpecViewAad', () => {
  it('produces UTF-8 bytes of a canonicalised {appName, timestamp}', () => {
    const aad = buildSpecViewAad({ appName: 'myapp', timestamp: 1776400000 });
    const parsed = JSON.parse(Buffer.from(aad).toString('utf8'));
    expect(parsed).to.deep.equal({ appName: 'myapp', timestamp: 1776400000 });
  });

  it('is deterministic across input key order', () => {
    const a = buildSpecViewAad({ appName: 'myapp', timestamp: 1 });
    const b = buildSpecViewAad({ timestamp: 1, appName: 'myapp' });
    expect([...a]).to.deep.equal([...b]);
  });

  it('rejects empty appName', () => {
    expect(() => buildSpecViewAad({ appName: '', timestamp: 1 }))
      .to.throw(/appName must be a non-empty string/);
  });

  it('rejects non-finite timestamp', () => {
    expect(() => buildSpecViewAad({ appName: 'myapp', timestamp: NaN }))
      .to.throw(/timestamp must be a finite number/);
  });
});

describe('transport/buildContentTransportAad', () => {
  it('produces UTF-8 bytes of a canonicalised {appName, ref, timestamp}', () => {
    const aad = buildContentTransportAad({ appName: 'myapp', ref: `sha256:${'a'.repeat(64)}`, timestamp: 1776400000 });
    const parsed = JSON.parse(Buffer.from(aad).toString('utf8'));
    expect(parsed).to.deep.equal({ appName: 'myapp', ref: `sha256:${'a'.repeat(64)}`, timestamp: 1776400000 });
  });

  it('is deterministic across input key order', () => {
    const a = buildContentTransportAad({ appName: 'myapp', ref: 'manifest:v3', timestamp: 1 });
    const b = buildContentTransportAad({ timestamp: 1, ref: 'manifest:v3', appName: 'myapp' });
    expect([...a]).to.deep.equal([...b]);
  });

  it('binds a different ref to different bytes (no cross-blob / cross-version replay)', () => {
    const a = buildContentTransportAad({ appName: 'myapp', ref: 'sha256:aa', timestamp: 1 });
    const b = buildContentTransportAad({ appName: 'myapp', ref: 'sha256:bb', timestamp: 1 });
    expect([...a]).to.not.deep.equal([...b]);
  });

  it('rejects empty appName / ref and non-finite timestamp', () => {
    expect(() => buildContentTransportAad({ appName: '', ref: 'r', timestamp: 1 })).to.throw(/appName must be a non-empty string/);
    expect(() => buildContentTransportAad({ appName: 'a', ref: '', timestamp: 1 })).to.throw(/ref must be a non-empty string/);
    expect(() => buildContentTransportAad({ appName: 'a', ref: 'r', timestamp: NaN })).to.throw(/timestamp must be a finite number/);
  });
});
