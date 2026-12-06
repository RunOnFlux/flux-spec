import { expect } from 'chai';
import submissionSchema from '../schemas/v9/submission.schema.js';
import canonicalSchema from '../schemas/v9/canonical.schema.js';

/**
 * Every free-text field the schema does NOT mark as a secret, listed.
 *
 * `x-secret` puts the decision next to the field, which is the only place it
 * cannot drift from one. What it cannot do is make anyone remember to write
 * it: add a credential field, forget the mark, and nothing says so. This test
 * is what says so. Adding any free-text field fails it until the field is
 * either marked or listed here, so "is this a secret?" gets asked once, by the
 * person adding it, rather than never.
 *
 * Free TEXT specifically, because that is the only shape a credential takes
 * that survives the other rule. A container is never echoed whatever it holds,
 * and no secret is a bounded number or a pick from a fixed list — those are
 * exactly the values worth quoting back, and they stay quoted.
 *
 * An entry here is an assertion that the field holds nothing confidential.
 * `env` is on it deliberately: a plaintext environment variable is broadcast
 * on chain, which is the whole reason `secretEnvironment` exists beside it.
 *
 * The failure names the pointers that changed, so a deliberate addition is
 * resolved by pasting them in — after deciding, which is the point.
 */

/**
 * Free-text nodes not at or under an `x-secret` mark, as JSON pointers.
 * @param {unknown} schema
 */
