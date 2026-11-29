const BYTES_PER_GB = 1e9; // decimal GB — matches registry manifest sums and docker inspect .Size

/**
 * Whether a pulled image of `sizeBytes` fits within a component's `rootFsGb`.
 *
 * The domain rule: the image must not exceed the container root filesystem budget
 * (image + writable layer) the customer paid for. This returns a boolean — the
 * caller decides how to act on a miss (reject the submission at register/update,
 * roll back at install time). At runtime the budget is enforced as the XFS
 * project-quota StorageOpt = rootFsGb - measuredImageSize.
 *
 * @param {number} rootFsGb - root filesystem budget in GB (decimal)
 * @param {number} sizeBytes - image size in bytes
 * @returns {boolean} true when the image fits within the budget
 */
export function imageFitsRootFs(rootFsGb, sizeBytes) {
  return sizeBytes <= rootFsGb * BYTES_PER_GB;
}
