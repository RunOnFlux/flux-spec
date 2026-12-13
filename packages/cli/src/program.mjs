/**
 * The command tree, and the one run of it that cli.mjs and the tests share.
 */
import { readFileSync } from 'node:fs';
import { Command, CommanderError } from 'commander';
import { Chain } from '@runonflux/flux-spec';
import { CliError } from './errors.js';
import { red, dim } from './output.js';

// Read from package.json so `--version` cannot drift from the published version.
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

// Imported on demand, so `--version` and `--help` do not pay for loading the spec
// packages.
const MODULES = {
  spec: () => import('./commands/spec.js'),
  generate: () => import('./commands/generate.js'),
  event: () => import('./commands/event.js'),
  ingress: () => import('./commands/ingress.js'),
  policy: () => import('./commands/policy.js'),
};

/**
 * Build the command tree, unparsed, with every handler bound to `writer`.
 *
 * Commander's trailing Command argument is dropped and the writer appended, so a
 * test can call a handler directly with a collecting writer.
 *
 * @param {import('./output.js').Writer} writer
 * @returns {Command} the root command, not yet parsed
 */
export function buildProgram(writer) {
  // Every command is handed the chain its documents are on, as `opts.chain`:
  // the --chain name resolved once, so no command reads a height on a default.
  const handler = (moduleName, exportName) => async (...args) => {
    const cmd = args.pop();
    const opts = args[args.length - 1];
    try {
      opts.chain = Chain.named(cmd.optsWithGlobals().chain);
    } catch (error) {
      throw new CliError(error.message);
    }
    const module = await MODULES[moduleName]();
    return module[exportName](...args, writer);
  };

  /**
   * The action for a command that is only a group of others.
   *
   * A group invoked bare is a missing argument: status 1, with the help on stderr.
   * Thrown, so the one place that decides exit codes decides this one. The command
   * is taken from commander's last action argument because the surrounding `const`
   * is in its temporal dead zone while the tree is built.
   *
   * @param {string} what - 'command' or 'subcommand'
   */
  const requireSubcommand = (what) => (...args) => {
    const cmd = args[args.length - 1];
    throw new CliError(`a ${what} is required`, { detail: cmd.helpInformation() });
  };

  const program = new Command();

  // Before any subcommand is added, so every one inherits them: commander throws
  // rather than ending the process, and writes help and its own errors through
  // the writer.
  program
    .exitOverride()
    .configureOutput({
      writeOut: (text) => writer.out(text.replace(/\n$/, '')),
      writeErr: (text) => writer.err(text.replace(/\n$/, '')),
    });

  program
    .name('flux-spec')
    .usage('<command> [options] [file]')
    .description('CLI tool for inspecting, validating, and converting Flux app specs and events')
    .version(version)
    .option('--chain <name>', 'the chain the documents are on, by fluxd\'s name for it (main, labnet)', 'main')
    .showHelpAfterError()
    .action(requireSubcommand('command'));

  // ── spec subcommands ─────────────────────────────────────────────────────────

  const spec = program
    .command('spec')
    .description('Commands for app specs (the payload)')
    .action(requireSubcommand('subcommand'));

  spec
    .command('inspect')
    .description('Show spec info, canonical form, content hash, and v9 conversion')
    .argument('[file]', 'JSON spec file (or pipe to stdin)')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('spec', 'specInspect'));

  spec
    .command('validate')
    .description('Validate a spec as if submitting (rejects unknown fields)')
    .argument('[file]', 'JSON spec file (or pipe to stdin)')
    .option('--json', 'Machine-readable JSON output')
    .option('--canonical', 'Validate against the strict canonical schema instead of submission')
    .action(handler('spec', 'specValidate'));

  spec
    .command('canonical')
    .description('Output the signable spec (v1-v8) or canonical spec (v9)')
    .argument('[file]', 'JSON spec file (or pipe to stdin)')
    .option('--json', 'Output as JSON (default is util.inspect)')
    .action(handler('spec', 'specCanonical'));

  spec
    .command('hash')
    .description('Output the SHA-256 content hash of the canonical form')
    .argument('[file]', 'JSON spec file (or pipe to stdin)')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('spec', 'specHash'));

  spec
    .command('convert')
    .description('Convert a v1-v8 spec to v9')
    .argument('[file]', 'JSON spec file (or pipe to stdin)')
    .option('--height <number>', 'Confirmation block height (required for v6+ TTL conversion)')
    .option('--json', 'Machine-readable JSON output (includes warnings)')
    .action(handler('spec', 'specConvert'));

  spec
    .command('compare')
    .description('Compare two specs: classify update type and free-update eligibility')
    .argument('<old>', 'Old spec JSON file')
    .argument('<new>', 'New spec JSON file')
    .option('--height <number>', 'Block height the two terms are measured at', '0')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('spec', 'specCompare'));

  spec
    .command('deployment')
    .description('Show Docker deployment projection (resolved host mounts, merged LB, startup order)')
    .argument('[file]', 'JSON spec file (or pipe to stdin)')
    .option('--apps-folder <path>', 'Host apps folder', '/dat/var/lib/fluxos/flux-apps')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('spec', 'specDeploy'));

  spec
    .command('constraints')
    .description('Show v9 constraints: node tiers, resource limits, banned ports, reserved names')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('spec', 'specConstraints'));

  spec
    .command('sign-payload')
    .description('Build the signing payload for a spec (what the wallet signs)')
    .argument('[file]', 'JSON spec file (or pipe to stdin)')
    .option('--type <type>', 'Message type: fluxappregister or fluxappupdate', 'fluxappregister')
    .option('--timestamp <ms>', 'Timestamp in milliseconds (default: now)')
    .option('--no-extend', 'Sign a config-only update: expiry unchanged, priced as the difference. What `spec compare` advises when the TTL has not increased. Registrations always extend')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('spec', 'specSignPayload'));

  spec
    .command('placement')
    .description('Show placement requirements, or test a node against them')
    .argument('[file]', 'JSON spec file (or pipe to stdin)')
    .option('--node <json>', 'Node info JSON to test: {"hasStaticIp":true,"isDataCenter":false,"location":{"continent":"EU"}}')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('spec', 'specPlacement'));

  spec
    .command('generate')
    .description('Generate a random v9 spec (minimal, typical, or full)')
    .option('--owner <address>', 'The address that will sign the spec (required)')
    .option('-p, --profile <profile>', 'Spec profile: minimal, typical, full', 'minimal')
    .option('--canonical', 'Output as canonical spec (with all defaults filled)')
    .action(handler('generate', 'generateSpec'));

  // ── event subcommands ────────────────────────────────────────────────────────

  const event = program
    .command('event')
    .description('Commands for app events (the signed message envelope)')
    .action(requireSubcommand('subcommand'));

  event
    .command('inspect')
    .description('Show event info, spec, hash verification, and signature verification')
    .argument('[file]', 'JSON event file (or pipe to stdin)')
    .option('--previous-owner <address>', 'The owner on record, which authorises an update')
    .option('--height <number>', 'The height an update is judged at, for the signers in force there (a confirmed message\'s own height by default)')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('event', 'eventInspect'));

  event
    .command('verify')
    .description('Verify hash and signature')
    .argument('[file]', 'JSON event file (or pipe to stdin)')
    .option('--previous-owner <address>', 'The owner on record, which authorises an update (required for an update)')
    .option('--height <number>', 'The height an update is judged at, for the signers in force there (a confirmed message\'s own height by default)')
    .option('--signer <address...>', 'Additional signer addresses to try')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('event', 'eventVerify'));

  event
    .command('canonical')
    .description('Output the canonical form of the inner spec')
    .argument('[file]', 'JSON event file (or pipe to stdin)')
    .option('--json', 'Output as JSON (default is util.inspect)')
    .action(handler('event', 'eventCanonical'));

  event
    .command('hash')
    .description('Show message hash, content hash, and stored hash')
    .argument('[file]', 'JSON event file (or pipe to stdin)')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('event', 'eventHash'));

  // ── ingress subcommands ──────────────────────────────────────────────────────

  const ingress = program
    .command('ingress')
    .description('Commands for ingress attestations (where a register/update entered the network)')
    .action(requireSubcommand('subcommand'));

  ingress
    .command('keygen')
    .description('Generate a fluxteam ingress sealing keypair (run offline; prints keyring entry + FluxOS constants)')
    .option('--kid <kid>', 'Key id stamped into every record sealed to this key', 'ft-2026a')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('ingress', 'ingressKeygen'));

  ingress
    .command('decrypt')
    .description('Decrypt the sealed source of fluxteam-fetched ingress attestations (fluxteam keyring required)')
    .argument('[file]', 'JSON attestation record(s), a by-hash or by-app API response (or pipe to stdin)')
    .requiredOption('--keyring <path>', 'Path to the fluxteam kid-indexed keyring JSON')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('ingress', 'ingressDecrypt'));

  // ── policy subcommands ──────────────────────────────────────────────────────

  const policy = program
    .command('policy')
    .description('Commands for v9 spec policy: pricing, entitlements, chain messages')
    .action(requireSubcommand('subcommand'));

  policy
    .command('info')
    .description('Show spec-policy consensus constants and effective-height assumptions')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('policy', 'policyInfo'));

  policy
    .command('tags')
    .description('Show the price message tag allocation table')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('policy', 'policyTags'));

  policy
    .command('bits')
    .description('Show the feature bitmap and policy group message allocation')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('policy', 'policyBits'));

  policy
    .command('groups')
    .description('Show the policy group system overview')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('policy', 'policyGroups'));

  policy
    .command('classify-port')
    .description('Show the pricing tier (and banned status) of a port number')
    .argument('<port>', 'TCP/UDP port number')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('policy', 'policyClassifyPort'));

  policy
    .command('inputs')
    .description('Show the structured pricing inputs for a v9 spec')
    .argument('[file]', 'v9 spec JSON file (or pipe to stdin)')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('policy', 'policyInputs'));

  policy
    .command('price')
    .description('Compute a full PriceBreakdown for a v9 spec')
    .argument('[file]', 'v9 spec JSON file (or pipe to stdin)')
    .option('--rates <file>', 'JSON file with commodity rates (overrides example rates)')
    .option('--fees <file>', 'JSON file with feature fees (overrides example fees)')
    .option('--modifiers <file>', "JSON file with the price-modifier values in force (PriceModifierHistory.resolveAt): the network's discounts and surcharges")
    .option('--height <number>', 'Block height to record in the breakdown', '0')
    .option('--json', 'Machine-readable JSON output')
    .option('--flux-usd-price-e4 <N>', 'FLUX/USD price x 10000 (e.g. 653 = $0.0653) - converts the total to FLUX')
    .action(handler('policy', 'policyPrice'));

  policy
    .command('price-update')
    .description('Compute pricing for an update, including the v9 free-update check')
    .argument('<old>', 'Old v9 spec JSON file')
    .argument('<new>', 'New v9 spec JSON file')
    .option('--rates <file>', 'JSON file with commodity rates')
    .option('--fees <file>', 'JSON file with feature fees')
    .option('--modifiers <file>', "JSON file with the price-modifier values in force (PriceModifierHistory.resolveAt): the network's discounts and surcharges")
    .option('--height <number>', 'Block height to record in the breakdown', '0')
    .option('--json', 'Machine-readable JSON output')
    .option('--flux-usd-price-e4 <N>', 'FLUX/USD price x 10000 (e.g. 653 = $0.0653) - converts the total to FLUX')
    .action(handler('policy', 'policyPriceUpdate'));

  policy
    .command('encode-config')
    .description('Encode all chain messages from a JSON config file')
    .argument('<file>', 'JSON config file path')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('policy', 'policyEncodeConfig'));

  policy
    .command('broadcast-plan')
    .description('Ordered foundation broadcast plan (sender, deps, OP_RETURN hex) for a bootstrap config')
    .argument('<file>', 'JSON config file path')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('policy', 'policyBroadcastPlan'));

  policy
    .command('calibrate')
    .description('Calibrate PriceMessage commodity rates from operational USD sticker rates: round(stickerMicrodollars / (1 + markup))')
    .option('--cpu <USD>', 'CPU sticker rate, USD per 0.1 core per month (e.g. 0.15)')
    .option('--memory <USD>', 'Memory sticker rate, USD per 100 MB per month (e.g. 0.05)')
    .option('--storage <USD>', 'Storage sticker rate, USD per GB per month (e.g. 0.02)')
    .option('--std-port <USD>', 'Standard port sticker rate, USD per port per month')
    .option('--prem-port <USD>', 'Premium port sticker rate, USD per port per month (e.g. 2.00)')
    .option('--static-ip <USD>', 'Static IP sticker rate, USD per month (e.g. 2.00)')
    .option('--min-price <USD>', 'Minimum price floor, USD (e.g. 0.99)')
    .option('--fiat-markup-bp <N>', 'Fiat markup basis points (default 500 = 5%); matches the 0x04 fiatMarkupBp')
    .option('--write <config>', 'Surgically update the price block of a bootstrap config in place (validated against bootstrap-schema.json before writing)')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('policy', 'policyCalibrate'));

  policy
    .command('encode-price')
    .description('Encode a price message (commodity rates + feature fees)')
    .option('--cpu-rate <N>', 'CPU rate in microdollars per 0.1 core per month')
    .option('--memory-rate <N>', 'Memory rate in microdollars per 100 MB per month')
    .option('--storage-rate <N>', 'Storage rate in microdollars per GB per month')
    .option('--std-port-rate <N>', 'Standard port rate in microdollars per port per month')
    .option('--prem-port-rate <N>', 'Premium port rate in microdollars per port per month')
    .option('--static-ip-rate <N>', 'Static IP rate in microdollars per month')
    .option('--min-price <N>', 'USD floor in microdollars')
    .option('--min-price-flux-sats <N>', 'FLUX backstop in satoshis')
    .option('--standard-period-seconds <N>', 'Seconds per priced period (rates are quoted per this; 2640000 = legacy month)')
    .option('--http-lb-fee <N>', 'HTTP load balancer fee in microdollars')
    .option('--tcp-lb-fee <N>', 'TCP load balancer fee in microdollars')
    .option('--custom-domain-rate <N>', 'Custom domain rate in microdollars')
    .option('--managed-cert-rate <N>', 'Managed certificate rate in microdollars')
    .option('--backend-tls-fee <N>', 'Backend TLS fee in microdollars')
    .option('--sticky-session-fee <N>', 'Sticky session fee in microdollars')
    .option('--data-center-fee <N>', 'Data center fee in microdollars')
    .option('--geo-restrict-fee <N>', 'Geo restriction fee in microdollars')
    .option('--encrypted-spec-fee <N>', 'Encrypted spec fee in microdollars')
    .option('--graceful-shutdown-fee <N>', 'Graceful shutdown fee in microdollars')
    .option('--pre-stop-fee <N>', 'PreStop hook fee in microdollars')
    .option('--telemetry-fee <N>', 'Telemetry fee in microdollars')
    .option('--mesh-fee <N>', 'Mesh networking fee in microdollars')
    .option('--content-blobs-fee <N>', 'Content blobs fee in microdollars')
    .option('--dns-lb-fee <N>', 'DNS load balancer fee in microdollars')
    .option('--sync-fee <N>', 'Sync fee in microdollars')
    .option('--network-sharing-fee <N>', 'Network sharing fee in microdollars')
    .option('--split', 'Split into multiple <=80-byte PriceMessages if the fields overflow one OP_RETURN')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('policy', 'policyEncodePrice'));

  policy
    .command('encode-modifier')
    .description('Encode a price modifier message (discounts, surcharges, fiat markup)')
    .option('--duration-bucket1-min-seconds <N>', 'Duration bucket 1 minimum (seconds)')
    .option('--duration-bucket1-discount-bp <N>', 'Duration bucket 1 discount (basis points, 300 = 3%)')
    .option('--duration-bucket2-min-seconds <N>', 'Duration bucket 2 minimum (seconds)')
    .option('--duration-bucket2-discount-bp <N>', 'Duration bucket 2 discount (basis points)')
    .option('--duration-bucket3-min-seconds <N>', 'Duration bucket 3 minimum (seconds)')
    .option('--duration-bucket3-discount-bp <N>', 'Duration bucket 3 discount (basis points)')
    .option('--fiat-markup-bp <N>', 'Fiat payment markup (basis points, 500 = 5%)')
    .option('--update-discount-bp <N>', 'Flat update discount (basis points, 1000 = 10%)')
    .option('--instance-tier1-breakpoint <N>', 'Instance tier 1 breakpoint (instance count)')
    .option('--instance-tier1-surcharge-bp <N>', 'Instance tier 1 surcharge (basis points, 500 = 5%)')
    .option('--instance-tier2-breakpoint <N>', 'Instance tier 2 breakpoint (instance count)')
    .option('--instance-tier2-surcharge-bp <N>', 'Instance tier 2 surcharge (basis points)')
    .option('--instance-tier3-breakpoint <N>', 'Instance tier 3 breakpoint (instance count)')
    .option('--instance-tier3-surcharge-bp <N>', 'Instance tier 3 surcharge (basis points)')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('policy', 'policyEncodeModifier'));

  policy
    .command('encode-rate')
    .description('Encode a rate message (FLUX/USD oracle rate)')
    .requiredOption('--flux-usd-price-e4 <N>', 'FLUX/USD price × 10000 (e.g. 653 = $0.0653)')
    .option('--timestamp <N>', 'Unix timestamp in seconds (defaults to now)')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('policy', 'policyEncodeRate'));

  policy
    .command('encode-oracle-key')
    .description('Encode an oracle key message: a scoped signing key and the role it signs for')
    .requiredOption('--pubkey <hex>', '33-byte compressed secp256k1 public key (hex)')
    .option('--role <role>', "What the key signs for: 'oracle' (the FLUX/USD rate) or 'availability' (unclaimed-payment voids)", 'oracle')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('policy', 'policyEncodeOracleKey'));

  policy
    .command('encode-group-definition')
    .description('Encode a policy group definition message')
    .requiredOption('--group-id <N>', 'Group ID (integer 0-255)')
    .option('--grants <list>', 'Comma-separated grant names (e.g. loadBalancing,gracefulShutdown)')
    .option('--action <name>', 'upsert | delete', 'upsert')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('policy', 'policyEncodeGroupDefinition'));

  policy
    .command('encode-group-membership')
    .description('Encode a policy group membership message')
    .requiredOption('--group-id <N>', 'Group ID (integer 0-255)')
    .requiredOption('--fluxids <list>', 'Comma-separated addresses (Bitcoin or Ethereum)')
    .option('--action <name>', 'upsert | delete', 'upsert')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('policy', 'policyEncodeGroupMembership'));

  policy
    .command('decode')
    .description('Decode a hex-encoded chain message — accepts a bare payload or its OP_RETURN scriptHex')
    .argument('<hex>', 'Hex of a chain message payload, or the OP_RETURN scriptHex (6a-prefixed)')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('policy', 'policyDecode'));

  policy
    .command('resolve')
    .description('Resolve a fluxid\'s entitlement state from an ad-hoc group+grants set')
    .requiredOption('--fluxid <address>', 'Fluxid address (Bitcoin or Ethereum)')
    .option('--group-id <number>', 'Group ID (default 0)', '0')
    .option('--grants <list>', 'Comma-separated grant names (e.g. loadBalancing,gracefulShutdown)')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('policy', 'policyResolve'));

  policy
    .command('check')
    .description('Run the entitlement gate against a v9 spec for a given fluxid')
    .argument('[file]', 'v9 spec JSON file (or pipe to stdin)')
    .requiredOption('--fluxid <address>', 'Fluxid address (Bitcoin or Ethereum)')
    .option('--group-id <number>', 'Group ID (default 0)', '0')
    .option('--grants <list>', 'Comma-separated grant names (e.g. loadBalancing,gracefulShutdown)')
    .option('--json', 'Machine-readable JSON output')
    .action(handler('policy', 'policyCheck'));

  return program;
}

/**
 * Run one command line and answer its exit status.
 *
 * The one place that decides how a failure reaches the operator. A CliError is a
 * failure the operator can act on, so it prints as a message. Anything else
 * escaping a handler is a defect in this tool, and printing it as a plain message
 * would hide that — it is thrown on, with its stack, because someone needs to
 * read it.
 *
 * @param {string[]} argv - as process.argv: the node binary, the script, then the arguments
 * @param {import('./output.js').Writer} writer - the command's stdin, stdout and stderr
 * @returns {Promise<number>} the exit status
 */
export async function run(argv, writer) {
  try {
    await buildProgram(writer).parseAsync(argv);
    return 0;
  } catch (error) {
    if (error instanceof CommanderError) return error.exitCode;
    if (!(error instanceof CliError)) throw error;
    if (!error.quiet) {
      writer.err(red(error.prefix ? `Error: ${error.message}` : error.message));
      if (error.detail) writer.err(dim(error.detail));
    }
    return error.exitCode;
  }
}
