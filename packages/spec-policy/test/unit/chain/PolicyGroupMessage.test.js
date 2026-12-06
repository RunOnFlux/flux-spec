import { expect } from 'chai';
import { ValidationError, CODES } from '@runonflux/flux-spec';
import {
  parse,
  encodeDefinition,
  encodeMembership,
  encodeFluxid,
  POLICY_GROUP_VERSION_BYTE,
  SUBTYPE,
  GROUP_ACTION,
  ADDR_TYPE,
  DEFAULT_GROUP_ID,
} from '../../../src/chain/PolicyGroupMessage.js';

const FIXTURE_BTC_FLUXID = new Uint8Array([
  0x1c, 0xb8,
  0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99,
  0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff, 0x01, 0x02, 0x03,
]);

const FIXTURE_ETH_FLUXID = new Uint8Array([
  0xde, 0xad, 0xbe, 0xef, 0x00, 0x11, 0x22, 0x33, 0x44, 0x55,
  0x66, 0x77, 0x88, 0x99, 0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff,
]);

/**
 * @param {Uint8Array} bytes
 * @returns {import('../../../src/chain/types.js').ParsedDefinition}
 */
function parseDefinition(bytes) {
  const parsed = parse(bytes);
  if (parsed.subtype !== 'definition') throw new Error(`expected a definition, got ${parsed.subtype}`);
  return parsed;
}

/**
 * @param {Uint8Array} bytes
 * @returns {import('../../../src/chain/types.js').ParsedMembership}
 */
function parseMembership(bytes) {
  const parsed = parse(bytes);
  if (parsed.subtype !== 'membership') throw new Error(`expected a membership, got ${parsed.subtype}`);
  return parsed;
}

