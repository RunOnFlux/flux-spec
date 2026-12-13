import { readFileSync, writeFileSync } from 'node:fs';
import { isBannedHostPort } from '@runonflux/flux-spec';
import {
  OP_RETURN_LIMIT,
  PricingEngine,
  checkFreeUpdate,
  meteredQuantities,
  extractPricingInputs,
  classifyPort,
  PORT_TIER,
  PriceMessage,
  PriceModifierMessage,
  PolicyGroupMessage,
  PolicyGroupHistory,
  FeatureEntitlements,
  FEATURE_BIT,
  FEATURE_PARENT,
  FEATURE_REQUIRES_ANY,
  UNGATED_FEATURES,
  encodeGrantBitmap,
  SOFT_FORK_EFFECTIVE_DEPTH,
  PRICE_NOTICE_SECONDS,
  buildPriceMessage,
  buildModifierMessage,
  buildRateMessage,
  buildOracleKeyMessage,
  buildGroupDefinition,
  buildGroupMembership,
  verifyPayload,
  buildFromConfig,
  buildBroadcastPlan,
  encodePriceBatched,
  calibrateCommodityRates,
  validateBootstrapConfig,
} from '@runonflux/flux-spec-policy';
import { CliError } from '../errors.js';
import {
  bold, dim, green, red, yellow,
} from '../output.js';
// Every spec-policy call is wrapped by asCliError, so a ValidationError (the caller's
// input) and a bare Error (a programmer error) keep their different exit statuses.
import { asCliError } from '../validationFailure.js';
import {
  EXAMPLE_FEES,
  EXAMPLE_RATES,
  formatFlux,
  formatUsd,
  loadV9Spec,
  loadOptionalRatesFile,
  parseGrantsList,
} from '../policyHelpers.js';

/**
 * Show spec-policy consensus constants and effective-height assumptions.
 * @param {object} opts
 * @param {import('../output.js').Writer} w
 */
export function policyInfo(opts, w) {
  const info = {
    softForkEffectiveDepth: SOFT_FORK_EFFECTIVE_DEPTH,
    blockTimePostPonSeconds: 30,
    effectiveDelayPostPonSeconds: SOFT_FORK_EFFECTIVE_DEPTH * 30,
    priceNoticeSeconds: PRICE_NOTICE_SECONDS,
    fluxdReorgLimit: 40,
  };
  if (opts.json) {
    w.json(info);
    return;
  }
  w.hr('Spec Policy Constants');
  w.label('SOFT_FORK_EFFECTIVE_DEPTH', String(SOFT_FORK_EFFECTIVE_DEPTH));
  w.label('Pinned to', 'fluxd MAX_REORG_LENGTH (main.h:74)');
  w.label('Block time (post-PON)', '30 seconds');
  w.label('Effective delay (post-PON)', `${info.effectiveDelayPostPonSeconds}s (~20 minutes)`);
  w.label('PRICE_NOTICE_SECONDS', `${PRICE_NOTICE_SECONDS}s — a price, rate or modifier message also waits this long after its block's time`);
  w.hr('Why');
  w.out(`  ${dim('A soft-fork message at this depth is mathematically unrollable —')}`);
  w.out(`  ${dim("fluxd's consensus layer rejects any reorg deeper than 40.")}`);
}

/**
 * Show the price message tag allocation table.
 * @param {object} opts
 * @param {import('../output.js').Writer} w
 */
export function policyTags(opts, w) {
  if (opts.json) {
    w.json({
      priceMessage: PriceMessage.TAG_BY_NAME,
      priceModifierMessage: PriceModifierMessage.TAG_BY_NAME,
    });
    return;
  }

  function printTagTable(tagMap) {
    w.out(`  ${dim('Field name')}                       ${dim('Tag')}  ${dim('Tag bytes')}`);
    for (const [name, tag] of Object.entries(tagMap)) {
      const tagByteCount = tag <= 15 ? 1 : 2;
      const padded = name.padEnd(32);
      w.out(`  ${padded} ${String(tag).padStart(3)}    ${tagByteCount}`);
    }
  }

  w.hr('PriceMessage (0x02) — Base rates and fees');
  printTagTable(PriceMessage.TAG_BY_NAME);
  w.hr('Reserved');
  w.label('9-15', 'future per-unit rates (1-byte tags)');
  w.label('16-127', 'extended rate expansion (2-byte tags)');
  w.label('144-255', 'feature fee expansion (2-byte tags)');

  w.hr('PriceModifierMessage (0x04) — Discounts and surcharges');
  printTagTable(PriceModifierMessage.TAG_BY_NAME);
  w.hr('Reserved');
  w.label('8-15', 'discount expansion (1-byte tags)');
  w.label('22-31', 'surcharge expansion (2-byte tags)');
  w.label('32-127', 'general expansion (2-byte tags)');
}

/**
 * Show the feature bitmap and policy group message allocation.
 * @param {object} opts
 * @param {import('../output.js').Writer} w
 */
export function policyBits(opts, w) {
  if (opts.json) {
    w.json({
      features: FEATURE_BIT,
      parents: FEATURE_PARENT,
      requiresAny: FEATURE_REQUIRES_ANY,
      ungated: UNGATED_FEATURES,
      subtypes: PolicyGroupMessage.SUBTYPE,
      actions: PolicyGroupMessage.GROUP_ACTION,
      addressTypes: PolicyGroupMessage.ADDR_TYPE,
    });
    return;
  }

  w.hr('Feature gate tree (bits 8-31)');
  w.out(`  ${dim('Gated features the foundation grants per policy group. A child needs its')}`);
  w.out(`  ${dim('parent granted; a "requires one of" feature needs at least one host granted.')}`);

  // Group children under their parent so the dependency is visible at a glance.
  const childrenOf = {};
  for (const [child, parent] of Object.entries(FEATURE_PARENT)) {
    (childrenOf[parent] ||= []).push(child);
  }
  const byBit = (a, b) => FEATURE_BIT[a] - FEATURE_BIT[b];
  const printFeature = (name, depth) => {
    const hosts = FEATURE_REQUIRES_ANY[name];
    const note = hosts ? dim(`requires one of: ${hosts.join(', ')}`) : '';
    const cell = `${'  '.repeat(depth + 1)}${name}`.padEnd(28);
    w.out(`${cell} ${dim('bit')} ${String(FEATURE_BIT[name]).padStart(2)}  ${note}`);
  };
  const topLevel = Object.keys(FEATURE_BIT).filter((n) => !(n in FEATURE_PARENT)).sort(byBit);
  for (const name of topLevel) {
    printFeature(name, 0);
    for (const child of (childrenOf[name] || []).sort(byBit)) printFeature(child, 1);
  }

  w.hr('Always-on core (ungated — no bit, no grant needed)');
  for (const name of UNGATED_FEATURES) w.out(`  ${name}`);

  w.hr('PolicyGroupMessage Subtypes');
  for (const [name, byte] of Object.entries(PolicyGroupMessage.SUBTYPE)) {
    w.label(`0x${byte.toString(16).padStart(2, '0')}`, name);
  }
  w.hr('Group Actions');
  for (const [name, byte] of Object.entries(PolicyGroupMessage.GROUP_ACTION)) {
    w.label(`0x${byte.toString(16).padStart(2, '0')}`, name);
  }
  w.hr('Address Types');
  for (const [name, byte] of Object.entries(PolicyGroupMessage.ADDR_TYPE)) {
    w.label(`0x${byte.toString(16).padStart(2, '0')}`, name);
  }
}

