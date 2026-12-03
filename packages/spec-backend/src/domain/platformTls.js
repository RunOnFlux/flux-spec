import path from 'path';
import { RESERVED_PLATFORM_TLS_PREFIX } from '@runonflux/flux-spec';

/**
 * Platform-managed backend TLS — the single derivation of every path and rule
 * the feature depends on.
 *
 * Three things have to agree exactly or the feature breaks in ways nothing
 * detects: the prefix validation refuses owner mounts under, the mount the node
 * bind-mounts the cert into, and the env vars the app reads the cert from. They
 * are derived here, from the one constant flux-spec's validator uses, so they
 * cannot drift apart. Likewise the verify:required predicate: the mount and the
 * env vars are gated on it independently, and a component that got one without
 * the other would be a container serving nothing.
 */

/** In-container dir of the managed cert — the platform TLS mount's Target. */
export const CONTAINER_TLS_DIR = RESERVED_PLATFORM_TLS_PREFIX;

/** File names the node writes and the app reads. */
export const TLS_CERT_FILE = 'cert.pem';
export const TLS_KEY_FILE = 'key.pem';

/** In-container cert/key paths — the values of FLUX_TLS_CERT_PATH / FLUX_TLS_KEY_PATH. */
export const CONTAINER_CERT_PATH = `${CONTAINER_TLS_DIR}/${TLS_CERT_FILE}`;
export const CONTAINER_KEY_PATH = `${CONTAINER_TLS_DIR}/${TLS_KEY_FILE}`;

/**
 * Does this component's resolved loadBalancing ask for platform-verified
 * backend TLS on any port? verify:none means the owner brings their own cert,
 * so the platform provisions nothing.
 *
 * @param {?Readonly<Record<string, ?object>>|undefined} loadBalancing resolved loadBalancing map
 * @returns {boolean}
 */
export function requiresBackendTls(loadBalancing) {
  return Object.values(loadBalancing || {}).some(
    (/** @type {?{backendTls?: ?{verify?: string}}} */ entry) => entry && entry.backendTls && entry.backendTls.verify === 'required',
  );
}

/**
 * The host dir the managed cert is delivered into, under a component's resolved
 * directory. Mirrors the in-container path, like the atomic-slot managed dirs.
 *
 * @param {string} compDir the component's resolved host dir
 * @returns {string}
 */
export function hostTlsDir(compDir) {
  // Relative form of the reserved prefix, joined so the host layout mirrors the
  // container layout for any prefix depth.
  return path.join(compDir, ...RESERVED_PLATFORM_TLS_PREFIX.split('/').filter(Boolean));
}
