import { ValidationError, CODES } from '@runonflux/flux-spec';
import * as PriceMessage from './PriceMessage.js';
import * as RateMessage from './RateMessage.js';
import * as PriceModifierMessage from './PriceModifierMessage.js';
import * as OracleKeyMessage from './OracleKeyMessage.js';
import * as UnclaimedPaymentMessage from './UnclaimedPaymentMessage.js';
import * as PolicyGroupMessage from './PolicyGroupMessage.js';
import { dispatch } from './messageDispatch.js';
import { encodeGrantBitmap, decodeGrantBitmap } from './featureBits.js';

/**
 * Bytes an OP_RETURN output can carry, and therefore the size past which a
 * message is one no node will relay.
 *
 * Exported because the CLI refuses an oversize payload rather than emitting it,
 * and a second copy of this number is a second answer to "will this broadcast".
 */
export const OP_RETURN_LIMIT = 80;
const OP_RETURN = 0x6a;

function warnings(bytes) {
  const out = [];
  if (bytes.length > OP_RETURN_LIMIT) {
    out.push(`payload is ${bytes.length} bytes, exceeds ${OP_RETURN_LIMIT}-byte OP_RETURN limit`);
  }
  return out;
}

export function buildOpReturnScript(payload) {
  const len = payload.length;
  if (len <= 75) {
    const script = new Uint8Array(2 + len);
    script[0] = OP_RETURN;
    script[1] = len;
    script.set(payload, 2);
    return script;
  }
  if (len <= 255) {
    const script = new Uint8Array(3 + len);
    script[0] = OP_RETURN;
    script[1] = 0x4c; // OP_PUSHDATA1
    script[2] = len;
    script.set(payload, 3);
    return script;
  }
  throw new Error(`payload too large for OP_RETURN script (${len} bytes)`);
}

// Inverse of buildOpReturnScript: strip the OP_RETURN + push prefix back to the raw payload.
// A 0x6a lead byte can never begin a message payload (version bytes are 0x02-0x06 and 0x20), so
// callers can sniff it to accept either a wrapped script or a bare payload unambiguously.
//
// Bytes only, so everything this function rejects is a ValidationError on the wire form.
// Decoding an operator's hex argument, a different error class, is verifyPayload's job.
export function unwrapOpReturnScript(scriptBytes) {
  if (!(scriptBytes instanceof Uint8Array)) {
    throw new TypeError('unwrapOpReturnScript requires a Uint8Array (hex strings go through verifyPayload)');
  }
  if (scriptBytes.length < 2 || scriptBytes[0] !== OP_RETURN) {
    throw new ValidationError([{
      path: [],
      code: CODES.MALFORMED_ENCODING,
      message: 'not an OP_RETURN script (expected a leading 0x6a)',
      meta: { expectedLeadByte: OP_RETURN, actualLeadByte: scriptBytes[0], scriptLength: scriptBytes.length },
    }]);
  }
  let pushLen;
  let dataStart;
  if (scriptBytes[1] === 0x4c) { // OP_PUSHDATA1
    if (scriptBytes.length < 3) {
      throw new ValidationError([{
        path: [],
        code: CODES.PAYLOAD_LENGTH_MISMATCH,
        message: 'truncated OP_PUSHDATA1 OP_RETURN script',
        meta: { minimumLength: 3, actual: scriptBytes.length },
      }]);
    }
    pushLen = scriptBytes[2];
    dataStart = 3;
  } else if (scriptBytes[1] <= 75) {
    pushLen = scriptBytes[1];
    dataStart = 2;
  } else {
    throw new ValidationError([{
      path: [],
      code: CODES.MALFORMED_ENCODING,
      message: `unsupported push opcode 0x${scriptBytes[1].toString(16)} in OP_RETURN script`,
      meta: { opcode: scriptBytes[1] },
    }]);
  }
  const payload = scriptBytes.slice(dataStart);
  if (payload.length !== pushLen) {
    throw new ValidationError([{
      path: [],
      code: CODES.PAYLOAD_LENGTH_MISMATCH,
      message: `OP_RETURN payload length mismatch: push declares ${pushLen}, found ${payload.length}`,
      meta: { declared: pushLen, actual: payload.length },
    }]);
  }
  return payload;
}

