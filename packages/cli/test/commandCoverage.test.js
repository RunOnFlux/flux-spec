/**
 * Command coverage — every subcommand this CLI declares, driven.
 *
 * A subcommand nobody has run is indistinguishable, from outside, from one that
 * works. This file drives all of them, so that absence is never silent.
 *
 * Four properties keep it accurate:
 *
 *   - **Commands discover themselves.** Nothing here lists them. The suite walks
 *     commander's own tree, so a subcommand is under test the moment it is
 *     registered.
 *
 *   - **An unclassified command fails.** Every discovered leaf must appear in
 *     INVOCATIONS or in KNOWN_GAPS, and a gap carries a reason. A command in
 *     neither is a red test naming it, never a silent skip.
 *
 *   - **A gap asserts the gap still exists.** Each KNOWN_GAPS entry is driven
 *     too, and the suite fails if it starts working. So the list cannot go stale
 *     after a fix, and it can only shrink.
 *
 *   - **Driving is not asserting.** This file proves each command runs, parses
 *     its inputs and produces output. What each one MEANS is its own test file's
 *     job — the encoders in particular are checked byte for byte elsewhere,
 *     because "it exited 0" is satisfied by a command that encodes the wrong
 *     thing.
 */
import { expect } from 'chai';
import { CollectingWriter } from '../src/output.js';
import { buildProgram } from '../src/program.mjs';
import { createRequire } from 'module';
import { runCli } from './helpers/runCli.js';
import {
  sealIngressNote, buildIngressAttestMessage,
} from '@runonflux/flux-spec-backend';
import { X25519SealProvider } from '@runonflux/flux-spec-crypto';
import { TestNodeKey } from '@runonflux/flux-spec-backend/testing';
import { fixtureFile } from './helpers/callHandler.js';

const require = createRequire(import.meta.url);

/** Every command that only groups others — the root included. */
function groupCommands() {
  const groups = [];
  const walk = (cmd, path) => {
    const subs = cmd.commands ?? [];
    if (subs.length === 0) return;
    groups.push(path);
    for (const sub of subs) walk(sub, [...path, sub.name()]);
  };
  walk(buildProgram(new CollectingWriter()), []);
  return groups;
}

/** Every leaf subcommand commander knows about, as the argv a caller would type. */
function leafCommands() {
  const leaves = [];
  const walk = (cmd, path) => {
    const subs = cmd.commands ?? [];
    if (subs.length === 0) {
      if (path.length > 0) leaves.push(path);
      return;
    }
    for (const sub of subs) walk(sub, [...path, sub.name()]);
  };
  walk(buildProgram(new CollectingWriter()), []);
  return leaves;
}

// A valid v9 spec, produced by the CLI's own generator rather than written out
// here: a fixture restated by hand drifts from the schema, and every command
// below that takes a spec would then be exercised against something the tool no
// longer accepts.
const SPEC_JSON = (await runCli(['spec', 'generate', '--owner', '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm', '--profile', 'typical'])).stdout;
const SPEC = fixtureFile(SPEC_JSON, 'spec.json');

// A legacy spec, for the one command whose whole job is converting one. A v9
// spec makes `convert` refuse with "already a v9 spec" — which exits 1 and would
// have read here as the command being broken.
const LEGACY = fixtureFile(
  require('../../spec/test/fixtures/production-specs.json').v8.find((s) => !s.enterprise),
  'legacy.json',
);

// The shipped bootstrap declares a group with no fluxids, which its own schema
// refuses — the config is a template, not a valid document. Filled the same way
// verify-publish fills it, so the encoders are driven against something that
// validates.
const bootstrapConfig = require('../../spec-policy/config/bootstrap.json');
const BOOTSTRAP = fixtureFile(
  {
    ...bootstrapConfig,
    groups: (bootstrapConfig.groups ?? []).map((g) => (
      Array.isArray(g.fluxids) && g.fluxids.length === 0
        ? { ...g, fluxids: ['1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa'] }
        : g
    )),
  },
  'bootstrap.json',
);
// A real registration off the chain, for the commands that read an event rather
// than a spec.
const EVENT = fixtureFile(
  require('../../spec/test/fixtures/production-messages.json').v8
    .find((m) => m.appSpecifications && !m.appSpecifications.enterprise),
  'event.json',
);

// A fluxteam keyring and one attestation sealed to it and signed by its node,
// minted here because the private half of a real keyring never leaves fluxteam.
const INGRESS_SEAL = await new X25519SealProvider().generateKeypair();
const INGRESS_KEYRING = fixtureFile({
  keys: {
    cov: {
      alg: 'x25519',
      pub: Buffer.from(INGRESS_SEAL.publicKey).toString('base64'),
      priv: Buffer.from(INGRESS_SEAL.privateKey).toString('base64'),
    },
  },
}, 'keyring.json');
const INGRESS_RECORD = await (async () => {
  const nodeKey = TestNodeKey.generate();
  const fields = {
    hash: 'c'.repeat(64),
    observedAt: 1_700_000_000_000,
    node: nodeKey.publicKey,
    sealed: await sealIngressNote({
      observed: { ip: '203.0.113.9', port: 443 },
      asserted: { userAgent: null, forwardedFor: null },
    }, INGRESS_SEAL.publicKey, { kid: 'cov', provider: new X25519SealProvider() }),
  };
  return fixtureFile({ ...fields, signature: await nodeKey.sign(buildIngressAttestMessage(fields)) }, 'ingress.json');
})();

const FLUXID = '1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm';
const OWNER_PUBKEY = '02c7f5b5e6e7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4';

/**
 * How to drive each command so it does its real work.
 *
 * Keyed by the argv path, so a rename shows up as an unclassified command rather
 * than as an entry quietly matching nothing.
 */
