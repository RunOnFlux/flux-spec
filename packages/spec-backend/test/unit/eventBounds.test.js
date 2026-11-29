import { expect } from 'chai';
import { CODES, SpecConstraintsV9, MAX_CONTENT_MANIFEST_BYTES } from '@runonflux/flux-spec';
import {
  MAX_MESSAGE_BYTES, MAX_LEGACY_MESSAGE_BYTES, assertMessageBounds, assertLegacyMessageBounds,
} from '../../src/event/eventBounds.js';
import { LEGACY_MAX_WIRE_BYTES } from '../../src/validation/documentValidator.js';

const refusalOf = (fn) => {
  try {
    fn();
  } catch (err) {
    return err.errors[0];
  }
  return expect.fail('should refuse');
};

describe('app message bounds', () => {
  it('leave room for the largest spec each message can carry', () => {
    expect(MAX_LEGACY_MESSAGE_BYTES).to.be.above(LEGACY_MAX_WIRE_BYTES);
    expect(MAX_MESSAGE_BYTES).to.be.above(SpecConstraintsV9.maxEncryptedSpecBytes + MAX_CONTENT_MANIFEST_BYTES);
  });

  it('refuse a message above its cap, naming the message', () => {
    for (const [assertBounds, cap] of [[assertMessageBounds, MAX_MESSAGE_BYTES], [assertLegacyMessageBounds, MAX_LEGACY_MESSAGE_BYTES]]) {
      const error = refusalOf(() => assertBounds({ type: 'x', signature: 'y'.repeat(cap) }));
      expect(error.code).to.equal(CODES.DOCUMENT_TOO_LARGE);
      expect(error.meta.subject).to.equal('app message');
    }
  });

  it('admit one level more than a spec may nest, and no more', () => {
    const nested = (levels) => (levels === 0 ? 1 : { a: nested(levels - 1) });
    for (const assertBounds of [assertMessageBounds, assertLegacyMessageBounds]) {
      expect(() => assertBounds({ appSpecifications: nested(32) })).to.not.throw();
      expect(refusalOf(() => assertBounds({ appSpecifications: nested(33) })).code).to.equal(CODES.DOCUMENT_TOO_DEEP);
    }
  });
});