function microdollarsToUsd(v) {
  return `$${(v / 1e6).toFixed(6)}`;
}

function annotateFields(fields, formatter) {
  const out = {};
  for (const [name, value] of Object.entries(fields)) {
    out[name] = formatter(name, value);
  }
  return out;
}

function result(bytes, summary) {
  const script = buildOpReturnScript(bytes);
  return {
    bytes,
    byteLength: bytes.length,
    payloadHex: bytesToHex(bytes),
    scriptHex: bytesToHex(script),
    summary: { ...summary, warnings: warnings(bytes) },
  };
}

// ── Builders ──────────────────────────────────────────────────────────

export function buildPriceMessage(fields) {
  const bytes = PriceMessage.encode(fields);
  const annotations = annotateFields(fields, (name, value) => {
    if (name === 'minPriceFluxSats') return `${value} satoshi (${(value / 1e8).toFixed(8)} FLUX)`;
    if (name === 'standardPeriodSeconds') {
      const days = (value / 86400).toFixed(2);
      return `${value}s (${days} days, the priced period)`;
    }
    return `${value} microdollars (${microdollarsToUsd(value)})`;
  });
  return result(bytes, {
    type: 'PriceMessage',
    versionByte: 0x02,
    fields,
    annotations,
  });
}

function priceTagNumber(name) {
  if (!Object.hasOwn(PriceMessage.TAG_BY_NAME, name)) {
    throw new Error(`encodePriceBatched: unknown price field "${name}"`);
  }
  return PriceMessage.TAG_BY_NAME[name];
}

/**
 * Encode a price message, splitting it into the minimum number of <=80-byte
 * PriceMessages when one field set won't fit a single OP_RETURN. Each price tag
 * is latest-wins and additive on chain, so splitting disjoint tags across
 * messages folds to the same resolved rates in any order. Returns an array of
 * build results — length 1 when the fields already fit.
 *
 * @param {Object<string, number>} fields
 * @returns {Array<ReturnType<typeof buildPriceMessage>>}
 */
export function encodePriceBatched(fields) {
  if (fields == null || typeof fields !== 'object') {
    throw new TypeError('encodePriceBatched: fields must be an object');
  }
  const names = Object.keys(fields);
  if (names.length === 0) {
    throw new Error('encodePriceBatched: at least one rate field is required');
  }
  // Reject an unknown field up front (a 1-field sort never calls the comparator),
  // then order by tag — deterministic and groups related fees; order is
  // irrelevant to the on-chain fold.
  for (const name of names) priceTagNumber(name);
  names.sort((a, b) => priceTagNumber(a) - priceTagNumber(b));

  const batches = [];
  let current = {};
  for (const name of names) {
    const candidate = { ...current, [name]: fields[name] };
    if (PriceMessage.encode(candidate).length > OP_RETURN_LIMIT) {
      if (Object.keys(current).length === 0) {
        throw new RangeError(`encodePriceBatched: field "${name}" alone exceeds the ${OP_RETURN_LIMIT}-byte limit`);
      }
      batches.push(buildPriceMessage(current));
      current = { [name]: fields[name] };
    } else {
      current = candidate;
    }
  }
  batches.push(buildPriceMessage(current));
  return batches;
}

export function buildModifierMessage(fields) {
  const bytes = PriceModifierMessage.encode(fields);
  const annotations = annotateFields(fields, (name, value) => {
    if (name.endsWith('SurchargeBp')) return `${value / 100}% surcharge`;
    if (name.endsWith('Bp')) return `${value / 100}%`;
    if (name.endsWith('MinSeconds')) {
      const days = Math.round(value / 86400);
      return `${value}s (${days} days)`;
    }
    if (name.endsWith('Breakpoint')) return `${value} instances`;
    return String(value);
  });
  return result(bytes, {
    type: 'PriceModifierMessage',
    versionByte: 0x04,
    fields,
    annotations,
  });
}