/**
 * Show the policy group system overview.
 * @param {object} opts
 * @param {import('../output.js').Writer} w
 */
export function policyGroups(opts, w) {
  if (opts.json) {
    w.json({
      defaultGroupId: PolicyGroupMessage.DEFAULT_GROUP_ID,
      note: 'Group definitions and memberships are on-chain. Use encode-group-definition and encode-group-membership to build OP_RETURN payloads.',
    });
    return;
  }
  w.hr('Policy Group System');
  w.label('Default group ID', String(PolicyGroupMessage.DEFAULT_GROUP_ID));
  w.label('Version byte', `0x${PolicyGroupMessage.POLICY_GROUP_VERSION_BYTE.toString(16).padStart(2, '0')}`);
  w.out();
  w.out(`  ${dim('All fluxids are implicitly members of group 0 (default).')}`);
  w.out(`  ${dim('Feature access = union of all group bitmaps the fluxid belongs to.')}`);
  w.out(`  ${dim('All features with a FEATURE_BIT are gated — no code constants.')}`);
  w.out(`  ${dim('Use encode-group-definition / encode-group-membership to build messages.')}`);
}

/**
 * Show the pricing tier (and banned status) of a port number.
 * @param {string} portStr
 * @param {object} opts
 * @param {import('../output.js').Writer} w
 */
export function policyClassifyPort(portStr, opts, w) {
  const port = Number(portStr);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new CliError(`port must be an integer in [0, 65535], got "${portStr}"`);
  }
  let tier;
  try {
    tier = classifyPort(port);
  } catch (e) {
    throw asCliError(e);
  }
  const banned = isBannedHostPort(port);
  if (opts.json) {
    w.json({ port, tier, banned });
    return;
  }
  w.hr(`Port ${port}`);
  w.label('Tier', tier === PORT_TIER.PREMIUM ? yellow(tier) : tier);
  w.label('Banned', banned ? red('yes') : 'no');
  if (banned) {
    w.out(`  ${dim('Banned ports are rejected at schema validation; pricing tier is academic.')}`);
  }
}

/**
 * Show the structured pricing inputs for a v9 spec.
 * @param {string} [file]
 * @param {object} opts
 * @param {import('../output.js').Writer} w
 */
export function policyInputs(file, opts, w) {
  const { spec, isEncrypted } = loadV9Spec(file, opts.chain, w);
  let inputs;
  try {
    inputs = extractPricingInputs(spec, { isEncrypted });
  } catch (e) {
    throw asCliError(e);
  }
  if (opts.json) {
    w.json(inputs);
    return;
  }
  w.hr('Pricing Inputs');
  w.hr('Commodity counts');
  w.label('cpu units (0.1 cores)', String(inputs.cpuUnits));
  w.label('memory units (100 MB)', String(inputs.memoryUnits));
  w.label('storage units (GB)', String(inputs.storageUnits));
  w.label('standard ports', String(inputs.stdPortCount));
  w.label('premium ports', String(inputs.premPortCount));
  w.label('static IP', inputs.staticIp ? green('yes') : 'no');
  w.label('instances', String(inputs.instances));
  w.hr('Feature presence');
  w.label('HTTP LB', inputs.hasHttpLb ? green('yes') : 'no');
  w.label('TCP LB', inputs.hasTcpLb ? green('yes') : 'no');
  w.label('DNS LB', inputs.hasDnsLb ? green('yes') : 'no');
  w.label('custom domains', String(inputs.customDomainCount));
  w.label('managed certs', String(inputs.managedCertCount));
  w.label('backend TLS', inputs.hasBackendTls ? green('yes') : 'no');
  w.label('sticky sessions', inputs.hasStickySessions ? green('yes') : 'no');
  w.label('data center', inputs.hasDataCenter ? green('yes') : 'no');
  w.label('geo restrict', inputs.hasGeoRestrict ? green('yes') : 'no');
  w.label('encrypted spec', inputs.hasEncryptedSpec ? yellow('yes') : 'no');
  w.label('graceful shutdown', inputs.hasGracefulShutdown ? yellow('yes') : 'no');
  w.label('preStop', inputs.hasPreStop ? yellow('yes') : 'no');
  w.label('telemetry', inputs.hasTelemetry ? yellow('yes') : 'no');
  w.label('mesh', inputs.hasMesh ? yellow('yes') : 'no');
  w.label('content blobs', inputs.hasContentBlobs ? yellow('yes') : 'no');
  w.label('sync', inputs.hasSync ? yellow('yes') : 'no');
}

function formatAdjustment(entry) {
  if (entry.type === 'basisPoints') return `${entry.value / 100}% on ${entry.target}`;
  if (entry.type === 'flat') return `${formatUsd(entry.value)} flat on ${entry.target}`;
  if (entry.type === 'perUnit') return `${formatUsd(entry.value)} × ${entry.units} units on ${entry.target}`;
  return `${entry.value} (${entry.type}) on ${entry.target}`;
}

