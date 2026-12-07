import { assert, expect } from 'chai';
import { ValidationError, CODES } from '@runonflux/flux-spec';
import {
  buildPriceMessage,
  buildModifierMessage,
  buildRateMessage,
  buildOracleKeyMessage,
  buildUnclaimedPaymentMessage,
  buildGroupDefinition,
  buildGroupMembership,
  verifyPayload,
  buildOpReturnScript,
  unwrapOpReturnScript,
  buildBroadcastPlan,
  buildFromConfig,
  encodePriceBatched,
} from '../../../src/chain/payloadBuilder.js';

/**
 * The single entry unwrapOpReturnScript's ValidationError carries.
 * @param {Uint8Array} bytes
 * @returns {import('@runonflux/flux-spec').ErrorEntry}
 */
function scriptEntry(bytes) {
  try {
    unwrapOpReturnScript(bytes);
  } catch (err) {
    expect(err, `expected a ValidationError, got ${err}`).to.be.instanceOf(ValidationError);
    if (!(err instanceof ValidationError)) throw err;
    expect(err.errors).to.have.lengthOf(1);
    const [only] = err.errors;
    if (only === undefined) throw new Error('expected one entry');
    return only;
  }
  throw new Error('expected unwrapOpReturnScript to throw, but it returned');
}