export function buildRateMessage({ fluxUsdPriceE4, timestamp = Math.floor(Date.now() / 1000) }) {
  const bytes = RateMessage.encode({ timestamp, fluxUsdPriceE4 });
  return result(bytes, {
    type: 'RateMessage',
    versionByte: 0x03,
    timestamp,
    fluxUsdPriceE4,
    usdPerFlux: `$${(fluxUsdPriceE4 / 10000).toFixed(4)}`,
  });
}

/**
 * @param {Object} opts
 * @param {Uint8Array | string} opts.pubkey 33-byte compressed pubkey, as bytes or hex
 * @param {number | string} opts.role a value of OracleKeyMessage.ROLE, or its name
 */
export function buildOracleKeyMessage({ pubkey, role }) {
  const pubkeyBytes = typeof pubkey === 'string' ? hexToBytes(pubkey) : pubkey;
  const roleByte = typeof role === 'string' ? OracleKeyMessage.roleFromName(role) : role;
  const bytes = OracleKeyMessage.encode({ role: roleByte, pubkey: pubkeyBytes });
  return result(bytes, {
    type: 'OracleKeyMessage',
    versionByte: 0x05,
    role: OracleKeyMessage.ROLE_NAME[roleByte],
    pubkeyHex: bytesToHex(pubkeyBytes),
  });
}

/**
 * @param {Object} opts
 * @param {Uint8Array | string} opts.hash the app message hash, as bytes or hex
 */
export function buildUnclaimedPaymentMessage({ hash }) {
  const bytes = UnclaimedPaymentMessage.encode({ hash });
  return result(bytes, {
    type: 'UnclaimedPaymentMessage',
    versionByte: 0x06,
    hashHex: UnclaimedPaymentMessage.parse(bytes).hashHex,
  });
}

export function buildGroupDefinition({ groupId, grants, action = 'upsert' }) {
  const bitmap = typeof grants === 'number' ? grants : encodeGrantBitmap(grants);
  const bytes = PolicyGroupMessage.encodeDefinition({ groupId, bitmap, action });
  const decoded = decodeGrantBitmap(bitmap);
  return result(bytes, {
    type: 'PolicyGroupMessage',
    subtype: 'definition',
    versionByte: 0x20,
    groupId,
    bitmap,
    bitmapHex: `0x${(bitmap >>> 0).toString(16).padStart(8, '0')}`,
    features: Object.keys(decoded.features),
    action: typeof action === 'string' ? action : undefined,
  });
}

export function buildGroupMembership({ groupId, fluxids, action = 'upsert' }) {
  const encodedFluxids = fluxids.map((f) => {
    if (typeof f === 'string') return PolicyGroupMessage.encodeFluxid(f);
    return f;
  });
  const bytes = PolicyGroupMessage.encodeMembership({ groupId, fluxids: encodedFluxids, action });
  const displayFluxids = fluxids.map((f) => (typeof f === 'string' ? f : bytesToHex(f.bytes)));
  return result(bytes, {
    type: 'PolicyGroupMessage',
    subtype: 'membership',
    versionByte: 0x20,
    groupId,
    fluxids: displayFluxids,
    fluxidCount: fluxids.length,
    action: typeof action === 'string' ? action : undefined,
  });
}

// ── Verify ────────────────────────────────────────────────────────────

