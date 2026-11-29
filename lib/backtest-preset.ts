import { isPriceSymbol } from './asset-directory';

export const backtestCurrencies = ['USD', 'EUR', 'GBP', 'CHF', 'JPY'] as const;
export const maxBacktestTickers = 25;
export type BacktestCurrency = (typeof backtestCurrencies)[number];
export type BacktestQuotePeriod = { period1: number; period2: number };
export type BacktestPreset = {
  symbols: string[];
  dates?: { start: string; end: string };
  currency?: BacktestCurrency;
};

export function isBacktestCurrency(
  currency: string | null | undefined,
): currency is BacktestCurrency {
  return backtestCurrencies.some((code) => code === currency);
}

function utcDateSeconds(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const millis = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(millis) && new Date(millis).toISOString().startsWith(date + 'T')
    ? millis / 1000
    : null;
}

export function backtestQuotePeriod(start: string, end: string): BacktestQuotePeriod | null {
  const period1 = utcDateSeconds(start);
  const inclusiveEnd = utcDateSeconds(end);
  if (period1 === null || inclusiveEnd === null || period1 > inclusiveEnd) return null;
  // Yahoo's period2 is exclusive, while the backtest includes the selected end date.
  return { period1, period2: inclusiveEnd + 86400 };
}

export function readBacktestPreset(params: Pick<URLSearchParams, 'get' | 'getAll'> | null) {
  const symbols = [
    ...new Set(
      params
        ?.getAll('symbol')
        .map((symbol) => symbol.trim().toUpperCase())
        .filter(isPriceSymbol),
    ),
  ].slice(0, maxBacktestTickers);
  const start = params?.get('start') ?? '';
  const end = params?.get('end') ?? '';
  const currency = params?.get('currency');
  const preset: BacktestPreset = { symbols };
  if (backtestQuotePeriod(start, end)) preset.dates = { start, end };
  if (isBacktestCurrency(currency)) preset.currency = currency;
  return preset;
}