// The engine prices in microdollars and converts only the final total to FLUX satoshis,
// so every subtotal, rate and gross figure below is USD. formatFlux belongs to `total`
// and nothing else.
function printPriceBreakdown(b, w) {
  w.hr('Commodity');
  const c = b.commodity;
  w.label('cpu', `${c.cpu.units} units × ${formatUsd(c.cpu.rate)} = ${formatUsd(c.cpu.subtotal)}`);
  w.label('memory', `${c.memory.units} units × ${formatUsd(c.memory.rate)} = ${formatUsd(c.memory.subtotal)}`);
  w.label('storage', `${c.storage.units} GB × ${formatUsd(c.storage.rate)} = ${formatUsd(c.storage.subtotal)}`);
  w.label('std ports', `${c.ports.standard.count} × ${formatUsd(c.ports.standard.rate)} = ${formatUsd(c.ports.standard.subtotal)}`);
  w.label('prem ports', `${c.ports.premium.count} × ${formatUsd(c.ports.premium.rate)} = ${formatUsd(c.ports.premium.subtotal)}`);
  w.label('static IP', c.staticIp.present ? formatUsd(c.staticIp.subtotal) : dim('—'));
  w.label('subtotal', bold(formatUsd(c.subtotal)));

  // Derived from the breakdown, not a field list, so a feature added to the registry
  // appears here on its own.
  w.hr('Features');
  const byGroup = new Map();
  for (const [key, entry] of Object.entries(b.features.byKey)) {
    if (!byGroup.has(entry.group)) byGroup.set(entry.group, []);
    byGroup.get(entry.group).push([key, entry]);
  }
  for (const [group, entries] of byGroup) {
    w.out(`  ${dim(group)}`);
    for (const [key, entry] of entries) {
      if (!entry.applies) {
        w.label(`  ${key}`, dim('—'));
      } else if (entry.units > 1) {
        w.label(`  ${key}`, `${entry.units} × ${formatUsd(entry.unitFee)} = ${formatUsd(entry.subtotal)}`);
      } else {
        w.label(`  ${key}`, formatUsd(entry.subtotal));
      }
    }
  }
  w.label('subtotal', bold(formatUsd(b.features.subtotal)));

  if (b.surcharges.length > 0) {
    w.hr('Surcharges');
    for (const s of b.surcharges) {
      w.label(s.name, `+${formatAdjustment(s)} (${s.reason})`);
    }
  }

  if (b.discounts.length > 0) {
    w.hr('Discounts');
    for (const d of b.discounts) {
      w.label(d.name, `−${formatAdjustment(d)} (${d.reason})`);
    }
  }

  w.hr('Totals');
  w.label('gross', formatUsd(b.grossMicrodollars));
  // Duration scaling: the gross above is one standard period, the scaled figure is what
  // the spec's ttl actually buys. Shown only when they differ, so a standard-period spec
  // does not carry a line that repeats itself.
  if (b.scaledGrossMicrodollars !== b.grossMicrodollars) {
    const days = Math.round(b.durationSeconds / 86400);
    w.label('scaled', `${formatUsd(b.scaledGrossMicrodollars)} ${dim(`(${days}d of a ${Math.round(b.standardPeriodSeconds / 86400)}d period)`)}`);
  }
  if (b.preFloorMicrodollars !== b.scaledGrossMicrodollars) {
    w.label('after adjustments', formatUsd(b.preFloorMicrodollars));
  }
  if (b.adjustedMicrodollars !== b.preFloorMicrodollars) {
    w.label('after floor', formatUsd(b.adjustedMicrodollars));
  }
  w.label('minPrice floor', formatUsd(b.minPriceMicrodollars));

  // `total` is the only FLUX figure in the breakdown — the USD total converted at the
  // oracle rate. Without a rate the engine falls back to the minPriceFluxSats backstop,
  // and with the example rates that backstop is zero: a real 0.00000000 rather than a
  // free app. Say so instead of printing a total that reads as a price.
  if (b.fluxUsdPriceE4) {
    w.label('FLUX/USD', `${b.fluxUsdPriceE4} ${dim(`($${(b.fluxUsdPriceE4 / 10000).toFixed(4)}/FLUX)`)}`);
    w.label('total', bold(green(`${formatFlux(b.total)} FLUX`)));
  } else {
    w.label('total', `${bold(green(formatUsd(b.adjustedMicrodollars)))} ${dim('— pass --flux-usd-price-e4 to convert to FLUX')}`);
  }
  if (b.ratesHeight != null) {
    w.label('rates height', String(b.ratesHeight));
  }
}

/**
 * Compute a full PriceBreakdown for a v9 spec.
 * @param {string} [file]
 * @param {object} opts
 * @param {import('../output.js').Writer} w
 */
export async function policyPrice(file, opts, w) {
  const { spec, isEncrypted } = loadV9Spec(file, opts.chain, w);
  const rates = loadOptionalRatesFile(opts.rates, EXAMPLE_RATES);
  const fees = loadOptionalRatesFile(opts.fees, EXAMPLE_FEES);
  const modifiers = loadOptionalRatesFile(opts.modifiers, {}, 'modifiers file');
  const engine = new PricingEngine({
    commodityRates: rates,
    featureFees: fees,
    modifiers,
    // Without an oracle rate the engine cannot convert the USD total to FLUX and falls
    // back to the minPriceFluxSats backstop — which the example rates set to zero. Pass
    // it through so a caller who supplies a rate gets a real FLUX figure.
    ...(opts.fluxUsdPriceE4 !== undefined ? { fluxUsdPriceE4: Number(opts.fluxUsdPriceE4) } : {}),
  });
  const height = opts.height ? Number(opts.height) : 0;
  const ctx = {
    height,
    duration: spec.termSeconds({ height }),
    asOf: Date.now(),
    isEncrypted,
  };
  let breakdown;
  try {
    breakdown = await engine.price(spec, ctx);
  } catch (e) {
    throw asCliError(e);
  }
  if (opts.json) {
    w.json(breakdown);
    return;
  }
  if (!opts.rates && !opts.fees) {
    w.out(dim('  (using example rates — pass --rates or --fees for real values)'));
  }
  if (!opts.modifiers) {
    w.out(dim("  (no price modifiers — the network's discounts and surcharges are not applied; pass --modifiers)"));
  }
  printPriceBreakdown(breakdown, w);
}

/**
 * Compute pricing for an update, including the v9 free-update check.
 * @param {string} oldFile
 * @param {string} newFile
 * @param {object} opts
 * @param {import('../output.js').Writer} w
 */
