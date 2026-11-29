/**
 * Verdict from an app event's assessRenewal(): does this update leave the app's
 * content unchanged (a pure renewal/extension), or change it? Every node reaches
 * the same verdict, whatever keys it holds.
 *
 * Consumed by UpdatePolicy.extensionSignerPermitted() to decide whether a
 * usersToExtend (subscription-renewal) address may authorize the message.
 */
export const RenewalVerdict = Object.freeze({
  /** Content provably unchanged. v9: extend + matching contentHash; v1-8: ttl-only. */
  UNCHANGED: 'unchanged',
  /** Content changed, or not shown unchanged — not a pure renewal. */
  CHANGED: 'changed',
});
