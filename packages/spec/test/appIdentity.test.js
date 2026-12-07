import { createHash } from 'node:crypto';
import { assert, expect } from 'chai';
import { base32Encode } from '../src/base32.js';
import {
  appUuid, appIdentityFromUuid, isAppIdentity, registrationIdentity,
} from '../src/appIdentity.js';

const HASH = 'a'.repeat(64);

// RFC 1035 §2.3.1: a letter first, then letters, digits or hyphens, ending in a
// letter or digit, at most 63 characters.
const DNS_LABEL = /^[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/;

describe('base32Encode', () => {
  // RFC 4648 §10, lower case and without the padding.
  it('encodes the RFC 4648 test vectors', () => {
    const vectors = {
      '': '', f: 'my', fo: 'mzxq', foo: 'mzxw6', foob: 'mzxw6yq', fooba: 'mzxw6ytb', foobar: 'mzxw6ytboi',
    };
    for (const [input, expected] of Object.entries(vectors)) {
      expect(base32Encode(new TextEncoder().encode(input)), input).to.equal(expected);
    }
  });

  it('encodes every bit: 32 bytes of 0xff and of 0x00 are 52 characters each', () => {
    expect(base32Encode(new Uint8Array(32).fill(0xff))).to.equal(`${'7'.repeat(51)}q`);
    expect(base32Encode(new Uint8Array(32))).to.equal('a'.repeat(52));
  });
});

describe('appUuid', () => {
  it('is SHA-256 over the tagged name and registration hash, in hex', () => {
    const expected = createHash('sha256').update(`flux-app-uuid\nmyapp\n${HASH}`).digest('hex');
    expect(appUuid('myapp', HASH)).to.equal(expected);
  });

  it('differs for another registration of the same name, and for another name', () => {
    const uuid = appUuid('myapp', HASH);
    expect(appUuid('myapp', 'b'.repeat(64))).to.not.equal(uuid);
    expect(appUuid('otherapp', HASH)).to.not.equal(uuid);
  });

  it('keeps the name as spelled', () => {
    expect(appUuid('MyApp', HASH)).to.not.equal(appUuid('myapp', HASH));
  });

  it('refuses a missing input', () => {
    expect(() => appUuid('', HASH)).to.throw(TypeError, /name and a message hash/);
    // @ts-expect-error a caller in plain JavaScript can leave out the registration hash
    expect(() => appUuid('myapp', undefined)).to.throw(TypeError, /name and a message hash/);
  });
});

describe('appIdentityFromUuid', () => {
  it('is b and the whole uuid in lower-case base32: 53 characters, nothing truncated', () => {
    const uuid = appUuid('myapp', HASH);
    const identity = appIdentityFromUuid(uuid);
    expect(identity).to.equal(`b${base32Encode(Buffer.from(uuid, 'hex'))}`);
    expect(identity).to.have.lengthOf(53);
  });

  it('is a DNS label for any uuid', () => {
    const hashed = appUuid('myapp', HASH);
    for (const uuid of ['0'.repeat(64), 'f'.repeat(64), hashed]) {
      expect(appIdentityFromUuid(uuid), uuid).to.match(DNS_LABEL);
    }
  });

  it('differs for uuids that differ only in their last bit', () => {
    expect(appIdentityFromUuid(`${'0'.repeat(63)}0`)).to.not.equal(appIdentityFromUuid(`${'0'.repeat(63)}1`));
  });

  it('refuses a missing uuid', () => {
    expect(() => appIdentityFromUuid('')).to.throw(TypeError, /built from a uuid/);
    // @ts-expect-error a caller in plain JavaScript can pass null
    expect(() => appIdentityFromUuid(null)).to.throw(TypeError, /built from a uuid/);
  });
});

describe('isAppIdentity', () => {
  it('accepts an identity and refuses anything else', () => {
    expect(isAppIdentity(appIdentityFromUuid(appUuid('myapp', HASH)))).to.equal(true);
    for (const value of ['myapp', `a${'a'.repeat(52)}`, `b${'a'.repeat(51)}`, `b${'a'.repeat(53)}`, `B${'a'.repeat(52)}`, `b${'a'.repeat(51)}1`, null, 12]) {
      expect(isAppIdentity(value), String(value)).to.equal(false);
    }
  });

  // 256 bits in 52 base32 characters leave the last one a single data bit, so
  // every identity ends in a or q, and a copy with any other last character is
  // another spelling of the same uuid, which is not an identity.
  it('accepts only the one spelling of an identity: the last character is a or q', () => {
    const others = 'bcdefghijklmnoprstuvwxyz234567';
    const seen = new Set();
    for (let i = 0; i < 1000; i += 1) {
      const identity = appIdentityFromUuid(appUuid(`app${i}`, HASH));
      assert.isNotNull(identity);
      const last = identity[52];
      seen.add(last);
      expect(last, identity).to.be.oneOf(['a', 'q']);
      expect(isAppIdentity(identity), identity).to.equal(true);
      for (const other of others) {
        expect(isAppIdentity(`${identity.slice(0, 52)}${other}`), `${identity} with ${other}`).to.equal(false);
      }
    }
    expect([...seen].sort()).to.deep.equal(['a', 'q']);
  });
});

describe('registrationIdentity', () => {
  it('is the uuid identity for a registration of any version', () => {
    const uuid = appUuid('myapp', HASH);
    expect(registrationIdentity(uuid)).to.equal(appIdentityFromUuid(uuid));
    expect(isAppIdentity(registrationIdentity(appUuid('MyApp', HASH)))).to.equal(true);
  });
});
