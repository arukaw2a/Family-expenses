// Forecast of how many receipt photos the family can still recognise.
//
// The budget is the 24-hour window of the ledger: the worst case of every daily limit scheme, because a fixed
// daily reset or a refilling bucket never counts more usage than the last 24 hours and returns it no later.
// The cost of a photo is learnt from past attempts, failures included, so retakes are part of the cost.
// `low` holds with probability 90 % (the worst case shown to people) and `high` with 50 %.

export const reservation = 8_000;
export const bucket = 250;
export const halfLifeDays = 21;
/** Pessimistic pseudo-attempts for a family without history; their total weight equals five real attempts. */
export const prior = [3_000, 4_000, 5_000, 8_000];
export const priorWeight = 5;
export const lowLevel = 0.9;
export const highLevel = 0.5;
/** Buckets of one convolution: the step grows with large daily budgets so a status call stays cheap. */
const maxBuckets = 1_000;
const maxPhotos = 1_000;
const day = 86_400_000;

export type Attempt = { tokens: number; at: string; outcome: string };
export type Release = { at: string; tokens: number; requests: number };
export type Entry = { at: string; low: number; high: number };
export type Quota = {
  /** The worst case, kept for app versions that only read this field. */
  photos: number;
  low?: number;
  high?: number;
  updatedAt: string;
  retryUntil?: string;
  resetAt?: string;
  blockedUntil?: string;
  /** Capacity from `at` until the next entry, starting with the current one; covers the next 24 hours. */
  schedule?: Entry[];
};
export type Ledger = {
  requests: number;
  tokens: number;
  /** Signed: a scan may cost more than was left, and that debt delays the next releases. */
  requestHeadroom?: number;
  tokenHeadroom?: number;
  reserve?: number;
  history?: Attempt[];
  releases?: Release[];
  updatedAt: string;
  retryUntil?: string | null;
  resetAt?: string | null;
  blockedUntil?: string | null;
};

/** Bucket size for a budget: 250 tokens, coarser only when the budget would need more than 1000 buckets. */
export const unitFor = (maxBudget: number) => bucket * Math.max(1, Math.ceil(maxBudget / bucket / maxBuckets));

/** Probability of each cost in buckets of `unit` tokens, rounded up. Recent attempts weigh more. */
export function costModel(history: Attempt[], now: number, unit = bucket): number[] {
  const weights: number[] = [];
  const add = (tokens: number, weight: number) => {
    const index = Math.max(1, Math.ceil(tokens / unit));
    weights[index] = (weights[index] ?? 0) + weight;
  };
  for (const tokens of prior) add(tokens, priorWeight / prior.length);
  for (const attempt of history) {
    const at = Date.parse(attempt.at);
    if (attempt.outcome === 'limited' || !Number.isFinite(at) || !(attempt.tokens > 0)) continue;
    const age = Math.max(0, now - at) / day;
    add(attempt.tokens, 0.5 ** (age / halfLifeDays));
  }
  const total = weights.reduce((sum, value) => sum + (value ?? 0), 0);
  return Array.from(weights, (value) => (value ?? 0) / total);
}

/**
 * Answers how many photos fit into a budget. A scan starts only while the budget holds the reservation, so the
 * count is one more than the photos whose total cost fits into `budget - reserve`.
 */
export function planner(model: number[], reserve: number, maxBudget: number, maxRequests = maxPhotos, unit = bucket) {
  const limit = Math.max(0, Math.floor((maxBudget - reserve) / unit));
  // No count beyond the requests left is ever shown, so the convolution stops there.
  const lastCount = Math.max(0, Math.min(maxPhotos, maxRequests) - 1);
  const support = model.flatMap((p, cost) => (p > 0 ? [[cost, p] as const] : []));
  // cdf[m][x]: probability that m photos cost at most x buckets.
  const cdf: Float64Array[] = [];
  let mass = new Float64Array(limit + 1);
  mass[0] = 1;
  for (let m = 0; m <= lastCount; m++) {
    const cumulative = new Float64Array(limit + 1);
    let sum = 0;
    for (let x = 0; x <= limit; x++) cumulative[x] = sum += mass[x];
    cdf.push(cumulative);
    if (sum < highLevel) break;
    const next = new Float64Array(limit + 1);
    for (let x = 0; x <= limit; x++) {
      if (!mass[x]) continue;
      for (const [cost, p] of support) {
        if (x + cost > limit) break;
        next[x + cost] += mass[x] * p;
      }
    }
    mass = next;
  }
  const photos = (allowed: number, level: number) => {
    let m = 0;
    while (m + 1 < cdf.length && cdf[m + 1][allowed] >= level - 1e-9) m++;
    return m + 1;
  };
  return (budget: number, requests: number) => {
    if (budget < reserve || requests <= 0) return { low: 0, high: 0 };
    const allowed = Math.min(limit, Math.floor((budget - reserve) / unit));
    return {
      low: Math.min(requests, maxPhotos, photos(allowed, lowLevel)),
      high: Math.min(requests, maxPhotos, photos(allowed, highLevel)),
    };
  };
}

/** Builds the response for the app from the ledger state. */
export function forecast(data: Ledger, now = Date.parse(data.updatedAt)): Quota {
  const reserve = Math.max(reservation, data.reserve ?? reservation);
  const blocked = data.blockedUntil ? Date.parse(data.blockedUntil) : 0;
  const releases = (data.releases ?? [])
    .map((row) => ({ at: Date.parse(row.at), tokens: Math.max(0, row.tokens), requests: Math.max(0, row.requests) }))
    // A release at `now` or earlier is still counted as used by the ledger.
    .filter((row) => Number.isFinite(row.at) && row.at > now)
    .sort((a, b) => a.at - b.at);
  const moments = [now, ...releases.map((row) => row.at), blocked].filter((at) => at >= now && at <= now + day);
  const unique = [...new Set(moments)].sort((a, b) => a - b);
  const state = (at: number) => {
    let tokens = data.tokenHeadroom ?? data.tokens;
    let requests = data.requestHeadroom ?? data.requests;
    for (const row of releases) {
      if (row.at > at) break;
      tokens += row.tokens;
      requests += row.requests;
    }
    return at < blocked ? { tokens: 0, requests: 0 } : { tokens: Math.max(0, tokens), requests: Math.max(0, requests) };
  };
  const budgets = unique.map(state);
  const maxBudget = Math.max(0, ...budgets.map((row) => row.tokens));
  const unit = unitFor(maxBudget);
  const maxRequests = Math.max(0, ...budgets.map((row) => row.requests));
  const count = planner(costModel(data.history ?? [], now, unit), reserve, maxBudget, maxRequests, unit);
  const schedule: Entry[] = [];
  unique.forEach((at, index) => {
    const { low, high } = count(budgets[index].tokens, budgets[index].requests);
    const last = schedule[schedule.length - 1];
    if (!last || last.low !== low || last.high !== high) schedule.push({ at: new Date(at).toISOString(), low, high });
  });
  const current = schedule[0] ?? { low: 0, high: 0 };
  return {
    photos: current.low,
    low: current.low,
    high: current.high,
    updatedAt: data.updatedAt,
    retryUntil: data.retryUntil ?? undefined,
    resetAt: data.resetAt ?? undefined,
    blockedUntil: data.blockedUntil ?? undefined,
    schedule,
  };
}
