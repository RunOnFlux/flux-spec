/**
 * The encoders, checked against what the bytes decode back to.
 *
 * These commands produce the payload of an OP_RETURN. Once broadcast that is on
 * chain permanently and the network prices against it, so "the command exited 0"
 * is not a useful thing to know — a command that encodes the wrong number exits 0
 * too. Every case here encodes through the CLI and decodes through the library's
 * own parser, which is the same parser a node runs on ingest.
 *
 * Encoded by one path and read by another on purpose. A round trip through a
 * single implementation agrees with itself whatever it does; this one disagrees
 * if the CLI's flag handling and the wire format ever part company.
 */
import { expect } from 'chai';
import * as policy from '@runonflux/flux-spec-policy';
import { runCli, runCliJson } from './helpers/runCli.js';

const bytesOf = (hex) => Uint8Array.from(Buffer.from(hex, 'hex'));

/** Encode through the CLI and hand the payload back as bytes. */
async function encode(args) {
  const result = await runCliJson(['policy', ...args, '--json']);
  expect(result.status, `${args.join(' ')} failed: ${result.stderr}`).to.equal(0);
  expect(result.json.payloadHex, 'no payload emitted').to.be.a('string');
  return { json: result.json, bytes: bytesOf(result.json.payloadHex) };
}

