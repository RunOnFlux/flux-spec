import path from 'node:path';
import { SyncMode, isPlatformVolumeEntry } from '@runonflux/flux-spec';
import { hasOwnKey, present } from '@runonflux/flux-spec/internal';

/** @import { SyncModeName } from '@runonflux/flux-spec' */
/** @import { LegacyMount } from './types.js' */
/** @import { LegacyCrossMount } from './types.js' */
/** @import { ParsedContainerData } from './types.js' */

/**
 * One segment of a mount string, parsed.
 * @typedef {Object} ParsedSegment
 * @property {SyncModeName} [syncMode] - the primary segment's declaration
 * @property {LegacyMount} [mount]
 * @property {LegacyCrossMount} [crossMount]
 * @property {string} [unsyncedSource] - a local directory's name, kept out of sync
 * @property {boolean} [explicitName] - the mount's source is a name the string states
 */

/**
 * The host directory a legacy primary mount binds to, under the component's
 * volume root. Every node that has ever run a legacy app writes it here, so an
 * app keeps its data across an upgrade, and it is the one name a spec's
 * explicit mounts cannot take. A consumer reads it only where it meets data
 * written before the volume as a whole was the app's data: an archive that
 * holds this directory's contents and nothing else.
 */
export const LEGACY_PRIMARY_SOURCE = 'appdata';

const PRIMARY_SOURCE = LEGACY_PRIMARY_SOURCE;

/**
 * Canonicalize a destination path to v9 form: collapse `.`/`..`/double slashes
 * (via path.posix.normalize) and strip trailing slashes (except root). Legacy
 * users frequently wrote `/var/www/html/` which v9 requires as `/var/www/html`.
 * A released node hands docker the path as written, and docker cleans a mount
 * target the same way, so the container mounts at the same place either way.
 *
 * @param {string} dest
 * @returns {string}
 */
function canonicalizeDestination(dest) {
  if (!dest) return dest;
  const normalized = path.posix.normalize(dest);
  return normalized === '/' ? normalized : normalized.replace(/\/+$/, '');
}

/** @type {Readonly<Record<'g'|'r'|'s', SyncModeName>>} */
const SYNC_FLAG_MODES = Object.freeze({
  g: SyncMode.ACTIVE_STANDBY,
  r: SyncMode.SYNC_FIRST,
  s: SyncMode.SYNC,
});

/**
 * The first segment, split into its sync declaration and its mount path.
 * The declaration is one leading letter; a segment without one is all path.
 *
 * @param {string} segment
 * @returns {{syncMode: SyncModeName|null, mountPath: string}}
 */
function splitPrimarySegment(segment) {
  const match = segment.match(/^([grs]):(.*)$/);
  const flag = match?.[1];
  return match && flag !== undefined && hasOwnKey(SYNC_FLAG_MODES, flag)
    ? { syncMode: SYNC_FLAG_MODES[flag], mountPath: present(match[2], "a primary segment's mount path") }
    : { syncMode: null, mountPath: segment };
}

/**
 * The sync mode a legacy mount string declares, or null. The declaration is
 * the first segment's leading letter and is independent of every path, so it
 * is read on its own: a string whose layout this parser refuses still
 * declares its mode, and a question that needs only the mode is answered
 * without the layout.
 *
 * @param {string} containerData
 * @returns {SyncModeName|null}
 */
export function declaredSyncMode(containerData) {
  const [primary = ''] = String(containerData ?? '').split('|');
  return splitPrimarySegment(primary.trim()).syncMode;
}

// Rejection rules and messages below mirror the production mount parser and
// volume constructor. A string this parser accepts must also install on every
// legacy node: a lenient parser turns the nodes running it into the only
// place invalid specs can land (the network spawner keeps offering a spec
// until somebody accepts it).

/** @param {string} mountPath */
function assertValidMountPath(mountPath) {
  if (!mountPath || typeof mountPath !== 'string') {
    throw new Error('Mount path must be a non-empty string');
  }
  if (mountPath.includes('..')) {
    throw new Error('Mount path cannot contain ".." (directory traversal)');
  }
  if (!mountPath.startsWith('/')) {
    throw new Error('Mount path must be absolute (start with /)');
  }
  if (mountPath.includes('\0')) {
    throw new Error('Mount path cannot contain null bytes');
  }
}

