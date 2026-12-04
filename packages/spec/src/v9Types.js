// Generated from packages/spec/schemas/v9 by scripts/generate-v9-types.mjs. Do not edit:
// change the schema and run `npm run generate:v9-types`.

/**
 * What the v9 canonical schema describes.
 * @typedef {{
 *     version: 9;
 *     name: string;
 *     description: string;
 *     owner: string;
 *     instances: number;
 *     ttl: number;
 *     components: {
 *         [x: string]: AppComponentV9Data;
 *     };
 *     network: V9Network;
 *     placement: PlacementData;
 *     assignment: AssignmentData | null;
 *     contacts: V9Contacts;
 *     marketplace: V9Marketplace | null;
 *     telemetry: OtlpEntry | DatadogEntry | null;
 *     content: V9Content | null;
 *     grants: V9Grants | null;
 *     referral: string | null;
 *     activation: V9Activation;
 *     dependencies: {
 *         [x: string]: DependencyEdge;
 *     } | null;
 * }} V9Document
 */

/**
 * What `component` in the v9 canonical schema describes.
 * @typedef {{
 *     name: string;
 *     description: string | null;
 *     renamedFrom: string | null;
 *     image: string;
 *     imageAuth: string | null;
 *     cpu: number;
 *     memory: number;
 *     swapGb: number;
 *     rootFsGb: number;
 *     persistentStorage: PersistentStorageData;
 *     ports: {
 *         [x: string]: PortData;
 *     };
 *     meshPorts: {
 *         [x: string]: MeshPortData;
 *     };
 *     loadBalancing: {
 *         [x: string]: LoadBalancingEntryData;
 *     } | null;
 *     env: {
 *         [x: string]: string;
 *     };
 *     secretEnvironment: {
 *         [x: string]: string;
 *     };
 *     replicaOverrides: {
 *         [x: string]: ReplicaOverrideData;
 *     };
 *     cmd: string[];
 *     entrypoint: string[];
 *     init: boolean;
 *     autoUpdate: boolean;
 *     restartPolicy: "always" | "onFailure" | "never";
 *     shutdown: ShutdownData | null;
 *     preStop: PreStopHookData | null;
 *     livenessProbe: LivenessProbeData | null;
 *     dependsOn: {
 *         [x: string]: {
 *             condition: "started" | "healthy" | "completed";
 *         };
 *     } | null;
 * }} AppComponentV9Data
 */

/**
 * What `persistentStorage` in the v9 canonical schema describes.
 * @typedef {{
 *     sizeGb: 0;
 *     mounts: {
 *         [x: string]: MountData;
 *     };
 *     crossComponentMounts: {
 *         [x: string]: CrossComponentMountData;
 *     };
 *     sync: null;
 * } | {
 *     sizeGb: number;
 *     mounts: {
 *         [x: string]: MountData;
 *     };
 *     crossComponentMounts: {
 *         [x: string]: CrossComponentMountData;
 *     };
 *     sync: {
 *         mode: "sync" | "activeStandby" | "syncFirst";
 *         exclude: string[];
 *     } | null;
 * }} PersistentStorageData
 */

/**
 * What `mount` in the v9 canonical schema describes.
 * @typedef {{
 *     atomic: true;
 *     contentSlot: string | null;
 *     destination: string;
 *     mode: string | null;
 *     source: string;
 *     type: "file" | "directory";
 *     contentRef: {
 *         hash: string;
 *     } | null;
 *     onUpdate: {
 *         action: "signal";
 *         signal: "SIGHUP" | "SIGUSR1" | "SIGUSR2";
 *     } | {
 *         action: "restart";
 *         signal?: "SIGHUP" | "SIGUSR1" | "SIGUSR2";
 *     } | null;
 *     readOnly: boolean;
 *     uid: number | null;
 *     gid: number | null;
 * } | {
 *     atomic: false;
 *     mode: string | null;
 *     source: string;
 *     destination: string;
 *     type: "file" | "directory";
 *     contentRef: {
 *         hash: string;
 *     } | null;
 *     contentSlot: string | null;
 *     onUpdate: {
 *         action: "signal";
 *         signal: "SIGHUP" | "SIGUSR1" | "SIGUSR2";
 *     } | {
 *         action: "restart";
 *         signal?: "SIGHUP" | "SIGUSR1" | "SIGUSR2";
 *     } | null;
 *     readOnly: boolean;
 *     uid: number | null;
 *     gid: number | null;
 * }} MountData
 */