describe('PolicyGroupMessage', () => {
  it('refuses an action named for something every object carries, as any unknown action', () => {
    for (const action of ['toString', 'constructor', '__proto__']) {
      // @ts-expect-error a caller in plain JavaScript can pass any action name
      expect(() => encodeDefinition({ groupId: 1, bitmap: 0, action }), action).to.throw(/unknown action name/);
    }
  });

  describe('definition round-trip', () => {
    it('encodes and parses a group definition', () => {
      // bits 18 (contentBlobs) + 19 (telemetry) — parentless features, so the
      // bitmap is valid on its own.
      const bytes = encodeDefinition({ groupId: 1, bitmap: 0x000C0000, action: 'upsert' });
      expect(bytes.length).to.equal(8);
      expect(bytes[0]).to.equal(POLICY_GROUP_VERSION_BYTE);
      expect(bytes[1]).to.equal(SUBTYPE.definition);

      const parsed = parseDefinition(bytes);
      expect(parsed.subtype).to.equal('definition');
      expect(parsed.groupId).to.equal(1);
      expect(parsed.bitmap).to.equal(0x000C0000);
      expect(parsed.action).to.equal('upsert');
    });

    it('handles the default group (id 0)', () => {
      const bytes = encodeDefinition({ groupId: DEFAULT_GROUP_ID, bitmap: 0, action: 'upsert' });
      const parsed = parse(bytes);
      expect(parsed.groupId).to.equal(0);
    });

    it('round-trips a delete action', () => {
      const bytes = encodeDefinition({ groupId: 5, bitmap: 0, action: 'delete' });
      const parsed = parse(bytes);
      expect(parsed.action).to.equal('delete');
    });

    it('parse tolerates a full 32-bit bitmap (forward-compat: unknown/future bits on read)', () => {
      // encode is strict (rejects unallocated bits, below), but parse must
      // tolerate a bitmap a newer node set with bits this version doesn't know.
      const bytes = new Uint8Array(8);
      bytes[0] = POLICY_GROUP_VERSION_BYTE;
      bytes[1] = SUBTYPE.definition;
      bytes[2] = 0;
      new DataView(bytes.buffer).setUint32(3, 0xffffffff, true);
      bytes[7] = GROUP_ACTION.upsert;
      const parsed = parseDefinition(bytes);
      expect(parsed.bitmap).to.equal(0xffffffff);
    });

    it('rejects encoding a bitmap that sets an unallocated bit', () => {
      // Features live at bits 8-24; bit 0 (and a future bit 25) are unallocated.
      // A typo'd bootstrap bitmap must not silently grant a non-existent feature.
      expect(() => encodeDefinition({ groupId: 0, bitmap: 0x1, action: 'upsert' }))
        .to.throw(/unallocated bit/);
      expect(() => encodeDefinition({ groupId: 0, bitmap: 1 << 25, action: 'upsert' }))
        .to.throw(/unallocated bit/);
    });

    it('accepts a bitmap of only allocated feature bits', () => {
      // bits 17 (networkSharing) + 18 (contentBlobs) + 24 (appRelationships —
      // networkSharing's parent, required for the child grant to encode)
      expect(() => encodeDefinition({ groupId: 0, bitmap: 0x01060000, action: 'upsert' }))
        .to.not.throw();
    });

    it('rejects a child feature granted without its parent', () => {
      // managedCerts (bit 12) is a child of httpLb (bit 8); granting the child
      // alone gates nothing — the consumer still denies it.
      expect(() => encodeDefinition({ groupId: 0, bitmap: 1 << 12, action: 'upsert' }))
        .to.throw(RangeError, /managedCerts/);
    });

    it('accepts a child feature granted alongside its parent', () => {
      // managedCerts (12) + httpLb (8)
      expect(() => encodeDefinition({ groupId: 0, bitmap: (1 << 12) | (1 << 8), action: 'upsert' }))
        .to.not.throw();
    });

    it('rejects a requires-any feature granted without any host', () => {
      // customDomains (bit 11) needs httpLb (8) or tcpLb (9); neither set here.
      expect(() => encodeDefinition({ groupId: 0, bitmap: 1 << 11, action: 'upsert' }))
        .to.throw(RangeError, /customDomains/);
    });

    it('accepts a requires-any feature granted with one host', () => {
      // customDomains (11) + tcpLb (9)
      expect(() => encodeDefinition({ groupId: 0, bitmap: (1 << 11) | (1 << 9), action: 'upsert' }))
        .to.not.throw();
    });
  });

  describe('membership batch round-trip', () => {
    it('encodes and parses a single Bitcoin fluxid', () => {
      const bytes = encodeMembership({
        groupId: 1,
        fluxids: [{ type: ADDR_TYPE.bitcoin, bytes: FIXTURE_BTC_FLUXID }],
        action: 'upsert',
      });
      expect(bytes[0]).to.equal(POLICY_GROUP_VERSION_BYTE);
      expect(bytes[1]).to.equal(SUBTYPE.membership);

      const parsed = parseMembership(bytes);
      expect(parsed.subtype).to.equal('membership');
      expect(parsed.groupId).to.equal(1);
      expect(parsed.action).to.equal('upsert');
      expect(parsed.fluxids).to.have.length(1);
      expect(parsed.fluxids[0]?.addrType).to.equal(ADDR_TYPE.bitcoin);
      expect(parsed.fluxids[0]?.addrTypeName).to.equal('bitcoin');
      expect(parsed.fluxids[0]?.bytes).to.deep.equal(FIXTURE_BTC_FLUXID);
    });

    it('encodes and parses a single Ethereum fluxid', () => {
      const bytes = encodeMembership({
        groupId: 2,
        fluxids: [{ type: ADDR_TYPE.ethereum, bytes: FIXTURE_ETH_FLUXID }],
        action: 'delete',
      });
      const parsed = parseMembership(bytes);
      expect(parsed.fluxids).to.have.length(1);
      expect(parsed.fluxids[0]?.addrType).to.equal(ADDR_TYPE.ethereum);
      expect(parsed.fluxids[0]?.bytes).to.deep.equal(FIXTURE_ETH_FLUXID);
      expect(parsed.action).to.equal('delete');
    });

    it('encodes and parses a batch of 3 Bitcoin fluxids', () => {
      const fluxid2 = new Uint8Array(21).fill(0xaa);
      const fluxid3 = new Uint8Array(21).fill(0xbb);
      const bytes = encodeMembership({
        groupId: 1,
        fluxids: [
          { type: ADDR_TYPE.bitcoin, bytes: FIXTURE_BTC_FLUXID },
          { type: ADDR_TYPE.bitcoin, bytes: fluxid2 },
          { type: ADDR_TYPE.bitcoin, bytes: fluxid3 },
        ],
        action: 'upsert',
      });
      // 4 header + 3 * (1 type + 21 addr) = 4 + 66 = 70 bytes
      expect(bytes.length).to.equal(70);
      expect(bytes.length).to.be.at.most(80);

      const parsed = parseMembership(bytes);
      expect(parsed.fluxids).to.have.length(3);
    });

    it('encodes mixed Bitcoin and Ethereum fluxids', () => {
      const bytes = encodeMembership({
        groupId: 1,
        fluxids: [
          { type: ADDR_TYPE.bitcoin, bytes: FIXTURE_BTC_FLUXID },
          { type: ADDR_TYPE.ethereum, bytes: FIXTURE_ETH_FLUXID },
        ],
        action: 'upsert',
      });
      const parsed = parseMembership(bytes);
      expect(parsed.fluxids).to.have.length(2);
      expect(parsed.fluxids[0]?.addrTypeName).to.equal('bitcoin');
      expect(parsed.fluxids[1]?.addrTypeName).to.equal('ethereum');
    });

    it('rejects empty fluxids array', () => {
      expect(() => encodeMembership({ groupId: 1, fluxids: [], action: 'upsert' }))
        .to.throw(/non-empty/);
    });

    it('rejects incomplete address in payload', () => {
      // Manually craft a truncated message
      const bytes = new Uint8Array([0x20, 0x02, 0x01, 0x01, ADDR_TYPE.bitcoin, 0x00]);
      expect(() => parse(bytes)).to.throw(/incomplete address/);
    });

    it('rejects unknown address type', () => {
      const bytes = new Uint8Array([0x20, 0x02, 0x01, 0x01, 0xff, ...new Uint8Array(21)]);
      expect(() => parse(bytes)).to.throw(/unknown address type/);
    });

    it('rejects membership with no fluxids', () => {
      // Header only, no fluxid entries
      const bytes = new Uint8Array([0x20, 0x02, 0x01, 0x01]);
      expect(() => parse(bytes)).to.throw(/no fluxids/);
    });
  });

  describe('encodeFluxid', () => {
    it('detects Ethereum addresses', () => {
      const result = encodeFluxid('0xdeadbeef00112233445566778899aabbccddeeff');
      expect(result.type).to.equal(ADDR_TYPE.ethereum);
      expect(result.bytes.length).to.equal(20);
      expect(result.bytes[0]).to.equal(0xde);
    });

    it('rejects invalid Ethereum address (wrong length)', () => {
      expect(() => encodeFluxid('0xdead')).to.throw(/not a valid signing identity/);
    });

    it('rejects empty string', () => {
      expect(() => encodeFluxid('')).to.throw(TypeError);
    });

    // Constructed here rather than taken from chain: these are identities, and
    // a test does not need a real owner's to make the point.
    const VALID = '121cwhd4G6ymrsVjuCD4PZb127AmPmyvSS';

    it('encodes a base58 identity as its whole payload', () => {
      const result = encodeFluxid(VALID);
      expect(result.type).to.equal(ADDR_TYPE.bitcoin);
      expect(result.bytes.length).to.equal(21);
      expect(result.bytes[0]).to.equal(0x00);
    });

    it('refuses a typo rather than encoding it as a different identity', () => {
      // One character. It base58-decodes to 25 bytes, and the 21 bytes it
      // yields are somebody else's.
      expect(() => encodeFluxid('111cwhd4G6ymrsVjuCD4PZb127AmPmyvSS'))
        .to.throw(/not a valid signing identity/);
    });

    it('refuses a typo in the checksum characters', () => {
      // This one yields the right payload but is not the address anyone holds;
      // the checksum says so.
      expect(() => encodeFluxid('121cwhd4G6ymrsVjuCD4PZb127AmNmyvSS'))
        .to.throw(/not a valid signing identity/);
    });

    it('refuses a P2SH address the rest of the library refuses', () => {
      // Decodes cleanly and has a valid checksum, but is not a signing identity.
      expect(() => encodeFluxid('31hANjYptKcgNw8JZtfZabsqqKRKak39vG'))
        .to.throw(/not a valid signing identity/);
    });
  });

  describe('parse errors', () => {
    it('rejects wrong version byte', () => {
      expect(() => parse(new Uint8Array([0x10, 0x01]))).to.throw(/version byte/);
    });

    it('rejects unknown subtype', () => {
      expect(() => parse(new Uint8Array([0x20, 0xff]))).to.throw(/unknown subtype/);
    });

    it('rejects too-short definition', () => {
      expect(() => parse(new Uint8Array([0x20, 0x01, 0x00]))).to.throw(/requires exactly 8 bytes/);
    });

    it('rejects a definition with bytes past its eighth', () => {
      const definition = encodeDefinition({ groupId: 7, bitmap: 0, action: GROUP_ACTION.upsert });
      const longer = new Uint8Array([...definition, 0x00]);
      expect(() => parse(longer)).to.throw(/requires exactly 8 bytes/);
    });

    it('rejects too-short buffer for header', () => {
      expect(() => parse(new Uint8Array([0x20]))).to.throw(/too short/);
    });
  });

  // Parse judges chain bytes, so every verdict is a ValidationError with a code
  // and — where a position is meaningful — the index of the offending fluxid.
  // Encode is handed values by the CLI and our bootstrap tooling, so it stays bare.
  describe('error class, codes and paths', () => {
    /**
     * @param {Uint8Array} bytes
     * @returns {import('@runonflux/flux-spec').ErrorEntry}
     */
    function entryOf(bytes) {
      try {
        parse(bytes);
      } catch (err) {
        expect(err, `expected a ValidationError, got ${err}`).to.be.instanceOf(ValidationError);
        if (!(err instanceof ValidationError)) throw err;
        expect(err.errors).to.have.lengthOf(1);
        const [only] = err.errors;
        if (only === undefined) throw new Error('expected one entry');
        return only;
      }
      throw new Error('expected parse to throw, but it returned');
    }

    it('codes the header, version and subtype verdicts', () => {
      expect(entryOf(new Uint8Array([0x20])).code).to.equal(CODES.PAYLOAD_LENGTH_MISMATCH);
      expect(entryOf(new Uint8Array([0x10, 0x01])).code).to.equal(CODES.VERSION_MISMATCH);

      const subtype = entryOf(new Uint8Array([0x20, 0xff]));
      expect(subtype.code).to.equal(CODES.INVALID_VALUE);
      expect(subtype.path).to.deep.equal(['subtype']);
      expect(subtype.value).to.equal(0xff);
    });

    it('codes a short definition body as PAYLOAD_LENGTH_MISMATCH', () => {
      const entry = entryOf(new Uint8Array([0x20, 0x01, 0x00]));
      expect(entry.code).to.equal(CODES.PAYLOAD_LENGTH_MISMATCH);
      expect(entry.meta).to.include({ expected: 8, actual: 3 });
    });

    it('points an unknown address type at the fluxid index it appeared in', () => {
      // One good bitcoin fluxid, then a 0xff type byte: index 1, not 0.
      const bytes = new Uint8Array([
        0x20, 0x02, 0x01, 0x01,
        ADDR_TYPE.bitcoin, ...new Uint8Array(21),
        0xff, ...new Uint8Array(21),
      ]);
      const entry = entryOf(bytes);
      expect(entry.code).to.equal(CODES.INVALID_VALUE);
      expect(entry.path).to.deep.equal(['fluxids', 1, 'addrType']);
      expect(entry.field).to.equal('fluxids[1].addrType');
      expect(entry.value).to.equal(0xff);
    });

    it('points an incomplete address at its fluxid index', () => {
      const bytes = new Uint8Array([0x20, 0x02, 0x01, 0x01, ADDR_TYPE.bitcoin, 0x00]);
      const entry = entryOf(bytes);
      expect(entry.code).to.equal(CODES.PAYLOAD_LENGTH_MISMATCH);
      expect(entry.path).to.deep.equal(['fluxids', 0]);
      expect(entry.meta).to.include({ expected: 21, actual: 1 });
    });

    it('codes a membership batch with no fluxids as MISSING_FIELD', () => {
      const entry = entryOf(new Uint8Array([0x20, 0x02, 0x01, 0x01]));
      expect(entry.code).to.equal(CODES.MISSING_FIELD);
      expect(entry.path).to.deep.equal(['fluxids']);
    });

    it('leaves the encode side bare — those are our own tooling bugs', () => {
      expect(() => encodeDefinition({ groupId: 0, bitmap: 0xff000000, action: 'upsert' }))
        .to.not.throw(ValidationError);
      expect(() => encodeMembership({ groupId: 1, fluxids: [], action: 'upsert' }))
        .to.not.throw(ValidationError);
      expect(() => encodeFluxid('0xdead')).to.not.throw(ValidationError);
      // base58Decode is reached only from encodeFluxid — an operator's address
      // string, never chain bytes — so it stays bare too.
      expect(() => encodeFluxid('0OIl')).to.not.throw(ValidationError);
    });
  });
});
