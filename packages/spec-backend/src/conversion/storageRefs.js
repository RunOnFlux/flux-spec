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

/**
 * @param {unknown} payload
 * @param {string} label
 * @returns {asserts payload is string[]}
 */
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

/**
 * @param {((link: string) => Promise<unknown>)|undefined} resolveStorageRef
 * @param {string} name
 * @returns {asserts resolveStorageRef is (link: string) => Promise<unknown>}
 */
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
 * @param {Record<string, import('@runonflux/flux-spec').AppComponentV9Wire>} components - v9 components
 *   keyed by name
 * @param {((link: string) => Promise<unknown>)|undefined} [resolveStorageRef] - fetches a link's payload, any JSON value
 * @returns {Promise<boolean>} whether any value was inlined
 */
export async function inlineStorageRefs(components, resolveStorageRef) {
  let inlined = false;
  for (const [name, component] of Object.entries(components)) {
    const { env } = component;
    const link = env?.[ENV_REF];
    if (env && typeof link === 'string') {
      requireResolver(resolveStorageRef, name);
      // eslint-disable-next-line no-await-in-loop
      const payload = await resolveStorageRef(link);
      assertPayload(payload, `Environment parameters for component ${name}`);
      delete env[ENV_REF];
      for (const entry of payload) {
        const idx = entry.indexOf('=');
        if (idx > 0) {
          Object.defineProperty(env, entry.substring(0, idx).trim(), {
            value: entry.substring(idx + 1), writable: true, enumerable: true, configurable: true,
          });
        }
      }
      inlined = true;
    }

    const { cmd } = component;
    const ref = Array.isArray(cmd)
      ? cmd.find((item) => typeof item === 'string' && item.startsWith(CMD_REF))
      : undefined;
    if (cmd && ref) {
      requireResolver(resolveStorageRef, name);
      // eslint-disable-next-line no-await-in-loop
      const payload = await resolveStorageRef(ref.slice(CMD_REF.length));
      assertPayload(payload, `Commands for component ${name}`);
      component.cmd = cmd.flatMap((item) => (item === ref ? payload : [item]));
      inlined = true;
    }
  }
  return inlined;
}