/**
 * What `crossComponentMount` in the v9 canonical schema describes.
 * @typedef {{
 *     source: string;
 *     destination: string;
 *     sourceComponent: string;
 * }} CrossComponentMountData
 */

/**
 * What `portEntry` in the v9 canonical schema describes.
 * @typedef {{
 *     containerPort: number;
 *     hostPort: number;
 *     protocol: "tcp" | "udp";
 * }} PortData
 */

/**
 * What `meshPortEntry` in the v9 canonical schema describes.
 * @typedef {{
 *     containerPort: number;
 *     protocol: "tcp" | "udp";
 * }} MeshPortData
 */

/**
 * What `loadBalancingEntry` in the v9 canonical schema describes.
 * @typedef {PowerDnsEntry | HAProxyHttpEntry | HAProxyTcpEntry} LoadBalancingEntryData
 */

/**
 * What `haproxyHttp` in the v9 canonical schema describes.
 * @typedef {{
 *     provider: "haproxy";
 *     mode: "http";
 *     customDomains: string[] | null;
 *     managedCertificates: boolean;
 *     scheme: "httpsRedirect" | "httpPassthrough" | "httpsOnly" | "httpOnly";
 *     balancing: "source" | "roundrobin" | "leastconn" | "uri" | "random";
 *     stickySessions: {
 *         cookieName: string;
 *         maxIdle: string;
 *         maxLife: string;
 *     } | null;
 *     healthCheck: {
 *         path: string;
 *         method: "GET" | "HEAD" | "OPTIONS";
 *         expectedStatus: string;
 *         expectString: string | null;
 *         interval: string;
 *         timeout: string;
 *         rise: number;
 *         fall: number;
 *     } | null;
 *     timeouts: {
 *         connect: string;
 *         server: string;
 *         httpRequest: string;
 *         tunnel: string;
 *     };
 *     retries: {
 *         count: number;
 *         retryOn: ("conn-failure" | "empty-response" | "junk-response" | "response-timeout" | "0rtt-rejected" | "500" | "502" | "503" | "504")[];
 *         redispatch: boolean;
 *     };
 *     backendTls: {
 *         verify: "none";
 *         reload: null;
 *     } | {
 *         verify: "required";
 *         reload: {
 *             action: "signal";
 *             signal: "SIGHUP" | "SIGUSR1" | "SIGUSR2";
 *         } | {
 *             action: "restart";
 *             signal?: "SIGHUP" | "SIGUSR1" | "SIGUSR2";
 *         } | null;
 *     } | null;
 *     maxConnectionsPerServer: number;
 *     drain: {
 *         timeout: number;
 *         waitForConnections: boolean;
 *     } | null;
 * }} HAProxyHttpEntry
 */

/**
 * What `haproxyTcp` in the v9 canonical schema describes.
 * @typedef {{
 *     provider: "haproxy";
 *     mode: "tcp";
 *     customDomains: string[] | null;
 *     balancing: "source" | "roundrobin" | "leastconn" | "random";
 *     stickySessions: {
 *         expire: string;
 *         tableSize: number;
 *     } | null;
 *     healthCheck: {
 *         interval: string;
 *         timeout: string;
 *         rise: number;
 *         fall: number;
 *         probe: {
 *             send: string;
 *             expect: string;
 *         } | null;
 *     } | null;
 *     timeouts: {
 *         connect: string;
 *         server: string;
 *         tunnel: string;
 *     };
 *     retries: {
 *         count: number;
 *         redispatch: boolean;
 *     };
 *     maxConnectionsPerServer: number;
 *     drain: {
 *         timeout: number;
 *         waitForConnections: boolean;
 *     } | null;
 * }} HAProxyTcpEntry
 */

/**
 * What `powerdnsDns` in the v9 canonical schema describes.
 * @typedef {{
 *     ttl: number;
 *     provider: "powerdns";
 *     mode: "dns";
 *     strategy: "failover" | "roundRobin";
 * }} PowerDnsEntry
 */

