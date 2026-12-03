import path from 'node:path';
import { SyncMode, isPlatformVolumeEntry } from '@runonflux/flux-spec';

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
 * @returns {{syncMode: string|null, mountPath: string}}
 */
function splitPrimarySegment(segment) {
  const match = segment.match(/^([grs]):(.*)$/);
  return match
    ? { syncMode: SYNC_FLAG_MODES[match[1]], mountPath: match[2] }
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
 * @returns {string|null} a SyncMode value
 */
export function declaredSyncMode(containerData) {
  const primary = String(containerData ?? '').split('|')[0].trim();
  return splitPrimarySegment(primary).syncMode;
}

// Rejection rules and messages below mirror the production mount parser and
// volume constructor. A string this parser accepts must also install on every
// legacy node: a lenient parser turns the nodes running it into the only
// place invalid specs can land (the network spawner keeps offering a spec
// until somebody accepts it).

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
 * @returns {{ persistentStorage: Object, warnings: string[] }}
 */
export function parseContainerData(containerData, hdd, composeNames, ownIndex) {
  if (!Number.isInteger(ownIndex) || ownIndex < 0) {
    throw new Error('parseContainerData requires the component\'s own compose index');
  }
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

  const mounts = {};
  const crossComponentMounts = {};
  let syncMode = null;
  const seenDestinations = new Set();
  const trackDestination = (dest) => {
    if (seenDestinations.has(dest)) {
      throw new Error(`Duplicate container paths found: ${dest}`);
    }
    seenDestinations.add(dest);
  };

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
 */
function parseSegment(segment, index, ownIndex, composeNames) {
  if (!segment) {
    throw new Error(`Invalid mount definition at index ${index}`);
  }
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

  // Component reference: <number>:<path>  e.g., 0:/shared
  if (/^\d+$/.test(parts[0])) {
    if (parts.length !== 2) {
      throw new Error(`Invalid component reference syntax: ${segment}`);
    }
    const refIndex = parseInt(parts[0], 10);
    assertReferencedIndexIsLower(refIndex, ownIndex);
    assertValidMountPath(parts[1]);
    const sourceComponent = composeNames[refIndex];
    result.crossMount = { sourceComponent, source: PRIMARY_SOURCE, destination: parts[1] };
    return result;
  }

  // Directory mount m:<subdir>:<path>, file mount f:<filename>:<path>, and
  // local directory mount ml:<subdir>:<path> - the same mount, declared not to
  // replicate. A legacy component's volume root IS its syncthing folder, so
  // every other form is replicated per instance; `ml:` is how a spec says this
  // part is scratch. v9 says the same thing as a pattern in
  // `persistentStorage.sync.exclude`, which is what it converts to.
  if (parts[0] === 'm' || parts[0] === 'f' || parts[0] === 'ml') {
    if (parts.length !== 3) {
      const kinds = { m: 'directory', f: 'file', ml: 'local directory' };
      const placeholder = parts[0] === 'f' ? '<filename>' : '<subdir>';
      throw new Error(`Invalid ${kinds[parts[0]]} mount syntax: ${segment}. Expected ${parts[0]}:${placeholder}:<path>`);
    }
    assertValidSubdirOrFilename(parts[1]);
    assertValidMountPath(parts[2]);
    result.mount = { source: parts[1], destination: parts[2] };
    if (parts[0] === 'f') {
      result.mount.type = 'file';
    }
    if (parts[0] === 'ml') {
      result.unsyncedSource = parts[1];
    }
    result.explicitName = true;
    return result;
  }

  // Component dir c:<number>:<subdir>:<path> / file cf:<number>:<filename>:<path>
  if (parts[0] === 'c' || parts[0] === 'cf') {
    if (parts.length !== 4) {
      const kind = parts[0] === 'c' ? 'component directory' : 'component file';
      throw new Error(`Invalid ${kind} mount syntax: ${segment}. Expected ${parts[0]}:<number>:<subdir>:<path>`);
    }
    const refIndex = parseInt(parts[1], 10);
    if (Number.isNaN(refIndex) || refIndex < 0) {
      throw new Error(`Invalid component index in: ${segment}`);
    }
    assertReferencedIndexIsLower(refIndex, ownIndex);
    assertValidSubdirOrFilename(parts[2]);
    assertValidMountPath(parts[3]);
    result.crossMount = { sourceComponent: composeNames[refIndex], source: parts[2], destination: parts[3] };
    if (parts[0] === 'cf') {
      result.crossMount.type = 'file';
    }
    return result;
  }

  throw new Error(`Unknown mount syntax at index ${index}: ${segment}`);
}
