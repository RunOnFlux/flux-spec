import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { expect } from 'chai';
import {
  LABEL_KEYS, LEGACY_LABEL_KEYS, identityLabels, shutdownBudgetLabels, readLabel,
} from '../../src/domain/containerLabels.js';

// A DeploymentComponent stands in as a plain shape here: these builders read
// only the four accessors, and the real class is exercised where it is built.
/**
 * @typedef {import('../../src/domain/DeploymentComponent.js').DeploymentComponent} DeploymentComponent
 * @param {object} [fields]
 * @param {DeploymentComponent['replica']} [fields.replica]
 * @param {{timeout: number}|null} [fields.preStop]
 * @param {{gracefulTimeout: number}|null} [fields.shutdown]
 * @param {DeploymentComponent['identity']} [fields.identity]
 * @returns {Pick<DeploymentComponent, 'appName'|'name'|'identifier'|'identity'|'replica'|'preStop'|'shutdown'>}
 */
const component = ({
  replica = null, preStop = null, shutdown = null, identity = null,
} = {}) => /** @type {Pick<DeploymentComponent, 'appName'|'name'|'identifier'|'identity'|'replica'|'preStop'|'shutdown'>} */ ({
  appName: 'shop',
  name: 'web',
  identifier: `web_${identity ?? 'shop'}`,
  identity,
  replica,
  preStop,
  shutdown,
});

