export const reservation = 8_000;
export type Quota = { photos: number; updatedAt: string; retryUntil?: string; resetAt?: string };
export function estimatePhotos(requests: number, tokens: number, samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const typical = sorted.length < 5 ? 4_000 : sorted[Math.ceil(sorted.length * 0.75) - 1];
  return Math.max(0, Math.min(requests, Math.floor(tokens / Math.max(typical, 2048))));
}