export async function policyPriceUpdate(oldFile, newFile, opts, w) {
  // Without a FLUX/USD rate the engine falls back to a satoshi backstop the example
  // rates set to zero, so both totals would be zero and every update would read as free.
  if (opts.fluxUsdPriceE4 === undefined) {
    throw new CliError(
      'policy price-update needs --flux-usd-price-e4 to say what an update costs',
      {
        detail: 'Without a FLUX/USD rate both totals convert to zero and every update looks '
          + 'free. Use `policy price` for the USD breakdown alone.',
      },
    );
  }

  const oldLoaded = loadV9Spec(oldFile, opts.chain, w);
  const newLoaded = loadV9Spec(newFile, opts.chain, w);
  const oldSpec = oldLoaded.spec;
  const newSpec = newLoaded.spec;
  const rates = loadOptionalRatesFile(opts.rates, EXAMPLE_RATES);
  const fees = loadOptionalRatesFile(opts.fees, EXAMPLE_FEES);
  const modifiers = loadOptionalRatesFile(opts.modifiers, {}, 'modifiers file');

  const engine = new PricingEngine({
    commodityRates: rates,
    featureFees: fees,
    modifiers,
    // Without an oracle rate the engine cannot convert the USD total to FLUX and falls
    // back to the minPriceFluxSats backstop — which the example rates set to zero. Pass
    // it through so a caller who supplies a rate gets a real FLUX figure.
    ...(opts.fluxUsdPriceE4 !== undefined ? { fluxUsdPriceE4: Number(opts.fluxUsdPriceE4) } : {}),
  });
  const height = opts.height ? Number(opts.height) : 0;
  const ctx = {
    height,
    duration: newSpec.termSeconds({ height }),
    asOf: Date.now(),
  };

  let oldBreakdown; let newBreakdown;
  try {
    oldBreakdown = await engine.price(oldSpec, { ...ctx, isEncrypted: oldLoaded.isEncrypted });
    newBreakdown = await engine.price(newSpec, { ...ctx, isEncrypted: newLoaded.isEncrypted });
  } catch (e) {
    throw asCliError(e);
  }

  const difference = newBreakdown.total - oldBreakdown.total;

  // The verdict comes from the rule a node runs, not from comparing two totals.
  // "Is the new spec cheaper" is a different question: a spec that drops memory
  // and adds a load balancer is cheaper AND not free, so the two disagree in a
  // direction that costs the owner money.
  //
  // The one rule this cannot apply is the rate limit, which counts an app's
  // recent updates — the CLI has no message history, and passing an empty list
  // would answer as though the allowance were untouched. So the free verdict
  // here is "free on the spec rules", and the output says so rather than
  // implying the network has agreed.
  const free = checkFreeUpdate({
    oldSpec,
    newSpec,
    oldTermSeconds: oldSpec.termSeconds({ height }),
    newTermSeconds: ctx.duration,
    oldMetered: meteredQuantities(oldBreakdown),
    newMetered: meteredQuantities(newBreakdown),
    recentEvents: [],
    // A quote has no confirming block; its free-update windows end at the moment it is asked.
    asOf: Date.now(),
  });

  if (opts.json) {
    w.json({
      old: oldBreakdown,
      new: newBreakdown,
      difference,
      free: free.free,
      freeReason: free.reason,
      rateLimitChecked: false,
      requiresPayment: !free.free,
    });
    return;
  }

  if (!opts.rates && !opts.fees) {
    w.out(dim('  (using example rates — pass --rates or --fees for real values)'));
  }
  if (!opts.modifiers) {
    w.out(dim("  (no price modifiers — the network's discounts and surcharges are not applied; pass --modifiers)"));
  }

  w.hr('Update Pricing');
  w.label('Old spec total', `${formatFlux(oldBreakdown.total)} FLUX`);
  w.label('New spec total', `${formatFlux(newBreakdown.total)} FLUX`);
  w.label('Difference', difference > 0
    ? yellow(`+${formatFlux(difference)} FLUX`)
    : difference < 0
      ? green(`${formatFlux(difference)} FLUX (cheaper)`)
      : green('0 FLUX (same cost)'));
  w.out();
  w.label('Free update', free.free
    ? green(`yes — ${free.reason}`)
    : yellow(`no — ${free.reason}`));

  // The difference between two full prices is not the update fee: an update can be
  // cheaper and still not free (drop some cpu, add a billed domain). The real fee
  // credits the unused time left on the current term, which this tool does not know.
  w.label('extend: false', free.free
    ? green('Free — the spec rules allow it')
    : yellow('Chargeable — the fee credits unused time on the current term, '
      + 'which this tool does not know'));
  w.label('extend: true', `Pay ${formatFlux(newBreakdown.total)} FLUX (full reprice at new TTL)`);
  w.out(dim('  The update allowance is not checked here — it counts an app\'s recent'));
  w.out(dim('  updates and this tool has no message history, so a free verdict can'));
  w.out(dim('  still be refused by the network as rate-limited.'));

  w.hr('New Spec Breakdown');
  printPriceBreakdown(newBreakdown, w);
}

function printBuildResult(result, opts, w) {
  if (opts.json) {
    w.json({
      ...result.summary, payloadHex: result.payloadHex, scriptHex: result.scriptHex, byteLength: result.byteLength,
    });
    return;
  }
  w.hr(`Encoded ${result.summary.type}${result.summary.subtype ? ` (${result.summary.subtype})` : ''}`);
  if (result.summary.fields) {
    for (const [name, value] of Object.entries(result.summary.fields)) {
      const annotation = result.summary.annotations?.[name];
      w.label(name, annotation ? `${value}  ${dim(annotation)}` : String(value));
    }
  }
  if (result.summary.timestamp !== undefined) {
    w.label('Timestamp', `${result.summary.timestamp}  ${dim(new Date(result.summary.timestamp * 1000).toISOString())}`);
  }
  if (result.summary.fluxUsdPriceE4 !== undefined) {
    w.label('fluxUsdPriceE4', `${result.summary.fluxUsdPriceE4}  ${dim(result.summary.usdPerFlux)}`);
  }
  if (result.summary.pubkeyHex) w.label('Pubkey', result.summary.pubkeyHex);
  if (result.summary.groupId !== undefined) w.label('Group ID', String(result.summary.groupId));
  if (result.summary.bitmapHex) w.label('Bitmap', result.summary.bitmapHex);
  if (result.summary.features?.length > 0) w.label('Features', result.summary.features.join(', '));
  if (result.summary.fluxids) w.label('Fluxids', result.summary.fluxids.join(', '));
  if (result.summary.action) w.label('Action', result.summary.action);
  w.label('Payload hex', result.payloadHex);
  w.label('Script hex', result.scriptHex);
  w.label('Payload bytes', String(result.byteLength));
  // Warnings go to stderr, so stdout carries only the payload.
  for (const warning of result.summary.warnings) {
    w.err(`  ${red('WARNING')}: ${warning}`);
  }
}