describe('payloadBuilder', () => {
  describe('buildOpReturnScript', () => {
    it('wraps a short payload with OP_RETURN + direct push', () => {
      const payload = new Uint8Array([0x03, 0x01, 0x02]);
      const script = buildOpReturnScript(payload);
      expect(script[0]).to.equal(0x6a);
      expect(script[1]).to.equal(3);
      expect(Array.from(script.slice(2))).to.deep.equal([0x03, 0x01, 0x02]);
    });

    it('matches the oracle transaction script format', () => {
      const payload = new Uint8Array([0x03, 0x69, 0xef, 0xc3, 0x19, 0x00, 0x00, 0x02, 0xa0]);
      const script = buildOpReturnScript(payload);
      expect(script[0]).to.equal(0x6a);
      expect(script[1]).to.equal(9);
      expect(script.length).to.equal(11);
    });

    it('uses OP_PUSHDATA1 for payloads over 75 bytes', () => {
      const payload = new Uint8Array(80);
      const script = buildOpReturnScript(payload);
      expect(script[0]).to.equal(0x6a);
      expect(script[1]).to.equal(0x4c); // OP_PUSHDATA1
      expect(script[2]).to.equal(80);
      expect(script.length).to.equal(83);
    });
  });

  describe('unwrapOpReturnScript', () => {
    it('round-trips a direct-push payload', () => {
      const payload = new Uint8Array([0x02, 0x01, 0x8b, 0x6e, 0x02]);
      const unwrapped = unwrapOpReturnScript(buildOpReturnScript(payload));
      expect(Array.from(unwrapped)).to.deep.equal(Array.from(payload));
    });

    it('round-trips an OP_PUSHDATA1 payload (over 75 bytes)', () => {
      const payload = new Uint8Array(80).fill(0x02);
      const unwrapped = unwrapOpReturnScript(buildOpReturnScript(payload));
      expect(unwrapped.length).to.equal(80);
    });

    it('takes bytes only — the scriptHex-string convenience lives on verifyPayload', () => {
      // Hex-decoding an operator's argument and reading chain bytes want
      // different error classes, so they are two functions; the string path
      // is verifyPayload's.
      const built = buildPriceMessage({ cpuRate: 143000 });
      // @ts-expect-error a caller in plain JavaScript can pass a non-Uint8Array
      expect(() => unwrapOpReturnScript(built.scriptHex)).to.throw(TypeError, /Uint8Array/);
      const viaVerify = verifyPayload(built.scriptHex);
      assert(viaVerify.kind === 'price', viaVerify.kind);
      expect(viaVerify.fields.cpuRate).to.equal(143000);
      expect(viaVerify.byteLength).to.equal(built.bytes.length);
    });

    it('rejects input without a 0x6a lead byte', () => {
      expect(() => unwrapOpReturnScript(new Uint8Array([0x02, 0x01]))).to.throw('OP_RETURN');
      expect(scriptEntry(new Uint8Array([0x02, 0x01])).code).to.equal(CODES.MALFORMED_ENCODING);
    });

    it('rejects a script whose declared push length does not match', () => {
      expect(() => unwrapOpReturnScript(new Uint8Array([0x6a, 0x05, 0x01, 0x02]))).to.throw('mismatch');
      const entry = scriptEntry(new Uint8Array([0x6a, 0x05, 0x01, 0x02]));
      expect(entry.code).to.equal(CODES.PAYLOAD_LENGTH_MISMATCH);
      expect(entry.meta).to.deep.equal({ declared: 5, actual: 2 });
    });

    it('rejects a truncated OP_PUSHDATA1 script and an unsupported push opcode', () => {
      expect(scriptEntry(new Uint8Array([0x6a, 0x4c])).code)
        .to.equal(CODES.PAYLOAD_LENGTH_MISMATCH);
      // 0x4d is OP_PUSHDATA2 — a real script opcode we deliberately do not read.
      expect(scriptEntry(new Uint8Array([0x6a, 0x4d, 0x01, 0x00, 0x02])).code)
        .to.equal(CODES.MALFORMED_ENCODING);
    });
  });

  describe('scriptHex', () => {
    it('is present on all builder results', () => {
      const r1 = buildPriceMessage({ cpuRate: 3 });
      expect(r1.scriptHex).to.be.a('string');
      expect(r1.scriptHex.startsWith('6a')).to.be.true;

      const r2 = buildRateMessage({ fluxUsdPriceE4: 653 });
      expect(r2.scriptHex.startsWith('6a')).to.be.true;
      expect(r2.scriptHex).to.include('09');
    });
  });

  describe('buildPriceMessage', () => {
    it('returns bytes, byteLength, scriptHex, and summary', () => {
      const result = buildPriceMessage({ cpuRate: 143000, memoryRate: 48000 });
      expect(result.bytes).to.be.instanceOf(Uint8Array);
      expect(result.byteLength).to.equal(result.bytes.length);
      expect(result.scriptHex).to.be.a('string');
      expect(result.summary.type).to.equal('PriceMessage');
      expect(result.summary.versionByte).to.equal(0x02);
      expect(result.summary.fields.cpuRate).to.equal(143000);
    });

    it('annotates microdollar values as USD', () => {
      const result = buildPriceMessage({ cpuRate: 143000 });
      expect(result.summary.annotations['cpuRate']).to.include('$0.143000');
    });

    it('annotates minPriceFluxSats as satoshi', () => {
      const result = buildPriceMessage({ minPriceFluxSats: 1000000 });
      expect(result.summary.annotations['minPriceFluxSats']).to.include('satoshi');
    });

    it('warns when payload exceeds 80 bytes', () => {
      const fields = {
        httpLbFee: 999999999, tcpLbFee: 999999999, customDomainRate: 999999999,
        managedCertRate: 999999999, backendTlsFee: 999999999, stickySessionFee: 999999999,
        dataCenterFee: 999999999, geoRestrictFee: 999999999, encryptedSpecFee: 999999999,
        gracefulShutdownFee: 999999999, preStopFee: 999999999, telemetryFee: 999999999,
        meshFee: 999999999, contentBlobsFee: 999999999, dnsLbFee: 999999999, syncFee: 999999999,
      };
      const result = buildPriceMessage(fields);
      expect(result.byteLength).to.be.above(80);
      expect(result.summary.warnings.length).to.be.above(0);
    });
  });

  describe('encodePriceBatched', () => {
    // A full feature-fee schedule overflows one 80-byte OP_RETURN.
    const FULL_FEES = {
      httpLbFee: 100000, tcpLbFee: 100000, customDomainRate: 100000,
      managedCertRate: 100000, backendTlsFee: 100000, stickySessionFee: 100000,
      dataCenterFee: 100000, geoRestrictFee: 100000, encryptedSpecFee: 100000,
      gracefulShutdownFee: 100000, preStopFee: 100000, telemetryFee: 100000,
      meshFee: 100000, contentBlobsFee: 100000, dnsLbFee: 100000, syncFee: 100000,
      networkSharingFee: 100000,
    };

    it('returns a single message when the fields already fit', () => {
      const batches = encodePriceBatched({ cpuRate: 142857, memoryRate: 47619 });
      expect(batches).to.have.lengthOf(1);
      expect(batches[0]?.byteLength).to.be.at.most(80);
    });

    it('splits a too-large fee schedule into multiple <=80-byte messages', () => {
      expect(buildPriceMessage(FULL_FEES).byteLength).to.be.above(80); // sanity: one message overflows
      const batches = encodePriceBatched(FULL_FEES);
      expect(batches.length).to.be.above(1);
      for (const b of batches) expect(b.byteLength).to.be.at.most(80);
    });

    it('preserves every tag exactly once across the batches', () => {
      /** @type {Record<string, number>} */
      const seen = {};
      for (const b of encodePriceBatched(FULL_FEES)) {
        for (const [k, v] of Object.entries(b.summary.fields)) {
          expect(seen, `tag ${k} appears in more than one batch`).to.not.have.property(k);
          seen[k] = v;
        }
      }
      expect(seen).to.deep.equal(FULL_FEES);
    });

    it('each batch decodes back to its own fields (round-trip)', () => {
      for (const b of encodePriceBatched(FULL_FEES)) {
        const verified = verifyPayload(b.bytes);
        assert(verified.kind === 'price', verified.kind);
        expect(verified.fields).to.deep.equal(b.summary.fields);
      }
    });

    it('rejects an empty field set and an unknown field', () => {
      expect(() => encodePriceBatched({})).to.throw(/at least one/);
      // @ts-expect-error a caller in plain JavaScript can pass a field name no message defines
      expect(() => encodePriceBatched({ bogusFee: 1 })).to.throw(/unknown price field/);
    });
  });

  describe('buildModifierMessage', () => {
    it('returns correct summary for duration discounts', () => {
      const result = buildModifierMessage({
        durationBucket1MinSeconds: 7776000,
        durationBucket1DiscountBp: 300,
        durationBucket2MinSeconds: 15552000,
        durationBucket2DiscountBp: 600,
        durationBucket3MinSeconds: 31536000,
        durationBucket3DiscountBp: 1200,
        fiatMarkupBp: 500,
      });
      expect(result.summary.type).to.equal('PriceModifierMessage');
      expect(result.summary.annotations['durationBucket1MinSeconds']).to.include('90 days');
      expect(result.summary.annotations['durationBucket1DiscountBp']).to.equal('3%');
      expect(result.summary.annotations['fiatMarkupBp']).to.equal('5%');
    });

    it('annotates instance tier breakpoints and surcharges', () => {
      const result = buildModifierMessage({
        instanceTier1Breakpoint: 10,
        instanceTier1SurchargeBp: 500,
        instanceTier2Breakpoint: 25,
        instanceTier2SurchargeBp: 1000,
        instanceTier3Breakpoint: 50,
        instanceTier3SurchargeBp: 1500,
      });
      expect(result.summary.annotations['instanceTier1Breakpoint']).to.include('instances');
      expect(result.summary.annotations['instanceTier1SurchargeBp']).to.include('surcharge');
    });

    it('renders a fractional-percent basis-points value (530 -> 5.3%)', () => {
      const result = buildModifierMessage({ updateDiscountBp: 530 });
      expect(result.summary.annotations['updateDiscountBp']).to.equal('5.3%');
    });
  });

  describe('buildRateMessage', () => {
    it('defaults timestamp to now', () => {
      const before = Math.floor(Date.now() / 1000);
      const result = buildRateMessage({ fluxUsdPriceE4: 653 });
      const after = Math.floor(Date.now() / 1000);
      expect(result.summary.timestamp).to.be.at.least(before);
      expect(result.summary.timestamp).to.be.at.most(after);
    });

    it('accepts explicit timestamp', () => {
      const result = buildRateMessage({ fluxUsdPriceE4: 653, timestamp: 1700000000 });
      expect(result.summary.timestamp).to.equal(1700000000);
    });

    it('annotates USD per FLUX', () => {
      const result = buildRateMessage({ fluxUsdPriceE4: 653 });
      expect(result.summary.usdPerFlux).to.equal('$0.0653');
    });

    it('produces a 9-byte payload', () => {
      const result = buildRateMessage({ fluxUsdPriceE4: 577 });
      expect(result.byteLength).to.equal(9);
    });
  });

  describe('buildOracleKeyMessage', () => {
    const FIXTURE_PUBKEY = new Uint8Array(33);
    FIXTURE_PUBKEY[0] = 0x02;
    FIXTURE_PUBKEY.fill(0xab, 1);

    it('accepts Uint8Array pubkey, with the role by its byte', () => {
      const result = buildOracleKeyMessage({ pubkey: FIXTURE_PUBKEY, role: 0x01 });
      expect(result.byteLength).to.equal(35);
      expect(result.summary.type).to.equal('OracleKeyMessage');
      expect(result.summary.role).to.equal('oracle');
    });

    it('accepts hex string pubkey, with the role by its name', () => {
      const hex = '02' + 'ab'.repeat(32);
      const result = buildOracleKeyMessage({ pubkey: hex, role: 'availability' });
      expect(result.byteLength).to.equal(35);
      expect(result.summary.pubkeyHex).to.equal(hex);
      expect(result.summary.role).to.equal('availability');
      expect(result.bytes[1]).to.equal(0x02);
    });

    it('needs a role', () => {
      // @ts-expect-error a caller in plain JavaScript can omit the role
      expect(() => buildOracleKeyMessage({ pubkey: FIXTURE_PUBKEY })).to.throw(/role must be a value of ROLE/);
      expect(() => buildOracleKeyMessage({ pubkey: FIXTURE_PUBKEY, role: 'monitor' })).to.throw(TypeError, /no role is named/);
    });
  });

  describe('buildUnclaimedPaymentMessage', () => {
    it('names the hash, from hex or from bytes', () => {
      const hex = 'ab'.repeat(32);
      const fromHex = buildUnclaimedPaymentMessage({ hash: hex });
      expect(fromHex.byteLength).to.equal(33);
      expect(fromHex.summary).to.deep.include({ type: 'UnclaimedPaymentMessage', versionByte: 0x06, hashHex: hex });
      const fromBytes = buildUnclaimedPaymentMessage({ hash: new Uint8Array(32).fill(0xab) });
      expect(fromBytes.bytes).to.deep.equal(fromHex.bytes);
    });

    it('round-trips through verifyPayload', () => {
      const hex = 'cd'.repeat(32);
      const verified = verifyPayload(buildUnclaimedPaymentMessage({ hash: hex }).bytes);
      assert(verified.kind === 'unclaimed-payment', verified.kind);
      expect(verified.hashHex).to.equal(hex);
    });
  });

  describe('buildGroupDefinition', () => {
    it('accepts grants object', () => {
      const result = buildGroupDefinition({
        groupId: 0,
        grants: { telemetry: true, mesh: true },
      });
      expect(result.byteLength).to.equal(8);
      expect(result.summary.features).to.include('telemetry');
      expect(result.summary.features).to.include('mesh');
    });

    it('accepts raw bitmap', () => {
      const result = buildGroupDefinition({ groupId: 1, grants: 0xff00, action: 'upsert' });
      expect(result.summary.bitmap).to.equal(0xff00);
    });

    it('defaults action to upsert', () => {
      const result = buildGroupDefinition({ groupId: 0, grants: {} });
      expect(result.summary.action).to.equal('upsert');
    });

    it('rejects a child grant without its parent', () => {
      expect(() => buildGroupDefinition({ groupId: 0, grants: { managedCerts: true } }))
        .to.throw(/managedCerts/);
    });

    it('accepts a child grant alongside its parent', () => {
      expect(() => buildGroupDefinition({ groupId: 0, grants: { managedCerts: true, httpLb: true } }))
        .to.not.throw();
    });

    it('rejects a requires-any grant without any host', () => {
      expect(() => buildGroupDefinition({ groupId: 0, grants: { customDomains: true } }))
        .to.throw(/customDomains/);
    });

    it('accepts a requires-any grant with one host', () => {
      expect(() => buildGroupDefinition({ groupId: 0, grants: { customDomains: true, tcpLb: true } }))
        .to.not.throw();
    });
  });

  describe('buildGroupMembership', () => {
    it('accepts address strings', () => {
      const result = buildGroupMembership({
        groupId: 1,
        fluxids: ['0xdeadbeef00112233445566778899aabbccddeeff'],
      });
      expect(result.summary.fluxidCount).to.equal(1);
      expect(result.summary.type).to.equal('PolicyGroupMessage');
      expect(result.summary.subtype).to.equal('membership');
    });

    it('defaults action to upsert', () => {
      const result = buildGroupMembership({
        groupId: 1,
        fluxids: ['0xdeadbeef00112233445566778899aabbccddeeff'],
      });
      expect(result.summary.action).to.equal('upsert');
    });
  });

  describe('verifyPayload', () => {
    it('round-trips a PriceMessage', () => {
      const built = buildPriceMessage({ cpuRate: 143000, storageRate: 19000 });
      const verified = verifyPayload(built.bytes);
      assert(verified.kind === 'price', verified.kind);
      expect(verified.fields.cpuRate).to.equal(143000);
      expect(verified.fields.storageRate).to.equal(19000);
      expect(verified.annotations['cpuRate']).to.include('$0.143000');
    });

    it('round-trips a PriceModifierMessage', () => {
      const built = buildModifierMessage({ fiatMarkupBp: 500 });
      const verified = verifyPayload(built.bytes);
      assert(verified.kind === 'price-modifier', verified.kind);
      expect(verified.fields.fiatMarkupBp).to.equal(500);
      expect(verified.annotations['fiatMarkupBp']).to.equal('5%');
    });

    it('round-trips a RateMessage', () => {
      const built = buildRateMessage({ fluxUsdPriceE4: 653, timestamp: 1700000000 });
      const verified = verifyPayload(built.bytes);
      assert(verified.kind === 'rate', verified.kind);
      expect(verified.fluxUsdPriceE4).to.equal(653);
      expect(verified.usdPerFlux).to.equal('$0.0653');
      expect(verified.timestampIso).to.include('2023-11-14');
    });

    it('round-trips an OracleKeyMessage', () => {
      const pubkey = new Uint8Array(33);
      pubkey[0] = 0x03;
      pubkey.fill(0xcd, 1);
      const built = buildOracleKeyMessage({ pubkey, role: 'availability' });
      const verified = verifyPayload(built.bytes);
      assert(verified.kind === 'oracle-key', verified.kind);
      expect(verified.role).to.equal('availability');
      expect(verified.pubkeyPrefix).to.equal('odd');
    });

    it('round-trips a PolicyGroupMessage definition', () => {
      const built = buildGroupDefinition({ groupId: 0, grants: { telemetry: true } });
      const verified = verifyPayload(built.bytes);
      assert(verified.kind === 'policy-group', verified.kind);
      assert(verified.subtype === 'definition', verified.subtype);
      expect(verified.features).to.include('telemetry');
    });

    it('round-trips a PolicyGroupMessage membership', () => {
      const built = buildGroupMembership({
        groupId: 1,
        fluxids: ['0xdeadbeef00112233445566778899aabbccddeeff'],
      });
      const verified = verifyPayload(built.bytes);
      assert(verified.kind === 'policy-group', verified.kind);
      assert(verified.subtype === 'membership', verified.subtype);
      expect(verified.fluxidCount).to.equal(1);
    });

    it('accepts hex string input', () => {
      const built = buildRateMessage({ fluxUsdPriceE4: 577, timestamp: 1700000000 });
      let hex = '';
      for (const b of built.bytes) hex += b.toString(16).padStart(2, '0');
      const verified = verifyPayload(hex);
      assert(verified.kind === 'rate', verified.kind);
      expect(verified.fluxUsdPriceE4).to.equal(577);
    });

    it('accepts the OP_RETURN scriptHex it emits, for every message type', () => {
      const built = [
        buildPriceMessage({ cpuRate: 143000, storageRate: 19000 }),
        buildModifierMessage({ fiatMarkupBp: 500 }),
        buildRateMessage({ fluxUsdPriceE4: 653, timestamp: 1700000000 }),
        buildOracleKeyMessage({ pubkey: new Uint8Array(33).fill(0x02), role: 'oracle' }),
        buildUnclaimedPaymentMessage({ hash: new Uint8Array(32).fill(0x5a) }),
        buildGroupDefinition({ groupId: 0, grants: { telemetry: true } }),
        buildGroupMembership({ groupId: 1, fluxids: ['0xdeadbeef00112233445566778899aabbccddeeff'] }),
      ];
      for (const b of built) {
        const fromScript = verifyPayload(b.scriptHex);
        const fromPayload = verifyPayload(b.bytes);
        expect(fromScript).to.deep.equal(fromPayload);
      }
    });
  });

  describe('buildBroadcastPlan', () => {
    const config = {
      price: { cpuRate: 143000, storageRate: 19000 },
      oracleKey: { pubkey: `03${'a9'.repeat(32)}` },
      modifier: { fiatMarkupBp: 500 },
      groups: [
        { groupId: 0, grants: { telemetry: true } },
        { groupId: 1, grants: { mesh: true }, fluxids: ['0xdeadbeef00112233445566778899aabbccddeeff'] },
      ],
    };

    // The committed launch configs ship an empty list to be filled in at
    // launch. A plan built from one would read as complete and grant to
    // nobody; a group with no membership by design omits the key instead.
    it('refuses a group whose fluxids list is empty', () => {
      const unfilled = { ...config, groups: [{ groupId: 1, grants: { mesh: true }, fluxids: [] }] };
      expect(() => buildBroadcastPlan(unfilled)).to.throw(/group 1 has an empty fluxids list/);
      expect(() => buildFromConfig(unfilled)).to.throw(/group 1 has an empty fluxids list/);
    });

    it('orders the foundation messages and numbers them sequentially', () => {
      const plan = buildBroadcastPlan(config);
      expect(plan.sender).to.include('Foundation multisig');
      expect(plan.steps.map((s) => s.message)).to.deep.equal([
        'PriceMessage',
        'OracleKeyMessage',
        'PriceModifierMessage',
        'PolicyGroup g0 definition',
        'PolicyGroup g1 definition',
        'PolicyGroup g1 membership',
      ]);
      expect(plan.steps.map((s) => s.step)).to.deep.equal([1, 2, 3, 4, 5, 6]);
    });

    it('carries both hex forms and a matching byte length per step', () => {
      const plan = buildBroadcastPlan(config);
      for (const s of plan.steps) {
        expect(s.scriptHex.startsWith('6a')).to.be.true;
        expect(s.scriptHex).to.include(s.payloadHex);
        expect(s.byteLength).to.equal(s.payloadHex.length / 2);
      }
    });

    it('names each step by the kind its own payload decodes to', () => {
      const plan = buildBroadcastPlan(config);
      for (const s of plan.steps) {
        expect(s.kind, s.id).to.equal(verifyPayload(s.payloadHex).kind);
      }
    });

    it('spells out the decoded contents of each payload', () => {
      const plan = buildBroadcastPlan(config);
      const byId = Object.fromEntries(plan.steps.map((s) => [s.id, s]));
      const price = byId['price'];
      assert(price?.kind === 'price', price?.kind);
      expect(price.contents.fields.cpuRate).to.equal(143000);
      expect(price.contents.annotations['cpuRate']).to.include('$0.143000');
      const oracleKey = byId['oracleKey'];
      assert(oracleKey?.kind === 'oracle-key', oracleKey?.kind);
      expect(oracleKey.contents.pubkeyHex).to.have.lengthOf(66);
      expect(oracleKey.contents.role, 'the config\'s oracleKey is the oracle\'s').to.equal('oracle');
      const definition = byId['group-1-definition'];
      assert(definition?.kind === 'policy-group' && definition.contents.subtype === 'definition');
      expect(definition.contents.features).to.include('mesh');
      const membership = byId['group-1-membership'];
      assert(membership?.kind === 'policy-group' && membership.contents.subtype === 'membership');
      expect(membership.contents.fluxidCount).to.equal(1);
      // the redundant step-level keys are not duplicated inside contents
      expect(byId['price']?.contents).to.not.have.any.keys('type', 'versionByte', 'warnings');
    });

    it('records the real dependency edges', () => {
      const plan = buildBroadcastPlan(config);
      const byId = Object.fromEntries(plan.steps.map((s) => [s.id, s]));
      expect(byId['price']?.dependsOn).to.deep.equal([]);
      expect(byId['modifier']?.dependsOn).to.deep.equal(['price']);
      expect(byId['group-1-membership']?.dependsOn).to.deep.equal(['group-1-definition']);
    });

    it('splits an over-80-byte price block across price/price-2 steps', () => {
      const fullFees = {
        cpuRate: 142857, memoryRate: 47619, storageRate: 19048,
        httpLbFee: 500000, tcpLbFee: 1900000, customDomainRate: 200000, managedCertRate: 100000,
        backendTlsFee: 300000, stickySessionFee: 100000, dataCenterFee: 2000000, geoRestrictFee: 500000,
        encryptedSpecFee: 400000, gracefulShutdownFee: 300000, preStopFee: 200000, telemetryFee: 500000,
        meshFee: 1000000, contentBlobsFee: 300000, dnsLbFee: 1900000, syncFee: 200000, networkSharingFee: 100000,
      };
      const plan = buildBroadcastPlan({ price: fullFees });
      const priceSteps = plan.steps.filter((s) => s.message === 'PriceMessage');
      expect(priceSteps.length).to.be.above(1);
      expect(priceSteps[0]?.id).to.equal('price');
      expect(priceSteps[1]?.id).to.equal('price-2');
      for (const s of priceSteps) expect(s.byteLength).to.be.at.most(80);
    });

    it('excludes the oracle RateMessage even when the config carries one', () => {
      const plan = buildBroadcastPlan({ ...config, rate: { fluxUsdPriceE4: 653 } });
      expect(plan.steps.some((s) => s.versionByte === '0x03')).to.be.false;
      expect(plan.steps.some((s) => s.message.includes('Rate'))).to.be.false;
    });
  });
});

