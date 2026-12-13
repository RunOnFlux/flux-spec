import {
  UpdatePolicy,
  NodeTierV9, SpecConstraintsV9, BANNED_HOST_PORTS, PREMIUM_HOST_PORTS,
  buildSignaturePayload, buildSignaturePayloadV2,
  APP_EVENT_TYPE,
} from '@runonflux/flux-spec';
import { DeploymentSpec } from '@runonflux/flux-spec-backend';
import { CliError } from '../errors.js';
import { readJson } from '../io.js';
import {
  dim, bold, green, red, yellow, cyan, pretty,
} from '../output.js';
import {
  resolveVersionClass, loadSpecTolerant, loadSpecStrict, sealedInstance, requireSpec, assertReadable,
  requireCanonical, requireContentHash, sealedSpecRoute,
  rethrowAsLoadFailure,
} from '../specHelpers.js';
import {
  FAILURE, INTERNAL_NOTE, asCliError, classify, exitCodeFor, reportFailure, writeFailure,
} from '../validationFailure.js';

/**
 * A draft as `--json` reports it.
 * @param {import('@runonflux/flux-spec').SpecDraft} draft
 * @returns {Object}
 */
function draftJson(draft) {
  return {
    spec: draft.document, complete: draft.complete, errors: draft.errors, warnings: draft.warnings,
  };
}

/**
 * A draft's document, then what the owner must resolve before signing it.
 * @param {import('@runonflux/flux-spec').SpecDraft} draft
 * @param {import('../output.js').Writer} w
 */
function writeDraft(draft, w) {
  w.dump(draft.document);
  if (!draft.complete) {
    w.out(`\n  ${yellow('Incomplete — resolve before signing:')}`);
    for (const error of draft.errors) w.out(`  ${red('•')} ${error.message}`);
  }
}

/**
 * Show a spec's metadata, canonical form, content hash, and — for an earlier
 * version — its upgrade draft.
 * @param {string} [file] - JSON spec file, or stdin when absent
 * @param {{json?: boolean}} opts
 * @param {import('../output.js').Writer} w
 */
export async function specInspect(file, opts, w) {
  const blob = readJson(file, w);
  requireSpec(blob);
  let spec;
  try {
    spec = loadSpecTolerant(blob, opts.chain);
  } catch (e) {
    rethrowAsLoadFailure(e, 'loading spec');
  }

  const sealed = spec.sealed;

  if (opts.json) {
    const result = {
      version: spec.version,
      name: spec.name,
      owner: spec.owner,
      description: spec.description,
      instances: spec.instances,
      encrypted: sealed,
      // null while sealed, matching how the event layer models it — the content hash
      // is over the cleartext canonical, which is not available here.
      contentHash: spec.contentHash(),
      signableSpec: spec.toCanonical(),
    };
    if (spec.version < 9 && !sealed) {
      try {
        result.upgradeDraft = draftJson(await spec.upgradeDraft());
      } catch (e) {
        result.upgradeDraft = { error: e.message };
      }
    }
    w.json(result);
    return;
  }

  w.hr('Spec Info');
  w.label('Version', cyan(`v${spec.version}`));
  w.label('Name', bold(spec.name));
  w.label('Owner', spec.owner);
  w.label('Description', spec.description);
  w.label('Instances', String(spec.instances));
  if (sealed) {
    w.label('Encrypted', yellow('yes (components/contacts require decryption)'));
  }

  const contentHash = spec.contentHash();
  w.hr('Content Hash');
  w.out(contentHash
    ? `  ${cyan(contentHash)}`
    : `  ${dim('unavailable while sealed — taken over the cleartext canonical form')}`);

  w.hr(spec.version >= 9 ? 'Canonical Spec' : `Signable Spec (v${spec.version})`);
  const canonical = spec.toCanonical();
  if (canonical) {
    w.dump(canonical);
  } else {
    w.out(`  ${dim('unavailable while sealed — the canonical form is over the cleartext')}`);
  }

  if (spec.version < 9 && !sealed) {
    w.hr('Upgrade Draft');
    try {
      const draft = await spec.upgradeDraft();
      if (draft.warnings.length > 0) {
        for (const warning of draft.warnings) w.out(`  ${yellow('Warning:')} ${warning}`);
        w.out('');
      }
      writeDraft(draft, w);
    } catch (e) {
      writeFailure(e, w, 'Upgrade failed');
    }
  } else if (spec.version < 9 && sealed) {
    w.hr('Upgrade Draft');
    w.out(`  ${dim('Skipped — encrypted spec, components/contacts require decryption')}`);
  }
}

