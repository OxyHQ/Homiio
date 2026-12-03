/**
 * Homiio's own backoff for reputation writes. The SDK retries inside one call
 * and caps each wait at seconds; CrowdSource answers 503 for as long as the
 * ledger is off, so the waiting that matters happens here.
 */
export function backoffMs(
  failures: number,
  limits: { readonly baseMs: number; readonly maxMs: number },
  random: () => number = Math.random,
): number {
  const ceiling = Math.min(limits.baseMs * 2 ** Math.max(0, failures - 1), limits.maxMs);
  // Half jitter: tasks that failed together do not come back together.
  return Math.round(ceiling * (0.5 + random() / 2));
}