export function verifyPayload(input) {
  let bytes = typeof input === 'string' ? hexToBytes(input) : input;
  // Accept either a bare payload or the OP_RETURN scriptHex we emit — 0x6a can't start a payload.
  if (bytes.length > 0 && bytes[0] === OP_RETURN) {
    bytes = unwrapOpReturnScript(bytes);
  }
  const result = dispatch(bytes);

  const out = {
    kind: result.kind,
    firstByte: result.firstByte,
    byteLength: bytes.length,
    warnings: warnings(bytes),
  };

  if (result.kind === 'price' && result.message) {
    out.fields = result.message.fields;
    out.annotations = annotateFields(result.message.fields, (name, value) => {
      if (name === 'minPriceFluxSats') return `${value} satoshi (${(value / 1e8).toFixed(8)} FLUX)`;
      if (name === 'standardPeriodSeconds') return `${value}s (${(value / 86400).toFixed(2)} days, the priced period)`;
      return `${value} microdollars (${microdollarsToUsd(value)})`;
    });
    if (result.message.unknown.size > 0) {
      out.unknownTags = Object.fromEntries(result.message.unknown);
    }
  } else if (result.kind === 'price-modifier' && result.message) {
    out.fields = result.message.fields;
    out.annotations = annotateFields(result.message.fields, (name, value) => {
      if (name.endsWith('SurchargeBp')) return `${value / 100}% surcharge`;
      if (name.endsWith('Bp')) return `${value / 100}%`;
      if (name.endsWith('MinSeconds')) return `${value}s (${Math.round(value / 86400)} days)`;
      if (name.endsWith('Breakpoint')) return `${value} instances`;
      return String(value);
    });
    if (result.message.unknown.size > 0) {
      out.unknownTags = Object.fromEntries(result.message.unknown);
    }
  } else if (result.kind === 'rate' && result.message) {
    out.timestamp = result.message.timestamp;
    out.fluxUsdPriceE4 = result.message.fluxUsdPriceE4;
    out.usdPerFlux = `$${(result.message.fluxUsdPriceE4 / 10000).toFixed(4)}`;
    out.timestampIso = new Date(result.message.timestamp * 1000).toISOString();
  } else if (result.kind === 'oracle-key' && result.message) {
    out.role = OracleKeyMessage.ROLE_NAME[result.message.role];
    out.pubkeyHex = bytesToHex(result.message.pubkey);
    out.pubkeyPrefix = result.message.pubkey[0] === 0x02 ? 'even' : 'odd';
  } else if (result.kind === 'unclaimed-payment' && result.message) {
    out.hashHex = result.message.hashHex;
  } else if (result.kind === 'policy-group' && result.message) {
    out.subtype = result.message.subtype;
    out.groupId = result.message.groupId;
    out.action = result.message.action;
    if (result.message.subtype === 'definition') {
      out.bitmap = result.message.bitmap;
      out.bitmapHex = `0x${(result.message.bitmap >>> 0).toString(16).padStart(8, '0')}`;
      const decoded = decodeGrantBitmap(result.message.bitmap);
      out.features = Object.keys(decoded.features);
      out.unknownBits = decoded.unknownBits;
    } else if (result.message.subtype === 'membership') {
      out.fluxids = result.message.fluxids.map((z) => ({
        type: z.addrTypeName || 'unknown',
        hex: bytesToHex(z.bytes),
      }));
      out.fluxidCount = result.message.fluxids.length;
    }
  }

  return out;
}

// ── Config-driven batch builder ───────────────────────────────────────

const CONFIG_BUILDERS = {
  // A price block can carry a full fee schedule that overflows one 80-byte
  // OP_RETURN, so it builds to a LIST of <=80-byte PriceMessages (length 1 when
  // it fits). Tags fold additively on chain, so the split is order-independent.
  price: (fields) => encodePriceBatched(fields),
  modifier: buildModifierMessage,
  rate: buildRateMessage,
  // The config's oracleKey is the oracle's: the availability key is
  // established by its own build, with its role named.
  oracleKey: (fields) => buildOracleKeyMessage({ ...fields, role: OracleKeyMessage.ROLE.ORACLE }),
  groups: (entries) => entries.map((entry) => {
    const out = { definition: buildGroupDefinition(entry) };
    // No `fluxids` key is a group with no membership by design. An empty list
    // is a config not yet filled in, and a plan built from it would grant to
    // nobody while reading as complete.
    if (Array.isArray(entry.fluxids) && entry.fluxids.length === 0) {
      throw new Error(`buildFromConfig: group ${entry.groupId} has an empty fluxids list; omit the key for a group with no membership, or fill it in`);
    }
    if (entry.fluxids?.length > 0) {
      out.membership = buildGroupMembership({
        groupId: entry.groupId,
        fluxids: entry.fluxids,
        action: entry.membershipAction || 'upsert',
      });
    }
    return out;
  }),
};

export function buildFromConfig(config) {
  if (config == null || typeof config !== 'object') {
    throw new TypeError('buildFromConfig: config must be an object');
  }

  const results = {};

  if (config.price) {
    results.price = CONFIG_BUILDERS.price(config.price);
  }
  if (config.modifier) {
    results.modifier = CONFIG_BUILDERS.modifier(config.modifier);
  }
  if (config.rate) {
    results.rate = CONFIG_BUILDERS.rate(config.rate);
  }
  if (config.oracleKey) {
    results.oracleKey = CONFIG_BUILDERS.oracleKey(config.oracleKey);
  }
  if (config.groups) {
    results.groups = CONFIG_BUILDERS.groups(config.groups);
  }

  return results;
}