/**
 * Refuse a payload no transaction can carry.
 *
 * An OP_RETURN holds 80 bytes; a larger message is one the network will not relay.
 * `--split` batches the fields into messages that each fit.
 *
 * @param {Array<{byteLength: number, summary: object}>} results
 * @throws {CliError} when any result is over the limit
 */
function assertBroadcastable(results) {
  const oversize = results.filter((r) => r.byteLength > OP_RETURN_LIMIT);
  if (oversize.length === 0) return;
  const sizes = oversize.map((r) => `${r.summary.type} ${r.byteLength} bytes`).join(', ');
  throw new CliError(
    `payload exceeds the ${OP_RETURN_LIMIT}-byte OP_RETURN limit: ${sizes}`,
    {
      detail: 'A transaction carrying this cannot be relayed. Use --split to batch the '
        + 'fields into messages that each fit; price tags fold additively on chain, so '
        + 'the order they are broadcast in does not matter.',
    },
  );
}

function collectNumericFlags(opts, names) {
  const fields = {};
  for (const name of names) {
    if (opts[name] !== undefined) fields[name] = Number(opts[name]);
  }
  return fields;
}

/**
 * Encode a price message (commodity rates + feature fees).
 * @param {object} opts
 * @param {import('../output.js').Writer} w
 */
export function policyEncodePrice(opts, w) {
  const fields = collectNumericFlags(opts, [
    'cpuRate', 'memoryRate', 'storageRate', 'stdPortRate', 'premPortRate',
    'staticIpRate', 'minPrice', 'minPriceFluxSats', 'standardPeriodSeconds',
    'httpLbFee', 'tcpLbFee', 'customDomainRate', 'managedCertRate',
    'backendTlsFee', 'stickySessionFee', 'dataCenterFee', 'geoRestrictFee',
    'encryptedSpecFee', 'gracefulShutdownFee', 'preStopFee', 'telemetryFee',
    'meshFee', 'contentBlobsFee', 'dnsLbFee', 'syncFee', 'networkSharingFee',
  ]);
  if (Object.keys(fields).length === 0) {
    throw new CliError('at least one rate field is required');
  }

  if (opts.split) {
    let batches;
    try {
      batches = encodePriceBatched(fields);
    } catch (e) {
      throw asCliError(e);
    }
    if (opts.json) {
      w.json(batches.map((b) => ({
        ...b.summary, payloadHex: b.payloadHex, scriptHex: b.scriptHex, byteLength: b.byteLength,
      })));
      return;
    }
    w.out(`  ${dim(`Split into ${batches.length} PriceMessage(s), each <= 80 bytes — tags fold additively on chain, so batch order is irrelevant.`)}`);
    batches.forEach((b, i) => {
      w.out(`\n  ${dim(`── batch ${i + 1} of ${batches.length} ──`)}`);
      printBuildResult(b, { ...opts, json: false }, w);
    });
    // The batcher's whole job. Checked rather than trusted: a batch over the
    // limit is the same unbroadcastable payload, arrived at by the path that
    // exists to prevent it.
    assertBroadcastable(batches);
    return;
  }

  let result;
  try {
    result = buildPriceMessage(fields);
  } catch (e) {
    throw asCliError(e);
  }
  printBuildResult(result, opts, w);
  assertBroadcastable([result]);
}

/**
 * Calibrate PriceMessage commodity rates from operational USD sticker rates.
 * @param {object} opts
 * @param {import('../output.js').Writer} w
 */