/**
 * What `dependencyEdge` in the v9 canonical schema describes.
 * @typedef {{
 *     strength: "wants";
 *     onRemove: "detach";
 *     after: false;
 *     condition: "started";
 *     network: boolean;
 * } | {
 *     strength: "wants";
 *     onRemove: "detach";
 *     after: true;
 *     network: boolean;
 *     condition: "started" | "healthy";
 * } | {
 *     strength: "boundTo";
 *     after: true;
 *     onRemove: "cascade";
 *     network: boolean;
 *     condition: "started" | "healthy";
 * } | {
 *     strength: "requires";
 *     after: false;
 *     condition: "started";
 *     network: boolean;
 *     onRemove: "cascade" | "detach";
 * } | {
 *     strength: "requires";
 *     after: true;
 *     network: boolean;
 *     condition: "started" | "healthy";
 *     onRemove: "cascade" | "detach";
 * }} DependencyEdge
 */

/**
 * What `geoEntry` in the v9 canonical schema describes.
 * @typedef {{
 *     country?: string;
 *     region?: string;
 *     continent: "EU" | "NA" | "SA" | "AS" | "AF" | "OC" | "AN";
 * }} GeoEntry
 */

/**
 * What `telemetryDatadog,telemetryDatadogSubmission` in the v9 canonical schema describes.
 * @typedef {{
 *     provider: "datadog";
 *     site: "datadoghq.com" | "us3.datadoghq.com" | "us5.datadoghq.com" | "datadoghq.eu" | "ap1.datadoghq.com" | "ddog-gov.com";
 *     apiKey: string;
 * }} DatadogEntry
 */

/**
 * What `telemetryOtlp,telemetryOtlpSubmission` in the v9 canonical schema describes.
 * @typedef {{
 *     components?: string[];
 *     app?: string;
 *     provider: "otlp";
 *     component: string;
 *     port: number;
 * }} OtlpEntry
 */

/**
 * What `properties.network` in the v9 canonical schema describes.
 * @typedef {{
 *     mesh: boolean;
 *     mode: "isolated";
 * }} V9Network
 */

/**
 * What `properties.placement` in the v9 canonical schema describes.
 * @typedef {{
 *     mode: "none" | "candidate" | "pinned";
 *     staticIp: boolean;
 *     dataCenter: boolean;
 *     geoAllow: GeoEntry[] | null;
 *     geoDeny: GeoEntry[] | null;
 *     targetIps: string[];
 *     targetOutpoints: string[];
 *     targetOperators: string[];
 * }} PlacementData
 */

/**
 * What `properties.assignment.oneOf.1` in the v9 canonical schema describes.
 * @typedef {{
 *     targetIps: {
 *         [x: string]: string[];
 *     };
 *     targetOutpoints: {
 *         [x: string]: string[];
 *     };
 * }} AssignmentData
 */

/**
 * What `properties.contacts` in the v9 canonical schema describes.
 * @typedef {{
 *     email: string[] | null;
 *     storageRef: string | null;
 * }} V9Contacts
 */

/**
 * What `properties.marketplace.oneOf.1` in the v9 canonical schema describes.
 * @typedef {{
 *     templateId: string;
 *     templateVersion: number;
 *     configId: string | null;
 * }} V9Marketplace
 */

/**
 * What `properties.content.oneOf.1` in the v9 canonical schema describes.
 * @typedef {{
 *     manifest: string;
 * }} V9Content
 */

/**
 * What `properties.grants.oneOf.1` in the v9 canonical schema describes.
 * @typedef {{
 *     master?: string;
 *     founder?: string;
 * }} V9Grants
 */

/**
 * What `properties.activation` in the v9 canonical schema describes.
 * @typedef {{
 *     standalone: boolean;
 *     stopWhenUnneeded: boolean;
 * }} V9Activation
 */

/**
 * What `$defs.component.properties.livenessProbe.oneOf.1` in the v9 canonical schema describes.
 * @typedef {{
 *     cmd: string[];
 *     retries: number;
 *     interval: number;
 *     timeout: number;
 *     startPeriod: number;
 * }} LivenessProbeData
 */