// ── Broadcast plan ────────────────────────────────────────────────────

const FOUNDATION_SENDER = 'Foundation multisig (messageAuthorityAddress)';

// The decoded payload contents — what the message actually sets — minus the bits already carried
// at the step level (type/versionByte) and the build-time warnings array.
function planContents(summary) {
  const { type, versionByte, warnings, ...contents } = summary;
  return contents;
}

function planStep(step, id, message, versionByte, built, { dependsOn = [], note } = {}) {
  const out = {
    step,
    id,
    message,
    versionByte,
    byteLength: built.byteLength,
    contents: planContents(built.summary),
    scriptHex: built.scriptHex,
    payloadHex: built.payloadHex,
    dependsOn,
  };
  if (note) out.note = note;
  return out;
}

// Ordered, dependency-correct broadcast plan for the foundation bootstrap messages in a config.
// Every step is sent from the foundation multisig. The oracle RateMessage (0x03) is excluded: the
// oracle publishes it under its own key, so it is not part of the foundation broadcast.
export function buildBroadcastPlan(config) {
  const built = buildFromConfig(config);
  const steps = [];
  let n = 1;

  if (built.price) {
    built.price.forEach((pm, i) => {
      const id = i === 0 ? 'price' : `price-${i + 1}`;
      const note = i === 0
        ? 'Commodity rates + floors. Seeds PriceMessageHistory; the modifier and on-chain pricing activation depend on this.'
        : `Additional fee tags split off to fit the 80-byte OP_RETURN. Broadcast with the first price step: a batch mined before the one before it counts takes effect with it, and one mined later than that leaves the schedule in force without its tags until it counts.`;
      steps.push(planStep(n++, id, 'PriceMessage', '0x02', pm, { note }));
    });
  }
  if (built.oracleKey) {
    steps.push(planStep(n++, 'oracleKey', 'OracleKeyMessage', '0x05', built.oracleKey));
  }
  if (built.modifier) {
    steps.push(planStep(n++, 'modifier', 'PriceModifierMessage', '0x04', built.modifier, {
      dependsOn: built.price ? ['price'] : [],
      note: 'Must land at or after the PriceMessage height, else on-chain pricing reads inactive.',
    }));
  }
  if (built.groups) {
    for (const group of built.groups) {
      const groupId = group.definition.summary.groupId;
      const defId = `group-${groupId}-definition`;
      steps.push(planStep(n++, defId, `PolicyGroup g${groupId} definition`, '0x20', group.definition));
      if (group.membership) {
        steps.push(planStep(n++, `group-${groupId}-membership`, `PolicyGroup g${groupId} membership`, '0x20', group.membership, {
          dependsOn: [defId],
        }));
      }
    }
  }

  return { planVersion: 1, sender: FOUNDATION_SENDER, steps };
}

// ── Hex / UUID helpers ────────────────────────────────────────────────

function bytesToHex(bytes) {
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

// Operator input only (a pasted hex argument, an oracle pubkey), so a bad string is
// a ValidationError on input. Only the type guard stays bare: a non-string means a
// caller is broken.
function hexToBytes(hex) {
  if (typeof hex !== 'string') throw new TypeError('hexToBytes: expected a hex string');
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0) {
    throw new ValidationError([{
      path: [],
      code: CODES.MALFORMED_ENCODING,
      message: `hexToBytes: odd-length hex string (${clean.length} characters)`,
      meta: { length: clean.length },
    }]);
  }
  const offending = clean.match(/[^0-9a-fA-F]/);
  if (offending) {
    throw new ValidationError([{
      path: [],
      code: CODES.MALFORMED_ENCODING,
      message: `hexToBytes: invalid hex character ${JSON.stringify(offending[0])} at index ${offending.index}`,
      meta: { character: offending[0], index: offending.index },
    }]);
  }
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}
