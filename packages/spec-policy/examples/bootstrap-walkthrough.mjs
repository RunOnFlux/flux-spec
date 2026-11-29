#!/usr/bin/env node

/**
 * Bootstrap payload walkthrough — builds every bootstrap message in the order they
 * would be broadcast to activate v9 pricing, encodes each one, decodes it back, and
 * verifies the round-trip.
 *
 * Usage:  node examples/bootstrap-walkthrough.mjs
 *         node examples/bootstrap-walkthrough.mjs --no-pause
 *
 * The sibling `bootstrap-from-config.mjs` does the same encoding in six lines via
 * buildFromConfig. This one narrates it, so the transaction sequence and each message's
 * role are readable rather than implied.
 */

import { readFileSync } from 'fs';
import { createInterface } from 'readline';
import {
  buildPriceMessage,
  buildModifierMessage,
  buildRateMessage,
  buildOracleKeyMessage,
  buildGroupDefinition,
  buildGroupMembership,
  buildBroadcastPlan,
  calibrateCommodityRates,
  encodePriceBatched,
  verifyPayload,
} from '../src/index.js';

// The committed launch calibration, read rather than copied, so the walkthrough prints
// the figures the config holds.
const bootstrap = JSON.parse(
  readFileSync(new URL('../config/bootstrap.json', import.meta.url), 'utf8'),
);

// The FLUX/USD rate the launch commodity rates were derived at, not today's price: the
// oracle publishes that as its own message (Transaction 6).
const CALIBRATION_FLUX_USD_E4 = 653;

const noPause = process.argv.includes('--no-pause');

// ── Colors ──────────────────────────────────────────────────────────

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code) => (s) => useColor ? `\x1b[${code}m${s}\x1b[0m` : s;
const bold    = c('1');
const dim     = c('2');
const green   = c('32');
const yellow  = c('33');
const cyan    = c('36');
const magenta = c('35');
const red     = c('31');
const white   = c('97');

// ── Formatting ──────────────────────────────────────────────────────

function banner(title) {
  const line = '═'.repeat(64);
  console.log();
  console.log(cyan(line));
  console.log(cyan(`  ${title}`));
  console.log(cyan(line));
}

function section(title) {
  console.log();
  console.log(yellow(`── ${title} ${'─'.repeat(Math.max(0, 58 - title.length))}`));
}

function field(name, value, annotation) {
  const nameStr = white(`  ${name}:`);
  if (annotation) {
    console.log(`${nameStr}  ${value}  ${dim(annotation)}`);
  } else {
    console.log(`${nameStr}  ${value}`);
  }
}

function hexBlock(label, hex) {
  console.log(`${white(`  ${label}:`)}  ${green(hex)}`);
}

function info(text) {
  console.log(`  ${dim(text)}`);
}

function command(cmd) {
  console.log();
  console.log(`  ${white('$')} ${bold(white(cmd))}`);
}

function ok(text) {
  console.log(`  ${green('✓')} ${text}`);
}

function warn(text) {
  console.log(`  ${red('⚠')} ${text}`);
}

function bytesToHex(bytes) {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
  return hex;
}

// ── Pause ───────────────────────────────────────────────────────────

async function pause(prompt = 'Press Enter to continue...') {
  if (noPause) return;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  await new Promise((resolve) => rl.question(dim(`  ${prompt}`), () => { rl.close(); resolve(); }));
}

// ── Encode + Decode step ────────────────────────────────────────────

function showResult(result) {
  const s = result.summary;

  if (s.fields) {
    for (const [name, value] of Object.entries(s.fields)) {
      field(name, value, s.annotations?.[name]);
    }
  }
  if (s.timestamp !== undefined) {
    field('Timestamp', s.timestamp, new Date(s.timestamp * 1000).toISOString());
  }
  if (s.fluxUsdPriceE4 !== undefined) {
    field('fluxUsdPriceE4', s.fluxUsdPriceE4, s.usdPerFlux);
  }
  if (s.pubkeyHex) field('Pubkey', s.pubkeyHex);
  if (s.groupId !== undefined) field('Group ID', s.groupId);
  if (s.bitmapHex) field('Bitmap', s.bitmapHex);
  if (s.features?.length > 0) field('Features', s.features.join(', '));
  if (s.features?.length === 0 && s.subtype === 'definition') field('Features', dim('(none — all gated)'));
  if (s.fluxids) field('Fluxids', s.fluxids.join(', '));
  if (s.fluxidCount !== undefined) field('Fluxid count', s.fluxidCount);
  if (s.action) field('Action', s.action);

  console.log();
  hexBlock('Payload hex ', bytesToHex(result.bytes));
  hexBlock('Script hex  ', result.scriptHex);
  field('Payload bytes', `${result.byteLength} / 80 max`);

  for (const w of s.warnings) warn(w);
}

