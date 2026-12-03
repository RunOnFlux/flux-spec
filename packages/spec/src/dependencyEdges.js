/**
 * What the edges are read from on one component: a component instance or a
 * plain component object.
 * @typedef {object} DependencySource
 * @property {?Record<string, unknown>} [dependsOn] - the components it starts after, by name
 * @property {?{referencedComponents?: () => Iterable<string>,
 *   crossComponentMounts?: ?Record<string, {sourceComponent: string}>}} [persistentStorage]
 */

/**
 * The startup-ordering edges between an app's components.
 *
 * A component must start after everything it declares in `dependsOn` and after
 * every component it mounts a volume from. Both are the same relation, so both
 * belong in the same graph.
 *
 * Two rules make the graph orderable:
 *
 *   - an edge to a component that is not in this set is dropped. It can never
 *     be satisfied, so a node holding one would sit at a non-zero in-degree
 *     forever and never reach the order at all;
 *   - a component is never its own dependency, which is a cycle of length one.
 *
 * Both cases are rejected by `FluxAppSpecV9.validateSemantics` before a spec is
 * accepted, so dropping them here changes nothing for a valid spec. They are
 * dropped rather than trusted because this runs on every deployment projection,
 * and the cost of being wrong is a component that silently never starts.
 *
 * Shared so the validator that rejects unorderable specs and the projection
 * that orders them cannot disagree about what an edge is.
 *
 * @param {Record<string, DependencySource>} components - name → component (class instance
 *   or plain object) exposing `dependsOn` and `persistentStorage`.
 * @returns {Map<string, Set<string>>} name → the names it must start after.
 */
export function componentDependencyEdges(components) {
  const edges = new Map();

  for (const [name, comp] of Object.entries(components)) {
    const deps = new Set();

    if (comp.dependsOn) {
      for (const dep of Object.keys(comp.dependsOn)) {
        if (components[dep] && dep !== name) deps.add(dep);
      }
    }

    // Cross-component mounts are the second edge type: the component owning the
    // volume has to exist before a sibling can mount from it. Read through
    // `referencedComponents()` where the class offers it, falling back to the
    // raw map for a plain object.
    const ps = comp.persistentStorage;
    if (ps) {
      const refs = typeof ps.referencedComponents === 'function'
        ? ps.referencedComponents()
        : Object.values(ps.crossComponentMounts || {}).map((m) => m.sourceComponent);
      for (const ref of refs) {
        if (components[ref] && ref !== name) deps.add(ref);
      }
    }

    edges.set(name, deps);
  }

  return edges;
}
