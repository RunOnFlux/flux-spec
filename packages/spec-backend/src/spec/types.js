// The types this area's public API hands out, declared here so the package entry
// re-exports them whole and a consumer can name them.

/**
 * What a v1-v8 read door takes: the chain the document is on, and the height it
 * is judged at when the document states none.
 * @typedef {{chain?: import('@runonflux/flux-spec').Chain, height?: number}} LegacyReadContext
 */

/**
 * The resources each tier of a tiered v1-v7 container is given, present when the
 * document states them: a tier without its own takes the plain cpu, ram and hdd.
 * @typedef {Object} TierResources
 * @property {number} [cpubasic] - cores on a Cumulus node
 * @property {number} [cpusuper] - cores on a Nimbus node
 * @property {number} [cpubamf] - cores on a Stratus node
 * @property {number} [rambasic] - MB on a Cumulus node
 * @property {number} [ramsuper] - MB on a Nimbus node
 * @property {number} [rambamf] - MB on a Stratus node
 * @property {number} [hddbasic] - GB on a Cumulus node
 * @property {number} [hddsuper] - GB on a Nimbus node
 * @property {number} [hddbamf] - GB on a Stratus node
 */

/**
 * The container fields a flat (v1-v3) document states at its root.
 * @typedef {Object} FlatContainerFields
 * @property {string} repotag
 * @property {string[]} enviromentParameters - environment entries, `NAME=value`
 * @property {string[]} commands
 * @property {string} containerData - the mount string
 * @property {number} cpu - cores
 * @property {number} ram - MB
 * @property {number} hdd - GB
 * @property {boolean} tiered - whether the tier sub-fields apply
 */

/**
 * A v1 document: one container and one port.
 * @typedef {{version: 1, name: string, description: string, owner: string,
 *   port: number, containerPort: number} & FlatContainerFields & TierResources} SpecDocumentV1
 */

/**
 * A v2 document: one container, its ports and their domains. A port may be
 * written as a numeric string, as v2 and v3 wrote them.
 * @typedef {{version: 2, name: string, description: string, owner: string,
 *   ports: Array<number|string>, domains: string[], containerPorts: Array<number|string>}
 *   & FlatContainerFields & TierResources} SpecDocumentV2
 */

/**
 * A v3 document: a v2 document and its instance count.
 * @typedef {Omit<SpecDocumentV2, 'version'> & {version: 3, instances: number}} SpecDocumentV3
 */

/**
 * A v4 document: its components in `compose`, in the order the owner wrote them.
 * @typedef {Object} SpecDocumentV4
 * @property {4} version
 * @property {string} name
 * @property {string} description
 * @property {string} owner
 * @property {Array<ReturnType<import('../component/AppComponentV4.js').AppComponentV4['toCanonical']>>} compose
 * @property {number} instances
 */

/**
 * A v5 document: a compose document with its contacts and geolocation.
 * @typedef {Object} SpecDocumentV5
 * @property {5} version
 * @property {string} name
 * @property {string} description
 * @property {string} owner
 * @property {Array<ReturnType<import('../component/AppComponentV5.js').AppComponentV5['toCanonical']>>} compose
 * @property {number} instances
 * @property {string[]} contacts - email addresses
 * @property {string[]} geolocation - the legacy geolocation entries
 */

/**
 * A v6 document: a v5 document and its term in blocks.
 * @typedef {Object} SpecDocumentV6
 * @property {6} version
 * @property {string} name
 * @property {string} description
 * @property {string} owner
 * @property {Array<ReturnType<import('../component/AppComponentV6.js').AppComponentV6['toCanonical']>>} compose
 * @property {number} instances
 * @property {string[]} contacts - email addresses
 * @property {string[]} geolocation - the legacy geolocation entries
 * @property {number} expire - the term, in blocks
 */

/**
 * A v7 document: a v6 document, the nodes it selects and whether it takes a static IP.
 * @typedef {Object} SpecDocumentV7
 * @property {7} version
 * @property {string} name
 * @property {string} description
 * @property {string} owner
 * @property {Array<ReturnType<import('../component/AppComponentV7.js').AppComponentV7['toCanonical']>>} compose
 * @property {number} instances
 * @property {string[]} contacts - email addresses
 * @property {string[]} geolocation - the legacy geolocation entries
 * @property {number} expire - the term, in blocks
 * @property {string[]} nodes - node IPs, collateral outpoints or operator identities
 * @property {boolean} staticip
 */

/**
 * A cleartext v8 document. `datacenter` and `enterprise` appear when the source
 * carried them: `enterprise` is the empty string, or `false` as some documents
 * on chain carry it, inside the signed bytes.
 * @typedef {Object} SpecDocumentV8
 * @property {8} version
 * @property {string} name
 * @property {string} description
 * @property {string} owner
 * @property {Array<ReturnType<import('../component/AppComponentV8.js').AppComponentV8['toCanonical']>>} compose
 * @property {number} instances
 * @property {string[]} contacts - email addresses
 * @property {string[]} geolocation - the legacy geolocation entries
 * @property {number} expire - the term, in blocks
 * @property {string[]} nodes - node IPs, collateral outpoints or operator identities
 * @property {boolean} staticip
 * @property {boolean} [datacenter]
 * @property {string|false} [enterprise]
 */

/**
 * A v7 component's PGP-encrypted secrets, by the component that carries them.
 * @typedef {{componentName: string, secrets: string}} ComponentSecrets
 */

/**
 * A v7 component's encrypted registry credential, by the component that carries it.
 * @typedef {{componentName: string, repoauth: string}} ComponentRepoauth
 */

export {};