/** @param {string} name */
function assertValidSubdirOrFilename(name) {
  if (!name || typeof name !== 'string') {
    throw new Error('Subdirectory/filename must be a non-empty string');
  }
  if (name.includes('/') || name.includes('..')) {
    throw new Error('Subdirectory/filename cannot contain "/" or ".."');
  }
  const reserved = [PRIMARY_SOURCE, '.', '..'];
  if (reserved.includes(name)) {
    throw new Error(`Subdirectory/filename cannot be a reserved name: ${reserved.join(', ')}`);
  }
  // The platform's own entries at the volume root: a mount is the one way a
  // spec reaches them.
  if (isPlatformVolumeEntry(name)) {
    throw new Error(`Subdirectory/filename cannot be a reserved name: ${name}`);
  }
  if (/[<>:"|?*\0]/.test(name)) {
    throw new Error('Subdirectory/filename contains invalid characters');
  }
  if (name.length > 255) {
    throw new Error('Subdirectory/filename too long (max 255 characters)');
  }
}

// Syncthing's pattern syntax, and the control characters that would end or split a line.
// eslint-disable-next-line no-control-regex
const IGNORE_PATTERN_SYNTAX = /[*?[\]{}\\\u0000-\u001F\u007F-\u009F]/;

/**
 * A local directory's name becomes one line of syncthing's ignore file, which
 * syncthing trims and reads as a pattern, so the name has to stand for itself:
 * `a[b]c` would keep `abc` out of sync and replicate the directory named.
 * @param {string} name
 */
function assertLiteralIgnoreName(name) {
  // consensus: legacy-local-directory-literal
  if (IGNORE_PATTERN_SYNTAX.test(name) || name.trim() !== name) {
    throw new Error('A local directory\'s name may not contain * ? [ ] { } or \\, or begin or end with whitespace');
  }
}

/**
 * @param {number} refIndex
 * @param {number} ownIndex
 */
function assertReferencedIndexIsLower(refIndex, ownIndex) {
  if (ownIndex <= refIndex) {
    throw new Error(
      `Component ${ownIndex} cannot reference component ${refIndex}. `
      + 'Components can only reference components with lower indices.',
    );
  }
}

/**
 * Parse v1-v8 containerData DSL into v9 persistentStorage structure.
 *
 * DSL format (pipe-separated):
 *   Primary:        [flags]:<path>           e.g., g:/data, r:/primary, /app
 *   Directory:      m:<subdir>:<path>        e.g., m:logs:/var/log
 *   File:           f:<filename>:<path>      e.g., f:config.yaml:/etc/app.yaml
 *   Component ref:  <number>:<path>          e.g., 0:/shared
 *   Component dir:  c:<number>:<subdir>:<path>
 *   Component file: cf:<number>:<filename>:<path>
 *
 * Strict: throws on any string the production mount parser or volume
 * constructor rejects (sync flags off the primary segment, component
 * references that are not strictly lower-index, malformed arities, invalid
 * paths and names, duplicate destinations). An absent/empty containerData is
 * not malformed - early specs omit it - and synthesizes the default mount.
 *
 * @param {string} containerData - The raw containerData string
 * @param {number} hdd - The hdd value (becomes sizeGb)
 * @param {string[]} composeNames - Names of compose components (for index→name resolution)
 * @param {number} ownIndex - This component's index in the compose array (reference rule)
 * @returns {ParsedContainerData}
 */
export function parseContainerData(containerData, hdd, composeNames, ownIndex) {
  if (!Number.isInteger(ownIndex) || ownIndex < 0) {
    throw new Error('parseContainerData requires the component\'s own compose index');
  }
  /** @type {string[]} */
  const warnings = [];

  if (!containerData || containerData.trim() === '') {
    return {
      persistentStorage: {
        sizeGb: hdd,
        rootFsGb: 10,
        mounts: { '/data': { source: PRIMARY_SOURCE, destination: '/data' } },
        crossComponentMounts: {},
        sync: null,
      },
      warnings,
    };
  }

  const parsedSegments = containerData.split('|').map(
    (segment, index) => parseSegment(segment.trim(), index, ownIndex, composeNames),
  );

  // Two explicit m:/f: names colliding is the user's error. The primary's own
  // name cannot collide with one: it is refused as an explicit name.
  const explicitSources = new Set();
  for (const parsed of parsedSegments) {
    if (!parsed.mount || !parsed.explicitName) continue;
    if (explicitSources.has(parsed.mount.source)) {
      throw new Error(`Duplicate subdirectory/filename found: ${parsed.mount.source}`);
    }
    explicitSources.add(parsed.mount.source);
  }

  /** @type {Record<string, LegacyMount>} */
  const mounts = {};
  /** @type {Record<string, LegacyCrossMount>} */
  const crossComponentMounts = {};
  /** @type {SyncModeName|null} */
  let syncMode = null;
  const seenDestinations = new Set();
  /** @param {string} dest */
  const trackDestination = (dest) => {
    if (seenDestinations.has(dest)) {
      throw new Error(`Duplicate container paths found: ${dest}`);
    }
    seenDestinations.add(dest);
  };

  /** @type {string[]} */
  const unsyncedSources = [];
  for (const parsed of parsedSegments) {
    if (parsed.syncMode) {
      syncMode = parsed.syncMode;
    }
    if (parsed.unsyncedSource) {
      unsyncedSources.push(parsed.unsyncedSource);
    }
    if (parsed.mount) {
      const mount = parsed.mount;
      mount.destination = canonicalizeDestination(mount.destination);
      trackDestination(mount.destination);
      mounts[mount.destination] = mount;
    }
    if (parsed.crossMount) {
      parsed.crossMount.destination = canonicalizeDestination(parsed.crossMount.destination);
      trackDestination(parsed.crossMount.destination);
      crossComponentMounts[parsed.crossMount.destination] = parsed.crossMount;
    }
  }

  const persistentStorage = {
    sizeGb: hdd,
    rootFsGb: 10,
    mounts,
    crossComponentMounts,
    // Anchored, so the pattern names that directory at the volume root and
    // nothing deeper that shares its name. Derived from the spec, so every node
    // computes the same set. A component that replicates nothing has nothing to
    // exclude from, and the mounts stand alone.
    sync: syncMode
      ? { mode: syncMode, exclude: unsyncedSources.map((name) => `/${name}`) }
      : null,
  };

  return { persistentStorage, warnings };
}

/**
 * Parse a single pipe-separated segment. Position-aware: sync flags are only
 * legal on the primary (index 0) segment, component references only on
 * additional segments.
 *
 * @param {string} segment
 * @param {number} index - its position in the string
 * @param {number} ownIndex - the component's position in the compose
 * @param {string[]} composeNames
 * @returns {ParsedSegment}
 */
function parseSegment(segment, index, ownIndex, composeNames) {
  if (!segment) {
    throw new Error(`Invalid mount definition at index ${index}`);
  }
  /** @type {ParsedSegment} */
  const result = {};

  // Primary mount: [flags]:<path>  e.g., g:/data, r:/primary, /app
  if (index === 0) {
    const { syncMode, mountPath } = splitPrimarySegment(segment);
    if (mountPath.includes(':')) {
      throw new Error(`Invalid primary mount syntax: ${segment}`);
    }
    assertValidMountPath(mountPath);
    if (syncMode) {
      result.syncMode = syncMode;
    }
    result.mount = { source: PRIMARY_SOURCE, destination: mountPath };
    return result;
  }

  const parts = segment.split(':');
  // split yields at least one part
  const kind = present(parts[0], "a containerData segment's first part");

  // Component reference: <number>:<path>  e.g., 0:/shared
  if (/^\d+$/.test(kind)) {
    if (parts.length !== 2) {
      throw new Error(`Invalid component reference syntax: ${segment}`);
    }
    const [, destination = ''] = parts;
    const refIndex = parseInt(kind, 10);
    assertReferencedIndexIsLower(refIndex, ownIndex);
    assertValidMountPath(destination);
    // Below ownIndex, so a position in composeNames.
    const sourceComponent = present(composeNames[refIndex], 'the component a mount reference names');
    result.crossMount = { sourceComponent, source: PRIMARY_SOURCE, destination };
    return result;
  }

  // Directory mount m:<subdir>:<path>, file mount f:<filename>:<path>, and
  // local directory mount ml:<subdir>:<path> - the same mount, declared not to
  // replicate. A legacy component's volume root IS its syncthing folder, so
  // every other form is replicated per instance; `ml:` is how a spec says this
  // part is scratch. v9 says the same thing as a pattern in
  // `persistentStorage.sync.exclude`, which is what it converts to.
  if (kind === 'm' || kind === 'f' || kind === 'ml') {
    if (parts.length !== 3) {
      const kinds = { m: 'directory', f: 'file', ml: 'local directory' };
      const placeholder = kind === 'f' ? '<filename>' : '<subdir>';
      throw new Error(`Invalid ${kinds[kind]} mount syntax: ${segment}. Expected ${kind}:${placeholder}:<path>`);
    }
    const [, source = '', destination = ''] = parts;
    assertValidSubdirOrFilename(source);
    assertValidMountPath(destination);
    result.mount = { source, destination };
    if (kind === 'f') {
      result.mount.type = 'file';
    }
    if (kind === 'ml') {
      assertLiteralIgnoreName(source);
      result.unsyncedSource = source;
    }
    result.explicitName = true;
    return result;
  }

  // Component dir c:<number>:<subdir>:<path> / file cf:<number>:<filename>:<path>
  if (kind === 'c' || kind === 'cf') {
    if (parts.length !== 4) {
      const description = kind === 'c' ? 'component directory' : 'component file';
      throw new Error(`Invalid ${description} mount syntax: ${segment}. Expected ${kind}:<number>:<subdir>:<path>`);
    }
    const [, ref = '', source = '', destination = ''] = parts;
    const refIndex = parseInt(ref, 10);
    if (Number.isNaN(refIndex) || refIndex < 0) {
      throw new Error(`Invalid component index in: ${segment}`);
    }
    assertReferencedIndexIsLower(refIndex, ownIndex);
    assertValidSubdirOrFilename(source);
    assertValidMountPath(destination);
    result.crossMount = { sourceComponent: present(composeNames[refIndex], 'the component a mount reference names'), source, destination };
    if (kind === 'cf') {
      result.crossMount.type = 'file';
    }
    return result;
  }

  throw new Error(`Unknown mount syntax at index ${index}: ${segment}`);
}
