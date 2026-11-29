import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

import AssetComparison from '../components/exchangetime/asset-comparison';
import { backtestUrl, comparisonUrl } from '../components/exchangetime/product-model';
import type { MarketSeries } from '../components/exchangetime/use-market-series';
import BacktestTool from '../components/stock-market/backtest-tool';

const { navigation, marketSeries } = vi.hoisted(() => ({
  navigation: { params: new URLSearchParams() },
  marketSeries: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => navigation.params,
  useRouter: () => ({}),
}));
vi.mock('../components/exchangetime/use-market-series', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../components/exchangetime/use-market-series')>()),
  useMarketSeries: marketSeries,
}));

function series(length: number, step: number): MarketSeries {
  const timestamps = Array.from({ length }, (_, index) => Date.UTC(2025, 0, index + 1));
  return {
    timestamps,
    prices: timestamps.map((_, index) => 100 + index * step),
    observedAt: timestamps[timestamps.length - 1],
    fetchedAt: 0,
    currency: 'USD',
    name: 'Test instrument',
    instrumentType: 'INDEX',
    exchange: null,
  };
}

it('restores a shared annual comparison and calculates the percentage-point gap', () => {
  navigation.params = new URL(
    comparisonUrl('EURUSD=X', '^GSPC', '1y'),
    'https://example.com',
  ).searchParams;
  marketSeries.mockReturnValue({
    entries: { 'EURUSD=X': { data: series(240, 2) }, '^GSPC': { data: series(240, 1) } },
  });

  const html = renderToStaticMarkup(createElement(AssetComparison));

  expect(marketSeries).toHaveBeenLastCalledWith(['EURUSD=X', '^GSPC'], '1y');
  expect(html).toContain('aria-pressed="true">1 year');
  expect(html).toContain('240 shared dates');
  expect(html).toContain('+239.00 pp');
  expect(html).toContain('symbol=%5EGSPC&amp;profile=price');
});

it('rebases a shared five-session comparison on the first of six shared dates', () => {
  navigation.params = new URLSearchParams({ symbol: 'AAA', against: 'BBB', period: '5' });
  marketSeries.mockReturnValue({
    entries: { AAA: { data: series(30, 2) }, BBB: { data: series(30, 1) } },
  });

  const html = renderToStaticMarkup(createElement(AssetComparison));

  expect(marketSeries).toHaveBeenLastCalledWith(['AAA', 'BBB'], '3mo');
  expect(html).toContain('aria-pressed="true">5 sessions');
  expect(html).toContain('6 shared dates');
  expect(html).toContain('<td>2025-01-25</td><td>100.00</td><td>100.00</td>');
  expect(html).toContain(
    'view=BacktestTool&amp;start=2025-01-25&amp;end=2025-01-30&amp;currency=USD&amp;symbol=AAA&amp;symbol=BBB',
  );
});

it('keeps period switching and retry available when one annual series is unavailable', () => {
  navigation.params = new URLSearchParams({ symbol: 'AAA', against: 'BBB', period: '1y' });
  marketSeries.mockReturnValue({
    entries: { AAA: { data: series(240, 2) }, BBB: { error: 'Latest request failed' } },
  });

  const html = renderToStaticMarkup(createElement(AssetComparison));

  expect(html).toContain('Latest request unavailable for BBB');
  expect(html).toContain('>Retry</button>');
  expect(html).toContain('>3 months</button>');
  expect(html).not.toContain('compare-results');
});

it('adds an independent search trigger to each ticker field without changing prefilled comparisons', () => {
  navigation.params = new URLSearchParams({ symbol: 'AAPL' });
  marketSeries.mockReturnValue({ entries: {} });

  const html = renderToStaticMarkup(createElement(AssetComparison));

  expect(html).toContain('aria-label="Find first instrument"');
  expect(html).toContain('aria-label="Find comparison instrument"');
  expect(html).toMatch(
    /<input[^>]+name="symbol"[^>]+value="AAPL"|<input[^>]+value="AAPL"[^>]+name="symbol"/,
  );
  expect(html).toContain('name="against"');
  expect(html).toMatch(/<button[^>]*type="submit"[^>]*>Compare prices<\/button>/);
  expect(marketSeries).toHaveBeenLastCalledWith([], '3mo');
});

it('offers separate backtests for instruments with different quote currencies', () => {
  navigation.params = new URLSearchParams({ symbol: 'AAA', against: 'BBB' });
  marketSeries.mockReturnValue({
    entries: { AAA: { data: { ...series(30, 2), currency: 'EUR' } }, BBB: { data: series(30, 1) } },
  });
  const html = renderToStaticMarkup(createElement(AssetComparison));

  expect(html).toContain('currency=EUR&amp;symbol=AAA');
  expect(html).toContain('currency=USD&amp;symbol=BBB');
  expect(html).not.toContain('Backtest as portfolio');
});

it('prefills the backtest using the linked instruments, dates and quote currency', () => {
  navigation.params = new URL(
    backtestUrl(['EUNL.DE', '^GDAXI'], '2025-01-25', '2025-01-30', 'EUR'),
    'https://example.com',
  ).searchParams;
  const html = renderToStaticMarkup(createElement(BacktestTool));

  expect(html).toMatch(/<input[^>]*id="backtest-symbols"[^>]*value="EUNL.DE, \^GDAXI"/);
  expect(html).toMatch(/<input[^>]*id="backtest-start"[^>]*value="2025-01-25"/);
  expect(html).toMatch(/<input[^>]*id="backtest-end"[^>]*value="2025-01-30"/);
  expect(html).toContain('<option selected="">EUR</option>');
  expect(html).toContain('Weights % (Optional)');
});
