import {
  assertWireBounds, MAX_DOCUMENT_DEPTH, MAX_CONTENT_MANIFEST_BYTES, SpecConstraintsV9,
} from '@runonflux/flux-spec';
import { LEGACY_MAX_WIRE_BYTES } from '../validation/documentValidator.js';

/**
 * Room for a message's own fields beside the spec it carries: type, version,
 * hashes, timestamp, signature, attestation, txid, height, value.
 */
const MESSAGE_FIELDS_BYTES = 4 * 1024;

/** The largest a v1-v8 app message may be: its spec's cap and the message's own fields. */
export const MAX_LEGACY_MESSAGE_BYTES = LEGACY_MAX_WIRE_BYTES + MESSAGE_FIELDS_BYTES;

/**
 * The largest a v9 app message may be: the larger of its spec's two forms (the
 * sealed one), the content manifest it may carry, and the message's own fields.
 */
export const MAX_MESSAGE_BYTES = SpecConstraintsV9.maxEncryptedSpecBytes
  + MAX_CONTENT_MANIFEST_BYTES + MESSAGE_FIELDS_BYTES;

/** A message wraps its spec in one more level than the spec may nest. */
const MESSAGE_DEPTH = MAX_DOCUMENT_DEPTH + 1;

/**
 * Bound a v9 app message as received, before anything reads it.
 * @param {unknown} doc
 * @throws {ValidationError} DOCUMENT_TOO_DEEP, a reserved property name, or SPEC_TOO_LARGE
 */
export function assertMessageBounds(doc) {
  assertWireBounds(doc, MAX_MESSAGE_BYTES, 'app message', MESSAGE_DEPTH);
}

/**
 * Bound a v1-v8 app message as received, before anything reads it.
 * @param {unknown} doc
 * @throws {ValidationError} DOCUMENT_TOO_DEEP, a reserved property name, or SPEC_TOO_LARGE
 */
export function assertLegacyMessageBounds(doc) {
  assertWireBounds(doc, MAX_LEGACY_MESSAGE_BYTES, 'app message', MESSAGE_DEPTH);
}
