/**
 * Legacy Flux Storage references in an upgraded document, inlined.
 *
 * A v1-v8 spec may keep a component's environment or command in Flux Storage:
 * an `F_S_ENV=<link>` environment entry, which the upgrade carries as
 * `env.F_S_ENV`, or an `F_S_CMD=<link>` command item, kept as a literal argv
 * item. v9 has no such convention, so the upgrade fetches each payload and
 * writes its values into the document. Those values were kept off chain
 * because they are secret, so a document that inlined any is private.
 */

const ENV_REF = 'F_S_ENV';
const CMD_REF = 'F_S_CMD=';

// A payload is an array of short strings: "KEY=value" for env, argv items for
// cmd. The limits FluxOS applies when it installs the container.
const MAX_ITEMS = 200;
const MAX_ITEM_LENGTH = 5_000_000;

function assertPayload(payload, label) {
  if (!Array.isArray(payload) || payload.length >= MAX_ITEMS) {
    throw new Error(`${label} from Flux Storage are invalid`);
  }
  for (const item of payload) {
    if (typeof item !== 'string' || item.length > MAX_ITEM_LENGTH) {
      throw new Error(`${label} from Flux Storage are invalid`);
    }
  }
}

function requireResolver(resolveStorageRef, name) {
  if (typeof resolveStorageRef !== 'function') {
    throw new Error(
      `Component ${name} keeps its configuration in Flux Storage; upgrading it needs resolveStorageRef to fetch it`,
    );
  }
}

/**
 * Inline every Flux Storage reference in a v9 component map, in place.
 *
 * An unreachable or malformed payload throws, so a draft is never missing its
 * configuration or still carrying a reference.
 *
 * @param {Object} components - v9 components keyed by name, each with `env` and `cmd`
 * @param {function(string): Promise<*>} [resolveStorageRef] - fetches a link's payload
 * @returns {Promise<boolean>} whether any value was inlined
 */
export async function inlineStorageRefs(components, resolveStorageRef) {
  let inlined = false;
  for (const [name, component] of Object.entries(components)) {
    if (component.env && typeof component.env[ENV_REF] === 'string') {
      requireResolver(resolveStorageRef, name);
      // eslint-disable-next-line no-await-in-loop
      const payload = await resolveStorageRef(component.env[ENV_REF]);
      assertPayload(payload, `Environment parameters for component ${name}`);
      delete component.env[ENV_REF];
      for (const entry of payload) {
        const idx = entry.indexOf('=');
        if (idx > 0) component.env[entry.substring(0, idx).trim()] = entry.substring(idx + 1);
      }
      inlined = true;
    }

    const ref = Array.isArray(component.cmd)
      ? component.cmd.find((item) => typeof item === 'string' && item.startsWith(CMD_REF))
      : undefined;
    if (ref) {
      requireResolver(resolveStorageRef, name);
      // eslint-disable-next-line no-await-in-loop
      const payload = await resolveStorageRef(ref.slice(CMD_REF.length));
      assertPayload(payload, `Commands for component ${name}`);
      component.cmd = component.cmd.flatMap((item) => (item === ref ? payload : [item]));
      inlined = true;
    }
  }
  return inlined;
}
