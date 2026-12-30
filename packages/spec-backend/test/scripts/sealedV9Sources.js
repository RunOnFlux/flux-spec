import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * The cleartext v9 submissions the sealed fixtures are built from.
 *
 * Derived from `packages/spec/test/fixtures/synthetic-v9-specs.json` rather
 * than copied, so a change to the shared synthetic corpus shows up here as a
 * stale-fixture failure instead of quietly leaving the sealed set behind.
 */
const synthetic = JSON.parse(fs.readFileSync(
  path.join(__dirname, '..', '..', '..', 'spec', 'test', 'fixtures', 'synthetic-v9-specs.json'),
  'utf8',
));

/**
 * Every top-level v9 field, populated — all sixteen, checked by
 * `sealedV9Fixtures.test.js` against METADATA_KEYS + PAYLOAD_KEYS.
 *
 * `SealedSpecV9` splits the spec into METADATA_KEYS (cleartext) and
 * PAYLOAD_KEYS (sealed), and its own docstring states the consequence of a
 * field in neither: it is dropped at encryption and returns null on decrypt,
 * which moves the content hash and fails the app's verification on every node.
 *
 * The synthetic corpus leaves five sealed fields — referral, network,
 * assignment, activation, dependencies — absent from every spec, so this blob
 * carries all sixteen: a seal that dropped any field fails to round-trip.
 */
function maximal() {
  const spec = structuredClone(synthetic.allOptionalFields);
  spec.referral = 'fluxtest01';
  spec.network = { mode: 'isolated', mesh: true };
  spec.activation = { standalone: false, stopWhenUnneeded: true };
  // Five names across five nodes. The count must equal `instances` — the
  // cleartext instance count is a derived projection of this sealed map — and
  // mesh allows only one replica per node, since it derives one overlay
  // address per component per node. fromSubmission enforces both.
  spec.assignment = {
    targetIps: {
      '203.0.113.10:16127': ['alpha'],
      '203.0.113.11:16127': ['bravo'],
      '198.51.100.7': ['charlie'],
    },
    targetOutpoints: {
      [`${'a'.repeat(64)}:0`]: ['delta'],
      [`${'b'.repeat(64)}:1`]: ['echo'],
    },
  };
  spec.dependencies = { 'shared-collector': { strength: 'boundTo', after: true } };
  // A credential-carrying sink. The schema only allows this variant on an
  // encrypted spec, which is what makes it belong in the maximal seal.
  spec.telemetry = { provider: 'datadog', apiKey: 'dd-synthetic-maximal-key' };
  // A content slot, so the manifest block below has a slot to cover.
  const storage = spec.components.app.persistentStorage || {};
  spec.components.app.persistentStorage = {
    ...storage,
    sizeGb: Math.max(storage.sizeGb || 0, 1),
    // A named replica has a volume of its own: nothing of a pinned app syncs.
    sync: null,
    mounts: {
      ...(storage.mounts || {}),
      '/etc/app.conf': { source: 'app.conf', destination: '/etc/app.conf', type: 'file', contentSlot: 'app-config', onUpdate: { action: 'signal', signal: 'SIGHUP' } },
    },
  };
  // The manifest and the generation records the spec stands on: a transfer
  // sets them, and they are the two newest top-level fields a seal must carry.
  spec.content = { manifest: `sha256:${'c'.repeat(64)}` };
  spec.grants = { master: `sha256:${'d'.repeat(64)}`, founder: `sha256:${'e'.repeat(64)}` };
  return spec;
}

export const sourceSpecs = {
  /** The floor — the smallest thing that seals. */
  minimal: synthetic.minimal,

  /** Every top-level field, sealed and cleartext. See maximal(). */
  maximal: maximal(),

  /**
   * A credential-carrying telemetry sink. The schema requires an encrypted
   * spec for this variant, so it is the case the sealed form exists to serve
   * rather than a synthetic maximum.
   */
  telemetryDatadog: synthetic.telemetryDatadogUs1,

  /**
   * ttl: 0 — a cancellation. Sealed, because `ttl` is cleartext metadata
   * exactly so a node that cannot decrypt an app can still see it was
   * cancelled and stop running it.
   */
  cancellation: synthetic.cancellation,
};
