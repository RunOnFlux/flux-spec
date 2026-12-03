import { GRANT_LINE, SOCKET_LINE, buildLine, encodeBase64url, parseLine } from '@runonflux/flux-spec';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { signSessionRequest, signSessionUrl } from './sessionGrantSigning.js';
import { newNonce } from './sessionLines.js';

/** @typedef {import('./types.js').SessionSigner} SessionSigner */
/** @typedef {import('./types.js').GrantCredential} GrantCredential */
/** @typedef {import('./types.js').DelegationCredential} DelegationCredential */
/** @typedef {import('./types.js').ApprovalCredential} ApprovalCredential */
/** @typedef {import('./types.js').SocketAuth} SocketAuth */

/**
 * A grant line's fields, as parsing it against GRANT_LINE guarantees them.
 * @typedef {{network: import('./types.js').Network, fluxid: string, key: string, issued: number, expires: number}} GrantFields
 */

/** @typedef {{grant: string, sig: string, fields: GrantFields}} HeldGrant */

/**
 * A client that sends grant-authenticated requests: each one signed by the
 * session key K for the node it names, with a fresh nonce.
 *
 * Renewal: before a request, a grant with less than `renewBeforeMs` left is
 * replaced through `renew()`, which answers a new `{ grant, sig }` for the same
 * K (a person signs it in their wallet; a tool holding the owner key signs it
 * with `signLine`). Requests made while a renewal is under way wait for that
 * one renewal.
 */
export class SessionClient {
  /** @type {SessionSigner} */
  #signer;

  /** @type {HeldGrant} */
  #held;

  /** @type {(() => Promise<GrantCredential>) | undefined} */
  #renew;

  /** @type {Promise<void> | null} */
  #renewing = null;

  /** @type {typeof fetch} */
  #fetch;

  /** @type {() => number} */
  #now;

  /** @type {number} */
  #renewBeforeMs;

  /**
   * @param {object} options
   * @param {SessionSigner} options.signer - K's signer (`webCryptoSessionSigner`, `rawSessionSigner`)
   * @param {string} options.grant - the grant line, naming K
   * @param {string} options.sig - the wallet's signature over it
   * @param {() => Promise<GrantCredential>} [options.renew]
   * @param {typeof fetch} [options.fetch]
   * @param {() => number} [options.now] - the clock, ms
   * @param {number} [options.renewBeforeMs]
   */
  constructor({ signer, grant, sig, renew, fetch: fetchImpl, now = Date.now, renewBeforeMs = 5 * 60 * 1000 }) {
    this.#signer = signer;
    this.#held = this.#hold(grant, sig);
    this.#renew = renew;
    this.#fetch = fetchImpl ?? globalThis.fetch?.bind(globalThis);
    this.#now = now;
    this.#renewBeforeMs = renewBeforeMs;
  }

  /**
   * @param {string} grant
   * @param {string} sig
   * @returns {HeldGrant}
   */
  #hold(grant, sig) {
    const parsed = parseLine(grant, GRANT_LINE);
    if (!parsed) throw new TypeError('not a grant line');
    if (parsed.fields.key !== this.#signer.keyid) throw new TypeError('the grant names another session key');
    return { grant, sig, fields: /** @type {GrantFields} */ (parsed.fields) };
  }

  /**
   * The Flux ID the grant is for.
   * @returns {string}
   */
  get fluxid() {
    return this.#held.fields.fluxid;
  }

  /**
   * When the grant expires, ms.
   * @returns {number}
   */
  get expires() {
    return this.#held.fields.expires;
  }

  /** @returns {Promise<GrantCredential>} */
  async #credential() {
    const renew = this.#renew;
    if (renew && this.#held.fields.expires - this.#now() <= this.#renewBeforeMs) {
      if (!this.#renewing) {
        this.#renewing = (async () => {
          try {
            const next = await renew();
            this.#held = this.#hold(next.grant, next.sig);
          } finally {
            this.#renewing = null;
          }
        })();
      }
      await this.#renewing;
    }
    return { grant: this.#held.grant, sig: this.#held.sig };
  }

  #created() {
    return Math.floor(this.#now() / 1000);
  }

  /**
   * Send a signed request.
   *
   * @param {string|URL} input
   * @param {RequestInit} [init] - a body is a string, Uint8Array or ArrayBuffer; any other body needs `contentDigest`
   * @param {object} options
   * @param {string} options.target - the canonical address of the node the request is for, or the service's name
   * @param {string} [options.contentDigest] - for a body hashed by the caller, e.g. a file hashed in a worker
   * @param {DelegationCredential} [options.delegation]
   * @param {ApprovalCredential} [options.approval] - from `approvalFor`
   * @returns {Promise<Response>}
   */
  async fetch(input, init = {}, { target, contentDigest, delegation, approval } = /** @type {{target: string}} */ ({})) {
    if (typeof target !== 'string' || target === '') throw new TypeError('a session request names its target');
    const url = new URL(input, globalThis.location?.href);
    const method = (init.method ?? 'GET').toUpperCase();
    let body;
    if (typeof init.body === 'string') body = utf8ToBytes(init.body);
    else if (init.body instanceof Uint8Array) body = init.body;
    else if (init.body instanceof ArrayBuffer) body = new Uint8Array(init.body);
    else if (init.body != null && contentDigest === undefined) {
      throw new TypeError('a body that is not a string, Uint8Array or ArrayBuffer needs its contentDigest');
    }
    const signed = await signSessionRequest(
      { method, target: url.pathname + url.search, body, contentDigest, fluxTarget: target },
      {
        signer: this.#signer,
        created: this.#created(),
        nonce: newNonce(),
        credential: { ...(await this.#credential()), ...delegation, ...approval },
      },
    );
    const headers = new Headers(init.headers);
    for (const [name, value] of Object.entries(signed)) headers.set(name, value);
    return this.#fetch(url.href, { ...init, method, headers });
  }

  /**
   * A signed download URL: works once, within the freshness window, on the node it names.
   *
   * @param {string} target - path and query
   * @param {{target: string}} options - the node's canonical address
   * @returns {Promise<string>} the signed path and query
   */
  async signedUrl(target, { target: node }) {
    const { grant, sig } = await this.#credential();
    return signSessionUrl(
      { target, fluxTarget: node },
      { signer: this.#signer, created: this.#created(), nonce: newNonce(), credential: { grant, sig } },
    );
  }

  /**
   * The socket.io handshake `auth` payload for a namespace on one node.
   *
   * @param {string} namespace
   * @param {{target: string, delegation?: DelegationCredential}} options
   * @returns {Promise<SocketAuth>}
   */
  async socketAuth(namespace, { target, delegation }) {
    const connect = buildLine(SOCKET_LINE, { target, namespace, created: this.#created(), nonce: newNonce() });
    const signature = await this.#signer.sign(utf8ToBytes(connect));
    return {
      ...(await this.#credential()),
      key: this.#signer.key,
      ...delegation,
      connect,
      'connect-sig': encodeBase64url(signature),
    };
  }
}