describe('hex decoding of an operator-supplied argument', () => {
  // Reached only through the string convenience on verifyPayload — chain bytes
  // never arrive as a string. It is still INPUT: the user is an operator at a
  // terminal rather than a sender on chain, and the CLI has to tell "you typed
  // it wrong" (exit 2) apart from "we are broken" (exit 1).
  it('reports an odd-length hex argument as malformed input', () => {
    try {
      verifyPayload('03ffa');
      expect.fail('an odd-length hex string should not decode');
    } catch (err) {
      expect(err).to.be.instanceOf(ValidationError);
      if (!(err instanceof ValidationError)) throw err;
      expect(err.errors[0]?.code).to.equal(CODES.MALFORMED_ENCODING);
      expect(err.errors[0]?.meta).to.deep.equal({ length: 5 });
    }
  });

  it('names the offending character and where it is', () => {
    try {
      verifyPayload('03zz');
      expect.fail('a non-hex character should not decode');
    } catch (err) {
      expect(err).to.be.instanceOf(ValidationError);
      if (!(err instanceof ValidationError)) throw err;
      expect(err.errors[0]?.code).to.equal(CODES.MALFORMED_ENCODING);
      expect(err.errors[0]?.meta).to.deep.equal({ character: 'z', index: 2 });
    }
  });

  // The other half of the split: a caller handing it the wrong KIND of thing is
  // our bug, not the operator's, and must not read as a validation failure.
  it('leaves a non-string argument as a bare TypeError', () => {
    try {
      // @ts-expect-error a caller in plain JavaScript can pass a non-string, non-Uint8Array argument
      verifyPayload(12345);
      expect.fail('a number is not a payload');
    } catch (err) {
      expect(err).to.not.be.instanceOf(ValidationError);
      expect(err).to.be.instanceOf(TypeError);
    }
  });
});