/**
 * What `$defs.component.properties.preStop.oneOf.1` in the v9 canonical schema describes.
 * @typedef {{
 *     cmd: string[];
 *     type: "exec";
 *     timeout: number;
 * }} PreStopHookData
 */

/**
 * What `$defs.component.properties.shutdown.oneOf.1` in the v9 canonical schema describes.
 * @typedef {{
 *     gracefulTimeout: number;
 * }} ShutdownData
 */

/**
 * What `$defs.component.properties.replicaOverrides.additionalProperties` in the v9 canonical schema describes.
 * @typedef {{
 *     ports?: {
 *         [x: string]: {
 *             hostPort: number;
 *         };
 *     };
 *     env?: {
 *         [x: string]: string;
 *     };
 * }} ReplicaOverrideData
 */

/**
 * What the v9 submission schema describes.
 * @typedef {{
 *     network?: V9NetworkWire;
 *     assignment?: AssignmentWire | null;
 *     instances?: number;
 *     placement?: PlacementWire;
 *     marketplace?: V9MarketplaceWire | null;
 *     telemetry?: OtlpWire | DatadogWire | null;
 *     content?: V9Content | null;
 *     grants?: V9Grants | null;
 *     referral?: string | null;
 *     activation?: V9ActivationWire;
 *     dependencies?: {
 *         [x: string]: DependencyEdgeWire;
 *     } | null;
 *     version: 9;
 *     name: string;
 *     description: string;
 *     owner: string;
 *     ttl: number;
 *     components: {
 *         [x: string]: AppComponentV9Wire;
 *     };
 *     contacts: V9ContactsWire;
 * }} V9Submission
 */

/**
 * What `component` in the v9 submission schema describes.
 * @typedef {{
 *     description?: string | null;
 *     cmd?: string[];
 *     renamedFrom?: string | null;
 *     imageAuth?: string | null;
 *     swapGb?: number;
 *     rootFsGb?: number;
 *     persistentStorage?: PersistentStorageWire;
 *     ports?: {
 *         [x: string]: PortWire;
 *     };
 *     meshPorts?: {
 *         [x: string]: MeshPortWire;
 *     };
 *     loadBalancing?: {
 *         [x: string]: LoadBalancingEntryWire;
 *     } | null;
 *     env?: {
 *         [x: string]: string;
 *     };
 *     secretEnvironment?: {
 *         [x: string]: string;
 *     };
 *     replicaOverrides?: {
 *         [x: string]: ReplicaOverrideData;
 *     };
 *     entrypoint?: string[];
 *     init?: boolean;
 *     autoUpdate?: boolean;
 *     restartPolicy?: "always" | "onFailure" | "never";
 *     shutdown?: ShutdownData | null;
 *     preStop?: PreStopHookWire | null;
 *     livenessProbe?: LivenessProbeWire | null;
 *     dependsOn?: {
 *         [x: string]: {
 *             condition: "started" | "healthy" | "completed";
 *         };
 *     } | null;
 *     name: string;
 *     image: string;
 *     cpu: number;
 *     memory: number;
 * }} AppComponentV9Wire
 */

/**
 * What `persistentStorage` in the v9 submission schema describes.
 * @typedef {{
 *     sizeGb: 0;
 *     sync?: null;
 *     mounts?: {
 *         [x: string]: MountWire;
 *     };
 *     crossComponentMounts?: {
 *         [x: string]: CrossComponentMountData;
 *     };
 * } | {
 *     sizeGb: number;
 *     sync?: {
 *         exclude?: string[];
 *         mode: "activeStandby" | "syncFirst" | "sync";
 *     } | null;
 *     mounts?: {
 *         [x: string]: MountWire;
 *     };
 *     crossComponentMounts?: {
 *         [x: string]: CrossComponentMountData;
 *     };
 * }} PersistentStorageWire
 */