/**
 * Validate a spec as the network would on submission, or against the canonical schema.
 * @param {string} [file] - JSON spec file, or stdin when absent
 * @param {{json?: boolean, canonical?: boolean}} opts
 * @param {import('../output.js').Writer} w
 */
export function specValidate(file, opts, w) {
  const blob = readJson(file, w);
  requireSpec(blob);
  const VersionClass = resolveVersionClass(blob);
  const version = blob.version;

  // Validation is defined over the cleartext: the network decrypts at its perimeter
  // and validates what comes out, which is why the encrypted classes have no
  // submission validator. Without the cleartext there is nothing to check, and
  // reporting on the wrapper alone would claim a check the platform never defines.
  // A refusal, not a verdict — the spec is not invalid, it is unreadable from here.
  const sealedSpec = sealedInstance(blob, opts.chain);
  if (sealedSpec) {
    throw new CliError('Cannot validate a sealed spec — decrypt it first', {
      prefix: false,
      detail: sealedSpecRoute(sealedSpec),
    });
  }

  // Canonical mode: validate only against the strict canonical schema.
  // Does not run withDefaults or construct an instance — callers using this
  // mode are asserting the blob is already in canonical form.
  if (opts.canonical) {
    if (!VersionClass.canonicalSchema) {
      throw new CliError(`v${version} does not support canonical schema validation`);
    }
    const result = VersionClass.validateCanonical(blob);
    if (result.valid) {
      if (opts.json) {
        w.json({ valid: true, checked: 'canonical', errors: [] });
      } else {
        w.out(`${green('✓')} v${version} ${bold(`"${blob.name || '(unnamed)'}"`)} — ${green('valid')} ${dim('(canonical form)')}`);
      }
      return;
    }
    // The caller asserted the blob was already canonical and it is not: their claim,
    // their fix. validateCanonical returns entries, never throws, so there is no
    // internal-invariant case to separate out here.
    throw reportFailure(w, opts, {
      checked: 'canonical',
      headline: `${red('✗')} v${version} — ${red('not in canonical form:')}`,
      summary: 'not in canonical form',
      errors: result.errors,
    });
  }

  // Input errors and library-bug errors are collected apart: one asks the operator to
  // change the spec, the other says nothing they change will help.
  const errors = [];
  let internalErrors = null;
  let toolMessage = null;

  if (VersionClass.submissionSchema) {
    const schemaResult = VersionClass.validateSchema(blob);
    if (!schemaResult.valid) errors.push(...schemaResult.errors);
  }

  let spec = null;
  try {
    spec = loadSpecStrict(blob, { chain: opts.chain });
  } catch (e) {
    const { failure, entries } = classify(e);
    if (failure === FAILURE.INTERNAL_INVARIANT) internalErrors = entries;
    else if (failure === FAILURE.INVALID_SPEC) errors.push(...entries);
    // Not a validation verdict at all — the deserializer objecting in its own terms.
    // It carries no path and no code, so it is reported as a message rather than
    // fabricated into an entry the shape says must have both.
    else toolMessage = e.message;
  }

  if (errors.length === 0 && !internalErrors && !toolMessage) {
    if (opts.json) {
      w.json({ valid: true, checked: 'submission', errors: [] });
    } else {
      w.out(`${green('✓')} v${version} ${bold(`"${spec.name}"`)} — ${green('valid')} ${dim('(submission)')}`);
    }
    return;
  }

  throw reportFailure(w, opts, {
    checked: 'submission',
    headline: `${red('✗')} v${version} — ${red('validation failed:')}`,
    summary: 'validation failed',
    errors,
    internalErrors,
    toolMessage,
  });
}

/**
 * Emit the signable form (v1-v8) or canonical form (v9) of a spec.
 * @param {string} [file] - JSON spec file, or stdin when absent
 * @param {{json?: boolean}} opts
 * @param {import('../output.js').Writer} w
 */
