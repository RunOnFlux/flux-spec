import { CODES } from '@runonflux/flux-spec';
import { asError } from '@runonflux/flux-spec/internal';

/** @import { AppComponentBase } from '@runonflux/flux-spec' */
/** @import { LegacyComponentFields } from '../component/types.js' */
/** @import { ErrorEntryInput } from '@runonflux/flux-spec' */

/**
 * The first `|`-separated segment of a mount string that is not exactly its
 * trimmed self, or null. A string that is only whitespace is its own padded
 * segment; an empty or absent string has none.
 *
 * @param {string|undefined} containerData
 * @returns {{index: number, segment: string}|null}
 */
function paddedSegment(containerData) {
  if (typeof containerData !== 'string' || containerData === '') return null;
  for (const [index, segment] of containerData.split('|').entries()) {
    if (segment !== segment.trim()) return { index, segment };
  }
  return null;
}

/**
 * Mount-layout validation for v1–v8 submissions.
 *
 * `containerData` carries a mount DSL in a field the document validator can
 * only length-check, so the grammar is enforced by reading it. A submission
 * has to be held to it here, at the door: a document whose layout this
 * library cannot read must be refused before it is signed or paid for,
 * rather than accepted and discovered later by whichever caller happens to
 * ask for mounts first.
 *
 * Deliberately submission-only, reached from `validateSemantics()`. The same
 * document arriving from the chain is already permanent — messages on chain
 * exist that do not parse under this grammar — and a node that refuses to read
 * a permanent message forks off the network. Reading
 * one answers `sizeGb` without consulting the grammar at all; see
 * `LegacyComponentPersistentStorage`.
 *
 * A segment with whitespace at either end is refused here as well. This
 * library reads it, trimmed, and the node running it installs the app; the
 * released mount parser reads the segment as written and the container is
 * never created. Refusing it at the door keeps a new app from being written
 * in a form half the fleet cannot run, while everything already on chain
 * is still read.
 *
 * Returns entries rather than throwing, matching every other legacy
 * validator, so the door reports a bad mount string beside anything else
 * wrong with the document.
 *
 * @param {Readonly<Record<string, AppComponentBase<LegacyComponentFields>>>} components - constructed component instances
 * @param {(name: string) => Array<string|number>} componentPath - where this
 *   component sits in the document, for the error path
 * @returns {ErrorEntryInput[]}
 */
export function validateMountLayout(components, componentPath) {
  /** @type {ErrorEntryInput[]} */
  const errors = [];

  for (const [name, comp] of Object.entries(components || {})) {
    const padded = paddedSegment(comp._field('_containerData'));
    // consensus: mount-segment-unpadded
    if (padded !== null) {
      errors.push({
        path: [...componentPath(name), 'containerData'],
        code: CODES.INVALID_VALUE,
        message: `mount segment ${padded.index} has whitespace at an end, which a released node cannot read: remove it`,
        meta: { segment: padded.index },
        value: padded.segment,
      });
      continue;
    }
    try {
      // Reading the layout is what runs the parser.
      void comp.persistentStorage.mounts;
    } catch (err) {
      errors.push({
        path: [...componentPath(name), 'containerData'],
        code: CODES.INVALID_VALUE,
        message: asError(err).message,
      });
    }
  }

  return errors;
}
