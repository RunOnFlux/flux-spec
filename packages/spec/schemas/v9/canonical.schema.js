export default /** @type {const} */ ({
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://runonflux.io/schemas/app-spec/v9/canonical.schema.json",
  "title": "Flux App Spec v9 — Canonical",
  "description": "Strict schema for the canonical v9 form. Every field always present. null = not set. This is the shape that gets signed and hashed. Used as an invariant check inside fromSubmission() after fillDefaults().",
  "type": "object",
  "required": [
    "version",
    "name",
    "description",
    "owner",
    "instances",
    "ttl",
    "components",
    "network",
    "placement",
    "assignment",
    "contacts",
    "marketplace",
    "telemetry",
    "content",
    "grants",
    "referral",
    "activation",
    "dependencies"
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
      "const": 9
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 63,
      "pattern": "^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$"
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
    },
    "instances": {
      "type": "integer",
      "minimum": 1,
      "maximum": 100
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
    },
    "network": {
      "type": "object",
      "required": [
        "mode",
        "mesh"
      ],
      "properties": {
        "mode": {
          "type": "string",
          "const": "isolated"
        },
        "mesh": {
          "type": "boolean"
        }
      },
      "additionalProperties": false
    },
    "placement": {
      "type": "object",
      "required": [
        "staticIp",
        "dataCenter",
        "geoAllow",
        "geoDeny",
        "targetIps",
        "targetOutpoints",
        "targetOperators",
        "mode"
      ],
      "properties": {
        "staticIp": {
          "type": "boolean"
        },
        "dataCenter": {
          "type": "boolean"
        },
        "geoAllow": {
          "type": ["array", "null"],
          "items": {"$ref": "#/$defs/geoEntry"},
          "minItems": 1,
          "maxItems": 100,
        },
        "geoDeny": {
          "type": ["array", "null"],
          "items": {"$ref": "#/$defs/geoEntry"},
          "minItems": 1,
          "maxItems": 100,
        },
        "targetIps": {
          "type": "array",
          "items": {
            "type": "string",
            "pattern": "^(?:\\d{1,3}\\.){3}\\d{1,3}(?::\\d{1,5})?$",
            "maxLength": 21
          },
          "maxItems": 100,
          "uniqueItems": true
        },
        "targetOutpoints": {
          "type": "array",
          "items": {
            "type": "string",
            "pattern": "^[0-9a-f]{64}:\\d{1,5}$",
            "maxLength": 70
          },
          "maxItems": 100,
          "uniqueItems": true
        },
        "targetOperators": {
          "type": "array",
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 130
          },
          "maxItems": 100,
          "uniqueItems": true
        },
        "mode": {
          "enum": ["none", "candidate", "pinned"]
        }
      },
      "additionalProperties": false
    },
    "assignment": {
      "oneOf": [
        {
          "type": "null"
        },
        {
          "type": "object",
          "required": [
            "targetIps",
            "targetOutpoints"
          ],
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
              "maxProperties": 100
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
              "maxProperties": 100
            }
          },
          "additionalProperties": false
        }
      ],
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
      "required": [
        "email",
        "storageRef"
      ],
      "properties": {
        "email": {
          "type": ["array", "null"],
          "items": {"type": "string", "format": "email", "maxLength": 75},
          "minItems": 1,
          "maxItems": 5,
        },
        "storageRef": {
          "type": ["string", "null"],
          "pattern": "^https://storage\\.runonflux\\.io/v1/contacts/[A-Za-z0-9._~-]{1,64}$",
          "maxLength": 128,
        }
      },
      "additionalProperties": false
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
            "templateVersion",
            "configId"
          ],
          "properties": {
            "templateId": {
              "type": "string",
              "pattern": "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"
            },
            "templateVersion": {
              "type": "integer",
              "minimum": 1,
              "maximum": 1000000
            },
            "configId": {
              "type": ["string", "null"],
              "pattern": "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"
            }
          },
          "additionalProperties": false
        }
      ],
    },
    "telemetry": {
      "x-secret": true,
      "oneOf": [
        { "type": "null" },
        { "$ref": "#/$defs/telemetryDatadog" },
        { "$ref": "#/$defs/telemetryOtlp" }
      ],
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
      "description": "The owner generation records this spec stands on, by role. null = the owner the spec names signed the standing records. Set only by a transfer. Cleartext: every node reads it"
    },
    "referral": {
      "type": ["string", "null"],
      "pattern": "^[a-z0-9]{4,20}$",
    },
    "activation": {
      "type": "object",
      "required": [
        "standalone",
        "stopWhenUnneeded"
      ],
      "properties": {
        "standalone": {
          "type": "boolean"
        },
        "stopWhenUnneeded": {
          "type": "boolean"
        }
      },
      "additionalProperties": false
    },
    "dependencies": {
      "type": ["object", "null"],
      "minProperties": 1,
      "maxProperties": 5,
      "propertyNames": {"$ref": "#/$defs/appKeyName"},
      "additionalProperties": {"$ref": "#/$defs/dependencyEdge"}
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
      }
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
      "required": [
        "strength",
        "after",
        "condition",
        "network",
        "onRemove"
      ],
      "properties": {
        "strength": {
          "type": "string",
          "enum": ["wants", "requires", "boundTo"]
        },
        "after": {
          "type": "boolean"
        },
        "condition": {
          "type": "string",
          "enum": ["started", "healthy"]
        },
        "network": {
          "type": "boolean"
        },
        "onRemove": {
          "type": "string",
          "enum": ["cascade", "detach"]
        }
      },
      "additionalProperties": false,
      "allOf": [
        {
          "if": {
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
            "properties": {
              "after": { "const": false }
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
    "telemetryDatadog": {
      "type": "object",
      "required": [
        "provider",
        "site",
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
          ]
        },
        "apiKey": {
          "x-secret": true,
          "type": "string",
          "minLength": 1,
          "maxLength": 128
        }
      },
      "additionalProperties": false
    },
    "telemetryOtlp": {
      "type": "object",
      "required": [
        "provider",
        "component",
        "port"
      ],
      "properties": {
        "provider": {
          "type": "string",
          "const": "otlp"
        },
        "component": {
          "type": "string",
          "pattern": "^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$",
          "maxLength": 63
        },
        "app": {
          "type": "string",
          "pattern": "^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$",
          "maxLength": 63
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
          }
        },
        "port": {
          "type": "integer",
          "minimum": 1,
          "maximum": 65535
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
        "renamedFrom",
        "description",
        "image",
        "imageAuth",
        "cpu",
        "memory",
        "swapGb",
        "rootFsGb",
        "persistentStorage",
        "ports",
        "meshPorts",
        "loadBalancing",
        "env",
        "secretEnvironment",
        "replicaOverrides",
        "cmd",
        "entrypoint",
        "init",
        "autoUpdate",
        "restartPolicy",
        "shutdown",
        "preStop",
        "livenessProbe",
        "dependsOn"
      ],
      "properties": {
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 63,
          "pattern": "^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$"
        },
        "renamedFrom": {
          "type": ["string", "null"],
          "maxLength": 63,
          "pattern": "^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?|[a-zA-Z0-9]+)$"
        },
        "description": {
          "type": ["string", "null"],
          "minLength": 1,
          "maxLength": 384,
          "pattern": "^[^\\u0000-\\u0008\\u000b-\\u001f\\u007f-\\u009f]*$",
        },
        "image": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200,
          "pattern": "^(?:(?:[a-z0-9-]+(?:\\.[a-z0-9-]+)+(?::[0-9]+)?|localhost(?::[0-9]+)?)/)?[a-z0-9]+(?:[._-][a-z0-9]+)*(?:/[a-z0-9]+(?:[._-][a-z0-9]+)*)*(?::[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127})?(?:@sha256:[a-f0-9]{64})?$"
        },
        "imageAuth": {
          "x-secret": true,
          "type": ["string", "null"],
          "minLength": 1,
          "maxLength": 15000,
        },
        "cpu": {
          "type": "number",
          "minimum": 0.1,
          "maximum": 14
        },
        "memory": {
          "type": "integer",
          "minimum": 100,
          "maximum": 57000
        },
        "swapGb": {
          "type": "integer",
          "minimum": 0,
          "maximum": 780
        },
        "rootFsGb": {
          "type": "integer",
          "exclusiveMinimum": 0,
          "maximum": 780
        },
        "persistentStorage": {
          "$ref": "#/$defs/persistentStorage"
        },
        "ports": {
          "type": "object",
          "additionalProperties": {
            "$ref": "#/$defs/portEntry"
          },
          "propertyNames": {
            "$ref": "#/$defs/portKeyName"
          },
          "maxProperties": 5
        },
        "meshPorts": {
          "type": "object",
          "additionalProperties": {
            "$ref": "#/$defs/meshPortEntry"
          },
          "propertyNames": {
            "$ref": "#/$defs/meshPortKeyName"
          },
          "maxProperties": 5
        },
        "loadBalancing": {
          "type": ["object", "null"],
          "minProperties": 1,
          "maxProperties": 5,
          "additionalProperties": {"$ref": "#/$defs/loadBalancingEntry"},
          "propertyNames": {"$ref": "#/$defs/portKeyName"},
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
          "maxProperties": 100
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
          "maxProperties": 100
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
          "maxProperties": 100
        },
        "cmd": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/argvToken"
          },
          "maxItems": 64
        },
        "entrypoint": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/argvToken"
          },
          "maxItems": 64
        },
        "init": {
          "type": "boolean"
        },
        "autoUpdate": {
          "type": "boolean"
        },
        "restartPolicy": {
          "type": "string",
          "description": "When FluxOS restarts a stopped container. onFailure restarts only on non-zero exit; a platform-initiated stop is not completion.",
          "enum": [
            "always",
            "onFailure",
            "never"
          ]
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
                  "maximum": 21600
                }
              },
              "additionalProperties": false
            }
          ],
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
                  "const": "exec"
                },
                "cmd": {
                  "type": "array",
                  "items": {
                    "$ref": "#/$defs/argvToken"
                  },
                  "minItems": 1,
                  "maxItems": 64
                },
                "timeout": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 600
                }
              },
              "additionalProperties": false
            }
          ],
        },
        "livenessProbe": {
          "oneOf": [
            {
              "type": "null"
            },
            {
              "type": "object",
              "required": [
                "cmd",
                "interval",
                "timeout",
                "retries",
                "startPeriod"
              ],
              "properties": {
                "cmd": {
                  "type": "array",
                  "items": {
                    "$ref": "#/$defs/argvToken"
                  },
                  "minItems": 1,
                  "maxItems": 10
                },
                "interval": {
                  "type": "integer",
                  "minimum": 5,
                  "maximum": 300
                },
                "timeout": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 60
                },
                "retries": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 10
                },
                "startPeriod": {
                  "type": "integer",
                  "minimum": 0,
                  "maximum": 300
                }
              },
              "additionalProperties": false
            }
          ],
        },
        "dependsOn": {
          "type": ["object", "null"],
          "minProperties": 1,
          "maxProperties": 10,
          "propertyNames": {"$ref": "#/$defs/componentKeyName"},
          "additionalProperties": {"type": "object", "required": ["condition"], "properties": {"condition": {"type": "string", "enum": ["started", "healthy", "completed"]}}, "additionalProperties": false},
        }
      },
      "additionalProperties": false
    },
    "persistentStorage": {
      "type": "object",
      "required": [
        "sizeGb",
        "mounts",
        "crossComponentMounts",
        "sync"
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
          "maximum": 780
        },
        "mounts": {
          "type": "object",
          "additionalProperties": {
            "$ref": "#/$defs/mount"
          },
          "propertyNames": {
            "$ref": "#/$defs/containerPath"
          },
          "maxProperties": 20
        },
        "crossComponentMounts": {
          "type": "object",
          "additionalProperties": {
            "$ref": "#/$defs/crossComponentMount"
          },
          "propertyNames": {
            "$ref": "#/$defs/containerPath"
          },
          "maxProperties": 20
        },
        "sync": {
          "oneOf": [
            { "type": "null" },
            {
              "type": "object",
              "required": [
                "mode",
                "exclude"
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
                  "maxItems": 50
                }
              },
              "additionalProperties": false
            }
          ],
        }
      },
      "additionalProperties": false
    },
    "mount": {
      "type": "object",
      "required": [
        "source",
        "destination",
        "type",
        "contentRef",
        "contentSlot",
        "onUpdate",
        "atomic",
        "readOnly",
        "uid",
        "gid",
        "mode"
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
          ]
        },
        "contentRef": {
          "oneOf": [
            { "type": "null" },
            {
              "type": "object",
              "required": ["hash"],
              "properties": {
                "hash": {
                  "type": "string",
                  "pattern": "^sha256:[a-f0-9]{64}$"
                }
              },
              "additionalProperties": false
            }
          ]
        },
        "contentSlot": {
          "type": ["string", "null"],
          "minLength": 1,
          "maxLength": 64,
          "pattern": "^[a-z0-9][a-z0-9._-]*$"
        },
        "onUpdate": {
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
          ]
        },
        "atomic": { "type": "boolean" },
        "readOnly": { "type": "boolean" },
        "uid": {
          "type": ["integer", "null"],
          "minimum": 0,
          "maximum": 65535
        },
        "gid": {
          "type": ["integer", "null"],
          "minimum": 0,
          "maximum": 65535
        },
        "mode": {
          "type": ["string", "null"],
          "pattern": "^[0-7]{3,4}$"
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
          "minLength": 1
        },
        "source": {
          "type": "string",
          "minLength": 1,
          "maxLength": 255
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
        "hostPort",
        "protocol"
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
          ]
        }
      },
      "additionalProperties": false
    },
    "meshPortEntry": {
      "type": "object",
      "required": [
        "containerPort",
        "protocol"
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
          ]
        }
      },
      "additionalProperties": false
    },
    "loadBalancingEntry": {
      "type": "object",
      "required": [
        "provider",
        "mode"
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
        "mode",
        "customDomains",
        "managedCertificates",
        "scheme",
        "balancing",
        "stickySessions",
        "healthCheck",
        "timeouts",
        "retries",
        "backendTls",
        "maxConnectionsPerServer",
        "drain"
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
        },
        "managedCertificates": {
          "type": "boolean"
        },
        "scheme": {
          "type": "string",
          "enum": [
            "httpsRedirect",
            "httpPassthrough",
            "httpsOnly",
            "httpOnly"
          ]
        },
        "balancing": {
          "type": "string",
          "enum": [
            "roundrobin",
            "leastconn",
            "source",
            "uri",
            "random"
          ]
        },
        "stickySessions": {
          "oneOf": [
            {
              "type": "null"
            },
            {
              "type": "object",
              "required": [
                "cookieName",
                "maxIdle",
                "maxLife"
              ],
              "properties": {
                "cookieName": {
                  "type": "string",
                  "pattern": "^[a-zA-Z0-9_]+$",
                  "maxLength": 32
                },
                "maxIdle": {
                  "type": "string",
                  "pattern": "^\\d{1,6}[smh]$"
                },
                "maxLife": {
                  "type": "string",
                  "pattern": "^\\d{1,6}[smh]$"
                }
              },
              "additionalProperties": false
            }
          ],
        },
        "healthCheck": {
          "oneOf": [
            {
              "type": "null"
            },
            {
              "type": "object",
              "required": [
                "path",
                "method",
                "expectedStatus",
                "expectString",
                "interval",
                "timeout",
                "rise",
                "fall"
              ],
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
                  ]
                },
                "expectedStatus": {
                  "type": "string",
                  "pattern": "^[1-5][0-9]{2}(-[1-5][0-9]{2})?$"
                },
                "expectString": {
                  "type": ["string", "null"],
                  "pattern": "^[!%&()*+,\\-./0-9:;<=>?@A-Z\\[\\]^_a-z{|}~]+$",
                  "maxLength": 128
                },
                "interval": {
                  "type": "string",
                  "pattern": "^\\d{1,6}[smh]$"
                },
                "timeout": {
                  "type": "string",
                  "pattern": "^\\d{1,6}[smh]$"
                },
                "rise": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 10
                },
                "fall": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 10
                }
              },
              "additionalProperties": false
            }
          ],
        },
        "timeouts": {
          "type": "object",
          "required": [
            "connect",
            "server",
            "httpRequest",
            "tunnel"
          ],
          "properties": {
            "connect": {
              "type": "string",
              "pattern": "^\\d{1,6}[smh]$"
            },
            "server": {
              "type": "string",
              "pattern": "^\\d{1,6}[smh]$"
            },
            "httpRequest": {
              "type": "string",
              "pattern": "^\\d{1,6}[smh]$"
            },
            "tunnel": {
              "type": "string",
              "pattern": "^\\d{1,6}[smh]$"
            }
          },
          "additionalProperties": false
        },
        "retries": {
          "type": "object",
          "required": [
            "count",
            "retryOn",
            "redispatch"
          ],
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
              }
            },
            "redispatch": {
              "type": "boolean"
            }
          },
          "additionalProperties": false
        },
        "backendTls": {
          "description": "TLS from the load balancer to the app's own port. null means the hop is plaintext. An object means the hop is TLS, and `verify` says whether the backend's certificate is authenticated.",
          "oneOf": [
            {
              "type": "null"
            },
            {
              "type": "object",
              "required": [
                "verify",
                "reload"
              ],
              "allOf": [
                {
                  "if": { "required": ["verify"], "properties": { "verify": { "const": "none" } } },
                  "then": { "properties": { "reload": { "type": "null" } } }
                }
              ],
              "properties": {
                "verify": {
                  "description": "Whether the backend's certificate is authenticated. \"required\" means the platform manages and rotates a certificate for the backend and the load balancer verifies it. \"none\" means the hop is encrypted but the certificate is not checked — the ordinary case for a self-signed backend. Not null: declining to verify is a decision, and the absence of any backend TLS is expressed by backendTls itself being null.",
                  "type": "string",
                  "enum": [
                    "none",
                    "required"
                  ]
                },
                "reload": {
                  "description": "How the app is told that a rotated platform-managed certificate is in place. An object names the mechanism. null means nothing signals the app: under verify \"required\" that is self-watch, where the app watches the certificate file itself; under verify \"none\" it is the only legal value, since no managed certificate exists to be rotated.",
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
                  ]
                }
              },
              "additionalProperties": false
            }
          ],
        },
        "maxConnectionsPerServer": {
          "type": "integer",
          "minimum": 1,
          "maximum": 10000
        },
        "drain": {
          "oneOf": [
            {
              "type": "null"
            },
            {
              "type": "object",
              "required": [
                "timeout",
                "waitForConnections"
              ],
              "properties": {
                "timeout": {
                  "type": "integer",
                  "minimum": 120,
                  "maximum": 1800
                },
                "waitForConnections": {
                  "type": "boolean"
                }
              },
              "additionalProperties": false
            }
          ],
        }
      },
      "additionalProperties": false
    },
    "haproxyTcp": {
      "type": "object",
      "required": [
        "provider",
        "mode",
        "customDomains",
        "balancing",
        "stickySessions",
        "healthCheck",
        "timeouts",
        "retries",
        "maxConnectionsPerServer",
        "drain"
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
        },
        "balancing": {
          "type": "string",
          "enum": [
            "roundrobin",
            "leastconn",
            "source",
            "random"
          ]
        },
        "stickySessions": {
          "oneOf": [
            {
              "type": "null"
            },
            {
              "type": "object",
              "required": [
                "expire",
                "tableSize"
              ],
              "properties": {
                "expire": {
                  "type": "string",
                  "pattern": "^\\d{1,6}[smh]$"
                },
                "tableSize": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 1000000
                }
              },
              "additionalProperties": false
            }
          ],
        },
        "healthCheck": {
          "oneOf": [
            {
              "type": "null"
            },
            {
              "type": "object",
              "required": [
                "interval",
                "timeout",
                "rise",
                "fall",
                "probe"
              ],
              "properties": {
                "interval": {
                  "type": "string",
                  "pattern": "^\\d{1,6}[smh]$"
                },
                "timeout": {
                  "type": "string",
                  "pattern": "^\\d{1,6}[smh]$"
                },
                "rise": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 10
                },
                "fall": {
                  "type": "integer",
                  "minimum": 1,
                  "maximum": 10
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
                }
              },
              "additionalProperties": false
            }
          ],
        },
        "timeouts": {
          "type": "object",
          "required": [
            "connect",
            "server",
            "tunnel"
          ],
          "properties": {
            "connect": {
              "type": "string",
              "pattern": "^\\d{1,6}[smh]$"
            },
            "server": {
              "type": "string",
              "pattern": "^\\d{1,6}[smh]$"
            },
            "tunnel": {
              "type": "string",
              "pattern": "^\\d{1,6}[smh]$"
            }
          },
          "additionalProperties": false
        },
        "retries": {
          "type": "object",
          "required": [
            "count",
            "redispatch"
          ],
          "properties": {
            "count": {
              "type": "integer",
              "minimum": 0,
              "maximum": 10
            },
            "redispatch": {
              "type": "boolean"
            }
          },
          "additionalProperties": false
        },
        "maxConnectionsPerServer": {
          "type": "integer",
          "minimum": 1,
          "maximum": 10000
        },
        "drain": {
          "oneOf": [
            {
              "type": "null"
            },
            {
              "type": "object",
              "required": [
                "timeout",
                "waitForConnections"
              ],
              "properties": {
                "timeout": {
                  "type": "integer",
                  "minimum": 120,
                  "maximum": 1800
                },
                "waitForConnections": {
                  "type": "boolean"
                }
              },
              "additionalProperties": false
            }
          ],
        }
      },
      "additionalProperties": false
    },
    "powerdnsDns": {
      "type": "object",
      "required": [
        "provider",
        "mode",
        "strategy",
        "ttl"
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
          ]
        },
        "ttl": {
          "type": "integer",
          "minimum": 60,
          "maximum": 300
        }
      },
      "additionalProperties": false
    }
  }
});