export function specCanonical(file, opts, w) {
  const blob = readJson(file, w);
  requireSpec(blob);
  let spec;
  try {
    spec = loadSpecTolerant(blob, opts.chain);
  } catch (e) {
    throw asCliError(e);
  }
  const canonical = requireCanonical(spec, 'show the canonical form of');
  if (opts.json) {
    w.json(canonical);
  } else {
    w.dump(canonical);
  }
}

/**
 * Emit the SHA-256 content hash of a spec's canonical form.
 * @param {string} [file] - JSON spec file, or stdin when absent
 * @param {{json?: boolean}} opts
 * @param {import('../output.js').Writer} w
 */
export function specHash(file, opts, w) {
  const blob = readJson(file, w);
  requireSpec(blob);
  let spec;
  try {
    spec = loadSpecTolerant(blob, opts.chain);
  } catch (e) {
    throw asCliError(e);
  }
  // The content hash is taken over the CLEARTEXT canonical form, so a sealed spec has
  // none to report — hashing its ciphertext instead would mint a second, wrong identity
  // for the same app. A command whose entire output is a hash refuses rather than
  // printing a placeholder a caller would go on to use.
  assertReadable(spec, 'hash');
  if (opts.json) {
    w.out(JSON.stringify({ contentHash: spec.contentHash() }));
  } else {
    w.out(spec.contentHash());
  }
}

/**
 * Convert a v1-v8 spec to v9, reporting what the conversion had to assume.
 * @param {string} [file] - JSON spec file, or stdin when absent
 * @param {{json?: boolean, height?: string}} opts
 * @param {import('../output.js').Writer} w
 */
export async function specConvert(file, opts, w) {
  const blob = readJson(file, w);
  requireSpec(blob);
  let spec;
  try {
    spec = loadSpecTolerant(blob, opts.chain);
  } catch (e) {
    throw asCliError(e);
  }

  if (spec.version === 9) {
    throw new CliError('Already a v9 spec — nothing to convert');
  }

  if (spec.sealed) {
    throw new CliError('Encrypted spec — components/contacts require decryption before conversion', { prefix: false });
  }

  try {
    const options = {};
    if (opts.height) options.confirmationHeight = Number(opts.height);
    const draft = await spec.upgradeDraft(options);

    if (draft.warnings.length > 0) {
      for (const warning of draft.warnings) w.err(`${yellow('Warning:')} ${warning}`);
      w.err('');
    }

    if (opts.json) {
      w.json(draftJson(draft));
    } else {
      w.hr('Upgrade Draft');
      writeDraft(draft, w);
    }
  } catch (e) {
    // The message is the library's, composed from every entry — the context this adds
    // is which step produced it, not a second copy of what it said.
    const { failure } = classify(e);
    throw new CliError(`Conversion failed: ${e.message}`, {
      prefix: false,
      exitCode: exitCodeFor(failure),
      detail: failure === FAILURE.INTERNAL_INVARIANT ? INTERNAL_NOTE : null,
    });
  }
}

/**
 * Classify the change between two specs and say which extend flag an update needs.
 * @param {string} [oldFile] - old spec JSON file, or stdin when absent
 * @param {string} newFile - new spec JSON file
 * @param {{json?: boolean, height?: string, chain: import('@runonflux/flux-spec').Chain}} opts -
 *   `height` is the block height both terms are measured at
 * @param {import('../output.js').Writer} w
 */
