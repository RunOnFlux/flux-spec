import { expect } from 'chai';
import {
  TRANSPORT_ALGORITHM,
  TRANSPORT_INFO,
  TRANSPORT_EXPORT_LABEL,
  SPEC_VIEW_INFO,
  TRANSPORT_ATTEST_DOMAIN,
  CONTENT_LOCATOR_AAD_REF,
  TRANSPORT_PURPOSE,
  X25519_PUBKEY_BYTES,
  ED25519_SIGNATURE_BYTES,
  ED25519_PUBKEY_BYTES,
  AES_GCM_TAG_BYTES,
  AES_GCM_NONCE_BYTES,
} from '../../src/transport/constants.js';

describe('transport/constants', () => {
  it('TRANSPORT_PURPOSE holds the three sealed-submission purposes, each distinct', () => {
    expect(TRANSPORT_PURPOSE).to.deep.equal({
      REGISTER: 'fluxappregister',
      UPDATE: 'fluxappupdate',
      PREFLIGHT: 'fluxapppreflight',
    });
    expect(new Set(Object.values(TRANSPORT_PURPOSE)).size).to.equal(3);
    expect(Object.isFrozen(TRANSPORT_PURPOSE)).to.equal(true);
  });

  // These values are part of the wire protocol — changing them is a breaking
  // change. The tests lock in the exact strings so accidental edits fail CI.

  it('TRANSPORT_ALGORITHM is the v1 HPKE suite string', () => {
    expect(TRANSPORT_ALGORITHM).to.equal('HPKE-X25519-HKDF-SHA256-AES256GCM');
  });

  it('TRANSPORT_INFO and SPEC_VIEW_INFO are distinct v1 domain strings', () => {
    expect(TRANSPORT_INFO).to.equal('FLUX_APP_TRANSPORT_v1');
    expect(SPEC_VIEW_INFO).to.equal('FLUX_APP_SPEC_VIEW_v1');
    expect(TRANSPORT_INFO).to.not.equal(SPEC_VIEW_INFO);
  });

  it('TRANSPORT_EXPORT_LABEL is the producer export label, distinct from TRANSPORT_INFO', () => {
    // Byte-equality with the producer's export() label is load-bearing — a
    // mismatch silently yields a wrong key and an AEAD auth failure. It is a
    // DIFFERENT string from the HPKE info above; confusing the two is the
    // classic split-HPKE footgun.
    expect(TRANSPORT_EXPORT_LABEL).to.equal('FLUX_TRANSPORT_v1');
    expect(TRANSPORT_EXPORT_LABEL).to.not.equal(TRANSPORT_INFO);
  });

  it('TRANSPORT_ATTEST_DOMAIN is the v1 transport-pubkey attestation domain', () => {
    // Byte-equality with the signer's implementation is load-bearing — any
    // drift breaks end-to-end attestation verification.
    expect(TRANSPORT_ATTEST_DOMAIN).to.equal('FLUX_TRANSPORT_PUBKEY_v1');
  });

  it('CONTENT_LOCATOR_AAD_REF is the v1 blob-locator ref, and no submission part can wear it', () => {
    // The frontend seals a locator request under this ref and the node rebuilds
    // the AAD from it before opening, so byte-equality across the two is what
    // makes the request openable at all. It is also the whole separation from a
    // submission part: those carry a `sha256:<hex>` blob hash or `manifest:v<n>`,
    // and a ref this constant could collide with would let a captured locator
    // request be opened as content.
    expect(CONTENT_LOCATOR_AAD_REF).to.equal('bloblocator');
    expect(CONTENT_LOCATOR_AAD_REF).to.not.match(/^sha256:/);
    expect(CONTENT_LOCATOR_AAD_REF).to.not.match(/^manifest:v\d+$/);
  });

  it('byte-length constants match algorithm choices', () => {
    expect(X25519_PUBKEY_BYTES).to.equal(32);
    expect(ED25519_SIGNATURE_BYTES).to.equal(64);
    expect(ED25519_PUBKEY_BYTES).to.equal(32);
    expect(AES_GCM_TAG_BYTES).to.equal(16);
    expect(AES_GCM_NONCE_BYTES).to.equal(12);
  });
});