/**
 * What `mount` in the v9 submission schema describes.
 * @typedef {{
 *     atomic: true;
 *     contentSlot: string | null;
 *     destination: string;
 *     mode?: string | null;
 *     type?: "file" | "directory";
 *     contentRef?: {
 *         hash: string;
 *     } | null;
 *     onUpdate?: {
 *         action: "signal";
 *         signal: "SIGHUP" | "SIGUSR1" | "SIGUSR2";
 *     } | {
 *         action: "restart";
 *         signal?: "SIGHUP" | "SIGUSR1" | "SIGUSR2";
 *     } | null;
 *     readOnly?: boolean;
 *     uid?: number | null;
 *     gid?: number | null;
 *     source: string;
 * } | {
 *     atomic?: false;
 *     mode?: string | null;
 *     type?: "file" | "directory";
 *     contentRef?: {
 *         hash: string;
 *     } | null;
 *     contentSlot?: string | null;
 *     onUpdate?: {
 *         action: "signal";
 *         signal: "SIGHUP" | "SIGUSR1" | "SIGUSR2";
 *     } | {
 *         action: "restart";
 *         signal?: "SIGHUP" | "SIGUSR1" | "SIGUSR2";
 *     } | null;
 *     readOnly?: boolean;
 *     uid?: number | null;
 *     gid?: number | null;
 *     source: string;
 *     destination: string;
 * }} MountWire
 */

/**
 * What `portEntry` in the v9 submission schema describes.
 * @typedef {{
 *     protocol?: "tcp" | "udp";
 *     containerPort: number;
 *     hostPort: number;
 * }} PortWire
 */

/**
 * What `meshPortEntry` in the v9 submission schema describes.
 * @typedef {{
 *     protocol?: "tcp" | "udp";
 *     containerPort: number;
 * }} MeshPortWire
 */

/**
 * What `loadBalancingEntry` in the v9 submission schema describes.
 * @typedef {PowerDnsWire | HAProxyHttpWire | HAProxyTcpWire} LoadBalancingEntryWire
 */

/**
 * What `haproxyHttp` in the v9 submission schema describes.
 * @typedef {{
 *     customDomains?: string[] | null;
 *     managedCertificates?: boolean;
 *     scheme?: "httpsRedirect" | "httpPassthrough" | "httpsOnly" | "httpOnly";
 *     balancing?: "source" | "roundrobin" | "leastconn" | "uri" | "random";
 *     stickySessions?: {
 *         cookieName?: string;
 *         maxIdle?: string;
 *         maxLife?: string;
 *     } | null;
 *     healthCheck?: {
 *         timeout?: string;
 *         interval?: string;
 *         path?: string;
 *         method?: "GET" | "HEAD" | "OPTIONS";
 *         expectedStatus?: string;
 *         expectString?: string | null;
 *         rise?: number;
 *         fall?: number;
 *     } | null;
 *     timeouts?: {
 *         connect?: string;
 *         server?: string;
 *         httpRequest?: string;
 *         tunnel?: string;
 *     } | null;
 *     retries?: {
 *         count?: number;
 *         retryOn?: ("conn-failure" | "empty-response" | "junk-response" | "response-timeout" | "0rtt-rejected" | "500" | "502" | "503" | "504")[];
 *         redispatch?: boolean;
 *     } | null;
 *     backendTls?: {
 *         verify: "none";
 *         reload?: null;
 *     } | {
 *         verify?: "required";
 *         reload?: {
 *             action: "signal";
 *             signal: "SIGHUP" | "SIGUSR1" | "SIGUSR2";
 *         } | {
 *             action: "restart";
 *             signal?: "SIGHUP" | "SIGUSR1" | "SIGUSR2";
 *         } | null;
 *     } | null;
 *     maxConnectionsPerServer?: number;
 *     drain?: {
 *         timeout?: number;
 *         waitForConnections?: boolean;
 *     } | null;
 *     provider: "haproxy";
 *     mode: "http";
 * }} HAProxyHttpWire
 */

/**
 * What `haproxyTcp` in the v9 submission schema describes.
 * @typedef {{
 *     customDomains?: string[] | null;
 *     balancing?: "source" | "roundrobin" | "leastconn" | "random";
 *     stickySessions?: {
 *         expire?: string;
 *         tableSize?: number;
 *     } | null;
 *     healthCheck?: {
 *         timeout?: string;
 *         interval?: string;
 *         rise?: number;
 *         fall?: number;
 *         probe?: {
 *             send: string;
 *             expect: string;
 *         } | null;
 *     } | null;
 *     timeouts?: {
 *         connect?: string;
 *         server?: string;
 *         tunnel?: string;
 *     } | null;
 *     retries?: {
 *         count?: number;
 *         redispatch?: boolean;
 *     } | null;
 *     maxConnectionsPerServer?: number;
 *     drain?: {
 *         timeout?: number;
 *         waitForConnections?: boolean;
 *     } | null;
 *     provider: "haproxy";
 *     mode: "tcp";
 * }} HAProxyTcpWire
 */