describe('containerLabels', () => {
  describe('identityLabels', () => {
    it('carries the facts a reader would otherwise parse out of the container name', () => {
      const labels = identityLabels(component());
      expect(labels[LABEL_KEYS.APP]).to.equal('shop');
      expect(labels[LABEL_KEYS.COMPONENT]).to.equal('web');
      expect(labels[LABEL_KEYS.IDENTIFIER]).to.equal('web_shop');
    });

    it('stamps only what holds for the container\'s whole life: the owner, which a sale changes, is on no label', () => {
      // A label is fixed at create. The owner is read from the app's record
      // through the identity, so a caller that hands one over has it ignored.
      // @ts-expect-error a caller in plain JavaScript can hand over an owner
      const labels = identityLabels(component({ identity: 'a1b2c3d4e5f6', replica: 'a' }), { owner: '1abc', uuid: 'deadbeef' });
      expect(Object.keys(labels).sort()).to.deep.equal([
        LABEL_KEYS.APP, LABEL_KEYS.COMPONENT, LABEL_KEYS.IDENTIFIER, LABEL_KEYS.IDENTITY, LABEL_KEYS.REPLICA, LABEL_KEYS.UUID,
      ].sort());
      expect(Object.values(labels)).to.not.include('1abc');
      expect(LABEL_KEYS).to.not.have.property('OWNER');
      expect(Object.values(LABEL_KEYS).filter((key) => key.includes('owner'))).to.deep.equal([]);
    });

    it('stamps the identity in its own right, the app name where none was minted', () => {
      expect(identityLabels(component())[LABEL_KEYS.IDENTITY]).to.equal('shop');
      const minted = identityLabels(component({ identity: 'a1b2c3d4e5f6' }));
      expect(minted[LABEL_KEYS.IDENTITY]).to.equal('a1b2c3d4e5f6');
      expect(minted[LABEL_KEYS.IDENTIFIER]).to.equal('web_a1b2c3d4e5f6');
    });

    it('carries no spec version, because nothing takes an identifier apart', () => {
      // Telling a flat identifier from a compose one only mattered to a reader
      // splitting the string; app and component are stamped in their own right.
      expect(identityLabels(component()))
        .to.not.have.property('io.runonflux.specVersion');
    });

    it('reserves the instance identifier as an empty value, so readers already handle it', () => {
      const labels = identityLabels(component());
      expect(labels).to.have.property(LABEL_KEYS.UUID, '');
    });

    it('carries the instance identifier once there is one to carry', () => {
      const labels = identityLabels(component(), { uuid: 'deadbeef' });
      expect(labels[LABEL_KEYS.UUID]).to.equal('deadbeef');
    });

    it('omits replica entirely for a loose instance, rather than stamping it empty', () => {
      // "which replica is this" must be distinguishable from "the empty one".
      expect(identityLabels(component())).to.not.have.property(LABEL_KEYS.REPLICA);
      expect(identityLabels(component({ replica: 'a' }))[LABEL_KEYS.REPLICA]).to.equal('a');
    });

    it('coerces every value to a string, which is all the Docker Engine accepts', () => {
      // @ts-expect-error a caller in plain JavaScript can pass a numeric replica
      const labels = identityLabels(component({ replica: 2 }), {});
      for (const value of Object.values(labels)) {
        expect(value).to.be.a('string');
      }
    });
  });

  describe('shutdownBudgetLabels', () => {
    it('defaults a component that declares no graceful behaviour', () => {
      const labels = shutdownBudgetLabels(component(), 0);
      expect(labels[LABEL_KEYS.DRAIN_SECONDS]).to.equal('0');
      expect(labels[LABEL_KEYS.PRESTOP_SECONDS]).to.equal('0');
      expect(labels[LABEL_KEYS.GRACEFUL_SECONDS]).to.equal('10');
    });

    it('carries each declared stage', () => {
      const comp = component({ preStop: { timeout: 5 }, shutdown: { gracefulTimeout: 30 } });
      const labels = shutdownBudgetLabels(comp, 12);
      expect(labels[LABEL_KEYS.DRAIN_SECONDS]).to.equal('12');
      expect(labels[LABEL_KEYS.PRESTOP_SECONDS]).to.equal('5');
      expect(labels[LABEL_KEYS.GRACEFUL_SECONDS]).to.equal('30');
    });
  });

  describe('readLabel', () => {
    it('reads the current key', () => {
      const labels = identityLabels(component());
      expect(readLabel(labels, LABEL_KEYS.APP)).to.equal('shop');
    });

    it('reads each key under its legacy spelling', () => {
      const legacy = {
        'flux.burst.eligible': 'true', 'flux.burst.cores': '4', 'runonflux.role': 'fileop',
      };
      expect(readLabel(legacy, LABEL_KEYS.BURST_ELIGIBLE)).to.equal('true');
      expect(readLabel(legacy, LABEL_KEYS.BURST_CORES)).to.equal('4');
      expect(readLabel(legacy, LABEL_KEYS.ROLE)).to.equal('fileop');
    });

    it('prefers the current key when a container carries both', () => {
      const both = { [LABEL_KEYS.BURST_CORES]: '8', 'flux.burst.cores': '4' };
      expect(readLabel(both, LABEL_KEYS.BURST_CORES)).to.equal('8');
    });

    it('has a legacy spelling for burst and role only', () => {
      expect(Object.keys(LEGACY_LABEL_KEYS)).to.have.members([
        LABEL_KEYS.BURST_ELIGIBLE, LABEL_KEYS.BURST_CORES, LABEL_KEYS.ROLE,
      ]);
    });

    it('is undefined for a key that was never written, and for no labels at all', () => {
      expect(readLabel({}, LABEL_KEYS.APP)).to.equal(undefined);
      expect(readLabel(null, LABEL_KEYS.APP)).to.equal(undefined);
    });
  });

  describe('key spellings', () => {
    // A key written out anywhere else drifts from the one stamped, and a reader
    // following it finds nothing, or a different label with a similar name.
    const packagesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
    const home = path.join(packagesDir, 'spec-backend/src/domain/containerLabels.js');
    const sources = readdirSync(packagesDir).flatMap((pkg) => {
      const src = path.join(packagesDir, pkg, 'src');
      try {
        return readdirSync(src, { recursive: true, encoding: 'utf8' })
          .filter((file) => /\.(js|mjs|cjs)$/.test(file))
          .map((file) => path.join(src, file));
      } catch {
        return [];
      }
    });
    // The bare form catches both a full key and the key without its namespace.
    const spellings = [...Object.values(LABEL_KEYS), ...Object.values(LEGACY_LABEL_KEYS)]
      .map((key) => key.replace(/^io\./, ''));

    it('finds every key in the module that defines them', () => {
      expect(sources).to.include(home);
      const text = readFileSync(home, 'utf8');
      expect(spellings.filter((key) => !text.includes(key))).to.deep.equal([]);
    });

    it('finds no key spelled in any other source file', () => {
      const offenders = sources
        .filter((file) => file !== home)
        .flatMap((file) => {
          const text = readFileSync(file, 'utf8');
          return spellings
            .filter((key) => text.includes(key))
            .map((key) => `${path.relative(packagesDir, file)}: ${key}`);
        });
      expect(offenders).to.deep.equal([]);
    });
  });
});
