import { expect } from 'chai';
import { base58CheckEncode } from '../src/base58.js';
import { isValidSigningIdentity } from '../src/signingIdentity.js';

// Shape-valid twins of the accepted addresses, one character apart, so the
// checksum is the only thing separating them.
const FLUX_ID = '1Jwh4djGdRPvgLwXNGsGCoPE7uu4vihbEg';
const FLUX_ID_BAD_CHECKSUM = '1Jwh4djGdRPvgLwXNGsGCoPE7uu4vihbEh';

describe('isValidSigningIdentity', () => {
  it('accepts a Flux ID', () => {
    expect(isValidSigningIdentity(FLUX_ID)).to.equal(true);
    expect(isValidSigningIdentity('1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm')).to.equal(true);
  });

  it('accepts an Ethereum address in either case', () => {
    expect(isValidSigningIdentity('0x2b8e7f6e8f0b6f4c6f8e2b8e7f6e8f0b6f4c6f8e')).to.equal(true);
    expect(isValidSigningIdentity('0x2B8E7F6E8F0B6F4C6F8E2B8E7F6E8F0B6F4C6F8E')).to.equal(true);
  });

  it('rejects an arbitrary string', () => {
    expect(isValidSigningIdentity('TrippleCore')).to.equal(false);
  });

  it('rejects a Flux ID whose checksum does not hold', () => {
    expect(isValidSigningIdentity(FLUX_ID_BAD_CHECKSUM)).to.equal(false);
  });

  it('rejects a base58-shaped string that is not an address', () => {
    expect(isValidSigningIdentity('1Z1234341Z1234341Z1234341Z1234341')).to.equal(false);
  });

  it('rejects characters outside the base58 alphabet', () => {
    for (const forbidden of ['0', 'O', 'I', 'l']) {
      const mangled = `1${forbidden}${FLUX_ID.slice(2)}`;
      expect(isValidSigningIdentity(mangled), forbidden).to.equal(false);
    }
  });

  // The length window is 26 to 34 characters. Nothing shorter or longer can
  // carry a checksum-valid 21-byte payload, so no input can be refused by the
  // window alone; what the window must never do is refuse a valid identity.
  // A hash160 with k leading zero bytes encodes to the shortest identities,
  // so every length that can exist is built here and must be accepted.
  it('accepts a valid identity of every length that can exist, and the shortest is 26', () => {
    const lengths = new Set();
    for (let zeros = 0; zeros <= 20; zeros += 1) {
      const payload = new Uint8Array(21);
      for (let i = 1 + zeros; i < 21; i += 1) payload[i] = 0x01;
      const identity = base58CheckEncode(payload);
      expect(isValidSigningIdentity(identity), `${zeros} leading zero bytes`).to.equal(true);
      lengths.add(identity.length);
    }
    expect(Math.min(...lengths)).to.equal(26);
    expect(Math.max(...lengths)).to.be.at.most(34);
  });

  it('rejects a mangled address, whatever its length', () => {
    expect(isValidSigningIdentity(FLUX_ID.slice(0, 25))).to.equal(false);
    expect(isValidSigningIdentity(`${FLUX_ID}abc`)).to.equal(false);
  });

  it('rejects an Ethereum address of the wrong width', () => {
    expect(isValidSigningIdentity('0x2b8e7f6e8f0b6f4c6f8e2b8e7f6e8f0b6f4c6f')).to.equal(false);
    expect(isValidSigningIdentity('0x2b8e7f6e8f0b6f4c6f8e2b8e7f6e8f0b6f4c6f8e00')).to.equal(false);
  });

  it('rejects an Ethereum address with non-hex characters', () => {
    expect(isValidSigningIdentity('0xZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ')).to.equal(false);
  });

  it('rejects a public key, which the signature verifier accepts but no identity can hold', () => {
    expect(isValidSigningIdentity(
      '04a34b99f22c790c4e36b2b3c2c35a36db06226e41c692fc82b8b56ac1c540c5bd5b8dec5235a0fa8722476c7709c02559e3aa73aa03918ba2d492eea75abea235',
    )).to.equal(false);
  });

  it('rejects empty and non-string input', () => {
    expect(isValidSigningIdentity('')).to.equal(false);
    expect(isValidSigningIdentity(undefined)).to.equal(false);
    expect(isValidSigningIdentity(null)).to.equal(false);
    expect(isValidSigningIdentity(12345)).to.equal(false);
    expect(isValidSigningIdentity({})).to.equal(false);
  });
});
