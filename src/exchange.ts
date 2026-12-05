import type { Rate } from './purchase.ts';

type Pair = {
  currencyCodeA: number;
  currencyCodeB: number;
  date: number;
  rateBuy?: number;
  rateSell?: number;
  rateCross?: number;
};
type Nbu = { cc: string; r030: number; rate_per_unit: number; exchangedate: string };
export const isoNumber: Record<string, number> = {
  EUR: 978,
  UAH: 980,
  USD: 840,
  PLN: 985,
  GBP: 826,
  CHF: 756,
  CZK: 203,
  CAD: 124,
  AUD: 36,
  JPY: 392,
  SEK: 752,
  NOK: 578,
  DKK: 208,
  HUF: 348,
  RON: 946,
  CNY: 156,
  BGN: 975,
  TRY: 949,
  ISK: 352,
  INR: 356,
  GEL: 981,
  ILS: 376,
  SGD: 702,
  THB: 764,
  AED: 784,
  KWD: 414,
  KZT: 398,
  MDL: 498,
  MXN: 484,
  KRW: 410,
  HKD: 344,
};
export const isoCode = (code: number) => Object.keys(isoNumber).find((key) => isoNumber[key] === code);
const positive = (value: number | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;
function edge(pairs: Pair[], from: number, to: number) {
  for (const pair of pairs) {
    if (!positive(pair.date)) continue;
    if (pair.currencyCodeA === from && pair.currencyCodeB === to) {
      const rate = positive(pair.rateBuy) ? pair.rateBuy : pair.rateCross;
      if (positive(rate)) return { rate, date: pair.date };
    }
    if (pair.currencyCodeB === from && pair.currencyCodeA === to) {
      const rate = positive(pair.rateSell) ? pair.rateSell : pair.rateCross;
      if (positive(rate)) return { rate: 1 / rate, date: pair.date };
    }
  }
  return null;
}
function monoRate(pairs: Pair[], code: number, now: Date) {
  const recent = pairs.filter(
    (pair) => pair.date * 1000 <= now.getTime() + 60_000 && pair.date * 1000 > now.getTime() - 24 * 3600_000,
  );
  const direct = edge(recent, code, 978);
  if (direct) return direct;
  if (code === 980) return null;
  const first = edge(recent, code, 980),
    second = edge(recent, 980, 978);
  return first && second ? { rate: first.rate * second.rate, date: Math.min(first.date, second.date) } : null;
}
async function array<T>(url: string): Promise<T[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9_000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error('rates');
    const data = await res.json();
    if (!Array.isArray(data)) throw new Error('rates');
    return data;
  } finally {
    clearTimeout(timer);
  }
}
let cached: { obtained: number; rows: Pair[] } | undefined;
let ongoing: Promise<Pair[]> | undefined;
async function pairs() {
  if (cached && Date.now() - cached.obtained < 60_000) return cached.rows;
  // A failure is remembered for a minute as an empty list: the NBU answers meanwhile, and monobank's public
  // limit is not hit again on every sync.
  ongoing ??= array<Pair>('https://api.monobank.ua/bank/currency')
    .catch(() => [] as Pair[])
    .then((rows) => {
      cached = { obtained: Date.now(), rows };
      return rows;
    })
    .finally(() => {
      ongoing = undefined;
    });
  return ongoing;
}
export class RateUnavailable extends Error {
  readonly unsupported: boolean;
  constructor(unsupported = false) {
    super(unsupported ? 'Для цієї валюти курс не знайдено.' : 'Курс тимчасово недоступний.');
    this.unsupported = unsupported;
  }
}
export async function exchangeRate(currency: string): Promise<Rate | null> {
  if (currency === 'EUR') return null;
  const rows = await pairs();
  const now = new Date();
  const code = isoNumber[currency];
  const mono = code && monoRate(rows, code, now);
  if (mono)
    return {
      source: 'monobank',
      eurPerUnit: mono.rate.toFixed(12),
      quotedAt: new Date(mono.date * 1000).toISOString(),
      convertedAt: now.toISOString(),
    };
  const kyiv = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Kyiv',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const day = kyiv.replaceAll('-', '');
  const fallback = await array<Nbu>(
    'https://bank.gov.ua/NBU_Exchange/exchange_site?start=' + day + '&end=' + day + '&json',
  ).catch(() => {
    throw new RateUnavailable();
  });
  const euro = fallback.find((item) => item.cc === 'EUR');
  const native = fallback.find((item) => item.cc === currency);
  if (!euro || !positive(euro.rate_per_unit)) throw new RateUnavailable();
  if (currency !== 'UAH' && (!native || !positive(native.rate_per_unit))) throw new RateUnavailable(true);
  return {
    source: 'NBU',
    eurPerUnit: ((currency === 'UAH' ? 1 : native!.rate_per_unit) / euro.rate_per_unit).toFixed(12),
    quotedAt: kyiv,
    convertedAt: new Date().toISOString(),
  };
}

/** The rate source as people read it: «НБУ», not the stored id. */
export const sourceName = (source: string) => (source === 'NBU' ? 'НБУ' : source);
/** «05.12.2026» for an NBU day, date and time for a monobank quote. */
export const quoteMoment = (quotedAt: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(quotedAt) ? quotedAt.split('-').reverse().join('.') : new Date(quotedAt).toLocaleString('uk-UA');
