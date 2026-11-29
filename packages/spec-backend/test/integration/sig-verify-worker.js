/**
 * Worker thread for batch signature verification.
 *
 * Receives an array of { message, signers } work items via workerData.
 * Verifies each signature and reports results back.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { FluxAppSpecBase, Chain } from '@runonflux/flux-spec';
import { ConfirmedAppEventLegacy } from '../../src/event/ConfirmedAppEventLegacy.js';
import { verifySignature } from '../../src/signature/verify.js';
import '../../src/index.js';

const { items, batchSize = 50 } = workerData;

let passed = 0;
let failed = 0;
const failures = [];

async function run() {
  for (let i = 0; i < items.length; i++) {
    const { msg, signers } = items[i];

    try {
      const event = ConfirmedAppEventLegacy.deserialize(msg, { chain: Chain.MAIN });
      // The replay door. These messages are on chain: the network accepted
      // them, so a verifier that refuses one here is describing a node that
      // cannot sync, not a signature that is wrong.
      const result = await event.verifySignature(
        (payload, address, signature) => verifySignature(
          payload, address, signature, { allowLegacyEncoding: true },
        ),
        signers,
      );

      if (result.valid) {
        passed++;
      } else {
        failed++;
        const specBlob = msg.appSpecifications || msg.zelAppSpecifications;
        if (failures.length < 20) {
          failures.push(`${specBlob.name} v${specBlob.version} h:${msg.height} owner:${specBlob.owner.slice(0, 16)}`);
        }
      }
    } catch (e) {
      failed++;
      const specBlob = msg.appSpecifications || msg.zelAppSpecifications;
      if (failures.length < 20) {
        failures.push(`${specBlob?.name} v${specBlob?.version}: ${e.message.slice(0, 60)}`);
      }
    }

    // Yield every batchSize to avoid pegging CPU
    if (i % batchSize === 0) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  parentPort.postMessage({ passed, failed, failures });
}

run().catch((e) => {
  parentPort.postMessage({ passed, failed, failures: [e.message] });
});