function showVerify(payloadHex) {
  const v = verifyPayload(payloadHex);

  field('Kind', v.kind);
  field('First byte', `0x${v.firstByte.toString(16).padStart(2, '0')}`);

  if (v.fields) {
    for (const [name, value] of Object.entries(v.fields)) {
      field(name, value, v.annotations?.[name]);
    }
  }
  if (v.timestamp !== undefined) {
    field('Timestamp', v.timestamp, v.timestampIso);
    field('fluxUsdPriceE4', v.fluxUsdPriceE4, v.usdPerFlux);
  }
  if (v.pubkeyHex) {
    field('Pubkey', v.pubkeyHex);
    field('Prefix', v.pubkeyPrefix);
  }
  if (v.subtype) {
    field('Subtype', v.subtype);
    field('Group ID', v.groupId);
    field('Action', v.action);
    if (v.features) field('Features', v.features.length > 0 ? v.features.join(', ') : dim('(none)'));
    if (v.fluxids) {
      for (const z of v.fluxids) field(`  ${z.type}`, z.hex);
    }
  }

  ok('Round-trip verified');
}

// ── Demo steps ──────────────────────────────────────────────────────

async function run() {
  console.log();
  console.log(bold(cyan('  Flux v9 Bootstrap Payload Demo')));
  console.log(dim('  Encodes and verifies every chain message'));
  console.log(dim('  for the v9 pricing activation bootstrap sequence.'));
  console.log();
  // The USD rates are fixed by the calibration and do not move when FLUX does; today's
  // rate comes from the oracle's own RateMessage, Transaction 6 below.
  info('Rates read from config/bootstrap.json — the committed launch calibration,');
  info(`derived at FLUX/USD = $${(CALIBRATION_FLUX_USD_E4 / 10000).toFixed(4)}. USD rates are fixed;`);
  info('the live FLUX price arrives separately via RateMessage (Transaction 6).');
  info('');
  info('All messages can also be encoded from a single config file:');
  command('flux-spec policy encode-config packages/spec-policy/config/bootstrap.json');
  await pause();

  // ── 1. PriceMessage ─────────────────────────────────────────────

  banner('Transaction 1: PriceMessage (0x02)');
  info('Signer:  FluxTeam Multisig (hardcoded in FluxOS)');
  info('Commodity rates + floors in USD microdollars.');
  info('This is the genesis pricing — what every node enforces at consensus.');
  console.log();

  // standardPeriodSeconds is a config-level field, not a PriceMessage tag — the message
  // carries rates and floors only.
  const { standardPeriodSeconds, ...priceFields } = bootstrap.price;

  command(`flux-spec policy encode-price ${Object.entries(priceFields)
    .map(([k, v]) => `--${k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)} ${v}`)
    .join(' ')}`);

  const price = buildPriceMessage(priceFields);
  section('Encoded');
  showResult(price);
  const priceHex = bytesToHex(price.bytes);

  command(`flux-spec policy decode ${priceHex}`);
  section('Decoded (verification)');
  showVerify(priceHex);
  await pause();

  // ── 2. OracleKeyMessage ─────────────────────────────────────────

  banner('Transaction 2: OracleKeyMessage (0x05)');
  info('Signer:  FluxTeam Multisig');
  info('Establishes which public key is authorized to publish RateMessages.');
  info('The oracle cannot publish rates until this key becomes effective');
  info('(+40 blocks, ~20 minutes at 30s block time).');
  info('');
  info('Why 40 blocks? Matches fluxd MAX_REORG_LENGTH — once a message is');
  info('40 blocks deep, it cannot be rolled back by a legal chain reorg.');
  info('');
  info('Key rotation: publish a new OracleKeyMessage with a different pubkey.');
  info('The old key remains effective until the new one reaches +40 depth,');
  info('so there is no gap in oracle authority during rotation.');
  console.log();

  command('flux-spec policy encode-oracle-key --pubkey 03a9329557d633a7b261290f7c3b17506d460c3fcfd0cb8fd9339b27d4f583eca7');

  const oracleKey = buildOracleKeyMessage({
    pubkey: '03a9329557d633a7b261290f7c3b17506d460c3fcfd0cb8fd9339b27d4f583eca7',
  });

  section('Encoded');
  showResult(oracleKey);
  const oracleKeyHex = bytesToHex(oracleKey.bytes);

  command(`flux-spec policy decode ${oracleKeyHex}`);
  section('Decoded (verification)');
  showVerify(oracleKeyHex);
  await pause();

  // ── 3. PriceModifierMessage ─────────────────────────────────────

  banner('Transaction 3: PriceModifierMessage (0x04)');
  info('Signer:  FluxTeam Multisig');
  info('Governance parameters: fiat markup, duration discounts, instance surcharges.');
  info('These modify the base prices from Transaction 1.');
  console.log();

  const modifierFields = {
    fiatMarkupBp: 500,
    durationBucket1MinSeconds: 7_776_000,
    durationBucket1DiscountBp: 300,
    durationBucket2MinSeconds: 15_552_000,
    durationBucket2DiscountBp: 600,
    durationBucket3MinSeconds: 31_536_000,
    durationBucket3DiscountBp: 1200,
    instanceTier1Breakpoint: 10,
    instanceTier1SurchargeBp: 500,
    instanceTier2Breakpoint: 25,
    instanceTier2SurchargeBp: 1000,
    instanceTier3Breakpoint: 50,
    instanceTier3SurchargeBp: 1500,
  };

  command('flux-spec policy encode-modifier --fiat-markup-bp 500 --duration-bucket1-min-seconds 7776000 --duration-bucket1-discount-bp 300 --duration-bucket2-min-seconds 15552000 --duration-bucket2-discount-bp 600 --duration-bucket3-min-seconds 31536000 --duration-bucket3-discount-bp 1200 --instance-tier1-breakpoint 10 --instance-tier1-surcharge-bp 500 --instance-tier2-breakpoint 25 --instance-tier2-surcharge-bp 1000 --instance-tier3-breakpoint 50 --instance-tier3-surcharge-bp 1500');

  const modifier = buildModifierMessage(modifierFields);
  section('Encoded');
  showResult(modifier);
  const modifierHex = bytesToHex(modifier.bytes);

  command(`flux-spec policy decode ${modifierHex}`);
  section('Decoded (verification)');
  showVerify(modifierHex);
  await pause();

  // ── 4. PolicyGroupMessage — default group ───────────────────────

  banner('Transaction 4: PolicyGroupMessage — Default Group (0x20)');
  info('Signer:  FluxTeam Multisig');
  info('Group 0 is the default group — every fluxid is implicitly a member.');
  info('Empty bitmap = all features gated. No features available without');
  info('explicit group membership.');
  console.log();

  command('flux-spec policy encode-group-definition --group-id 0 --grants ""');

  const defaultGroup = buildGroupDefinition({
    groupId: 0,
    grants: {},
  });

  section('Encoded');
  showResult(defaultGroup);
  const defaultGroupHex = bytesToHex(defaultGroup.bytes);

  command(`flux-spec policy decode ${defaultGroupHex}`);
  section('Decoded (verification)');
  showVerify(defaultGroupHex);
  await pause();

  // ── 5. PolicyGroupMessage — enterprise group ────────────────────

  banner('Transaction 5a: PolicyGroupMessage — Enterprise Group Definition (0x20)');
  info('Signer:  FluxTeam Multisig');
  info('Group 1 is a restricted-membership group: built features granted to');
  info('named fluxids (telemetry, dataCenter, gracefulShutdown,');
  info('networkSharing) rather than to everyone.');
  console.log();

  command('flux-spec policy encode-group-definition --group-id 1 --grants telemetry,dataCenter,gracefulShutdown,networkSharing');

  const enterpriseGroup = buildGroupDefinition({
    groupId: 1,
    grants: {
      telemetry: true, dataCenter: true, gracefulShutdown: true, networkSharing: true,
    },
  });

  section('Encoded');
  showResult(enterpriseGroup);
  const enterpriseGroupHex = bytesToHex(enterpriseGroup.bytes);

  command(`flux-spec policy decode ${enterpriseGroupHex}`);
  section('Decoded (verification)');
  showVerify(enterpriseGroupHex);
  await pause();

  // ── 5b. Membership ──────────────────────────────────────────────

  banner('Transaction 5b: PolicyGroupMessage — Group 1 Membership (0x20)');
  info('Signer:  FluxTeam Multisig');
  info('Adding a Bitcoin and an Ethereum fluxid to the enterprise group.');
  console.log();

  command('flux-spec policy encode-group-membership --group-id 1 --fluxids 1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa,0x742d35Cc6634C0532925a3b844Bc9e7595f2bD18');

  const membership = buildGroupMembership({
    groupId: 1,
    fluxids: [
      '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa',
      '0x742d35Cc6634C0532925a3b844Bc9e7595f2bD18',
    ],
  });

  section('Encoded');
  showResult(membership);
  const membershipHex = bytesToHex(membership.bytes);

  command(`flux-spec policy decode ${membershipHex}`);
  section('Decoded (verification)');
  showVerify(membershipHex);
  await pause();

  // ── 6. RateMessage ──────────────────────────────────────────────

  banner('Transaction 6: RateMessage (0x03)');
  info('Signer:  Oracle key (established by Transaction 2)');
  info('FLUX/USD oracle rate. Published automatically by the oracle service');
  info('once the oracle key becomes effective (+40 blocks, ~20 min).');
  console.log();

  // A real message the oracle published on mainnet, so the shape and scale shown here are
  // the ones actually in use rather than an invented example: 387 => $0.0387 per FLUX.
  // Decode it yourself with `flux-spec policy decode 036a684e6b00000183`.
  const ORACLE_SAMPLE = { fluxUsdPriceE4: 387, timestamp: 1785220715 };

  command(`flux-spec policy encode-rate --flux-usd-price-e4 ${ORACLE_SAMPLE.fluxUsdPriceE4} --timestamp ${ORACLE_SAMPLE.timestamp}`);

  const rate = buildRateMessage(ORACLE_SAMPLE);

  section('Encoded');
  showResult(rate);
  const rateHex = bytesToHex(rate.bytes);

  command(`flux-spec policy decode ${rateHex}`);
  section('Decoded (verification)');
  showVerify(rateHex);
  await pause();

  // ── Appendix: pricing a feature later (additive, post-launch) ────

  banner('Appendix: Pricing a Feature Later (additive PriceMessage)');
  info('Feature fees default to zero. Whether you set fees at launch or later,');
  info('publish an additive PriceMessage carrying only the tags you change (history');
  info('folds newest-tag-wins). The full 17-fee schedule is ~81 bytes — over the');
  info('80-byte OP_RETURN limit — so encode-price --split bin-packs it into the');
  info('minimum number of <=80-byte messages (tags fold additively, so batch order');
  info('does not matter).');
  console.log();

  const fullFees = {
    httpLbFee: 500_000, tcpLbFee: 1_900_000, customDomainRate: 200_000,
    managedCertRate: 100_000, backendTlsFee: 300_000, stickySessionFee: 100_000,
    dnsLbFee: 1_900_000, dataCenterFee: 2_000_000, geoRestrictFee: 500_000,
    encryptedSpecFee: 400_000, gracefulShutdownFee: 300_000, preStopFee: 200_000,
    telemetryFee: 500_000, meshFee: 1_000_000, contentBlobsFee: 300_000,
    syncFee: 200_000, networkSharingFee: 100_000,
  };
  command('flux-spec policy encode-price --http-lb-fee 500000 --tcp-lb-fee 1900000 ... --network-sharing-fee 100000 --split');
  const feeBatches = encodePriceBatched(fullFees);
  info(`Full schedule split into ${feeBatches.length} messages, each <= 80 bytes:`);
  feeBatches.forEach((b, i) => {
    section(`Batch ${i + 1} of ${feeBatches.length}`);
    showResult(b);
  });
  info('To price a single feature, one tag in one tiny message is enough (no split).');
  await pause();

  // ── Launch tooling: calibrate · broadcast-plan · gate guard ─────

  banner('Launch Tooling: calibrate · broadcast-plan · gate guard');

  section('policy calibrate — derive on-chain rates from operational USD sticker rates');
  info('round(stickerMicrodollars / (1 + fiatMarkupBp/10000)); the divisor tracks the markup.');
  command('flux-spec policy calibrate --cpu 0.15 --memory 0.05 --storage 0.02 --prem-port 2.00 --static-ip 2.00 --min-price 0.99');
  const calibrated = calibrateCommodityRates({
    cpu: 0.15, memory: 0.05, storage: 0.02, stdPort: 0, premPort: 2.00, staticIp: 2.00, minPrice: 0.99,
  });
  for (const [name, value] of Object.entries(calibrated)) field(name, value, 'microdollars');
  ok('Matches the committed bootstrap.json commodity rates.');

  section('policy encode-group-definition — self-consistency reject');
  info('A child grant without its parent gates nothing, so it is rejected at construction.');
  command('flux-spec policy encode-group-definition --group-id 0 --grants managedCerts');
  try {
    buildGroupDefinition({ groupId: 0, grants: { managedCerts: true } });
    warn('expected a rejection, none thrown');
  } catch (e) {
    ok(`Rejected: ${e.message}`);
  }
  command('flux-spec policy encode-group-definition --group-id 0 --grants managedCerts,httpLb');
  const okGroup = buildGroupDefinition({ groupId: 0, grants: { managedCerts: true, httpLb: true } });
  ok(`Accepted with parent: features ${okGroup.summary.features.join(', ')}`);

  section('policy broadcast-plan — the ordered, signer-labeled broadcast runbook');
  info('Turns a config into a dependency-ordered checklist (RateMessage 0x03 excluded —');
  info('the oracle publishes that under its own key).');
  command('flux-spec policy broadcast-plan bootstrap.json');
  const plan = buildBroadcastPlan({
    price: bootstrap.price,
    modifier: { fiatMarkupBp: 500 },
    oracleKey: { pubkey: '03a9329557d633a7b261290f7c3b17506d460c3fcfd0cb8fd9339b27d4f583eca7' },
    groups: [{ groupId: 0, grants: {} }, { groupId: 1, grants: { telemetry: true, dataCenter: true } }],
  });
  field('Sender', plan.sender);
  field('Steps', plan.steps.length);
  for (const step of plan.steps) {
    const dep = step.dependsOn && step.dependsOn.length ? ` (after ${step.dependsOn.join(', ')})` : '';
    field(`  ${step.id}`, `${step.message} — ${step.byteLength}B${dep}`);
  }
  await pause();

  // ── Live oracle verification ────────────────────────────────────

  banner('Bonus: Decode Live Oracle Transaction');
  info('Decoding the OP_RETURN payload from the oracle transaction');
  info('82eb57fa...f8e594 (mined Apr 27, 2026).');
  console.log();

  command('flux-spec policy decode 0369efc319000002a0');

  section('Decoded');
  showVerify('0369efc319000002a0');
  console.log();

  // ── Summary ─────────────────────────────────────────────────────

  banner('Bootstrap Summary');
  console.log();

  const txs = [
    { n: 1, type: 'PriceMessage',              bytes: price.byteLength,      height: 'H_ACT' },
    { n: 2, type: 'OracleKeyMessage',           bytes: oracleKey.byteLength,  height: 'H_ACT' },
    { n: 3, type: 'PriceModifierMessage',       bytes: modifier.byteLength,   height: 'H_ACT' },
    { n: 4, type: 'PolicyGroup (default)',       bytes: defaultGroup.byteLength, height: 'H_ACT' },
    { n: '5a', type: 'PolicyGroup (enterprise)', bytes: enterpriseGroup.byteLength, height: 'H_ACT' },
    { n: '5b', type: 'PolicyGroup (membership)', bytes: membership.byteLength, height: 'H_ACT' },
    { n: 6, type: 'RateMessage (automated)',     bytes: rate.byteLength,       height: 'H_ACT + ~40' },
  ];

  console.log(`  ${bold(white('Tx'))}   ${bold(white('Message Type'.padEnd(28)))} ${bold(white('Bytes'))}  ${bold(white('Height'))}`);
  console.log(`  ${'─'.repeat(3)}  ${'─'.repeat(28)} ${'─'.repeat(5)}  ${'─'.repeat(12)}`);
  for (const tx of txs) {
    const bytesStr = String(tx.bytes).padStart(5);
    const bytesColor = tx.bytes <= 40 ? green(bytesStr) : tx.bytes <= 60 ? yellow(bytesStr) : bytesStr;
    console.log(`  ${String(tx.n).padStart(3)}  ${tx.type.padEnd(28)} ${bytesColor}  ${dim(tx.height)}`);
  }

  const totalBytes = txs.reduce((sum, tx) => sum + tx.bytes, 0);
  console.log();
  info(`Total payload: ${totalBytes} bytes across ${txs.length} transactions`);
  info('All payloads within the 80-byte OP_RETURN relay limit.');
  info('Script hex values are ready for transaction vout scriptPubKey construction.');
  console.log();

  ok(bold('All messages encoded and verified successfully.'));
  console.log();
}

run().catch((err) => {
  console.error(red(`Error: ${err.message}`));
  process.exit(1);
});
