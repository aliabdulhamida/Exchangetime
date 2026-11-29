import { expect, it } from 'vitest';

import { backtestQuotePeriod, readBacktestPreset } from './backtest-preset';

it('normalizes valid tickers and bounds the size of a linked portfolio', () => {
  const params = new URLSearchParams({ start: '2024-02-28', end: '2024-02-29', currency: 'EUR' });
  for (const symbol of [
    ' eUnL.DE ',
    'EUNL.DE',
    '^GDAXI',
    'EURUSD=X',
    'invalid/ticker',
    ...Array.from({ length: 25 }, (_, i) => `T${i}`),
  ])
    params.append('symbol', symbol);

  const preset = readBacktestPreset(params);

  expect(preset.symbols.slice(0, 4)).toEqual(['EUNL.DE', '^GDAXI', 'EURUSD=X', 'T0']);
  expect(preset.symbols).toHaveLength(25);
  expect(preset.dates).toEqual({ start: '2024-02-28', end: '2024-02-29' });
  expect(preset.currency).toBe('EUR');
});

it('rejects invalid date ranges and keeps pence distinct from pounds', () => {
  const params = new URLSearchParams({
    start: '2026-02-30',
    end: '2026-03-12',
    currency: 'GBp',
    symbol: 'VOD.L',
  });
  expect(readBacktestPreset(params)).toEqual({ symbols: ['VOD.L'] });
  expect(readBacktestPreset(null)).toEqual({ symbols: [] });
  expect(backtestQuotePeriod('2026-03-13', '2026-03-12')).toBeNull();
  expect(backtestQuotePeriod('', '2026-03-12')).toBeNull();
});

it('requests through the selected final UTC date for prices and dividends', () => {
  expect(backtestQuotePeriod('2024-02-28', '2024-02-29')).toEqual({
    period1: Date.UTC(2024, 1, 28) / 1000,
    period2: Date.UTC(2024, 2, 1) / 1000,
  });
});