export function specCompare(oldFile, newFile, opts, w) {
  const oldBlob = readJson(oldFile, w);
  requireSpec(oldBlob);

  if (!newFile) {
    throw new CliError('two spec files are required (old and new)');
  }
  const newBlob = readJson(newFile, w);
  requireSpec(newBlob);

  let oldSpec;
  let newSpec;
  try {
    oldSpec = loadSpecTolerant(oldBlob, opts.chain);
  } catch (e) {
    rethrowAsLoadFailure(e, 'loading old spec');
  }
  try {
    newSpec = loadSpecTolerant(newBlob, opts.chain);
  } catch (e) {
    rethrowAsLoadFailure(e, 'loading new spec');
  }

  const versionOnly = UpdatePolicy.isVersionOnlyUpgrade(oldSpec, newSpec);
  const cancellation = UpdatePolicy.isCancellation(newSpec);
  const identical = oldSpec.equals(newSpec);
  const height = opts.height ? Number(opts.height) : 0;
  const ttlIncreased = newSpec.termSeconds({ height }) > oldSpec.termSeconds({ height });

  let classification;
  if (identical) classification = 'identical';
  else if (cancellation) classification = 'cancellation';
  else if (versionOnly) classification = 'version-only-upgrade';
  else classification = 'full-update';

  if (opts.json) {
    w.json({
      classification,
      identical,
      versionOnly,
      cancellation,
      ttlIncreased,
      old: { version: oldSpec.version, name: oldSpec.name },
      new: { version: newSpec.version, name: newSpec.name },
    });
    return;
  }

  w.hr('Comparison');
  w.label('Old', `v${oldSpec.version} "${oldSpec.name}"`);
  w.label('New', `v${newSpec.version} "${newSpec.name}"`);

  w.hr('Classification');
  const classColors = {
    identical: green,
    cancellation: red,
    'version-only-upgrade': cyan,
    'full-update': yellow,
  };
  w.out(`  ${(classColors[classification] || cyan)(classification)}`);

  w.hr('Update Policy');
  w.label('Identical', identical ? green('yes') : 'no');
  w.label('Version-only upgrade', versionOnly ? green('yes') : 'no');
  w.label('TTL increased', ttlIncreased ? yellow('yes — extend: true required') : 'no');
  w.label('Cancellation', cancellation ? red('yes') : 'no');

  w.hr('Extend Flag Guidance');
  if (identical) {
    w.out(`  ${dim('No changes — update not needed.')}`);
  } else if (ttlIncreased) {
    w.out(`  ${yellow('extend: true')} — TTL increased, user must pay for new duration.`);
  } else {
    w.out(`  ${green('extend: false')} — config change only, expiry unchanged.`);
    w.out(`  ${dim('Price = cost difference (free if new spec is same or cheaper).')}`);
  }
}

/**
 * What a node builds a component's container from, read through the component's
 * own projection: its names, image, resources, mounts, the Docker port bindings and
 * environment, its command and its dependencies.
 *
 * @param {import('@runonflux/flux-spec-backend').DeploymentComponent} comp
 */
function containerView(comp) {
  return {
    identifier: comp.identifier,
    hostname: comp.hostname,
    networkName: comp.networkName,
    replica: comp.replica,
    image: comp.image,
    cpu: comp.cpu,
    memory: comp.memory,
    storage: comp.storage,
    rootFsGb: comp.rootFsGb,
    swapGb: comp.swapGb,
    mounts: comp.mounts,
    portBindings: comp.toDockerPortBindings(),
    env: comp.toDockerEnv(),
    cmd: comp.cmd,
    entrypoint: comp.entrypoint,
    init: comp.init,
    restartPolicy: comp.restartPolicy,
    dependsOn: Object.fromEntries(comp.dependencyEntries()),
  };
}

/**
 * Show the Docker deployment projection a node would build from a spec.
 * @param {string} [file] - JSON spec file, or stdin when absent
 * @param {{json?: boolean, appsFolder?: string}} opts
 * @param {import('../output.js').Writer} w
 */
export function specDeploy(file, opts, w) {
  const blob = readJson(file, w);
  requireSpec(blob);
  let spec;
  try {
    spec = loadSpecTolerant(blob, opts.chain);
  } catch (e) {
    rethrowAsLoadFailure(e, 'loading spec');
  }

  if (spec.sealed) {
    throw new CliError('Encrypted spec — components/contacts require decryption', { prefix: false });
  }

  const appsFolder = opts.appsFolder || '/dat/var/lib/fluxos/flux-apps';
  let deployment;
  try {
    deployment = DeploymentSpec.fromSpec(spec, appsFolder, { replica: null });
  } catch (e) {
    throw new CliError(`Error building deployment: ${e.message}`, { prefix: false });
  }

  if (opts.json) {
    const out = {
      appName: deployment.appName,
      startupOrder: deployment.startupOrder,
      components: {},
    };
    for (const name of deployment.startupOrder) {
      out.components[name] = containerView(deployment.getComponent(name));
    }
    w.json(out);
    return;
  }

  w.hr('Deployment Spec');
  w.label('App Name', bold(deployment.appName));

  w.hr('Startup Order');
  for (let i = 0; i < deployment.startupOrder.length; i++) {
    w.out(`  ${dim(`${i + 1}.`)} ${deployment.startupOrder[i]}`);
  }

  for (const name of deployment.startupOrder) {
    w.hr(`Component: ${name}`);
    w.dump(containerView(deployment.getComponent(name)));
  }
}

