/**
 * What the platform itself keeps at the root of a component's persistent
 * volume. Everything else in that root is the app's data.
 *
 * One definition, read by both rules that depend on it: a mount source cannot
 * take one of these names on any spec version, and an operation that handles
 * the app's data as a whole (backup, restore, a wipe) skips exactly these.
 *
 * - `backup`: where volume backups are staged and downloaded to.
 * - `.stfolder`, `.stignore`: syncthing's folder marker and ignore rules. The
 *   volume root is the folder syncthing replicates.
 * - `lost+found`: the filesystem's own recovery directory.
 * - `.flux-op`: the one directory file operations stage in; an entry inside
 *   it is named by its operation id.
 * - `io.runonflux`: platform-provisioned content the node regenerates (TLS
 *   material, atomic content slots), mirroring the reserved container path.
 *
 * A volume may also carry `.flux-op-<id>` directories at its root, an earlier
 * staging layout. Those are recognised by their exact shape, so a name an owner chose that merely starts
 * with the prefix stays theirs.
 */
export const PLATFORM_VOLUME_ENTRIES = Object.freeze([
  'backup', '.stfolder', '.stignore', 'lost+found', '.flux-op', 'io.runonflux',
]);

const OPERATION_ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/**
 * The legacy staging shape as a JSON Schema pattern over one whole name; the
 * schema refuses it as a mount source beside the fixed names above.
 */
export const LEGACY_STAGING_ENTRY_PATTERN = `^\\.flux-op-${OPERATION_ID}$`;

const legacyStagingEntry = new RegExp(LEGACY_STAGING_ENTRY_PATTERN);

/**
 * Whether one name at a component volume's root is the platform's.
 *
 * @param {string} name - a single path component, not a path
 * @returns {boolean}
 */
export function isPlatformVolumeEntry(name) {
  if (typeof name !== 'string' || !name) return false;
  return PLATFORM_VOLUME_ENTRIES.includes(name) || legacyStagingEntry.test(name);
}