/**
 * What `powerdnsDns` in the v9 submission schema describes.
 * @typedef {{
 *     ttl?: number;
 *     mode?: "dns";
 *     strategy?: "failover" | "roundRobin";
 *     provider: "powerdns";
 * }} PowerDnsWire
 */

/**
 * What `dependencyEdge` in the v9 submission schema describes.
 * @typedef {{
 *     strength: "wants";
 *     onRemove?: "detach";
 *     network?: boolean;
 *     after?: boolean;
 *     condition?: "started" | "healthy";
 * } | {
 *     strength: "boundTo";
 *     onRemove?: "cascade";
 *     after?: true;
 *     network?: boolean;
 *     condition?: "started" | "healthy";
 * } | {
 *     strength?: "requires";
 *     network?: boolean;
 *     onRemove?: "cascade" | "detach";
 *     after?: boolean;
 *     condition?: "started" | "healthy";
 * }} DependencyEdgeWire
 */

/**
 * What `telemetryDatadog,telemetryDatadogSubmission` in the v9 submission schema describes.
 * @typedef {{
 *     site?: "datadoghq.com" | "us3.datadoghq.com" | "us5.datadoghq.com" | "datadoghq.eu" | "ap1.datadoghq.com" | "ddog-gov.com";
 *     provider: "datadog";
 *     apiKey: string;
 * }} DatadogWire
 */

/**
 * What `telemetryOtlp,telemetryOtlpSubmission` in the v9 submission schema describes.
 * @typedef {{
 *     components?: string[];
 *     app?: string;
 *     port?: number;
 *     provider: "otlp";
 *     component: string;
 * }} OtlpWire
 */

/**
 * What `properties.network` in the v9 submission schema describes.
 * @typedef {{
 *     mesh?: boolean;
 *     mode?: "isolated";
 * }} V9NetworkWire
 */

/**
 * What `properties.placement` in the v9 submission schema describes.
 * @typedef {{
 *     mode?: "none" | "candidate" | "pinned";
 *     staticIp?: boolean;
 *     dataCenter?: boolean;
 *     geoAllow?: GeoEntry[] | null;
 *     geoDeny?: GeoEntry[] | null;
 *     targetIps?: string[];
 *     targetOutpoints?: string[];
 *     targetOperators?: string[];
 * }} PlacementWire
 */

/**
 * What `properties.assignment.oneOf.1` in the v9 submission schema describes.
 * @typedef {{
 *     targetIps?: {
 *         [x: string]: string[];
 *     };
 *     targetOutpoints?: {
 *         [x: string]: string[];
 *     };
 * }} AssignmentWire
 */

/**
 * What `properties.contacts` in the v9 submission schema describes.
 * @typedef {{
 *     email?: string[] | null;
 *     storageRef?: string | null;
 * }} V9ContactsWire
 */

/**
 * What `properties.marketplace.oneOf.1` in the v9 submission schema describes.
 * @typedef {{
 *     configId?: string | null;
 *     templateId: string;
 *     templateVersion: number;
 * }} V9MarketplaceWire
 */

/**
 * What `properties.activation` in the v9 submission schema describes.
 * @typedef {{
 *     standalone?: boolean;
 *     stopWhenUnneeded?: boolean;
 * }} V9ActivationWire
 */

/**
 * What `$defs.component.properties.livenessProbe.oneOf.1` in the v9 submission schema describes.
 * @typedef {{
 *     timeout?: number;
 *     retries?: number;
 *     interval?: number;
 *     startPeriod?: number;
 *     cmd: string[];
 * }} LivenessProbeWire
 */

/**
 * What `$defs.component.properties.preStop.oneOf.1` in the v9 submission schema describes.
 * @typedef {{
 *     type: "exec";
 *     cmd: string[];
 *     timeout: number;
 * }} PreStopHookWire
 */

export {};