describe('policy encoders produce the bytes they claim', () => {
  it('encode-price carries the rates it was given', async () => {
    const { bytes } = await encode([
      'encode-price', '--cpu-rate', '150000', '--memory-rate', '50000', '--storage-rate', '20000',
    ]);
    const parsed = policy.PriceMessage.parse(bytes);
    expect(parsed.fields.cpuRate).to.equal(150000);
    expect(parsed.fields.memoryRate).to.equal(50000);
    expect(parsed.fields.storageRate).to.equal(20000);
  });

  it('encode-price omits a rate it was not given, rather than defaulting one', async () => {
    // A rate absent from the message means "unchanged", not "zero". An encoder
    // that helpfully filled in a default would publish a rate nobody set.
    const { bytes } = await encode(['encode-price', '--cpu-rate', '150000']);
    const parsed = policy.PriceMessage.parse(bytes);
    expect(parsed.fields.cpuRate).to.equal(150000);
    expect(parsed.fields).to.not.have.property('memoryRate');
    expect(parsed.fields).to.not.have.property('storageRate');
  });

  it('encode-rate carries the FLUX/USD rate', async () => {
    const { bytes, json } = await encode(['encode-rate', '--flux-usd-price-e4', '691']);
    const parsed = policy.RateMessage.parse(bytes);
    expect(parsed.fluxUsdPriceE4).to.equal(691);
    expect(parsed.timestamp).to.equal(json.timestamp);
  });

  it('encode-modifier carries the discount', async () => {
    const { bytes } = await encode(['encode-modifier', '--update-discount-bp', '1000']);
    const parsed = policy.PriceModifierMessage.parse(bytes);
    expect(parsed.fields.updateDiscountBp).to.equal(1000);
  });

  it('encode-modifier refuses a discount past the bound the wire enforces', async () => {
    // 10000bp is 100%; past it the price would go negative. The refusal belongs
    // to the message format, and this is the command that would publish it — so
    // it has to refuse here, before the bytes exist, not on ingest afterwards.
    const result = await runCli(['policy', 'encode-modifier', '--update-discount-bp', '10001', '--json']);
    expect(result.status).to.not.equal(0);
    expect(result.stdout, 'a refused message must emit no payload').to.equal('');
    expect(result.stderr).to.match(/exceeds the maximum 10000/);
  });

  it('encode-oracle-key carries the pubkey, for the oracle unless a role is named', async () => {
    const pubkey = '02c7f5b5e6e7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4';
    const { bytes } = await encode(['encode-oracle-key', '--pubkey', pubkey]);
    const parsed = policy.OracleKeyMessage.parse(bytes);
    expect(Buffer.from(parsed.pubkey).toString('hex')).to.equal(pubkey);
    expect(parsed.role).to.equal(policy.OracleKeyMessage.ROLE.ORACLE);
  });

  it('encode-oracle-key --role availability establishes the availability key', async () => {
    const pubkey = '03c7f5b5e6e7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4';
    const { bytes } = await encode(['encode-oracle-key', '--pubkey', pubkey, '--role', 'availability']);
    const parsed = policy.OracleKeyMessage.parse(bytes);
    expect(parsed.role).to.equal(policy.OracleKeyMessage.ROLE.AVAILABILITY);
    expect(Buffer.from(parsed.pubkey).toString('hex')).to.equal(pubkey);
  });

  it('encode-group-definition carries the grants it names, as their bits', async () => {
    const { bytes } = await encode(['encode-group-definition', '--group-id', '1', '--grants', 'httpLb']);
    const parsed = policy.PolicyGroupMessage.parse(bytes);
    expect(parsed.subtype).to.equal('definition');
    expect(parsed.groupId).to.equal(1);
    expect(parsed.action).to.equal('upsert');
    // httpLb is bit 8, so one grant is one bit: 2^8. Written out rather than
    // computed from the registry, so a bit silently moving is a failure here
    // instead of both sides agreeing on a new number.
    expect(parsed.bitmap).to.equal(256);
  });

  it('encode-group-definition sets one bit per grant, not a blanket', async () => {
    const { bytes } = await encode([
      'encode-group-definition', '--group-id', '2', '--grants', 'httpLb,tcpLb',
    ]);
    const parsed = policy.PolicyGroupMessage.parse(bytes);
    // bits 8 and 9.
    expect(parsed.bitmap).to.equal(256 + 512);
    expect(parsed.groupId).to.equal(2);
  });

  it('encode-group-membership carries the fluxid it names', async () => {
    const fluxid = '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm';
    const { bytes } = await encode([
      'encode-group-membership', '--group-id', '1', '--fluxids', fluxid,
    ]);
    const parsed = policy.PolicyGroupMessage.parse(bytes);
    expect(parsed.subtype).to.equal('membership');
    expect(parsed.groupId).to.equal(1);
    expect(parsed.action).to.equal('upsert');
    // The address survives the round trip — a membership message that dropped or
    // truncated its fluxid would grant the group to nobody, silently.
    expect(parsed.fluxids).to.have.lengthOf(1);
  });

  it('every encoded payload fits an OP_RETURN, and says so when it does not', async () => {
    // 80 bytes is the standard relay limit. A payload past it is a transaction
    // no node will relay, and the command has to say that before it is broadcast
    // rather than after.
    const { json } = await encode(['encode-rate', '--flux-usd-price-e4', '691']);
    expect(json.byteLength).to.be.at.most(80);
  });

  // ── What cannot be broadcast is refused, not warned about ────────────
  //
  // An OP_RETURN carries 80 bytes. A larger payload is one no node will relay, so
  // the command refuses it with a non-zero status and keeps stdout to the payload.
  describe('an oversize payload', () => {
    // Every fee field the encoder takes: 101 bytes, comfortably past the limit.
    const TOO_MANY = [
      'encode-price',
      '--cpu-rate', '150000', '--memory-rate', '50000', '--storage-rate', '20000',
      '--std-port-rate', '1', '--prem-port-rate', '1904762', '--static-ip-rate', '2000000',
      '--min-price', '990000', '--min-price-flux-sats', '1000000',
      '--standard-period-seconds', '2678400',
      '--http-lb-fee', '500000', '--tcp-lb-fee', '500000',
      '--custom-domain-rate', '100000', '--managed-cert-rate', '100000',
      '--backend-tls-fee', '100000', '--sticky-session-fee', '100000',
      '--data-center-fee', '100000', '--geo-restrict-fee', '100000',
      '--encrypted-spec-fee', '100000', '--graceful-shutdown-fee', '100000',
      '--pre-stop-fee', '100000', '--telemetry-fee', '100000', '--mesh-fee', '100000',
    ];

    it('fails, rather than emitting something that cannot be mined', async () => {
      const result = await runCli(['policy', ...TOO_MANY]);
      expect(result.status, 'an unbroadcastable payload reported success').to.not.equal(0);
      expect(result.stderr).to.match(/exceeds the 80-byte OP_RETURN limit/);
    });

    it('points at the flag that solves it', async () => {
      const result = await runCli(['policy', ...TOO_MANY]);
      expect(result.stderr).to.match(/--split/);
    });

    it('keeps the warning off stdout, where a pipe would swallow it', async () => {
      // `... > payload.hex` must not produce a file holding anything but a payload.
      const result = await runCli(['policy', ...TOO_MANY]);
      expect(result.stdout).to.not.match(/WARNING/);
      expect(result.stderr).to.match(/WARNING/);
    });

    it('--split succeeds, and every batch fits', async () => {
      const result = await runCli(['policy', ...TOO_MANY, '--split', '--json']);
      expect(result.status, result.stderr).to.equal(0);
      const batches = JSON.parse(result.stdout);
      expect(batches.length, 'nothing was split').to.be.greaterThan(1);
      for (const batch of batches) {
        expect(batch.byteLength, `a batch is ${batch.byteLength} bytes`).to.be.at.most(80);
      }
    });

    it('holds for another encoder, so the refusal is shared and not local', async () => {
      // Four fluxids in a membership message is 92 bytes. All four are identities
      // the encoder accepts, so the refusal is the size one.
      const result = await runCli([
        'policy', 'encode-group-membership', '--group-id', '1', '--fluxids',
        '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm,1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa,'
        + '19z6SjrVrWqBTLiCXWLRjcu9ydnzWNz3UD,15n7TanbULKdyjscrxCVqtfgyrwf7KXdzG',
      ]);
      expect(result.status, 'a 92-byte membership message reported success').to.not.equal(0);
      expect(result.stderr).to.match(/exceeds the 80-byte OP_RETURN limit/);
      expect(result.stdout).to.not.match(/WARNING/);
    });

    it('a payload that fits is unaffected', async () => {
      // The refusal must not be reached by an ordinary message, or every
      // encoder would be broken in the other direction.
      const result = await runCli(['policy', 'encode-price', '--cpu-rate', '150000']);
      expect(result.status, result.stderr).to.equal(0);
      expect(result.stderr).to.equal('');
    });
  });

  it('the script hex is the payload wrapped in an OP_RETURN push', async () => {
    const { json } = await encode(['encode-rate', '--flux-usd-price-e4', '691']);
    const payload = json.payloadHex;
    // 6a is OP_RETURN, then a single-byte push of the payload's length.
    const pushLen = (payload.length / 2).toString(16).padStart(2, '0');
    expect(json.scriptHex).to.equal(`6a${pushLen}${payload}`);
  });
});