/**
 * Show the v9 platform constraints a spec is validated against.
 * @param {{json?: boolean}} opts
 * @param {import('../output.js').Writer} w
 */
export function specConstraints(opts, w) {
  const tiers = NodeTierV9.tiers;
  const reserved = NodeTierV9.systemReserved;
  const maxApp = NodeTierV9.maxAppResources();

  const constraints = {
    nodeTiers: tiers,
    systemReserved: reserved,
    maxAppResources: maxApp,
    bannedPorts: BANNED_HOST_PORTS,
    premiumPorts: PREMIUM_HOST_PORTS,
    blockedDomainSuffixes: SpecConstraintsV9.blockedDomainSuffixes,
    maxPortsPerComponent: SpecConstraintsV9.maxPortsPerComponent,
    maxEnvSizeBytes: SpecConstraintsV9.maxEnvSizeBytes,
    reservedMountSources: SpecConstraintsV9.reservedMountSources,
    durationRanges: SpecConstraintsV9.durationRanges,
  };

  if (opts.json) {
    w.json(constraints);
    return;
  }

  w.hr('Node Tiers (v9)');
  for (const [name, tier] of Object.entries(tiers)) {
    w.label(name, `cpu: ${tier.cpu}, memory: ${tier.memoryMb} MB, disk: ${tier.diskGb} GB`);
  }

  w.hr('System Reserved');
  w.label('Reserved', `cpu: ${reserved.cpu}, memory: ${reserved.memoryMb} MB, disk: ${reserved.diskGb} GB`);

  w.hr('Max App Resources');
  w.label('Per-app max', `cpu: ${maxApp.cpu}, memory: ${maxApp.memoryMb} MB, disk: ${maxApp.diskGb} GB`);

  w.hr('Port Policy');
  w.label('Banned', pretty(BANNED_HOST_PORTS));
  w.label('Premium', pretty(PREMIUM_HOST_PORTS));
  w.label('Max per component', String(SpecConstraintsV9.maxPortsPerComponent));

  w.hr('Limits');
  w.label('Max env size', `${SpecConstraintsV9.maxEnvSizeBytes} bytes`);
  w.label('Reserved mount sources', SpecConstraintsV9.reservedMountSources.join(', '));
  w.label('Blocked domain suffixes', SpecConstraintsV9.blockedDomainSuffixes.join(', '));

  w.hr('Duration Ranges');
  for (const [name, range] of Object.entries(SpecConstraintsV9.durationRanges)) {
    w.label(name, `${range.min}s – ${range.max}s`);
  }
}

/**
 * Build the payload a wallet signs to register or update an app.
 * @param {string} [file] - JSON spec file, or stdin when absent
 * @param {{json?: boolean, type?: string, timestamp?: string, extend?: boolean}} opts
 * @param {import('../output.js').Writer} w
 */
export function specSignPayload(file, opts, w) {
  const blob = readJson(file, w);
  requireSpec(blob);
  let spec;
  try {
    spec = loadSpecTolerant(blob, opts.chain);
  } catch (e) {
    rethrowAsLoadFailure(e, 'loading spec');
  }

  const type = opts.type || APP_EVENT_TYPE.REGISTER;
  const timestamp = opts.timestamp ? Number(opts.timestamp) : Date.now();

  let payload;
  if (spec.version >= 9) {
    // v9 signs the content hash of the CLEARTEXT canonical form, which a sealed
    // container cannot produce. v8 signs its own bytes, so the legacy branch
    // below works sealed and is left alone.
    const contentHash = requireContentHash(spec, 'build a signing payload for');
    // The flag is the last character of the payload, so the wallet signs it and it
    // cannot be corrected afterwards. A registration always pays for its initial
    // term: there is no false to sign, and quietly signing true would hand back a
    // payload that is not the one that was asked for.
    if (type === APP_EVENT_TYPE.REGISTER && opts.extend === false) {
      throw new CliError('a registration always extends — --no-extend applies to --type fluxappupdate');
    }
    const extend = type === APP_EVENT_TYPE.REGISTER ? true : (opts.extend !== false);
    payload = buildSignaturePayloadV2(type, 2, contentHash, timestamp, extend);

    if (opts.json) {
      w.json({
        payload,
        type,
        appEventVersion: 2,
        contentHash,
        timestamp,
        extend,
      });
      return;
    }

    w.hr('Signing Payload (v9 AppEvent)');
    w.label('Type', type);
    w.label('Event Version', '2');
    w.label('Content Hash', cyan(contentHash));
    w.label('Timestamp', `${timestamp} (${new Date(timestamp).toISOString()})`);
    w.label('Extend', extend ? green('true') : 'false');
    w.hr('Payload');
    w.out(`  ${payload}`);
  } else {
    const formattedSpec = spec.toCanonical();
    payload = buildSignaturePayload(type, 1, formattedSpec, timestamp);

    if (opts.json) {
      w.json({
        payload,
        type,
        appEventVersion: 1,
        timestamp,
      });
      return;
    }

    w.hr('Signing Payload (Legacy AppEvent)');
    w.label('Type', type);
    w.label('Event Version', '1');
    w.label('Timestamp', `${timestamp} (${new Date(timestamp).toISOString()})`);
    w.hr('Payload');
    w.out(`  ${payload}`);
  }
}

