export const reservation = 8_000;
export type Quota = { photos: number; updatedAt: string; retryUntil?: string; resetAt?: string };

/** Tokens per photo assumed before any scan of the last 24 hours is known. */
export const assumedPhotoTokens = 4_000;
/** Scans after which the measured cost fully replaces the assumption. */
const warmup = 5;

/**
 * Photos left in the rolling 24-hour window: remaining tokens divided by the typical cost of a photo,
 * never more than the remaining requests. The typical cost moves from the assumption to the measured
 * 75th percentile one scan at a time, so the estimate changes smoothly instead of jumping after the
 * fifth scan (or back when old scans leave the window).
 */
export function estimatePhotos(requests: number, tokens: number, samples: number[]) {
  const sorted = samples.filter((value) => Number.isFinite(value) && value > 0).sort((a, b) => a - b);
  const measured = sorted.length ? sorted[Math.ceil(sorted.length * 0.75) - 1] : assumedPhotoTokens;
  const weight = Math.min(sorted.length, warmup) / warmup;
  // Blend photos per token, not tokens per photo, so every scan moves the count by a similar step.
  const typical = Math.max(1_000, 1 / ((1 - weight) / assumedPhotoTokens + weight / measured));
  return Math.max(0, Math.min(requests, Math.floor(tokens / typical)));
}
