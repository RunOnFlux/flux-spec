export default /** @type {const} */ ({
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://runonflux.io/schemas/app-spec/v9/submission.schema.json",
  "title": "Flux App Spec v9 — Submission",
  "description": "Lenient schema for user-submitted v9 specs. Defaultable fields may be absent; fillDefaults() populates them before construction. The strict canonical form is validated separately by canonical.schema.json.",
  "type": "object",
  "required": [
    "version",
    "name",
    "description",
    "owner",
    "ttl",
    "components",
    "contacts"
  ],
  "allOf": [
    {
      "if": {
        "required": ["network"],
        "properties": {
          "network": { "type": "object", "required": ["mesh"], "properties": { "mesh": { "const": true } } }
        }
      },
      "then": {
        "properties": {
          "instances": { "type": "integer", "maximum": 20 },
          "assignment": {
            "anyOf": [
              { "type": "null" },
              {
                "type": "object",
                "properties": {
                  "targetIps": { "type": "object", "additionalProperties": { "type": "array", "maxItems": 1 } },
                  "targetOutpoints": { "type": "object", "additionalProperties": { "type": "array", "maxItems": 1 } }
                }
              }
            ]
          }
        }
      }
    },
    {
      "if": {
        "not": {
          "required": ["network"],
          "properties": {
            "network": { "type": "object", "required": ["mesh"], "properties": { "mesh": { "const": true } } }
          }
        }
      },
      "then": {
        "properties": {
          "components": {
            "type": "object",
            "additionalProperties": {
              "type": "object",
              "properties": { "meshPorts": { "type": "object", "maxProperties": 0 } }
            }
          }
        }
      }
    },
    {
      "if": {
        "required": ["assignment"],
        "properties": {
          "assignment": {
            "allOf": [
              { "not": { "type": "null" } },
              {
                "not": {
                  "type": "object",
                  "properties": {
                    "targetIps": { "type": "object", "maxProperties": 0 },
                    "targetOutpoints": { "type": "object", "maxProperties": 0 }
                  }
                }
              }
            ]
          }
        }
      },
      "then": {
        "properties": {
          "placement": {
            "type": "object",
            "properties": { "targetOperators": { "type": "array", "maxItems": 0 } }
          }
        }
      }
    }
  ],
  "properties": {
    "version": {
      "type": "integer",
      "const": 9,
      "description": "Spec format version"
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 63,
      "pattern": "^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$",
      "description": "App identity. Lowercase FQDN label, unique on network"
    },
    "description": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256,
      "pattern": "^[^\\u0000-\\u0008\\u000b-\\u001f\\u007f-\\u009f]*$",
      "description": "Human-readable description. Excludes NUL and the C0/C1 control characters other than tab and newline: escape sequences and carriage return rewrite what a dashboard, a marketplace listing or an operator terminal printing it shows."
    },
    "owner": {
      "oneOf": [
        {
          "type": "string",
          "pattern": "^1[1-9A-HJ-NP-Za-km-z]{25,33}$"
        },
        {
          "type": "string",
          "pattern": "^0x[a-fA-F0-9]{40}$"
        }
      ],
      "description": "Bitcoin P2PKH address (1...) or Ethereum address (0x...)",
    },
    "instances": {
      "type": "integer",
      "minimum": 1,
      "maximum": 100,
      "description": "How many nodes should run this app. Required for candidate/untargeted placement (enforced semantically); for pinned placement it is derived from the total replica count in `assignment` at fromSubmission() and may be omitted — when authored it must equal that count"
    },
    "ttl": {
      "type": "integer",
      "oneOf": [
        {
          "const": 0
        },
        {
          "minimum": 86400,
          "maximum": 31536000
        }
      ],
      "description": "Subscription duration in seconds. 0 = cancellation. Min 86400 (1 day), max 31536000 (1 year)",
    },
    "network": {
      "type": "object",
      "default": {
        "mode": "isolated",
        "mesh": false
      },
      "properties": {
        "mode": {
          "type": "string",
          "const": "isolated",
          "default": "isolated",
          "description": "Networking mode. Only 'isolated' is valid in v9. Reserved enum for future modes (host, bridge, etc.)"
        },
        "mesh": {
          "type": "boolean",
          "default": false,
          "description": "Opt-in per-app Nebula overlay networking. true = enable, false = disable (default). When true, all instances of this app peer with each other across nodes via a private encrypted overlay with DNS-based service discovery. Feature-gated: a node accepts it where the network's policy grants the mesh feature."
        }
      },
      "additionalProperties": false,
      "description": "Networking configuration. Default is isolated mode with mesh disabled, preserving pre-v9 per-node isolation; mesh is opt-in per app. App-to-app network sharing is a dependencies edge with network: true, not a network sub-field."
    },
    "placement": {
      "type": "object",
      "default": {
        "staticIp": false,
        "dataCenter": false,
        "geoAllow": null,
        "geoDeny": null,
        "targetIps": [],
        "targetOutpoints": [],
        "targetOperators": []
      },
      "properties": {
        "staticIp": {
          "type": "boolean",
          "default": false,
          "description": "Requires nodes with static IP"
        },
        "dataCenter": {
          "type": "boolean",
          "default": false,
          "description": "Requires nodes in data centers"
        },
        "geoAllow": {
          "type": ["array", "null"],
          "items": {"$ref": "#/$defs/geoEntry"},
          "minItems": 1,
          "maxItems": 100,
          "default": null,
          "description": "Whitelist of allowed locations. null = no whitelist (all locations eligible unless denied)",
        },
        "geoDeny": {
          "type": ["array", "null"],
          "items": {"$ref": "#/$defs/geoEntry"},
          "minItems": 1,
          "maxItems": 100,
          "default": null,
          "description": "Blacklist of denied locations. null = no blacklist (no locations denied)",
        },
        "targetIps": {
          "type": "array",
          "items": {
            "type": "string",
            "pattern": "^(?:\\d{1,3}\\.){3}\\d{1,3}(?::\\d{1,5})?$",
            "maxLength": 21
          },
          "maxItems": 100,
          "uniqueItems": true,
          "default": [],
          "description": "Node identities targeted by IP (ip or ip:port) — the identity SET only, names stripped. For a pinned app this is derived from the `assignment` keys (sorted) and may be omitted; `mode` carries pinned-vs-candidate."
        },
        "targetOutpoints": {
          "type": "array",
          "items": {
            "type": "string",
            "pattern": "^[0-9a-f]{64}:\\d{1,5}$",
            "maxLength": 70
          },
          "maxItems": 100,
          "uniqueItems": true,
          "default": [],
          "description": "Node identities targeted by collateral outpoint (txid:vout). Same semantics as targetIps; may be populated alongside it — identity forms are typed by field, never sniffed from keys"
        },
        "targetOperators": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 130
          },
          "maxItems": 100,
          "uniqueItems": true,
          "default": [],
          "description": "Node identities targeted by operator public key. Candidate-only — an operator key names arbitrarily many nodes, so it cannot pin named replicas (must be empty for pinned placement)"
        },
        "mode": {
          "enum": ["none", "candidate", "pinned"],
          "description": "Placement mode — the derived, materialized summary. 'none' = untargeted; 'candidate' = loose candidates (network arranges up to `instances`); 'pinned' = named replicas assigned to these identities (names sealed in `assignment`). Derived from `assignment` at fromSubmission() and may be omitted; when authored it must match."
        }
      },
      "additionalProperties": false,
      "description": "Cleartext node selection constraints. Both geoAllow and geoDeny null = no geographic restrictions. The three targeting fields are arrays of typed node identity (the identity SET); `mode` carries pinned-vs-candidate. Replica names live in the sealed `assignment`, never here."
    },
    "assignment": {
      "oneOf": [
        {
          "type": "null"
        },
        {
          "type": "object",
          "properties": {
            "targetIps": {
              "type": "object",
              "propertyNames": {
                "pattern": "^(?:\\d{1,3}\\.){3}\\d{1,3}(?::\\d{1,5})?$",
                "maxLength": 21
              },
              "additionalProperties": {
                "$ref": "#/$defs/replicaNames"
              },
              "maxProperties": 100,
              "default": {},
              "description": "Named replicas pinned by node IP: map ip (or ip:port) -> [replicaNames]"
            },
            "targetOutpoints": {
              "type": "object",
              "propertyNames": {
                "pattern": "^[0-9a-f]{64}:\\d{1,5}$",
                "maxLength": 70
              },
              "additionalProperties": {
                "$ref": "#/$defs/replicaNames"
              },
              "maxProperties": 100,
              "default": {},
              "description": "Named replicas pinned by collateral outpoint: map txid:vout -> [replicaNames]"
            }
          },
          "additionalProperties": false
        }
      ],
      "default": null,
      "description": "The name->node map for pinned placement — the source of truth for which named replicas run on which node. null (or omitted) = candidate/untargeted. Sealed into the encrypted payload for an encrypted app. `placement` (identity set), `instances`, and `placement.mode` are all derived from it. Operators cannot pin, so there is no targetOperators here",
    },
    "contacts": {
      "type": "object",
      "not": {
        "anyOf": [
          {
            "type": "object",
            "required": ["email", "storageRef"],
            "properties": { "email": { "not": { "type": "null" } }, "storageRef": { "not": { "type": "null" } } }
          },
          {
            "type": "object",
            "properties": { "email": { "type": "null" }, "storageRef": { "type": "null" } }
          }
        ]
      },
      "properties": {
        "email": {
          "default": null,
          "type": ["array", "null"],
          "items": {"type": "string", "format": "email", "maxLength": 75},
          "minItems": 1,
          "maxItems": 5,
          "description": "Inline email addresses",
        },
        "storageRef": {
          "default": null,
          "type": ["string", "null"],
          "pattern": "^https://storage\\.runonflux\\.io/v1/contacts/[A-Za-z0-9._~-]{1,64}$",
          "maxLength": 128,
          "description": "Flux Storage URL for contact privacy (non-encrypted apps only)",
        }
      },
      "additionalProperties": false,
      "description": "Owner contact information. Required and non-null in v9. Exactly one of email/storageRef must be non-null"
    },
    "marketplace": {
      "oneOf": [
        {
          "type": "null"
        },
        {
          "type": "object",
          "required": [
            "templateId",
            "templateVersion"
          ],
          "properties": {
            "templateId": {
              "type": "string",
              "pattern": "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
              "description": "Marketplace template UUID. Standard RFC 4122 lowercase format (8-4-4-4-12 hex)"
            },
            "templateVersion": {
              "type": "integer",
              "minimum": 1,
              "maximum": 1000000,
              "description": "Immutable template version this app was deployed from. Bounded so the canonical form cannot carry a number JSON serialises inexactly — above 2^53-1 a value does not survive a round trip, and two implementations then hash the same document differently"
            },
            "configId": {
              "type": ["string", "null"],
              "default": null,
              "pattern": "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
              "description": "Tier config.id (UUID) when deployed from a tiered template, else null. Optional here; 'required iff the template is tiered' is enforced by FluxOS against the fetched template, not the schema"
            }
          },
          "additionalProperties": false
        }
      ],
      "default": null,
      "description": "Marketplace template link. null = not from marketplace",
    },
    "telemetry": {
      "x-secret": true,
      "oneOf": [
        { "type": "null" },
        { "$ref": "#/$defs/telemetryDatadogSubmission" },
        { "$ref": "#/$defs/telemetryOtlpSubmission" }
      ],
      "default": null,
      "description": "Telemetry sink. null = no telemetry. Discriminated union by provider. Credential-carrying variants (datadog) require an encrypted spec; every variant restricts placement to ArcaneOS nodes",
    },
    "content": {
      "oneOf": [
        { "type": "null" },
        {
          "type": "object",
          "required": ["manifest"],
          "properties": {
            "manifest": { "type": "string", "pattern": "^sha256:[a-f0-9]{64}$", "description": "SHA-256 of the content manifest this spec stands on, as its owner signed it, without the signature" }
          },
          "additionalProperties": false
        }
      ],
      "default": null,
      "description": "The content manifest this spec stands on. null = the owner the spec names signed the standing manifest. Set only by a transfer, naming the manifest the outgoing owner signed. Needs a declared content slot and an encrypted spec"
    },
    "grants": {
      "oneOf": [
        { "type": "null" },
        {
          "type": "object",
          "properties": {
            "master": { "type": "string", "pattern": "^sha256:[a-f0-9]{64}$", "description": "SHA-256 of the text the owner signed for the master role's generation record this spec stands on" },
            "founder": { "type": "string", "pattern": "^sha256:[a-f0-9]{64}$", "description": "SHA-256 of the text the owner signed for the founder role's generation record this spec stands on" }
          },
          "minProperties": 1,
          "additionalProperties": false
        }
      ],
      "default": null,
      "description": "The owner generation records this spec stands on, by role. null = the owner the spec names signed the standing records. Set only by a transfer. Cleartext: every node reads it"
    },
    "referral": {
      "type": ["string", "null"],
      "pattern": "^[a-z0-9]{4,20}$",
      "default": null,
      "description": "Deployment attribution code. null = no referral. An opaque, externally-issued code (e.g. \"dave10\") crediting a referrer with a share of platform revenue. Lowercase only — codes are shared verbally and in print, so the wire format is case-canonical; UIs may display uppercase and must lowercase on entry. The spec carries only the code; the rate and payout address are resolved by an external registry, never stored here. Set at first registration only (immutability enforced by FluxOS via spec-backend assertUpdateInvariants).",
    },
    "activation": {
      "type": "object",
      "default": { "standalone": true, "stopWhenUnneeded": false },
      "properties": {
        "standalone": {
          "type": "boolean",
          "default": true,
          "description": "Whether this app may run with no requirer present. true (the default) = a normal app with its own placement. false = a dependency-only app (e.g. a shared collector) that FluxOS places on a node only while a same-owner app declaring a dependencies edge to it is also placed there."
        },
        "stopWhenUnneeded": {
          "type": "boolean",
          "default": false,
          "description": "Whether FluxOS removes this app from a node once nothing there holds it any more. A same-owner app declaring a dependencies edge to it holds it; so does the app's own standalone placement. true = reap when nothing holds it; false (the default) = keep until explicitly removed."
        }
      },
      "additionalProperties": false,
      "description": "Activation lifecycle — two independent dials on the dependency app itself, modelled on systemd putting [Install] and StopWhenUnneeded= in the dependency's own unit file. The default { standalone: true, stopWhenUnneeded: false } is a normal app: placed on its own merits, never reaped. Node-side actuation is gated by the fluxapps.manageCollectorLifecycle toggle. Replaces the v8 description-token dependencyOnly:true, which welded both dials to their non-default values."
    },
    "dependencies": {
      "type": ["object", "null"],
      "minProperties": 1,
      "maxProperties": 5,
      "propertyNames": {"$ref": "#/$defs/appKeyName"},
      "additionalProperties": {"$ref": "#/$defs/dependencyEdge"},
      "default": null,
      "description": "Inter-app dependency edges, keyed by target app name. Same owner, resolved same-node by FluxOS (the dependency follows the workload onto its node) - both runtime checks. Declared one-directionally on the requiring app; the target is passive and ref-counted. null = no inter-app relationships. Feature-gated via PolicyGroupMessage (appRelationships)."
    },
    "components": {
      "type": "object",
      "minProperties": 1,
      "maxProperties": 10,
      "propertyNames": {
        "$ref": "#/$defs/componentKeyName"
      },
      "additionalProperties": {
        "$ref": "#/$defs/component"
      },
      "description": "App components keyed by name. Each component is a container"
    }
  },
  "additionalProperties": false,
  "$defs": {
    "argvToken": {
      "type": "string",
      "maxLength": 4096,
      "description": "One element of a container command line. Excludes NUL and the C0/C1 control characters other than tab and newline: these become the process argv, and a NUL truncates an argument in C, so a reviewer, a marketplace listing or a dashboard would show the whole string while the container received only the part before it; escape sequences and carriage return also rewrite what an operator terminal printing a spec shows. Tab and newline pass, so a multi-line script runs as one `sh -c` argument. At most 4096 characters; the command it belongs to is capped at 4 KB.",
      "pattern": "^[^\\u0000-\\u0008\\u000b-\\u001f\\u007f-\\u009f]*$"
    },
    "hostPort": {
      "type": "integer",
      "minimum": 1,
      "maximum": 65535,
      "not": {
        "anyOf": [
          { "minimum": 16100, "maximum": 16299 },
          { "minimum": 26100, "maximum": 26299 },
          { "minimum": 30000, "maximum": 30099 },
          { "enum": [22, 23, 25, 53, 123, 161, 512, 513, 2375, 2376, 3388, 3389, 4444, 5800, 5900, 5901, 8384, 27017] }
        ]
      },
      "description": "A port bound on the node's host interface. The excluded ranges and numbers are what FluxOS itself listens on — its own API and syncthing, the daemon and benchmark ports, and the remote-administration services a node must never hand to an app."
    },
    "containerPath": {
      "type": "string",
      "minLength": 1,
      "maxLength": 255,
      "pattern": "^/$|^(?:/(?!\\.\\.?(?:/|$))[^/]+)+$",
      "description": "An absolute path inside the container, in canonical form: no empty, '.' or '..' segments, and no trailing slash. A destination is both a map key and a field, and one spelling per directory is what makes two mounts comparable — '/a/../b' and '/b' name the same directory and would otherwise be accepted as two."
    },
    "mountSource": {
      "type": "string",
      "minLength": 1,
      "maxLength": 255,
      "pattern": "^[^/\\\\\\x00<>:\"|?*]+$",
      "not": {
        "anyOf": [
          { "enum": [".", "..", "backup", ".stfolder", ".stignore", "lost+found", ".flux-op", "io.runonflux"] },
          { "pattern": "^\\.flux-op-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" }
        ]
      },
      "description": "A directory or file name within the component's persistent volume. '.' and '..' are the volume root and its parent; the other refused names are the platform's own entries at that root: staged backups, syncthing's marker and ignore file, the filesystem's recovery directory, file-operation staging (and its earlier per-operation form), and platform-provisioned content."
    },
    "customDomain": {
      "type": "string",
      "maxLength": 253,
      "pattern": "^([a-z0-9]([a-z0-9-]*[a-z0-9])?\\.)+[a-z]{2,}$",
      "not": { "pattern": "(?:^|\\.)(?:runonflux\\.io|runonflux\\.com|zelcore\\.io)$" },
      "description": "A DNS hostname routed to this port. No wildcards. The platform's own domains are excluded: an app that claimed one would take traffic meant for Flux infrastructure."
    },
    "stignorePattern": {
      "type": "string",
      "maxLength": 255,
      "pattern": "^(?!\\s*$)[^\\u0000-\\u001f\\u007f]+$",
      "allOf": [
        { "not": { "pattern": "^!?\\(\\?" } },
        { "not": { "pattern": "(?:^!?|/)\\.\\.(?:/|$)" } },
        { "not": { "pattern": "(?:^!?|/)(?:\\.stfolder|\\.stignore|\\.stversions|\\.sttmp)(?:/|$)" } },
        { "not": { "pattern": "^[\\t\\n\\v\\f\\r \\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]|[\\t\\n\\v\\f\\r \\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]$" } },
        // consensus: exclude-no-bang-directive
        { "not": { "pattern": "^!?#(?:include|escape)" } },
        { "not": { "pattern": "^!$" } }
      ],
      "description": "One line of the .stignore file the node's syncthing daemon parses, so the whole grammar is owner-controlled input to our own daemon. The line is exactly what syncthing will read: no whitespace at either end, which it trims; no #include or #escape directive, with or without a leading '!'; no '(?d)' or '(?i)' flag prefix, refused rather than enumerated so a flag syncthing adds later is refused too; not a bare '!'; '..' cannot climb out of the volume; and syncthing's own state files cannot be named. The [...] range grammar is held class-side by SpecConstraintsV9.validateStignorePattern."
    },
    "reservedKeyName": {
      "description": "Property names no key map may use. Every name is an own property of the JavaScript Object prototype, plus 'prototype' and 'constructor'. A JavaScript implementation that rebuilds a document key by key silently discards '__proto__' — the key never reaches the canonical form, so it falls outside the content hash while remaining in the wire document. The rest are inherited names, so a presence test written as a prototype-chain lookup answers true for a key the map does not contain, while an ordinary map lookup in another language answers false. Rejecting them keeps independent implementations in agreement. Composed into every key-name definition below.",
      "not": {
        "enum": [
          "__defineGetter__",
          "__defineSetter__",
          "__lookupGetter__",
          "__lookupSetter__",
          "__proto__",
          "constructor",
          "hasOwnProperty",
          "isPrototypeOf",
          "propertyIsEnumerable",
          "prototype",
          "toLocaleString",
          "toString",
          "valueOf"
        ]
      },
    },
    "componentKeyName": {
      "description": "Key of a component map — the component's name.",
      "type": "string",
      "$ref": "#/$defs/reservedKeyName",
      "pattern": "^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$",
      "maxLength": 63
    },
    "appKeyName": {
      "description": "Key of the dependencies map — another app's name.",
      "type": "string",
      "$ref": "#/$defs/reservedKeyName",
      "pattern": "^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$",
      "maxLength": 63
    },
    "dependencyEdge": {
      "type": "object",
      "properties": {
        "strength": {
          "type": "string",
          "enum": ["wants", "requires", "boundTo"],
          "default": "requires",
          "description": "How badly this app needs the target while it stays installed. wants = start and run regardless. requires = my start defers until it is satisfiable; a running app is never stopped by the target dying (startup gate only, matching component dependsOn). boundTo = requires, plus I am stopped when the target dies and restarted when it returns"
        },
        "after": {
          "type": "boolean",
          "default": false,
          "description": "Gate my start on the target's readiness. Ordering is independent of strength, as in systemd. Default false: an absent target holds a gated start forever (defer-with-alarm, no timeout), so ordering is a deliberate opt-in. boundTo edges must be true (a runtime-kill coupling with no ordering is almost certainly a mistake); absent on a boundTo edge it defaults to true"
        },
        "condition": {
          "type": "string",
          "enum": ["started", "healthy"],
          "default": "started",
          "description": "Readiness signal for the start gate: started = running; healthy = the target's livenessProbe reports healthy (the target must expose one - enforced by FluxOS at runtime). Read only when the gate is on, so healthy requires the gate on: after true, or a boundTo edge, which always waits"
        },
        "network": {
          "type": "boolean",
          "default": false,
          "description": "Attach every component container of this app to the target's private Docker network (fluxDockerNetwork_<target>), so co-located containers reach each other by Docker DNS. Independent of strength: an app can depend on one it does not share a network with"
        },
        "onRemove": {
          "type": "string",
          "enum": ["cascade", "detach"],
          "description": "When the target app is uninstalled from this node (presence gone - a container crash is the strength axis, not this): cascade = uninstall this app first (a consumer must not outlive its dependency); detach = leave this app running to degrade on its own. No default on requires-strength edges - both are legal there, so the author must choose. Forced elsewhere: wants is detach, boundTo is cascade"
        }
      },
      "additionalProperties": false,
      "allOf": [
        {
          "if": {
            "not": {
              "required": ["strength"],
              "properties": {
                "strength": { "enum": ["wants", "boundTo"] }
              }
            }
          },
          "then": {
            "required": ["onRemove"]
          }
        },
        {
          "if": {
            "required": ["strength"],
            "properties": {
              "strength": { "const": "wants" }
            }
          },
          "then": {
            "properties": {
              "onRemove": { "const": "detach" }
            }
          }
        },
        {
          "if": {
            "required": ["strength"],
            "properties": {
              "strength": { "const": "boundTo" }
            }
          },
          "then": {
            "properties": {
              "onRemove": { "const": "cascade" },
              "after": { "const": true }
            }
          }
        },
        {
          "if": {
            "not": {
              "anyOf": [
                {
                  "required": ["after"],
                  "properties": {
                    "after": { "const": true }
                  }
                },
                {
                  "allOf": [
                    { "not": { "required": ["after"] } },
                    {
                      "required": ["strength"],
                      "properties": {
                        // consensus: bound-to-waits-unless-after
                        "strength": { "const": "boundTo" }
                      }
                    }
                  ]
                }
              ]
            }
          },
          "then": {
            "properties": {
              "condition": { "const": "started" }
            }
          }
        }
      ]
    },
    "portKeyName": {
      "description": "Key of a port map — the port's name.",
      "type": "string",
      "$ref": "#/$defs/reservedKeyName",
      "pattern": "^[a-z0-9_]+$",
      "maxLength": 32
    },
    "meshPortKeyName": {
      "description": "Key of the meshPorts map — the port's name, which is its mesh DNS SRV service label. An IANA-style service label (the Kubernetes named-port convention): lowercase alphanumeric and hyphens, no leading or trailing hyphen, max 15 chars.",
      "type": "string",
      "$ref": "#/$defs/reservedKeyName",
      "pattern": "^[a-z0-9]([a-z0-9-]{0,13}[a-z0-9])?$",
      "maxLength": 15
    },
    "envKeyName": {
      "description": "Key of an environment or secret map — the variable's name: a letter or underscore, then letters, digits, underscores, dots and hyphens, as Kubernetes names one. Docker receives it in a NAME=value entry, so `=` and every character a shell would read stay out.",
      "type": "string",
      "$ref": "#/$defs/reservedKeyName",
      "pattern": "^[a-zA-Z_][a-zA-Z0-9_.-]*$",
      "maxLength": 256
    },
    "replicaKeyName": {
      "description": "Key of a per-replica override map — the replica's name.",
      "type": "string",
      "$ref": "#/$defs/reservedKeyName",
      "pattern": "^[a-z0-9][a-z0-9-]*$",
      "maxLength": 16
    },
    "replicaNames": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 16,
        "pattern": "^[a-z0-9][a-z0-9-]*$"
      },
      "minItems": 1,
      "maxItems": 100,
      "uniqueItems": true,
    },
    "telemetryDatadogSubmission": {
      "type": "object",
      "required": [
        "provider",
        "apiKey"
      ],
      "properties": {
        "provider": {
          "type": "string",
          "const": "datadog"
        },
        "site": {
          "type": "string",
          "enum": [
            "datadoghq.com",
            "us3.datadoghq.com",
            "us5.datadoghq.com",
            "datadoghq.eu",
            "ap1.datadoghq.com",
            "ddog-gov.com"
          ],
          "default": "datadoghq.com",
          "description": "Datadog regional intake hostname suffix. Materialized to 'datadoghq.com' by fillDefaults when omitted"
        },
        "apiKey": {
          "x-secret": true,
          "type": "string",
          "minLength": 1,
          "maxLength": 128,
          "description": "Customer's Datadog API key. Populating this forces the spec to be submitted as SealedSpecV9 (same rule as imageAuth)"
        }
      },
      "additionalProperties": false
    },
    "telemetryOtlpSubmission": {
      "type": "object",
      "required": [
        "provider",
        "component"
      ],
      "properties": {
        "provider": {
          "type": "string",
          "const": "otlp"
        },
        "component": {
          "type": "string",
          "pattern": "^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$",
          "maxLength": 63,
          "description": "Name of the component hosting the OTLP receiver — in this spec when app is absent (must match a declared component, validateSemantics), in the linked app when app is present (resolved by FluxOS at runtime)"
        },
        "app": {
          "type": "string",
          "pattern": "^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$",
          "maxLength": 63,
          "description": "Optional dependency app hosting the collector. Must appear in this spec's dependencies with a network: true edge (validateSemantics) - the collector is only reachable over the shared docker network. Absent = the collector is a component of this spec. Presence-optional: canonical does not materialize it"
        },
        "components": {
          "type": "array",
          "minItems": 1,
          "maxItems": 10,
          "uniqueItems": true,
          "items": {
            "type": "string",
            "pattern": "^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$",
            "maxLength": 63
          },
          "description": "Optional send set: which of this spec's components ship telemetry (each must match a declared component, validateSemantics). Absent = every component except a same-app collector (a collector ingesting its own log stream can feedback-amplify). An explicit list overrides that default and may include the collector. Presence-optional: canonical does not materialize it"
        },
        "port": {
          "type": "integer",
          "minimum": 1,
          "maximum": 65535,
          "default": 4318,
          "description": "In-container port of the agent's OTLP/HTTP receiver. Materialized to 4318 by fillDefaults when omitted"
        }
      },
      "additionalProperties": false
    },
    "geoEntry": {
      "type": "object",
      "required": [
        "continent"
      ],
      "properties": {
        "continent": {
          "type": "string",
          "enum": [
            "EU",
            "NA",
            "SA",
            "AS",
            "AF",
            "OC",
            "AN"
          ]
        },
        "country": {
          "type": "string",
          "pattern": "^[A-Z]{2}$"
        },
        "region": {
          "type": "string",
          "pattern": "^[A-Z]{2}-[A-Z0-9]{1,3}$",
          "minLength": 4,
          "maxLength": 6
        }
      },
      "additionalProperties": false,
      "dependentRequired": {
        "region": [
          "country"
        ],
        "country": [
          "continent"
        ]
      }
    },
    "component": {
      "type": "object",
      "required": [
        "name",
        "image",
        "cpu",
        "memory"
      ],
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 63,
          "pattern": "^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$",
          "description": "Must match the object key. Same rule as the app name: lowercase alphanumeric with internal hyphens, must start and end with alphanumeric"
        },
        "renamedFrom": {
          "type": ["string", "null"],
          "maxLength": 63,
          "pattern": "^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?|[a-zA-Z0-9]+)$",
          "default": null,
          "description": "In an update: the name this component had in the version it updates, a v9 name or a legacy one (letters and digits, capitals allowed). null = continues the component of the same name, or is new"
        },
        "description": {
          "type": ["string", "null"],
          "minLength": 1,
          "maxLength": 384,
          "default": null,
          "pattern": "^[^\\u0000-\\u0008\\u000b-\\u001f\\u007f-\\u009f]*$",
          "description": "Component description. null = no description. At most 384 characters, for marketplace templates whose component descriptions run past the app description's 256. Excludes NUL and the C0/C1 control characters other than tab and newline, as the app description does.",
        },
        "image": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200,
          "pattern": "^(?:(?:[a-z0-9-]+(?:\\.[a-z0-9-]+)+(?::[0-9]+)?|localhost(?::[0-9]+)?)/)?[a-z0-9]+(?:[._-][a-z0-9]+)*(?:/[a-z0-9]+(?:[._-][a-z0-9]+)*)*(?::[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127})?(?:@sha256:[a-f0-9]{64})?$",
          "description": "OCI image reference: [registry[:port]/]name[:tag][@sha256:digest]"
        },
        "imageAuth": {
          "x-secret": true,
          "type": ["string", "null"],
          "minLength": 1,
          "maxLength": 15000,
          "default": null,
          "description": "Encrypted registry credentials. Must be null on non-encrypted specs",
        },
        "cpu": {
          "type": "number",
          "minimum": 0.1,
          "maximum": 14,
          "description": "CPU cores, to at most three decimals (enforced class-side). Per-component max 14 (the per-app cap from NodeTierV9). Per-app sum cap also enforced class-side"
        },
        "memory": {
          "type": "integer",
          "minimum": 100,
          "maximum": 57000,
          "description": "Memory in whole MB. Per-component max 57000 (the per-app cap from NodeTierV9). Per-app sum cap also enforced class-side"
        },
        "swapGb": {
          "type": "integer",
          "minimum": 0,
          "maximum": 780,
          "default": 0,
          "description": "Swap allocation in GB. 0 = no swap"
        },
        "rootFsGb": {
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 780,
          "default": 5,
          "description": "Container root filesystem budget in GB (image layers + writable layer). Enforced at runtime as the XFS project-quota StorageOpt = rootFsGb - measuredImageSize"
        },
        "persistentStorage": {
          "$ref": "#/$defs/persistentStorage",
          "default": { "sizeGb": 0, "mounts": {}, "crossComponentMounts": {}, "sync": null }
        },
        "ports": {
          "type": "object",
          "additionalProperties": {
            "$ref": "#/$defs/portEntry"
          },
          "propertyNames": {
            "$ref": "#/$defs/portKeyName"
          },
          "maxProperties": 5,
          "default": {},
          "description": "Named port mappings. Empty = internal-only component"
        },
        "meshPorts": {
          "type": "object",
          "additionalProperties": {
            "$ref": "#/$defs/meshPortEntry"
          },
          "propertyNames": {
            "$ref": "#/$defs/meshPortKeyName"
          },
          "maxProperties": 5,
          "default": {},
          "description": "Mesh-advertised internal named ports — no hostPort, reachable only inside the app's overlay (the overlay firewall is port-any between members). Each key becomes the mesh DNS SRV service label: _<name>._<protocol>.<component>.<app>.mesh.flux resolves to one SRV record per member carrying this containerPort. Only valid when network.mesh is true. Empty = no mesh-advertised ports"
        },
        "loadBalancing": {
          "type": ["object", "null"],
          "minProperties": 1,
          "maxProperties": 5,
          "additionalProperties": {"$ref": "#/$defs/loadBalancingEntry"},
          "propertyNames": {"$ref": "#/$defs/portKeyName"},
          "default": null,
          "description": "Load balancer config per port name. Keys must match a key in ports. null = no LB",
        },
        "env": {
          "type": "object",
          "propertyNames": {
            "$ref": "#/$defs/envKeyName"
          },
          "additionalProperties": {
            "type": "string",
            "maxLength": 2000,
            "pattern": "^[^\\x00]*$"
          },
          "maxProperties": 100,
          "default": {},
          "description": "Environment variables as key-value pairs. Empty = no env vars. Total serialized size capped at 16 KB class-side"
        },
        "secretEnvironment": {
          "x-secret": true,
          "type": "object",
          "propertyNames": {
            "$ref": "#/$defs/envKeyName"
          },
          "additionalProperties": {
            "type": "string",
            "maxLength": 2000,
            "pattern": "^[^\\x00]*$"
          },
          "maxProperties": 100,
          "default": {},
          "description": "Secret environment variables (key-value). Non-empty forces the spec to be submitted encrypted (same rule as imageAuth/telemetry). Merged with env into the container; a key may not appear in both. Capped at 16 KB class-side"
        },
        "replicaOverrides": {
          "type": "object",
          "propertyNames": {
            "$ref": "#/$defs/replicaKeyName"
          },
          "additionalProperties": {
            "type": "object",
            "minProperties": 1,
            "properties": {
              "ports": {
                "type": "object",
                "minProperties": 1,
                "propertyNames": {
                  "$ref": "#/$defs/portKeyName"
                },
                "additionalProperties": {
                  "type": "object",
                  "required": [
                    "hostPort"
                  ],
                  "properties": {
                    "hostPort": { "$ref": "#/$defs/hostPort" }
                  },
                  "additionalProperties": false
                },
                "maxProperties": 5
              },
              "env": {
                "type": "object",
                "minProperties": 1,
                "propertyNames": {
                  "$ref": "#/$defs/envKeyName"
                },
                "additionalProperties": {
                  "type": "string",
                  "maxLength": 2000,
                  "pattern": "^[^\\x00]*$"
                },
                "maxProperties": 100
              }
            },
            "additionalProperties": false
          },
          "maxProperties": 100,
          "default": {},
          "description": "Per-replica sparse partial components, keyed by replica name (declared in the placement targeting maps), deep-merged over this component to produce the replica's effective component. The shape IS the v1 override allowlist: only ports.<name>.hostPort and env.<key> — anything else is rejected by additionalProperties (what is overridable is validation policy, not schema surgery). containerPort/protocol are app-internal and never overridable. {} = no overrides."
        },
        "cmd": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/argvToken"
          },
          "maxItems": 64,
          "default": [],
          "description": "Container command (CMD). Empty = use image default. Total serialized size capped at 4 KB class-side"
        },
        "entrypoint": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/argvToken"
          },
          "maxItems": 64,
          "default": [],
          "description": "Container entrypoint override. Empty = use image default. Total serialized size capped at 4 KB class-side"
        },
        "init": {
          "type": "boolean",
          "default": true,
          "description": "Inject tini as PID 1 for zombie reaping + signal forwarding"
        },
        "autoUpdate": {
          "type": "boolean",
          "default": true,
          "description": "Check for new image digests and auto-redeploy"
        },
        "restartPolicy": {
          "type": "string",
          "enum": [
            "always",
            "onFailure",
            "never"
          ],
          "default": "always",
          "description": "When FluxOS restarts a stopped container. always: restart whenever stopped. onFailure: restart only on non-zero exit — a clean exit means the component completed its work; a platform-initiated stop is not completion. never: only the initial start, no automatic restarts. Manual operator stops are always honored regardless of policy"
        },
        "shutdown": {
          "oneOf": [
            {
              "type": "null"
            },
            {
              "type": "object",
              "required": [
                "gracefulTimeout"
              ],
              "properties": {
                "gracefulTimeout": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 21600,
                  "description": "Seconds the container has to exit after receiving its stop signal before FluxOS sends SIGKILL. Range 1-21600 (6 hours). Docker honors the image's STOPSIGNAL (or SIGTERM fallback) — signal choice is NOT configurable in the spec; declare STOPSIGNAL in the Dockerfile if a non-default signal is needed. The app-wide sum of (drain + preStop + gracefulTimeout) across all components cannot exceed 21600s; see FluxAppSpecV9.validateSemantics()."
                }
              },
              "additionalProperties": false
            }
          ],
          "default": null,
          "description": "Shutdown configuration. null = Docker default 10s grace period. Populated = override the grace period for this component.",
        },
        "preStop": {
          "oneOf": [
            {
              "type": "null"
            },
            {
              "type": "object",
              "required": [
                "type",
                "cmd",
                "timeout"
              ],
              "properties": {
                "type": {
                  "type": "string",
                  "const": "exec",
                  "description": "Hook type. Currently only 'exec' (docker exec command) is supported. Reserved for future 'http' (HTTP GET to in-container endpoint)."
                },
                "cmd": {
                  "type": "array",
                  "items": {
                    "$ref": "#/$defs/argvToken"
                  },
                  "minItems": 1,
                  "maxItems": 64,
                  "description": "Command argv to run inside the container via docker exec, e.g. [\"/bin/sh\", \"-c\", \"flush-cache\"]. Runs after LB drain, before the stop signal. Total serialized size capped at 4 KB class-side"
                },
                "timeout": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 600,
                  "description": "Maximum seconds the hook is allowed to run before FluxOS SIGKILLs the exec process and proceeds. Separate from shutdown.gracefulTimeout — the preStop hook has its own budget."
                }
              },
              "additionalProperties": false
            }
          ],
          "default": null,
          "description": "Pre-stop hook run inside the container after load balancer drain completes and before the container receives its stop signal. Useful for app-level cleanup (cache flush, state checkpoint, peer handoff). null = no hook.",
        },
        "livenessProbe": {
          "oneOf": [
            {
              "type": "null"
            },
            {
              "type": "object",
              "required": [
                "cmd"
              ],
              "properties": {
                "cmd": {
                  "type": "array",
                  "items": {
                    "$ref": "#/$defs/argvToken"
                  },
                  "minItems": 1,
                  "maxItems": 10,
                  "description": "Liveness probe command. Total serialized size capped at 4 KB class-side"
                },
                "interval": {
                  "type": "integer",
                  "minimum": 5,
                  "maximum": 300,
                  "default": 30,
                  "description": "Seconds between checks"
                },
                "timeout": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 60,
                  "default": 5,
                  "description": "Seconds before check times out"
                },
                "retries": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 10,
                  "default": 3,
                  "description": "Consecutive failures before unhealthy"
                },
                "startPeriod": {
                  "type": "integer",
                  "minimum": 0,
                  "maximum": 300,
                  "default": 10,
                  "description": "Grace period before checks count"
                }
              },
              "additionalProperties": false
            }
          ],
          "default": null,
          "description": "Container liveness probe (Docker HEALTHCHECK). null = no probe",
        },
        "dependsOn": {
          "type": ["object", "null"],
          "minProperties": 1,
          "maxProperties": 10,
          "propertyNames": {"$ref": "#/$defs/componentKeyName"},
          "additionalProperties": {"type": "object", "required": ["condition"], "properties": {"condition": {"type": "string", "enum": ["started", "healthy", "completed"], "description": "When the dependency is ready: started = running; healthy = livenessProbe reports healthy; completed = exited cleanly (run-once init/migration, requires the target's restartPolicy to be never or onFailure)"}}, "additionalProperties": false},
          "default": null,
          "description": "Startup dependency ordering. Keys must reference other component names. null = no dependencies",
        }
      },
      "additionalProperties": false
    },
    "persistentStorage": {
      "type": "object",
      "required": [
        "sizeGb"
      ],
      "allOf": [
        {
          "if": { "required": ["sizeGb"], "properties": { "sizeGb": { "const": 0 } } },
          "then": {
            "properties": {
              "mounts": { "type": "object", "maxProperties": 0 },
              "crossComponentMounts": { "type": "object", "maxProperties": 0 },
              "sync": { "type": "null" }
            }
          }
        }
      ],
      "properties": {
        "sizeGb": {
          "type": "integer",
          "minimum": 0,
          "maximum": 780,
          "default": 0,
          "description": "Persistent volume size in GB. 0 means the component is stateless - no volume is created for it, so it can carry no mounts, no cross-component mounts and no replication"
        },
        "mounts": {
          "type": "object",
          "additionalProperties": {
            "$ref": "#/$defs/mount"
          },
          "propertyNames": {
            "$ref": "#/$defs/containerPath"
          },
          "maxProperties": 20,
          "default": {},
          "description": "Bind mounts keyed by container destination path"
        },
        "crossComponentMounts": {
          "type": "object",
          "additionalProperties": {
            "$ref": "#/$defs/crossComponentMount"
          },
          "propertyNames": {
            "$ref": "#/$defs/containerPath"
          },
          "maxProperties": 20,
          "default": {},
          "description": "Mounts from other components' persistent storage, keyed by container destination path"
        },
        "sync": {
          "oneOf": [
            { "type": "null" },
            {
              "type": "object",
              "required": [
                "mode"
              ],
              "properties": {
                "mode": {
                  "type": "string",
                  "description": "Syncthing replication mode",
                  "enum": [
                    "activeStandby",
                    "syncFirst",
                    "sync"
                  ]
                },
                "exclude": {
                  "type": "array",
                  "items": {
                    "$ref": "#/$defs/stignorePattern"
                  },
                  "maxItems": 50,
                  "default": [],
                  "description": ".stignore patterns passed verbatim to syncthing"
                }
              },
              "additionalProperties": false
            }
          ],
          "default": null,
          "description": "Replication config. null = storage with no replication"
        }
      },
      "additionalProperties": false
    },
    "mount": {
      "type": "object",
      "required": [
        "source",
        "destination"
      ],
      "allOf": [
        {
          "if": {
            "anyOf": [
              { "not": { "required": ["type"] } },
              { "properties": { "type": { "not": { "const": "file" } } } }
            ]
          },
          "then": {
            "properties": {
              "contentRef": { "type": "null" },
              "contentSlot": { "type": "null" }
            }
          }
        },
        {
          "not": {
            "allOf": [
              { "required": ["contentRef"], "properties": { "contentRef": { "not": { "type": "null" } } } },
              { "required": ["contentSlot"], "properties": { "contentSlot": { "not": { "type": "null" } } } }
            ]
          }
        },
        {
          "if": { "required": ["onUpdate"], "properties": { "onUpdate": { "not": { "type": "null" } } } },
          "then": { "required": ["contentSlot"], "properties": { "contentSlot": { "not": { "type": "null" } } } }
        },
        {
          "if": { "required": ["atomic"], "properties": { "atomic": { "const": true } } },
          "then": { "required": ["contentSlot"], "properties": { "contentSlot": { "not": { "type": "null" } } } }
        },
        {
          "if": {
            "allOf": [
              { "required": ["contentSlot"], "properties": { "contentSlot": { "not": { "type": "null" } } } },
              { "anyOf": [
                { "not": { "required": ["onUpdate"] } },
                { "properties": { "onUpdate": { "type": "null" } } }
              ] }
            ]
          },
          "then": { "required": ["atomic"], "properties": { "atomic": { "const": true } } }
        },
        {
          "if": { "required": ["atomic"], "properties": { "atomic": { "const": true } } },
          "then": { "properties": { "destination": { "type": "string", "pattern": "^/io\\.runonflux(?:/|$)" } } }
        },
        {
          "if": {
            "anyOf": [
              { "not": { "required": ["atomic"] } },
              { "properties": { "atomic": { "not": { "const": true } } } }
            ]
          },
          "then": { "properties": { "destination": { "not": { "type": "string", "pattern": "^/io\\.runonflux(?:/|$)" } } } }
        }
      ],
      "properties": {
        "source": { "$ref": "#/$defs/mountSource" },
        "destination": {
          "$ref": "#/$defs/containerPath",
          "not": { "type": "string", "pattern": "^/io\\.runonflux/tls(?:/|$)" },
          "description": "Absolute container mount path. /io.runonflux/tls/ is reserved for platform-managed backend-TLS certificates and is closed to owner mounts, atomic or not."
        },
        "type": {
          "type": "string",
          "enum": [
            "directory",
            "file"
          ],
          "default": "directory"
        },
        "contentRef": {
          "default": null,
          "oneOf": [
            { "type": "null" },
            {
              "type": "object",
              "required": ["hash"],
              "properties": {
                "hash": {
                  "type": "string",
                  "pattern": "^sha256:[a-f0-9]{64}$",
                  "description": "SHA-256 hash of the plaintext file content"
                }
              },
              "additionalProperties": false
            }
          ],
          "description": "Content reference for file injection via FluxDrive. Only valid on type:file mounts."
        },
        "contentSlot": {
          "default": null,
          "type": ["string", "null"],
          "minLength": 1,
          "maxLength": 64,
          "pattern": "^[a-z0-9][a-z0-9._-]*$",
          "description": "Named mutable content slot. Only valid on type:file mounts; mutually exclusive with contentRef."
        },
        "onUpdate": {
          "default": null,
          "oneOf": [
            { "type": "null" },
            {
              "type": "object",
              "required": ["action"],
              "allOf": [
                {
                  "if": { "required": ["action"], "properties": { "action": { "const": "signal" } } },
                  "then": { "required": ["action", "signal"] }
                },
                {
                  "if": { "required": ["action"], "properties": { "action": { "const": "restart" } } },
                  "then": { "not": { "required": ["signal"] } }
                }
              ],
              "properties": {
                "action": { "enum": ["restart", "signal"] },
                "signal": { "enum": ["SIGHUP", "SIGUSR1", "SIGUSR2"] }
              },
              "additionalProperties": false
            }
          ],
          "description": "Reaction when a content slot updates (restart, or signal the container). Requires contentSlot."
        },
        "atomic": {
          "type": "boolean",
          "default": false,
          "description": "Atomic (managed parent-dir) delivery for a content slot. Requires contentSlot and a destination under /io.runonflux/."
        },
        "readOnly": {
          "type": "boolean",
          "default": false,
          "description": "Bind the mount read-only in the container (MS_RDONLY) - real enforcement even against a root process. Flux still delivers and updates content host-side. Mode bits are ownership hygiene only; this is the read-only guarantee."
        },
        "uid": {
          "default": null,
          "type": ["integer", "null"],
          "minimum": 0,
          "maximum": 65535,
          "description": "Owner uid for the mount source (host-side chown). null = role default."
        },
        "gid": {
          "default": null,
          "type": ["integer", "null"],
          "minimum": 0,
          "maximum": 65535,
          "description": "Owner gid for the mount source (host-side chown). null = role default."
        },
        "mode": {
          "default": null,
          "type": ["string", "null"],
          "pattern": "^[0-7]{3,4}$",
          "description": "Octal permission bits for the mount source (host-side chmod). null = role default."
        }
      },
      "additionalProperties": false
    },
    "crossComponentMount": {
      "type": "object",
      "required": [
        "sourceComponent",
        "source",
        "destination"
      ],
      "properties": {
        "sourceComponent": {
          "type": "string",
          "minLength": 1,
          "description": "Name of source component (must exist)"
        },
        "source": {
          "type": "string",
          "minLength": 1,
          "maxLength": 255,
          "description": "Mount source name in the source component"
        },
        "destination": {
          "$ref": "#/$defs/containerPath",
          "not": { "type": "string", "pattern": "^/io\\.runonflux(?:/|$)" },
          "description": "Absolute container mount path. /io.runonflux/ holds atomic content slots, and a cross-mount can never be one."
        }
      },
      "additionalProperties": false
    },
    "portEntry": {
      "type": "object",
      "required": [
        "containerPort",
        "hostPort"
      ],
      "properties": {
        "containerPort": {
          "type": "integer",
          "minimum": 1,
          "maximum": 65535
        },
        "hostPort": { "$ref": "#/$defs/hostPort" },
        "protocol": {
          "type": "string",
          "enum": [
            "tcp",
            "udp"
          ],
          "default": "tcp"
        }
      },
      "additionalProperties": false
    },
    "meshPortEntry": {
      "type": "object",
      "required": [
        "containerPort"
      ],
      "properties": {
        "containerPort": {
          "type": "integer",
          "minimum": 1,
          "maximum": 65535
        },
        "protocol": {
          "type": "string",
          "enum": [
            "tcp",
            "udp"
          ],
          "default": "tcp"
        }
      },
      "additionalProperties": false
    },
    "loadBalancingEntry": {
      "type": "object",
      "required": [
        "provider"
      ],
      "properties": {
        "provider": {
          "enum": [
            "haproxy",
            "powerdns"
          ],
        }
      },
      "allOf": [
        {
          "if": {
            "required": ["provider"],
            "properties": { "provider": { "const": "haproxy" } }
          },
          "then": {
            "required": ["mode"],
            "properties": {
              "mode": {
                "enum": ["http", "tcp"],
              }
            }
          }
        },
        {
          "if": {
            "required": ["provider"],
            "properties": { "provider": { "const": "powerdns" } }
          },
          "then": { "$ref": "#/$defs/powerdnsDns" }
        },
        {
          "if": {
            "required": ["provider", "mode"],
            "properties": { "provider": { "const": "haproxy" }, "mode": { "const": "http" } }
          },
          "then": { "$ref": "#/$defs/haproxyHttp" }
        },
        {
          "if": {
            "required": ["provider", "mode"],
            "properties": { "provider": { "const": "haproxy" }, "mode": { "const": "tcp" } }
          },
          "then": { "$ref": "#/$defs/haproxyTcp" }
        }
      ]
    },
    "haproxyHttp": {
      "type": "object",
      "required": [
        "provider",
        "mode"
      ],
      "properties": {
        "provider": {
          "const": "haproxy"
        },
        "mode": {
          "const": "http"
        },
        "customDomains": {
          "type": ["array", "null"],
          "items": {"$ref": "#/$defs/customDomain"},
          "minItems": 1,
          "maxItems": 5,
          "default": null,
          "description": "Explicit DNS hostnames that route to this port. No wildcards. null = no custom domains",
        },
        "managedCertificates": {
          "type": "boolean",
          "default": false,
          "description": "Platform provisions and manages TLS certificates for customDomains"
        },
        "scheme": {
          "type": "string",
          "enum": [
            "httpsRedirect",
            "httpPassthrough",
            "httpsOnly",
            "httpOnly"
          ],
          "default": "httpsRedirect",
          "description": "How HAProxy handles HTTP vs HTTPS for this backend"
        },
        "balancing": {
          "type": "string",
          "enum": [
            "roundrobin",
            "leastconn",
            "source",
            "uri",
            "random"
          ],
          "default": "roundrobin"
        },
        "stickySessions": {
          "oneOf": [
            {
              "type": "null"
            },
            {
              "type": "object",
              "properties": {
                "cookieName": {
                  "type": "string",
                  "pattern": "^[a-zA-Z0-9_]+$",
                  "maxLength": 32,
                  "default": "SRVID"
                },
                "maxIdle": {
                  "type": "string",
                  "pattern": "^\\d{1,6}[smh]$",
                  "default": "30m"
                },
                "maxLife": {
                  "type": "string",
                  "pattern": "^\\d{1,6}[smh]$",
                  "default": "8h"
                }
              },
              "additionalProperties": false
            }
          ],
          "default": null,
          "description": "Cookie-based session affinity. null = no sticky sessions",
        },
        "healthCheck": {
          "oneOf": [
            {
              "type": "null"
            },
            {
              "type": "object",
              "properties": {
                "path": {
                  "type": "string",
                  "pattern": "^/[A-Za-z0-9._~%/?=&:@+,-]*$",
                  "maxLength": 256
                },
                "method": {
                  "type": "string",
                  "enum": [
                    "GET",
                    "HEAD",
                    "OPTIONS"
                  ],
                  "default": "GET"
                },
                "expectedStatus": {
                  "type": "string",
                  "pattern": "^[1-5][0-9]{2}(-[1-5][0-9]{2})?$",
                  "default": "200-399"
                },
                "expectString": {
                  "type": ["string", "null"],
                  "pattern": "^[!%&()*+,\\-./0-9:;<=>?@A-Z\\[\\]^_a-z{|}~]+$",
                  "maxLength": 128
                },
                "interval": {
                  "type": "string",
                  "pattern": "^\\d{1,6}[smh]$",
                  "default": "5s"
                },
                "timeout": {
                  "type": "string",
                  "pattern": "^\\d{1,6}[smh]$",
                  "default": "3s"
                },
                "rise": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 10,
                  "default": 2
                },
                "fall": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 10,
                  "default": 3
                }
              },
              "additionalProperties": false
            }
          ],
          "default": null,
        },
        "timeouts": {
          "oneOf": [
            {
              "type": "null"
            },
            {
              "type": "object",
              "properties": {
                "connect": {
                  "type": "string",
                  "pattern": "^\\d{1,6}[smh]$",
                  "default": "5s"
                },
                "server": {
                  "type": "string",
                  "pattern": "^\\d{1,6}[smh]$",
                  "default": "60s"
                },
                "httpRequest": {
                  "type": "string",
                  "pattern": "^\\d{1,6}[smh]$",
                  "default": "10s"
                },
                "tunnel": {
                  "type": "string",
                  "pattern": "^\\d{1,6}[smh]$",
                  "default": "3600s"
                }
              },
              "additionalProperties": false
            }
          ],
          "default": null,
        },
        "retries": {
          "oneOf": [
            {
              "type": "null"
            },
            {
              "type": "object",
              "properties": {
                "count": {
                  "type": "integer",
                  "minimum": 0,
                  "maximum": 10
                },
                "retryOn": {
                  "type": "array",
                  "uniqueItems": true,
                  "items": {
                    "type": "string",
                    "enum": [
                      "conn-failure",
                      "empty-response",
                      "junk-response",
                      "response-timeout",
                      "0rtt-rejected",
                      "500",
                      "502",
                      "503",
                      "504"
                    ]
                  },
                  "default": [
                    "conn-failure"
                  ]
                },
                "redispatch": {
                  "type": "boolean",
                  "default": true
                }
              },
              "additionalProperties": false
            }
          ],
          "default": null,
        },
        "backendTls": {
          "oneOf": [
            {
              "type": "null"
            },
            {
              "type": "object",
              "allOf": [
                {
                  "if": { "required": ["verify"], "properties": { "verify": { "const": "none" } } },
                  "then": { "properties": { "reload": { "type": "null" } } }
                }
              ],
              "properties": {
                "verify": {
                  "type": "string",
                  "enum": [
                    "none",
                    "required"
                  ],
                  "default": "required"
                },
                "reload": {
                  "oneOf": [
                    { "type": "null" },
                    {
                      "type": "object",
                      "required": ["action"],
                      "allOf": [
                        {
                          "if": { "required": ["action"], "properties": { "action": { "const": "signal" } } },
                          "then": { "required": ["action", "signal"] }
                        },
                        {
                          "if": { "required": ["action"], "properties": { "action": { "const": "restart" } } },
                          "then": { "not": { "required": ["signal"] } }
                        }
                      ],
                      "properties": {
                        "action": { "enum": ["restart", "signal"] },
                        "signal": { "enum": ["SIGHUP", "SIGUSR1", "SIGUSR2"] }
                      },
                      "additionalProperties": false
                    }
                  ],
                  "description": "How the app is told a rotated managed cert is in place (verify:required only). Omitted → signal SIGHUP. null → self-watch (app watches the cert file itself)."
                }
              },
              "additionalProperties": false
            }
          ],
          "default": null,
          "description": "Backend TLS. null = plain HTTP to backend. Populated = haproxy speaks TLS to backend; verify=required (Arcane) makes the platform deliver a managed cert as files under /io.runonflux/tls/",
        },
        "maxConnectionsPerServer": {
          "type": "integer",
          "minimum": 1,
          "maximum": 10000,
          "default": 2000
        },
        "drain": {
          "oneOf": [
            {
              "type": "null"
            },
            {
              "type": "object",
              "required": [],
              "properties": {
                "timeout": {
                  "type": "integer",
                  "minimum": 120,
                  "maximum": 1800,
                  "default": 120,
                  "description": "Seconds FluxOS waits after broadcasting the draining state to the location DB, before running the preStop hook and sending the container its stop signal. Range 120-1800 (2 minutes to 30 minutes). 120s minimum reflects the FDM polling cadence and peer-gossip propagation floor; under that, FDM will still be routing new connections when the container is signaled."
                },
                "waitForConnections": {
                  "type": "boolean",
                  "default": true,
                  "description": "If true, FluxOS polls /proc/net/tcp for the host port and exits drain early when the established-connection count reaches zero. Strictly bounded by timeout — early exit is an optimization, never a replacement for the timer."
                }
              },
              "additionalProperties": false
            }
          ],
          "default": null,
          "description": "Load balancer drain configuration. null = no drain phase (container stops immediately with no advance notice to FDM). Populated = FluxOS broadcasts state=draining to the location DB, waits for the configured window, then proceeds to stop. The window must be long enough for FDM to propagate the drain state to its haproxy config.",
        }
      },
      "additionalProperties": false
    },
    "haproxyTcp": {
      "type": "object",
      "required": [
        "provider",
        "mode"
      ],
      "properties": {
        "provider": {
          "const": "haproxy"
        },
        "mode": {
          "const": "tcp"
        },
        "customDomains": {
          "type": ["array", "null"],
          "items": {"$ref": "#/$defs/customDomain"},
          "minItems": 1,
          "maxItems": 5,
          "default": null,
          "description": "DNS names pointing at the LB IP for this port. Pure passthrough — no TLS handling at HAProxy",
        },
        "balancing": {
          "type": "string",
          "enum": [
            "roundrobin",
            "leastconn",
            "source",
            "random"
          ],
          "default": "roundrobin"
        },
        "stickySessions": {
          "oneOf": [
            {
              "type": "null"
            },
            {
              "type": "object",
              "properties": {
                "expire": {
                  "type": "string",
                  "pattern": "^\\d{1,6}[smh]$",
                  "default": "30m"
                },
                "tableSize": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 1000000,
                  "default": 100000
                }
              },
              "additionalProperties": false
            }
          ],
          "default": null,
          "description": "Source-IP affinity via HAProxy stick-table. null = no sticky sessions",
        },
        "healthCheck": {
          "oneOf": [
            {
              "type": "null"
            },
            {
              "type": "object",
              "properties": {
                "interval": {
                  "type": "string",
                  "pattern": "^\\d{1,6}[smh]$",
                  "default": "5s"
                },
                "timeout": {
                  "type": "string",
                  "pattern": "^\\d{1,6}[smh]$",
                  "default": "3s"
                },
                "rise": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 10,
                  "default": 2
                },
                "fall": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 10,
                  "default": 3
                },
                "probe": {
                  "oneOf": [
                    {
                      "type": "null"
                    },
                    {
                      "type": "object",
                      "required": [
                        "send",
                        "expect"
                      ],
                      "properties": {
                        "send": {
                          "type": "string",
                          "minLength": 1,
                          "maxLength": 256
                        },
                        "expect": {
                          "type": "string",
                          "minLength": 1,
                          "maxLength": 256
                        }
                      },
                      "additionalProperties": false
                    }
                  ],
                  "default": null,
                  "description": "Optional application-level probe. null = TCP connect-only check",
                }
              },
              "additionalProperties": false
            }
          ],
          "default": null,
        },
        "timeouts": {
          "oneOf": [
            {
              "type": "null"
            },
            {
              "type": "object",
              "properties": {
                "connect": {
                  "type": "string",
                  "pattern": "^\\d{1,6}[smh]$",
                  "default": "5s"
                },
                "server": {
                  "type": "string",
                  "pattern": "^\\d{1,6}[smh]$",
                  "default": "60s"
                },
                "tunnel": {
                  "type": "string",
                  "pattern": "^\\d{1,6}[smh]$",
                  "default": "3600s"
                }
              },
              "additionalProperties": false
            }
          ],
          "default": null,
        },
        "retries": {
          "oneOf": [
            {
              "type": "null"
            },
            {
              "type": "object",
              "properties": {
                "count": {
                  "type": "integer",
                  "minimum": 0,
                  "maximum": 10
                },
                "redispatch": {
                  "type": "boolean",
                  "default": true
                }
              },
              "additionalProperties": false
            }
          ],
          "default": null,
        },
        "maxConnectionsPerServer": {
          "type": "integer",
          "minimum": 1,
          "maximum": 10000,
          "default": 2000
        },
        "drain": {
          "oneOf": [
            {
              "type": "null"
            },
            {
              "type": "object",
              "required": [],
              "properties": {
                "timeout": {
                  "type": "integer",
                  "minimum": 120,
                  "maximum": 1800,
                  "default": 120
                },
                "waitForConnections": {
                  "type": "boolean",
                  "default": true
                }
              },
              "additionalProperties": false
            }
          ],
          "default": null,
        }
      },
      "additionalProperties": false
    },
    "powerdnsDns": {
      "type": "object",
      "required": [
        "provider"
      ],
      "properties": {
        "provider": {
          "const": "powerdns"
        },
        "mode": {
          "const": "dns"
        },
        "strategy": {
          "type": "string",
          "enum": [
            "failover",
            "roundRobin"
          ],
          "default": "failover",
        },
        "ttl": {
          "type": "integer",
          "minimum": 60,
          "maximum": 300,
          "default": 60,
        }
      },
      "additionalProperties": false
    }
  }
});