/**
 * Show a spec's placement requirements, or test one node's attributes against them.
 * @param {string} [file] - JSON spec file, or stdin when absent
 * @param {{json?: boolean, node?: string}} opts
 * @param {import('../output.js').Writer} w
 */
export function specPlacement(file, opts, w) {
  const blob = readJson(file, w);
  requireSpec(blob);
  let spec;
  try {
    spec = loadSpecTolerant(blob, opts.chain);
  } catch (e) {
    rethrowAsLoadFailure(e, 'loading spec');
  }

  const placement = spec.placement;

  if (!opts.node) {
    // Just show placement requirements
    if (opts.json) {
      w.json(placement.toCanonical());
      return;
    }

    w.hr('Placement Requirements');
    w.label('Static IP', placement.staticIp ? yellow('required') : 'no');
    w.label('Data Center', placement.dataCenter ? yellow('required') : 'no');
    if (placement.geoAllow) {
      w.label('Geo Allow', pretty(placement.geoAllow));
    } else {
      w.label('Geo Allow', dim('(any)'));
    }
    if (placement.geoDeny) {
      w.label('Geo Deny', pretty(placement.geoDeny));
    } else {
      w.label('Geo Deny', dim('(none)'));
    }
    return;
  }

  // Test a node against placement constraints
  let nodeInfo;
  try {
    nodeInfo = JSON.parse(opts.node);
  } catch {
    throw new CliError('--node must be valid JSON', {
      detail: 'Expected: {"hasStaticIp":true,"isDataCenter":false,"location":{"continent":"EU","country":"DE"}}',
    });
  }

  const matches = placement.matches(nodeInfo);

  if (opts.json) {
    w.json({
      matches,
      placement: placement.toCanonical(),
      node: nodeInfo,
    });
    if (!matches) throw new CliError('node does not match placement requirements', { quiet: true });
    return;
  }

  w.hr('Placement Match');
  w.label('Spec', bold(spec.name));

  w.hr('Requirements');
  w.label('Static IP', placement.staticIp ? yellow('required') : 'no');
  w.label('Data Center', placement.dataCenter ? yellow('required') : 'no');
  if (placement.geoAllow) {
    w.label('Geo Allow', pretty(placement.geoAllow));
  } else {
    w.label('Geo Allow', dim('(any)'));
  }
  if (placement.geoDeny) {
    w.label('Geo Deny', pretty(placement.geoDeny));
  } else {
    w.label('Geo Deny', dim('(none)'));
  }

  w.hr('Node');
  w.label('Static IP', nodeInfo.hasStaticIp ? 'yes' : 'no');
  w.label('Data Center', nodeInfo.isDataCenter ? 'yes' : 'no');
  if (nodeInfo.location) {
    w.label('Location', pretty(nodeInfo.location));
  }

  w.hr('Result');
  if (matches) {
    w.out(`  ${green('✓')} Node matches placement requirements`);
  } else {
    w.out(`  ${red('✗')} Node does not match placement requirements`);
  }

  if (!matches) throw new CliError('node does not match placement requirements', { quiet: true });
}