export function policyCalibrate(opts, w) {
  const sticker = collectNumericFlags(opts, [
    'cpu', 'memory', 'storage', 'stdPort', 'premPort', 'staticIp', 'minPrice',
  ]);
  if (Object.keys(sticker).length === 0) {
    throw new CliError('at least one sticker rate is required (e.g. --cpu 0.15)');
  }
  const fiatMarkupBp = opts.fiatMarkupBp !== undefined ? Number(opts.fiatMarkupBp) : 500;
  let rates;
  try {
    rates = calibrateCommodityRates(sticker, { fiatMarkupBp });
  } catch (e) {
    throw asCliError(e);
  }

  if (opts.write) {
    let raw;
    try {
      raw = readFileSync(opts.write, 'utf8');
    } catch (e) {
      throw new CliError(`Error reading ${opts.write}: ${e.message}`, { prefix: false });
    }
    let cfg;
    try {
      cfg = JSON.parse(raw);
    } catch (e) {
      throw new CliError(`Error parsing ${opts.write}: ${e.message}`, { prefix: false });
    }
    if (!cfg.price || typeof cfg.price !== 'object') {
      throw new CliError(`${opts.write} has no "price" block to update`);
    }
    // Validate the intended result (mutated in memory) before touching the file.
    const before = {};
    for (const [tag, value] of Object.entries(rates)) { before[tag] = cfg.price[tag]; cfg.price[tag] = value; }
    const { valid, errors } = validateBootstrapConfig(cfg);
    if (!valid) {
      throw new CliError(`calibrated ${opts.write} fails bootstrap-schema.json — not written:`, {
        detail: errors.map((e) => `  ${e}`).join('\n'),
      });
    }
    // Surgical: replace only the rate VALUES inside the (flat, number-valued)
    // price block, so the file's exact formatting and $comments are preserved.
    // Scoped to the price block so a rate name can't collide with a $comment.
    const km = raw.match(/"price"\s*:\s*\{/);
    const open = km.index + km[0].length - 1;
    const close = raw.indexOf('}', open);
    let block = raw.slice(open, close + 1);
    const missing = [];
    for (const [tag, value] of Object.entries(rates)) {
      const re = new RegExp(`("${tag}"\\s*:\\s*)-?\\d+`);
      if (!re.test(block)) { missing.push(tag); continue; }
      block = block.replace(re, `$1${value}`);
    }
    if (missing.length) {
      throw new CliError(`${opts.write} price block has no line for: ${missing.join(', ')} (surgical write only updates existing rates)`);
    }
    const updated = raw.slice(0, open) + block + raw.slice(close + 1);
    // Confirm the text edit produced exactly the validated values.
    const check = JSON.parse(updated);
    for (const [tag, value] of Object.entries(rates)) {
      if (check.price[tag] !== value) throw new CliError(`surgical edit mismatch on ${tag}`);
    }
    writeFileSync(opts.write, updated);
    w.hr(`Wrote calibrated commodity rates to ${opts.write}`);
    for (const [tag, value] of Object.entries(rates)) {
      const change = before[tag] === value ? dim('(unchanged)') : dim(`was ${before[tag]}`);
      w.out(`  ${tag.padEnd(18)} ${String(value).padStart(12)}  ${change}`);
    }
    w.out(`  ${green('✓')} Validated against bootstrap-schema.json; only the rate values changed.`);
    return;
  }

  if (opts.json) {
    w.json({ fiatMarkupBp, sticker, prices: rates });
    return;
  }
  const inputByTag = {
    cpuRate: 'cpu', memoryRate: 'memory', storageRate: 'storage', stdPortRate: 'stdPort', premPortRate: 'premPort', staticIpRate: 'staticIp', minPrice: 'minPrice',
  };
  w.hr(`Calibrated commodity rates (÷ ${(1 + fiatMarkupBp / 10000).toFixed(4)}, ${fiatMarkupBp} bp fiat markup)`);
  w.out(`  ${dim('Tag'.padEnd(18))} ${dim('Sticker USD'.padStart(12))}   ${dim('On-chain µ$'.padStart(12))}`);
  for (const [tag, value] of Object.entries(rates)) {
    const usd = sticker[inputByTag[tag]];
    w.out(`  ${tag.padEnd(18)} ${`$${usd}`.padStart(12)}   ${String(value).padStart(12)}`);
  }
  w.hr('Paste-ready prices fragment');
  w.out(JSON.stringify(rates, null, 2));
  w.out(`  ${dim('minPriceFluxSats and standardPeriodSeconds are not USD-derived — carry them over from bootstrap.json unchanged.')}`);
}

/**
 * Encode a price modifier message (discounts, surcharges, fiat markup).
 * @param {object} opts
 * @param {import('../output.js').Writer} w
 */
export function policyEncodeModifier(opts, w) {
  const fields = collectNumericFlags(opts, [
    'durationBucket1MinSeconds', 'durationBucket1DiscountBp',
    'durationBucket2MinSeconds', 'durationBucket2DiscountBp',
    'durationBucket3MinSeconds', 'durationBucket3DiscountBp',
    'fiatMarkupBp', 'updateDiscountBp',
    'instanceTier1Breakpoint', 'instanceTier1SurchargeBp',
    'instanceTier2Breakpoint', 'instanceTier2SurchargeBp',
    'instanceTier3Breakpoint', 'instanceTier3SurchargeBp',
  ]);
  if (Object.keys(fields).length === 0) {
    throw new CliError('at least one modifier field is required');
  }
  let result;
  try {
    result = buildModifierMessage(fields);
  } catch (e) {
    throw asCliError(e);
  }
  printBuildResult(result, opts, w);
  assertBroadcastable([result]);
}

/**
 * Encode a rate message (FLUX/USD oracle rate).
 * @param {object} opts
 * @param {import('../output.js').Writer} w
 */
export function policyEncodeRate(opts, w) {
  if (opts.fluxUsdPriceE4 === undefined) {
    throw new CliError('--flux-usd-price-e4 is required');
  }
  const params = { fluxUsdPriceE4: Number(opts.fluxUsdPriceE4) };
  if (opts.timestamp !== undefined) params.timestamp = Number(opts.timestamp);
  let result;
  try {
    result = buildRateMessage(params);
  } catch (e) {
    throw asCliError(e);
  }
  printBuildResult(result, opts, w);
  assertBroadcastable([result]);
}

/**
 * Encode an oracle key message.
 * @param {object} opts
 * @param {import('../output.js').Writer} w
 */
export function policyEncodeOracleKey(opts, w) {
  if (!opts.pubkey) {
    throw new CliError('--pubkey is required (33-byte compressed hex)');
  }
  let result;
  try {
    result = buildOracleKeyMessage({ pubkey: opts.pubkey, role: opts.role });
  } catch (e) {
    throw asCliError(e);
  }
  printBuildResult(result, opts, w);
  assertBroadcastable([result]);
}

/**
 * Encode a policy group definition message.
 * @param {object} opts
 * @param {import('../output.js').Writer} w
 */
export function policyEncodeGroupDefinition(opts, w) {
  const groupId = Number(opts.groupId);
  if (!Number.isInteger(groupId) || groupId < 0 || groupId > 255) {
    throw new CliError('--group-id must be an integer 0-255');
  }
  const grants = parseGrantsList(opts.grants || '');
  let result;
  try {
    result = buildGroupDefinition({ groupId, grants, action: opts.action || 'upsert' });
  } catch (e) {
    throw asCliError(e);
  }
  printBuildResult(result, opts, w);
  assertBroadcastable([result]);
}

/**
 * Encode a policy group membership message.
 * @param {object} opts
 * @param {import('../output.js').Writer} w
 */
export function policyEncodeGroupMembership(opts, w) {
  const groupId = Number(opts.groupId);
  if (!Number.isInteger(groupId) || groupId < 0 || groupId > 255) {
    throw new CliError('--group-id must be an integer 0-255');
  }
  if (!opts.fluxids) {
    throw new CliError('--fluxids is required (comma-separated addresses)');
  }
  const addrStrings = opts.fluxids.split(',').map((s) => s.trim()).filter(Boolean);
  if (addrStrings.length === 0) {
    throw new CliError('--fluxids must contain at least one address');
  }
  let result;
  try {
    result = buildGroupMembership({ groupId, fluxids: addrStrings, action: opts.action || 'upsert' });
  } catch (e) {
    throw asCliError(e);
  }
  printBuildResult(result, opts, w);
  assertBroadcastable([result]);
}

/**
 * Read, parse and validate a bootstrap config, or refuse with something the operator
 * can act on.
 *
 * Every command reading a config comes through here, so no command acts on a config
 * `encode-config` would refuse. `calibrate --write` does not: it edits the raw text and
 * validates the result it writes.
 *
 * @param {string} file
 * @returns {object} the parsed config
 * @throws {CliError} unreadable, unparseable, or invalid
 */
function loadBootstrapConfig(file) {
  let raw;
  try {
    raw = readFileSync(file, 'utf8');
  } catch (e) {
    throw new CliError(`Error reading ${file}: ${e.message}`, { prefix: false });
  }
  let config;
  try {
    config = JSON.parse(raw);
  } catch (e) {
    throw new CliError(`Error parsing JSON: ${e.message}`, { prefix: false });
  }
  const schemaCheck = validateBootstrapConfig(config);
  if (!schemaCheck.valid) {
    throw new CliError(`${file} fails bootstrap-schema.json:`, {
      detail: schemaCheck.errors.map((e) => `  ${e}`).join('\n'),
    });
  }
  return config;
}

/**
 * Encode all chain messages from a JSON config file.
 * @param {string} file
 * @param {object} opts
 * @param {import('../output.js').Writer} w
 */
export function policyEncodeConfig(file, opts, w) {
  const config = loadBootstrapConfig(file);
  let results;
  try {
    results = buildFromConfig(config);
  } catch (e) {
    throw asCliError(e);
  }

  if (opts.json) {
    const out = {};
    for (const [key, val] of Object.entries(results)) {
      if (Array.isArray(val)) {
        out[key] = val.map((item) => {
          if (item.definition) {
            return {
              definition: {
                ...item.definition.summary, payloadHex: item.definition.payloadHex, scriptHex: item.definition.scriptHex, byteLength: item.definition.byteLength,
              },
              ...(item.membership ? {
                membership: {
                  ...item.membership.summary, payloadHex: item.membership.payloadHex, scriptHex: item.membership.scriptHex, byteLength: item.membership.byteLength,
                },
              } : {}),
            };
          }
          return {
            ...item.summary, payloadHex: item.payloadHex, scriptHex: item.scriptHex, byteLength: item.byteLength,
          };
        });
      } else {
        out[key] = {
          ...val.summary, payloadHex: val.payloadHex, scriptHex: val.scriptHex, byteLength: val.byteLength,
        };
      }
    }
    w.json(out);
    return;
  }

  let txNum = 1;
  if (results.price) {
    results.price.forEach((pm, i) => {
      const suffix = results.price.length > 1 ? ` — batch ${i + 1}/${results.price.length}` : '';
      w.hr(`Transaction ${txNum++}: PriceMessage (0x02)${suffix}`);
      printBuildResult(pm, {}, w);
    });
  }
  if (results.oracleKey) {
    w.hr(`Transaction ${txNum++}: OracleKeyMessage (0x05)`);
    printBuildResult(results.oracleKey, {}, w);
  }
  if (results.modifier) {
    w.hr(`Transaction ${txNum++}: PriceModifierMessage (0x04)`);
    printBuildResult(results.modifier, {}, w);
  }
  if (results.groups) {
    for (const group of results.groups) {
      w.hr(`Transaction ${txNum++}: PolicyGroupMessage — Group ${group.definition.summary.groupId} Definition`);
      printBuildResult(group.definition, {}, w);
      if (group.membership) {
        w.hr(`Transaction ${txNum++}: PolicyGroupMessage — Group ${group.membership.summary.groupId} Membership`);
        printBuildResult(group.membership, {}, w);
      }
    }
  }
  if (results.rate) {
    w.hr(`Transaction ${txNum++}: RateMessage (0x03)`);
    printBuildResult(results.rate, {}, w);
  }

  // After printing all of them, not on the first: an operator fixing a config
  // wants every oversize message named in one pass, rather than one per run.
  assertBroadcastable([
    ...(results.price ?? []),
    ...(results.oracleKey ? [results.oracleKey] : []),
    ...(results.modifier ? [results.modifier] : []),
    ...(results.rate ? [results.rate] : []),
    ...(results.groups ?? []).flatMap((g) => [
      ...(g.definition ? [g.definition] : []),
      ...(g.membership ? [g.membership] : []),
    ]),
  ]);
}

/**
 * Ordered foundation broadcast plan (sender, deps, OP_RETURN hex) for a bootstrap config.
 * @param {string} file
 * @param {object} opts
 * @param {import('../output.js').Writer} w
 */
export function policyBroadcastPlan(file, opts, w) {
  const config = loadBootstrapConfig(file);
  let plan;
  try {
    plan = buildBroadcastPlan(config);
  } catch (e) {
    throw asCliError(e);
  }
  // The same gate every emitting command applies: a step the network cannot
  // relay is not a step, however the plan is rendered.
  assertBroadcastable(plan.steps.map((step) => ({
    byteLength: step.byteLength, summary: { type: step.message },
  })));

  if (opts.json) {
    w.json(plan);
    return;
  }

  const stepNum = new Map(plan.steps.map((s) => [s.id, s.step]));
  w.hr('Bootstrap broadcast plan');
  w.label('Sender', plan.sender);
  for (const s of plan.steps) {
    const deps = s.dependsOn.length
      ? `   ${dim('depends on')} ${s.dependsOn.map((id) => `[${stepNum.get(id)}]`).join(', ')}`
      : '';
    w.out(`\n  ${bold(`[${s.step}]`)} ${s.message} ${dim(`(${s.versionByte})`)}   ${s.byteLength} B${deps}`);
    printPlanContents(s.contents, w);
    w.out(`      ${dim('scriptHex')} ${s.scriptHex}`);
    if (s.note) w.out(`      ${dim(s.note)}`);
  }
}

// Render the decoded payload contents: human annotations for tagged-field messages, else the
// salient decoded keys (skipping empty values and the raw bitmap kept alongside its hex form).
function printPlanContents(contents, w) {
  if (contents.fields && contents.annotations) {
    for (const [name, value] of Object.entries(contents.fields)) {
      w.out(`      ${dim(name)}  ${contents.annotations[name] ?? value}`);
    }
    return;
  }
  for (const [name, value] of Object.entries(contents)) {
    if (value == null || name === 'bitmap') continue;
    const display = Array.isArray(value) ? (value.length ? value.join(', ') : '(none)') : value;
    w.out(`      ${dim(name)}  ${display}`);
  }
}

/**
 * Decode a hex-encoded chain message — a bare payload or its OP_RETURN scriptHex.
 * @param {string} hex
 * @param {object} opts
 * @param {import('../output.js').Writer} w
 */
export function policyDecode(hex, opts, w) {
  let verified;
  try {
    verified = verifyPayload(hex);
  } catch (e) {
    throw asCliError(e);
  }
  if (opts.json) {
    w.json(verified);
    return;
  }
  w.hr('Decoded Chain Message');
  w.label('Kind', verified.kind);
  w.label('First byte', `0x${verified.firstByte.toString(16).padStart(2, '0')}`);
  w.label('Bytes', String(verified.byteLength));
  switch (verified.kind) {
    case 'price':
    case 'price-modifier':
      w.hr('Fields');
      for (const [name, value] of Object.entries(verified.fields)) {
        const annotation = verified.annotations[name];
        w.label(name, annotation ? `${value}  ${dim(annotation)}` : String(value));
      }
      if (verified.unknownTags && Object.keys(verified.unknownTags).length > 0) {
        w.hr('Unknown Tags');
        for (const [tag, value] of Object.entries(verified.unknownTags)) {
          w.label(`tag ${tag}`, String(value));
        }
      }
      break;
    case 'rate':
      w.label('Timestamp', `${verified.timestamp}  ${dim(verified.timestampIso)}`);
      w.label('fluxUsdPriceE4', `${verified.fluxUsdPriceE4}  ${dim(verified.usdPerFlux)}`);
      break;
    case 'oracle-key':
      w.label('Pubkey', verified.pubkeyHex);
      w.label('Prefix', verified.pubkeyPrefix);
      break;
    case 'policy-group':
      w.label('Subtype', verified.subtype);
      w.label('Group ID', String(verified.groupId));
      w.label('Action', verified.action ?? dim('(unknown)'));
      if (verified.subtype === 'definition') {
        w.label('Bitmap', verified.bitmapHex);
        if (verified.features.length > 0) w.label('Features', verified.features.join(', '));
        if (verified.unknownBits.length > 0) w.label('Unknown bits', verified.unknownBits.join(', '));
      } else {
        w.label('Fluxid count', String(verified.fluxidCount));
        for (const z of verified.fluxids) {
          w.label(`  ${z.type}`, z.hex);
        }
      }
      break;
    case 'legacy-price':
      w.out(`  ${dim('Legacy p_ underscore-string format. spec-policy does not parse these.')}`);
      break;
    case 'unknown':
      w.out(`  ${dim('Unknown first byte. Forward-compatible ignore — no parser applies.')}`);
      break;
    default:
      break;
  }
  for (const warning of verified.warnings) {
    w.out(`  ${red('WARNING')}: ${warning}`);
  }
}

/**
 * A PolicyGroupHistory holding one group and, unless it is the default group, one
 * fluxid's membership of it — the state the operator described on the command line.
 *
 * Nothing here came off the chain, so the positions are the order the two would have
 * to be published in: the definition, then the membership that refers to it.
 *
 * @param {object} opts - the command's options, for --fluxid
 * @param {number} groupId
 * @param {number} bitmap - the grants, already encoded
 * @returns {PolicyGroupHistory}
 */
function describedGroupHistory(opts, groupId, bitmap) {
  const history = new PolicyGroupHistory();
  history.add({
    subtype: 'definition', groupId, bitmap, actionByte: PolicyGroupMessage.GROUP_ACTION.upsert,
  }, 1, 0);
  if (groupId !== PolicyGroupMessage.DEFAULT_GROUP_ID) {
    let fluxidEntry;
    try {
      fluxidEntry = PolicyGroupMessage.encodeFluxid(opts.fluxid);
    } catch (e) {
      throw asCliError(e);
    }
    history.add({
      subtype: 'membership',
      groupId,
      actionByte: PolicyGroupMessage.GROUP_ACTION.upsert,
      fluxids: [fluxidEntry],
    }, 1, 1);
  }
  return history;
}

/**
 * Resolve a fluxid's entitlement state from an ad-hoc group+grants set.
 * @param {object} opts
 * @param {import('../output.js').Writer} w
 */
export function policyResolve(opts, w) {
  if (!opts.fluxid) {
    throw new CliError('--fluxid is required (address string)');
  }
  const groupId = Number(opts.groupId ?? 0);
  const grants = parseGrantsList(opts.grants || '');
  let bitmap;
  try {
    bitmap = encodeGrantBitmap(grants);
  } catch (e) {
    throw asCliError(e);
  }

  const history = describedGroupHistory(opts, groupId, bitmap);

  const fe = new FeatureEntitlements({ groupHistory: history });
  let fluxidBytes;
  try {
    fluxidBytes = PolicyGroupMessage.encodeFluxid(opts.fluxid).bytes;
  } catch (e) {
    throw asCliError(e);
  }
  const resolved = fe.resolve(fluxidBytes, 1 + SOFT_FORK_EFFECTIVE_DEPTH);

  if (opts.json) {
    w.json({
      fluxid: opts.fluxid,
      groupId,
      grantedFeatures: Array.from(resolved.grantedFeatures),
    });
    return;
  }
  w.hr('Resolved Entitlement');
  w.label('Fluxid', opts.fluxid);
  w.label('Group ID', String(groupId));
  w.label('Granted features', Array.from(resolved.grantedFeatures).join(', ') || dim('(none)'));
}

/**
 * Run the entitlement gate against a v9 spec for a given fluxid.
 * @param {string} [file]
 * @param {object} opts
 * @param {import('../output.js').Writer} w
 */
export function policyCheck(file, opts, w) {
  if (!opts.fluxid) {
    throw new CliError('--fluxid is required');
  }
  const { spec, isEncrypted } = loadV9Spec(file, opts.chain, w);
  const groupId = Number(opts.groupId ?? 0);
  const grants = parseGrantsList(opts.grants || '');
  let bitmap;
  try {
    bitmap = encodeGrantBitmap(grants);
  } catch (e) {
    throw asCliError(e);
  }

  const history = describedGroupHistory(opts, groupId, bitmap);

  const fe = new FeatureEntitlements({ groupHistory: history });
  let fluxidBytes;
  try {
    fluxidBytes = PolicyGroupMessage.encodeFluxid(opts.fluxid).bytes;
  } catch (e) {
    throw asCliError(e);
  }
  const result = fe.check(fluxidBytes, spec, 1 + SOFT_FORK_EFFECTIVE_DEPTH, isEncrypted);

  if (opts.json) {
    w.json(result);
    return;
  }
  w.hr('Entitlement Check');
  w.label('Fluxid', opts.fluxid);
  w.label('Group ID', String(groupId));
  w.label('Grants', Object.keys(grants).join(', ') || dim('(none)'));
  if (result.allowed) {
    w.label('Result', green('ALLOWED'));
  } else {
    w.label('Result', red('REJECTED'));
    w.label('Missing', result.missing.join(', '));
    w.label('Reason', result.reason);
  }
}