function unmarkedStrings(schema) {
  /** @type {string[]} */
  const out = [];
  /** @param {string} k */
  const escape = (k) => String(k).replace(/~/g, '~0').replace(/\//g, '~1');
  /**
   * @param {unknown} node
   * @param {string} pointer
   * @param {boolean} inherited
   */
  const walk = (node, pointer, inherited) => {
    if (!node || typeof node !== 'object') return;
    const marked = inherited || Reflect.get(node, 'x-secret') === true;
    const freeText = !Array.isArray(node) && [Reflect.get(node, 'type')].flat().includes('string')
      && !('enum' in node) && !('const' in node);
    if (freeText && !marked) out.push(pointer);
    for (const [key, value] of Object.entries(node)) {
      walk(value, `${pointer}/${escape(key)}`, marked);
    }
  };
  walk(schema, '#', false);
  return out.sort();
}

const SUBMISSION_PLAINTEXT_STRINGS = [
    '#/$defs/appKeyName',
    '#/$defs/argvToken',
    '#/$defs/component/properties/description',
    '#/$defs/component/properties/env/additionalProperties',
    '#/$defs/component/properties/image',
    '#/$defs/component/properties/name',
    '#/$defs/component/properties/renamedFrom',
    '#/$defs/component/properties/replicaOverrides/additionalProperties/properties/env/additionalProperties',
    '#/$defs/componentKeyName',
    '#/$defs/containerPath',
    '#/$defs/crossComponentMount/properties/destination/not',
    '#/$defs/crossComponentMount/properties/source',
    '#/$defs/crossComponentMount/properties/sourceComponent',
    '#/$defs/customDomain',
    '#/$defs/envKeyName',
    '#/$defs/geoEntry/properties/country',
    '#/$defs/geoEntry/properties/region',
    '#/$defs/haproxyHttp/properties/healthCheck/oneOf/1/properties/expectString',
    '#/$defs/haproxyHttp/properties/healthCheck/oneOf/1/properties/expectedStatus',
    '#/$defs/haproxyHttp/properties/healthCheck/oneOf/1/properties/interval',
    '#/$defs/haproxyHttp/properties/healthCheck/oneOf/1/properties/path',
    '#/$defs/haproxyHttp/properties/healthCheck/oneOf/1/properties/timeout',
    '#/$defs/haproxyHttp/properties/stickySessions/oneOf/1/properties/cookieName',
    '#/$defs/haproxyHttp/properties/stickySessions/oneOf/1/properties/maxIdle',
    '#/$defs/haproxyHttp/properties/stickySessions/oneOf/1/properties/maxLife',
    '#/$defs/haproxyHttp/properties/timeouts/oneOf/1/properties/connect',
    '#/$defs/haproxyHttp/properties/timeouts/oneOf/1/properties/httpRequest',
    '#/$defs/haproxyHttp/properties/timeouts/oneOf/1/properties/server',
    '#/$defs/haproxyHttp/properties/timeouts/oneOf/1/properties/tunnel',
    '#/$defs/haproxyTcp/properties/healthCheck/oneOf/1/properties/interval',
    '#/$defs/haproxyTcp/properties/healthCheck/oneOf/1/properties/probe/oneOf/1/properties/expect',
    '#/$defs/haproxyTcp/properties/healthCheck/oneOf/1/properties/probe/oneOf/1/properties/send',
    '#/$defs/haproxyTcp/properties/healthCheck/oneOf/1/properties/timeout',
    '#/$defs/haproxyTcp/properties/stickySessions/oneOf/1/properties/expire',
    '#/$defs/haproxyTcp/properties/timeouts/oneOf/1/properties/connect',
    '#/$defs/haproxyTcp/properties/timeouts/oneOf/1/properties/server',
    '#/$defs/haproxyTcp/properties/timeouts/oneOf/1/properties/tunnel',
    '#/$defs/meshPortKeyName',
    '#/$defs/mount/allOf/5/then/properties/destination',
    '#/$defs/mount/allOf/6/then/properties/destination/not',
    '#/$defs/mount/properties/contentRef/oneOf/1/properties/hash',
    '#/$defs/mount/properties/contentSlot',
    '#/$defs/mount/properties/destination/not',
    '#/$defs/mount/properties/mode',
    '#/$defs/mountSource',
    '#/$defs/portKeyName',
    '#/$defs/replicaKeyName',
    '#/$defs/replicaNames/items',
    '#/$defs/stignorePattern',
    '#/$defs/telemetryOtlpSubmission/properties/app',
    '#/$defs/telemetryOtlpSubmission/properties/component',
    '#/$defs/telemetryOtlpSubmission/properties/components/items',
    '#/properties/contacts/properties/email/items',
    '#/properties/contacts/properties/storageRef',
    '#/properties/content/oneOf/1/properties/manifest',
    '#/properties/description',
    '#/properties/grants/oneOf/1/properties/founder',
    '#/properties/grants/oneOf/1/properties/master',
    '#/properties/marketplace/oneOf/1/properties/configId',
    '#/properties/marketplace/oneOf/1/properties/templateId',
    '#/properties/name',
    '#/properties/owner/oneOf/0',
    '#/properties/owner/oneOf/1',
    '#/properties/placement/properties/targetIps/items',
    '#/properties/placement/properties/targetOperators/items',
    '#/properties/placement/properties/targetOutpoints/items',
    '#/properties/referral',
  ];

const CANONICAL_PLAINTEXT_STRINGS = [
    '#/$defs/appKeyName',
    '#/$defs/argvToken',
    '#/$defs/component/properties/description',
    '#/$defs/component/properties/env/additionalProperties',
    '#/$defs/component/properties/image',
    '#/$defs/component/properties/name',
    '#/$defs/component/properties/renamedFrom',
    '#/$defs/component/properties/replicaOverrides/additionalProperties/properties/env/additionalProperties',
    '#/$defs/componentKeyName',
    '#/$defs/containerPath',
    '#/$defs/crossComponentMount/properties/destination/not',
    '#/$defs/crossComponentMount/properties/source',
    '#/$defs/crossComponentMount/properties/sourceComponent',
    '#/$defs/customDomain',
    '#/$defs/envKeyName',
    '#/$defs/geoEntry/properties/country',
    '#/$defs/geoEntry/properties/region',
    '#/$defs/haproxyHttp/properties/healthCheck/oneOf/1/properties/expectString',
    '#/$defs/haproxyHttp/properties/healthCheck/oneOf/1/properties/expectedStatus',
    '#/$defs/haproxyHttp/properties/healthCheck/oneOf/1/properties/interval',
    '#/$defs/haproxyHttp/properties/healthCheck/oneOf/1/properties/path',
    '#/$defs/haproxyHttp/properties/healthCheck/oneOf/1/properties/timeout',
    '#/$defs/haproxyHttp/properties/stickySessions/oneOf/1/properties/cookieName',
    '#/$defs/haproxyHttp/properties/stickySessions/oneOf/1/properties/maxIdle',
    '#/$defs/haproxyHttp/properties/stickySessions/oneOf/1/properties/maxLife',
    '#/$defs/haproxyHttp/properties/timeouts/properties/connect',
    '#/$defs/haproxyHttp/properties/timeouts/properties/httpRequest',
    '#/$defs/haproxyHttp/properties/timeouts/properties/server',
    '#/$defs/haproxyHttp/properties/timeouts/properties/tunnel',
    '#/$defs/haproxyTcp/properties/healthCheck/oneOf/1/properties/interval',
    '#/$defs/haproxyTcp/properties/healthCheck/oneOf/1/properties/probe/oneOf/1/properties/expect',
    '#/$defs/haproxyTcp/properties/healthCheck/oneOf/1/properties/probe/oneOf/1/properties/send',
    '#/$defs/haproxyTcp/properties/healthCheck/oneOf/1/properties/timeout',
    '#/$defs/haproxyTcp/properties/stickySessions/oneOf/1/properties/expire',
    '#/$defs/haproxyTcp/properties/timeouts/properties/connect',
    '#/$defs/haproxyTcp/properties/timeouts/properties/server',
    '#/$defs/haproxyTcp/properties/timeouts/properties/tunnel',
    '#/$defs/meshPortKeyName',
    '#/$defs/mount/allOf/5/then/properties/destination',
    '#/$defs/mount/allOf/6/then/properties/destination/not',
    '#/$defs/mount/properties/contentRef/oneOf/1/properties/hash',
    '#/$defs/mount/properties/contentSlot',
    '#/$defs/mount/properties/destination/not',
    '#/$defs/mount/properties/mode',
    '#/$defs/mountSource',
    '#/$defs/portKeyName',
    '#/$defs/replicaKeyName',
    '#/$defs/replicaNames/items',
    '#/$defs/stignorePattern',
    '#/$defs/telemetryOtlp/properties/app',
    '#/$defs/telemetryOtlp/properties/component',
    '#/$defs/telemetryOtlp/properties/components/items',
    '#/properties/contacts/properties/email/items',
    '#/properties/contacts/properties/storageRef',
    '#/properties/content/oneOf/1/properties/manifest',
    '#/properties/description',
    '#/properties/grants/oneOf/1/properties/founder',
    '#/properties/grants/oneOf/1/properties/master',
    '#/properties/marketplace/oneOf/1/properties/configId',
    '#/properties/marketplace/oneOf/1/properties/templateId',
    '#/properties/name',
    '#/properties/owner/oneOf/0',
    '#/properties/owner/oneOf/1',
    '#/properties/placement/properties/targetIps/items',
    '#/properties/placement/properties/targetOperators/items',
    '#/properties/placement/properties/targetOutpoints/items',
    '#/properties/referral',
  ];

describe('every free-text field in the v9 schemas is classified', () => {
  /** @type {[string, object, string[]][]} */
  const schemas = [
    ['submission', submissionSchema, SUBMISSION_PLAINTEXT_STRINGS],
    ['canonical', canonicalSchema, CANONICAL_PLAINTEXT_STRINGS],
  ];

  for (const [name, schema, expected] of schemas) {
    it(`${name}: no free-text field is unclassified`, () => {
      const actual = unmarkedStrings(schema);
      const added = actual.filter((p) => !expected.includes(p));
      const removed = expected.filter((p) => !actual.includes(p));
      expect(added, `New free-text field(s) in the ${name} schema. Decide whether each `
        + 'holds a credential: mark it "x-secret": true, or add it to this list.\n  '
        + `${added.join('\n  ')}\n`).to.deep.equal([]);
      expect(removed, `These no longer exist in the ${name} schema — drop them from `
        + `this list.\n  ${removed.join('\n  ')}\n`).to.deep.equal([]);
    });
  }

  it('the mark is actually reaching fields', () => {
    // A guard on the guard: if `x-secret` were misspelt in both schemas, or the
    // walk stopped finding it, every list above would still match and this file
    // would pass while asserting nothing.
    /** @param {unknown} schema */
    const marked = (schema) => {
      let count = 0;
      /** @param {unknown} node */
      const walk = (node) => {
        if (!node || typeof node !== 'object') return;
        if (Reflect.get(node, 'x-secret') === true) count += 1;
        for (const value of Object.values(node)) walk(value);
      };
      walk(schema);
      return count;
    };
    expect(marked(submissionSchema), 'submission').to.be.greaterThan(0);
    expect(marked(canonicalSchema), 'canonical').to.be.greaterThan(0);
  });
});
