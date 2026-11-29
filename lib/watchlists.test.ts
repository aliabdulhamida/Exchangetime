import { expect, it } from 'vitest';

import { serializeCsv } from './csv-export';
import {
  addWatchlistTicker,
  readWatchlists,
  toggleWatchlistComparison,
  visibleWatchlistEntries,
  watchlistCsvRows,
} from './watchlists';
import { comparisonUrl } from '../components/exchangetime/product-model';

it('keeps selection order and gives the first watchlist symbol the first comparison slot', () => {
  const first = toggleWatchlistComparison([], 'EUNL.DE');
  const pair = toggleWatchlistComparison(first, '^GSPC');
  const url = new URL(comparisonUrl(pair[0], pair[1]), 'https://example.com');

  expect(url.searchParams.get('symbol')).toBe('EUNL.DE');
  expect(url.searchParams.get('against')).toBe('^GSPC');
  expect(toggleWatchlistComparison(pair, 'SXR8.DE')).toBe(pair);
});

it('lets the user remove a selection and append a replacement', () => {
  const remaining = toggleWatchlistComparison(['AAA', 'BBB'], 'AAA');
  expect(remaining).toEqual(['BBB']);
  expect(toggleWatchlistComparison(remaining, 'CCC')).toEqual(['BBB', 'CCC']);
});

it('adds a normalized ticker only to the active watchlist and rejects duplicates within it', () => {
  const lists = [
    { id: 'first', title: 'First', items: [{ ticker: 'EUNL.DE' }] },
    { id: 'second', title: 'Second', items: [{ ticker: '^GSPC' }] },
  ];
  const added = addWatchlistTicker(lists, 'second', ' eunl.de ');

  expect(added?.[0]).toBe(lists[0]);
  expect(added?.[1].items.map(({ ticker }) => ticker)).toEqual(['^GSPC', 'EUNL.DE']);
  expect(lists[1].items).toEqual([{ ticker: '^GSPC' }]);
  expect(addWatchlistTicker(added!, 'second', 'EUNL.DE')).toBeNull();
  expect(addWatchlistTicker(lists, 'missing', 'EUNL.DE')).toBeNull();
  expect(addWatchlistTicker(lists, 'second', 'Not a ticker')).toBeNull();
});

it('matches a mix of ticker and saved or reported name terms without accents or case sensitivity', () => {
  const lists = [{ id: 'main', title: 'Funds', items: [{ ticker: 'AAA' }] }];
  const raw = JSON.stringify(addWatchlistTicker(lists, 'main', 'EUNL.DE', '  Welt München ETF  '));
  const entries = readWatchlists({ getItem: () => raw })[0].items;
  const options = {
    sort: 'saved' as const,
    names: { AAA: 'Example Issuer' },
    changes: {},
    unavailable: [],
  };

  expect(visibleWatchlistEntries(entries, { ...options, query: ' EUNL  munchen ' })).toEqual([
    { ticker: 'EUNL.DE', name: 'Welt München ETF' },
  ]);
  expect(visibleWatchlistEntries(entries, { ...options, query: 'issuer example' })).toEqual([
    { ticker: 'AAA' },
  ]);
  expect(visibleWatchlistEntries(entries, { ...options, query: 'München index' })).toEqual([]);
});

it('puts missing or stale moves last in both sort directions and keeps equal moves in saved order', () => {
  const entries = ['STALE', 'BBB', 'AAA', 'FLAT', 'DOWN', 'MISSING'].map((ticker) => ({ ticker }));
  const options = {
    query: '',
    names: {},
    changes: { STALE: -99, BBB: 4, AAA: 4, FLAT: 0, DOWN: -5 },
    unavailable: ['STALE'],
  };
  const tickers = (sort: 'change' | 'losses') =>
    visibleWatchlistEntries(entries, { ...options, sort }).map(({ ticker }) => ticker);

  expect(tickers('change')).toEqual(['BBB', 'AAA', 'FLAT', 'DOWN', 'STALE', 'MISSING']);
  expect(tickers('losses')).toEqual(['DOWN', 'FLAT', 'BBB', 'AAA', 'STALE', 'MISSING']);
  expect(entries[0].ticker).toBe('STALE');
});

it('exports only visible entries in display order with numeric quotes, UTC timestamps and availability', () => {
  const entries = [
    { ticker: 'EXCLUDED' },
    { ticker: 'Z.L', name: 'Fund saved name' },
    { ticker: 'C', name: 'Fund new entry' },
    { ticker: 'B', name: 'Fund unavailable' },
    { ticker: '^A', name: 'Fund index' },
  ];
  const names = { 'Z.L': '=Fund "London"' };
  const unavailable = ['B', '^A'];
  const visible = visibleWatchlistEntries(entries, { query: 'fund', sort: 'ticker', names, changes: {}, unavailable });
  const rows = watchlistCsvRows(visible, {
    'Z.L': { price: 123.456789, unit: 'GBp', changePercent: -2.5, observedAt: '2026-11-27T16:30:00.000Z' },
    '^A': { price: 2500, unit: 'points', changePercent: 0, observedAt: undefined },
  }, names, unavailable);

  expect(rows.slice(1)).toEqual([
    ['^A', 'Fund index', 'points', 2500, 0, '', 'Stale'],
    ['B', 'Fund unavailable', '', '', '', '', 'Unavailable'],
    ['C', 'Fund new entry', '', '', '', '', 'Pending'],
    ['Z.L', '=Fund "London"', 'GBp', 123.456789, -2.5, '2026-11-27T16:30:00.000Z', 'Reported'],
  ]);
  expect(serializeCsv(rows)).toContain(`"Z.L","'=Fund ""London""","GBp","123.456789","-2.5","2026-11-27T16:30:00.000Z","Reported"`);
});
