import { expect } from 'chai';
import { buildSignaturePayload, buildSignaturePayloadV2 } from '../src/signaturePayload.js';

describe('buildSignaturePayload', () => {
  it('concatenates type, version, the JSON spec, and timestamp with no separators', () => {
    const spec = { version: 8, name: 'test' };
    const payload = buildSignaturePayload('fluxappregister', 1, spec, 1234567890);
    expect(payload).to.equal('fluxappregister1' + JSON.stringify(spec) + '1234567890');
  });
});

describe('buildSignaturePayloadV2', () => {
  it('signs the contentHash rather than the serialized spec', () => {
    const payload = buildSignaturePayloadV2('fluxappregister', 2, 'abc123', 1234567890, true);
    expect(payload).to.equal('fluxappevent-fluxappregister:2|abc123|1234567890|1');
  });

  it('encodes the extend flag as the trailing 1 or 0', () => {
    const extending = buildSignaturePayloadV2('fluxappupdate', 2, 'deadbeef', 100, true);
    const configOnly = buildSignaturePayloadV2('fluxappupdate', 2, 'deadbeef', 100, false);
    expect(extending.endsWith('1')).to.equal(true);
    expect(configOnly.endsWith('0')).to.equal(true);
    expect(extending.slice(0, -1)).to.equal(configOnly.slice(0, -1));
  });

  it('refuses an extend that is not a boolean, rather than reading one from truthiness', () => {
    // The flag is read twice: this encodes it, `assessV2Renewal` compares it
    // to `true`. Anything but a boolean means the two readings disagree — "0"
    // is truthy, so it would sign as extend and assess as no extension.
    for (const bad of [undefined, null, 0, 1, '0', 'no', [], {}]) {
      expect(
        // @ts-expect-error a caller in plain JavaScript can pass an extend that is not a boolean
        () => buildSignaturePayloadV2('fluxappupdate', 2, 'h', 1, bad),
        `extend=${JSON.stringify(bad) ?? String(bad)}`,
      ).to.throw(/must be a boolean/);
    }
    expect(() => buildSignaturePayloadV2('fluxappupdate', 2, 'h', 1, false)).to.not.throw();
  });

  it('keeps two different field tuples apart', () => {
    // Concatenated, `("fluxappupdate", 21)` and `("fluxappupdate2", 1)` would
    // build one payload, so a signature over either would read as both.
    expect(buildSignaturePayloadV2('fluxappupdate', 21, 'h', 1, true))
      .to.not.equal(buildSignaturePayloadV2('fluxappupdate2', 1, 'h', 1, true));
  });

  it('refuses a field carrying the separator', () => {
    expect(() => buildSignaturePayloadV2('flux|update', 2, 'h', 1, true)).to.throw(/contains/);
    expect(() => buildSignaturePayloadV2('fluxappupdate', 2, 'h|h', 1, true)).to.throw(/contains/);
  });

  // The other boundary. `("fluxappupdate:2", 1)` and `("fluxappupdate", "2:1")`
  // would spell one payload; guarding the type and typing the version keeps the
  // pair apart.
  it('refuses a type carrying the type/version boundary, and a version that is not an integer', () => {
    expect(() => buildSignaturePayloadV2('fluxappupdate:2', 1, 'h', 1, true)).to.throw(/without ":"/);
    // @ts-expect-error a caller in plain JavaScript can pass a version that is not a number
    expect(() => buildSignaturePayloadV2('fluxappupdate', '2:1', 'h', 1, true)).to.throw(/integer/);
    expect(() => buildSignaturePayloadV2('fluxappupdate', 2.5, 'h', 1, true)).to.throw(/integer/);
    expect(buildSignaturePayloadV2('fluxappupdate', 2, 'h', 1, true))
      .to.equal(buildSignaturePayloadV2('fluxappupdate', 2, 'h', 1, true));
  });
});
