/**
 * The compose context a legacy component's persistentStorage getter needs: the
 * sibling component names, so a cross-component mount reference ("0:/shared")
 * resolves its index to a name.
 *
 * @param {Object[]} compose - Raw compose array blobs from the spec
 * @returns {{ composeNames: string[] }}
 */
export function buildComposeContext(compose) {
  return { composeNames: compose.map((c) => c.name) };
}