const INVOCATIONS = {
  'spec inspect': [SPEC],
  'spec validate': [SPEC],
  'spec canonical': [SPEC],
  'spec hash': [SPEC],
  'spec convert': [LEGACY, '--height', '2000000'],
  'spec compare': [SPEC, SPEC],
  'spec deployment': [SPEC],
  'spec constraints': [],
  'spec sign-payload': [SPEC],
  'spec placement': [SPEC],
  'spec generate': ['--owner', FLUXID, '--profile', 'minimal'],

  'ingress keygen': [],
  'ingress decrypt': ['--keyring', INGRESS_KEYRING, INGRESS_RECORD],

  'event inspect': [EVENT],
  'event verify': [EVENT],
  'event canonical': [EVENT],
  'event hash': [EVENT],

  'policy info': [],
  'policy tags': [],
  'policy bits': [],
  'policy groups': [],
  'policy classify-port': ['31000'],
  'policy inputs': [SPEC],
  'policy price': [SPEC, '--height', '2000000'],
  'policy encode-config': [BOOTSTRAP],
  'policy broadcast-plan': [BOOTSTRAP],
  'policy calibrate': ['--cpu', '0.15', '--memory', '0.05', '--storage', '0.02', '--prem-port', '2.00', '--min-price', '0.99'],
  'policy encode-price': ['--cpu-rate', '100', '--memory-rate', '50', '--storage-rate', '20'],
  'policy encode-modifier': ['--update-discount-bp', '1000'],
  'policy encode-rate': ['--flux-usd-price-e4', '691'],
  'policy encode-oracle-key': ['--pubkey', OWNER_PUBKEY],
  'policy encode-group-definition': ['--group-id', '1', '--grants', 'httpLb'],
  'policy encode-group-membership': ['--group-id', '1', '--fluxids', FLUXID],
  'policy decode': ['036a684e6b00000183'],
  'policy resolve': ['--fluxid', FLUXID, '--grants', 'httpLb'],
  'policy check': [SPEC, '--fluxid', FLUXID],
  // The rate is required: without it both totals convert to zero FLUX and every
  // update reads as free.
  'policy price-update': [SPEC, SPEC, '--height', '2000000', '--flux-usd-price-e4', '691'],
};

/**
 * Commands this file does not drive, each with the reason it cannot.
 *
 * Every entry is still run below, and the suite fails if one starts succeeding —
 * so a gap closed by accident cannot sit here unnoticed.
 */
const KNOWN_GAPS = {};

describe('every subcommand is driven', () => {
  const leaves = leafCommands();

  it('found a tree worth checking', () => {
    // If the walk breaks, everything below passes vacuously.
    expect(leaves.length, 'the walk found no subcommands').to.be.greaterThan(30);
  });

  it('classifies every command as driven or a declared gap', () => {
    const unclassified = leaves
      .map((path) => path.join(' '))
      .filter((name) => !(name in INVOCATIONS) && !(name in KNOWN_GAPS));
    expect(
      unclassified,
      `these subcommands are neither driven nor declared a gap: ${unclassified.join(', ')}`,
    ).to.deep.equal([]);
  });

  it('has no entry for a command that does not exist', () => {
    const names = new Set(leaves.map((path) => path.join(' ')));
    const stale = [...Object.keys(INVOCATIONS), ...Object.keys(KNOWN_GAPS)]
      .filter((name) => !names.has(name));
    expect(stale, `entries for commands that do not exist: ${stale.join(', ')}`).to.deep.equal([]);
  });

  describe('each one runs', () => {
    for (const [name, args] of Object.entries(INVOCATIONS)) {
      it(`${name} does its work and exits 0`, async function test() {
        this.timeout(30000);
        const result = await runCli([...name.split(' '), ...args]);
        expect(result.status, `${name} exited ${result.status}: ${result.stderr}`).to.equal(0);
        expect(result.stdout.trim(), `${name} produced no output`).to.not.equal('');
      });
    }
  });

  // A group invoked with nothing after it is a missing argument: status 1, help on
  // stderr. Discovered rather than listed, so a group added later is covered.
  describe('a group invoked with no subcommand refuses', () => {
    const groups = groupCommands();

    it('found the groups', () => {
      expect(groups.length, 'the walk found no command groups').to.be.greaterThan(4);
    });

    for (const path of groupCommands()) {
      const name = path.length === 0 ? '(root)' : path.join(' ');
      it(`${name} exits non-zero with nothing on stdout`, async function test() {
        this.timeout(30000);
        const result = await runCli(path);
        expect(result.status, `${name} reported success`).to.not.equal(0);
        expect(result.stdout, `${name} wrote to stdout, where a caller reads a result`)
          .to.equal('');
        expect(result.stderr).to.match(/required/);
      });
    }
  });

  it('still gives help when help is what was asked for', async () => {
    // The refusal is about an ABSENT subcommand, not about help. Asking for help
    // and getting it is a success, and must stay on stdout.
    const result = await runCli(['spec', '--help']);
    expect(result.status).to.equal(0);
    expect(result.stdout).to.match(/Usage/);
  });

  describe('each declared gap is still a gap', () => {
    for (const [name, gap] of Object.entries(KNOWN_GAPS)) {
      it(`${name} — ${gap.reason}`, async function test() {
        this.timeout(30000);
        // Driven with no arguments: if that starts succeeding, the command no
        // longer needs what this entry says it needs, and the entry is a lie.
        const result = await runCli(name.split(' '));
        expect(
          result.status,
          `${name} succeeded with no arguments — the gap is closed, remove this entry`,
        ).to.not.equal(0);
      });
    }
  });
});
