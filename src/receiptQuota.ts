import type { Quota } from '../supabase/functions/_shared/quota';

export type Capacity = { low: number; high: number };

const entries = (quota: Quota) =>
  (quota.schedule ?? [])
    .map((entry) => ({ at: Date.parse(entry.at), low: entry.low, high: entry.high }))
    .filter((entry) => Number.isFinite(entry.at))
    .sort((a, b) => a.at - b.at);

/** Capacity at a moment: the server's schedule moves on without a request as the 24-hour window releases photos. */
export function capacityAt(quota: Quota, now: number): Capacity {
  const schedule = entries(quota);
  if (!schedule.length) return { low: quota.low ?? quota.photos, high: quota.high ?? quota.photos };
  let current = schedule[0];
  for (const entry of schedule) if (entry.at <= now) current = entry;
  return { low: current.low, high: Math.max(current.low, current.high) };
}

/** The next moment the worst case grows, with the number of photos it adds. */
export function nextIncrease(quota: Quota, now: number) {
  const { low } = capacityAt(quota, now);
  const entry = entries(quota).find((row) => row.at > now && row.low > low);
  return entry && { at: entry.at, gain: entry.low - low };
}

/** The next moment the shown capacity changes, to refresh the label then. */
export function nextChange(quota: Quota, now: number) {
  return entries(quota).find((row) => row.at > now)?.at;
}

/** One cautious number, or a range when the spread is worth showing: at least 2 photos and 10 % of the worst case. */
export function formatCapacity({ low, high }: Capacity) {
  const spread = high - low;
  return spread >= 2 && spread >= low * 0.1 ? `${low}–${high}` : `щонайменше ${low}`;
}

/** «о 14:20», «об 11:05» (before a vowel), «завтра о 09:30». */
export function formatMoment(at: number, now: number) {
  const date = new Date(at);
  const time = date.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
  const preposition = date.getHours() === 11 ? 'об ' : 'о ';
  return (date.toDateString() === new Date(now).toDateString() ? '' : 'завтра ') + preposition + time;
}
