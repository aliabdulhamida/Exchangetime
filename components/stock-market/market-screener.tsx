'use client';

import { AlertCircle, RefreshCw, X } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { comparisonUrl, researchUrl, workspaceUrl } from '@/components/exchangetime/product-model';
import RecordError from '@/components/exchangetime/record-error';
import { useLocalRecords } from '@/components/exchangetime/use-local-records';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { downloadCsv } from '@/lib/csv-export';
import { filterMarketRows, savedScreensSchema, valuationMeasures, type Measure, type SavedScreen, type ScreenerRow, type Trend } from '@/lib/market-screen';
import { formatQuote } from '@/lib/research-history';

type ScreenerKey = 'gainers' | 'losers' | 'movers' | 'mostActive';

type ScreenerList = {
  title: string;
  description: string;
  asOf: number | null;
  rows: ScreenerRow[];
};

type ScreenerPayload = {
  unavailable?: ScreenerKey[];
  fetchedAt: string;
  source: 'yahoo';
  lists: Record<ScreenerKey, ScreenerList>;
};

const TAB_ORDER: ScreenerKey[] = ['gainers', 'losers', 'movers', 'mostActive'];
const listNames: Record<ScreenerKey, string> = { gainers: 'Gainers', losers: 'Losers', movers: 'Movers', mostActive: 'Most active' };
const REFRESH_INTERVAL_MS = 3 * 60 * 1000;

function formatAsOf(unixSeconds: number | null): string {
  if (!unixSeconds || !Number.isFinite(unixSeconds)) return 'As of: -';
  const date = new Date(unixSeconds * 1000);
  if (Number.isNaN(date.getTime())) return 'As of: -';
  return `As of: ${date.toLocaleString()}`;
}

function formatFetchedAt(iso: string | null): string {
  if (!iso) return 'Updated: -';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Updated: -';
  return `Updated: ${date.toLocaleString()}`;
}

function formatCompactNumber(value: number | null | undefined, digits = 2): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '-';
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000_000) return `${(value / 1_000_000_000_000).toFixed(digits)}T`;
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(digits)}B`;
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(digits)}M`;
  if (abs >= 1_000) return `${(value / 1_000).toFixed(digits)}K`;
  return value.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  });
}

function formatPrice(value: number | null, currency: string | null): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '-';
  return formatQuote(value, currency ?? undefined);
}

function formatSignedPrice(value: number | null, currency: string | null): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '-';
  const sign = value >= 0 ? '+' : '-';
  return `${sign}${formatPrice(Math.abs(value), currency)}`;
}

function formatSignedPercent(value: number | null): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '-';
  const sign = value >= 0 ? '+' : '-';
  return `${sign}${Math.abs(value).toFixed(2)}%`;
}

function formatRelativeVolume(volume: number | null, averageVolume: number | null): string {
  if (
    typeof volume !== 'number' ||
    !Number.isFinite(volume) ||
    typeof averageVolume !== 'number' ||
    !Number.isFinite(averageVolume) ||
    averageVolume <= 0
  ) {
    return '-';
  }
  const ratio = volume / averageVolume;
  return `${ratio.toFixed(ratio >= 10 ? 1 : 2)}x`;
}

function toneClass(value: number | null): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'text-muted-foreground';
  if (value > 0) return 'text-emerald-600 dark:text-emerald-400';
  if (value < 0) return 'text-rose-600 dark:text-rose-400';
  return 'text-foreground';
}

function isPayload(value: any): value is ScreenerPayload {
  return (
    value &&
    typeof value === 'object' &&
    value.lists &&
    typeof value.lists === 'object' &&
    typeof value.fetchedAt === 'string' && Number.isFinite(Date.parse(value.fetchedAt)) &&
    (value.unavailable === undefined || (Array.isArray(value.unavailable) && value.unavailable.every((key: ScreenerKey) => TAB_ORDER.includes(key)))) &&
    TAB_ORDER.every(key => {
      const list = value.lists[key];
      return list && typeof list.title === 'string' && Array.isArray(list.rows) &&
        list.rows.every((row: any) => row && typeof row.symbol === 'string' && typeof row.name === 'string' &&
          ['price', 'change', 'changePercent', 'volume', 'averageVolume', 'marketCap', 'regularMarketTime', 'twoHundredDayAverage', ...Object.keys(valuationMeasures)]
            .every(field => row[field] == null || (typeof row[field] === 'number' && Number.isFinite(row[field]))));
    })
  );
}

export default function MarketScreener() {
  const [payload, setPayload] = useState<ScreenerPayload | null>(null);
  const [activeTab, setActiveTab] = useState<ScreenerKey>('gainers');
  const [query, setQuery] = useState('');
  const [minVolume, setMinVolume] = useState<SavedScreen['volume']>('0');
  const [minRelative, setMinRelative] = useState<SavedScreen['relative']>('0');
  const [order, setOrder] = useState<SavedScreen['order']>('provider');
  const [measure, setMeasure] = useState<Measure>('trailingPE');
  const [ceiling, setCeiling] = useState('');
  const [trend, setTrend] = useState<Trend>('any');
  const {records: saved, save, error: storageError, ready} = useLocalRecords('et.screens.v1', savedScreensSchema);
  const [name, setName] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);

  const fetchData = useCallback(async (silent = false) => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    let timedOut = false;
    const timer = window.setTimeout(() => {timedOut = true; controller.abort();}, 20000);
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    try {
      const response = await fetch('/api/market-screener?count=25', { cache: 'no-store', signal: controller.signal });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data?.details || data?.error || 'Unable to load market screener data.');
      }

      if (!isPayload(data)) {
        throw new Error('Invalid market screener response payload.');
      }

      if (controller.signal.aborted) return;
      setPayload(data);
      setError(null);
    } catch (err: any) {
      if (request.current === controller) setError(timedOut ? 'The request timed out. Try refreshing.' : String(err?.message || err || 'Failed to load market screener data.'));
    } finally {
      window.clearTimeout(timer);
      if (request.current !== controller) return;
      request.current = null;
      if (silent) {
        setRefreshing(false);
      } else {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void fetchData(false);
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void fetchData(true);
    }, REFRESH_INTERVAL_MS);
    return () => {window.clearInterval(interval); request.current?.abort(); request.current = null;};
  }, [fetchData]);

  const activeList = useMemo(() => {
    if (!payload) return null;
    return payload.lists[activeTab] || null;
  }, [activeTab, payload]);

  const filteredRows = useMemo(() => {
    if (!activeList) return [];
    return filterMarketRows(activeList.rows, {query, volume: minVolume, relative: minRelative, order, measure, ceiling, trend});
  }, [activeList, query, minVolume, minRelative, order, measure, ceiling, trend]);

  const fetchedAtText = formatFetchedAt(payload?.fetchedAt || null);
  const asOfText = formatAsOf(activeList?.asOf || null);
  const chips = [
    ...(query.trim() ? [{label: 'Search: ' + query.trim(), clear: () => setQuery('')}] : []),
    ...(minVolume !== '0' ? [{label: 'Volume ≥ ' + formatCompactNumber(Number(minVolume), 0), clear: () => setMinVolume('0')}] : []),
    ...(minRelative !== '0' ? [{label: 'Relative volume ≥ ' + minRelative + '×', clear: () => setMinRelative('0')}] : []),
    ...(ceiling !== '' ? [{label: valuationMeasures[measure] + ' ≤ ' + ceiling, clear: () => setCeiling('')}] : []),
    ...(trend !== 'any' ? [{label: (trend === 'above' ? 'Above' : 'Below') + ' 200-day average', clear: () => setTrend('any')}] : []),
  ];
  const criteria = chips.length;
  const invalidCeiling = ceiling !== '' && (!Number.isFinite(Number(ceiling)) || Number(ceiling) <= 0);
  function resetFilters() {
    setQuery(''); setMinVolume('0'); setMinRelative('0'); setCeiling(''); setTrend('any');
    setOrder('provider'); setMeasure('trailingPE'); setName(''); setNotice('');
  }
  const emptyText = !payload || payload.unavailable?.includes(activeTab) ? 'This feed is unavailable. Try refreshing.'
    : !activeList?.rows.length ? 'The provider returned no stocks in this list.' : 'No stocks match these filters.';

  return (
    <div className="screener-workspace terminal-panel p-5">
      <div className="mb-3 overflow-x-auto pb-1">
        <div className="flex w-max min-w-full gap-2">
          {TAB_ORDER.map((key) => {
            const isActive = activeTab === key;
            const title = listNames[key];
            return (
              <button
                key={key}
                type="button"
                aria-pressed={isActive}
                onClick={() => setActiveTab(key)}
                className={`whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition sm:px-3 sm:text-sm ${
                  isActive
                    ? 'border-foreground bg-foreground text-background'
                    : 'border-border/70 bg-background/50 text-foreground hover:border-border hover:bg-muted/40'
                }`}
              >
                {title}
              </button>
            );
          })}
        </div>
      </div>

      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <Input
            value={query}
            aria-label="Filter by symbol or company"
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter by symbol or company"
            className="h-9 w-full rounded-lg border-border/70 bg-background/70 text-sm sm:w-72"
          />
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => fetchData(true)}
            disabled={loading || refreshing}
            className="h-9 w-9 shrink-0 rounded-lg"
            aria-label="Refresh screener"
            title="Refresh screener"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </div>

      <details className="screen-filters">
        <summary>Filters & order <span>{criteria ? criteria + ' active' : 'Edit'}</span></summary>
        <div className="screen-fields">
        <label>
          Minimum volume
          <select
            className="et-tool-select"
            value={minVolume}
            onChange={(event) => setMinVolume(event.target.value as SavedScreen['volume'])}
          >
            <option value="0">Any volume</option>
            <option value="1000000">1M shares</option>
            <option value="10000000">10M shares</option>
          </select>
        </label>
        <label>
          Relative volume
          <select
            className="et-tool-select"
            value={minRelative}
            onChange={(event) => setMinRelative(event.target.value as SavedScreen['relative'])}
          >
            {['0', '1', '2', '3'].map((value) => (
              <option key={value} value={value}>
                {value === '0' ? 'Any ratio' : value + '× or higher'}
              </option>
            ))}
          </select>
        </label>
        <label>
          Sort by
          <select
            className="et-tool-select"
            value={order}
            onChange={(event) => setOrder(event.target.value as SavedScreen['order'])}
          >
            <option value="provider">Provider rank</option>
            <option value="volume">Highest volume</option>
            <option value="move">Largest absolute move</option>
          </select>
        </label>
        <label>Valuation measure
          <select className="et-tool-select" value={measure} onChange={event => setMeasure(event.target.value as Measure)}>
            {Object.entries(valuationMeasures).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <label>Maximum multiple
          <input className="terminal-input" type="number" min="0" step="any" placeholder="No limit" value={ceiling} aria-invalid={invalidCeiling} aria-describedby={invalidCeiling ? 'screen-ceiling-error' : undefined} onChange={event => setCeiling(event.target.value)} />
        </label>
        <label>Price vs. 200-day average
          <select className="et-tool-select" value={trend} onChange={event => setTrend(event.target.value as Trend)}>
            <option value="any">Any trend</option><option value="above">Above average</option><option value="below">Below average</option>
          </select>
        </label>
        </div>
        <button className="terminal-button" type="button" onClick={resetFilters}>Reset filters & order</button>
      </details>
      {chips.length > 0 && <div className="screen-active-filters" aria-label="Active screener filters">
        {chips.map(chip => <button type="button" key={chip.label} onClick={chip.clear} aria-label={'Remove filter: ' + chip.label}>
          {chip.label}<X size={13} aria-hidden="true" />
        </button>)}
        <button type="button" className="screen-clear" onClick={resetFilters}>Clear all</button>
      </div>}
      {invalidCeiling && <p id="screen-ceiling-error" role="alert" className="mb-3 text-sm text-destructive">Enter a maximum multiple greater than zero.</p>}
      <details className="screen-saved mb-3 text-sm">
        <summary className="cursor-pointer">Saved screens ({saved.length})</summary>
        <form
          className="my-3 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const title = name.trim();
            if (!title) return;
            if (saved.some(item => item.name === title) && !window.confirm('Replace the saved screen “' + title + '”?')) return;
            if (save([
              ...saved.filter((item) => item.name !== title),
              {
                name: title,
                tab: activeTab,
                query,
                volume: minVolume,
                relative: minRelative,
                order,
                measure, ceiling, trend,
              },
            ])) setNotice('Saved ' + title + '.');
          }}
        >
          <Input
            aria-label="Screen name"
            placeholder="Screen name"
            maxLength={64}
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <Button type="submit" disabled={!ready || !!storageError || invalidCeiling || !name.trim()}>
            {saved.some((item) => item.name === name.trim()) ? 'Update' : 'Save'}
          </Button>
        </form>
        {saved.map((item) => (
          <div className="flex justify-between border-t py-2" key={item.name}>
            <button
              onClick={() => {
                setActiveTab(item.tab);
                setQuery(item.query);
                setMinVolume(item.volume);
                setMinRelative(item.relative);
                setOrder(item.order);
                setMeasure(item.measure ?? 'trailingPE');
                setCeiling(item.ceiling ?? '');
                setTrend(item.trend ?? 'any');
                setName(item.name);
                setNotice('Applied ' + item.name);
              }}
            >
              {item.name}
            </button>
            <button
              aria-label={'Remove ' + item.name}
              disabled={!!storageError}
              onClick={() => {
                if (window.confirm('Delete the saved screen “' + item.name + '”?') && save(saved.filter(entry => entry.name !== item.name)))
                  setNotice('Removed ' + item.name + '.');
              }}
            >
              Remove
            </button>
          </div>
        ))}
        <p role="status">{notice}</p>
      </details>
      {storageError && <RecordError message={storageError} />}
      {!!payload?.unavailable?.length && (
        <p role="status" className="mb-3 text-sm text-amber-300">
          Unavailable feeds: {payload.unavailable.map((key) => payload.lists[key].title).join(', ')}
          . Movers includes available feeds only.
        </p>
      )}

      <div className="screen-result-heading">
        <p role="status">{activeList ? filteredRows.length + ' of ' + activeList.rows.length + ' stocks' : 'Market-mover list'}</p>
        {filteredRows.length > 0 && <button type="button" className="terminal-button" onClick={() => downloadCsv('screen-' + activeTab + '.csv', [
          ['List', 'Fetched at', 'Symbol', 'Company', 'Currency', 'Price', 'Change (%)', 'Volume', valuationMeasures[measure]],
          ...filteredRows.map(row => [listNames[activeTab], payload?.fetchedAt ?? '', row.symbol, row.name, row.currency ?? '',
            row.price ?? '', row.changePercent ?? '', row.volume ?? '', row[measure] ?? '']),
        ])}>Export results</button>}
      </div>
      <details className="data-details mb-3"><summary>Yahoo Finance · Market movers only · May be delayed</summary>
        <p>{asOfText} · {fetchedAtText} · Refresh every 3 minutes. Filters cover this list, not the whole market. Valuation limits require a reported positive multiple.</p>
      </details>
      {error && (
        <Alert variant="destructive" className="mb-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4" />
            <span className="text-sm">
              {payload ? 'Refresh failed. Showing the last successful snapshot. ' : ''}
              {error}
            </span>
          </div>
        </Alert>
      )}

      <div className="md:hidden">
        <div className="screen-mobile-list">
          {loading && !payload ? (
            Array.from({ length: 6 }).map((_, index) => (
              <div
                key={`mobile-skeleton-${index}`}
                className="rounded-lg border border-border/60 bg-background/50 p-3"
              >
                <div className="h-4 w-24 animate-pulse rounded bg-muted/40" />
                <div className="mt-2 h-3 w-40 animate-pulse rounded bg-muted/40" />
                <div className="mt-3 h-9 w-full animate-pulse rounded bg-muted/40" />
              </div>
            ))
          ) : filteredRows.length > 0 ? (
            filteredRows.map((row) => (
              <div
                key={`${activeTab}-mobile-${row.symbol}`}
                className="rounded-lg border border-border/60 bg-background/50 p-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link
                      href={researchUrl(row.symbol)}
                      className="text-sm font-semibold text-foreground hover:underline focus-visible:outline-none focus-visible:underline"
                      aria-label={`Research ${row.symbol}`}
                    >
                      {row.symbol}
                    </Link>
                    <p className="mt-0.5 line-clamp-1 text-xs text-foreground">{row.name}</p>
                    <p className="mt-0.5 text-[10px] uppercase tracking-[0.08em] text-muted-foreground">
                      {row.exchange || '-'}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-semibold text-foreground">
                      {formatPrice(row.price, row.currency)}
                    </p>
                    <p className={`text-xs font-semibold ${toneClass(row.changePercent)}`}>
                      {formatSignedPercent(row.changePercent)}
                    </p>
                    <p className={`text-xs font-semibold ${toneClass(row.change)}`}>
                      {formatSignedPrice(row.change, row.currency)}
                    </p>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span>{valuationMeasures[measure]}: {row[measure]?.toFixed(2) ?? '—'}</span>
                  <div className="flex gap-3">
                    <Link className="underline" href={workspaceUrl('TechnicalAnalysis') + '&symbol=' + encodeURIComponent(row.symbol)}>Chart ↗</Link>
                    <Link className="underline" href={comparisonUrl(row.symbol)} aria-label={`Compare ${row.symbol}`}>Compare</Link>
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-3 gap-2 rounded-md border border-border/60 bg-card/60 p-2">
                  <div>
                    <p className="text-[10px] uppercase tracking-[0.08em] text-muted-foreground">
                      Volume
                    </p>
                    <p className="mt-0.5 text-xs font-semibold text-foreground">
                      {formatCompactNumber(row.volume)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase tracking-[0.08em] text-muted-foreground">
                      Rel Vol
                    </p>
                    <p className="mt-0.5 text-xs font-semibold text-foreground">
                      {formatRelativeVolume(row.volume, row.averageVolume)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase tracking-[0.08em] text-muted-foreground">
                      Mkt Cap
                    </p>
                    <p className="mt-0.5 text-xs font-semibold text-foreground">
                      {formatCompactNumber(row.marketCap)}
                    </p>
                  </div>
                </div>
              </div>
            ))
          ) : (
            <div className="rounded-lg border border-border/60 bg-background/50 px-3 py-6 text-center text-sm text-muted-foreground">
              {emptyText}
            </div>
          )}
        </div>
      </div>

      <div className="hidden md:block">
        <div className="max-h-[560px] overflow-auto rounded-xl border border-border/70 bg-card/20">
          <table className="min-w-[860px] w-full text-sm">
            <thead className="text-xs uppercase tracking-[0.08em] text-muted-foreground">
              <tr className="border-b border-border/70">
                <th className="sticky top-0 z-10 bg-muted/70 px-3 py-2 text-left backdrop-blur">
                  Symbol
                </th>
                <th className="sticky top-0 z-10 bg-muted/70 px-3 py-2 text-left backdrop-blur">
                  Company
                </th>
                <th className="sticky top-0 z-10 bg-muted/70 px-3 py-2 text-right backdrop-blur">
                  Price
                </th>
                <th className="sticky top-0 z-10 bg-muted/70 px-3 py-2 text-right backdrop-blur">
                  % Change
                </th>
                <th className="sticky top-0 z-10 bg-muted/70 px-3 py-2 text-right backdrop-blur">
                  Change
                </th>
                <th className="sticky top-0 z-10 bg-muted/70 px-3 py-2 text-right backdrop-blur">
                  Volume
                </th>
                <th className="sticky top-0 z-10 bg-muted/70 px-3 py-2 text-right backdrop-blur">
                  Rel Vol
                </th>
                <th className="sticky top-0 z-10 bg-muted/70 px-3 py-2 text-right backdrop-blur">
                  Mkt Cap
                </th>
                <th className="sticky top-0 z-10 bg-muted px-3 py-2 text-right">{valuationMeasures[measure]}</th>
              </tr>
            </thead>
            <tbody>
              {loading && !payload ? (
                Array.from({ length: 8 }).map((_, index) => (
                  <tr key={`skeleton-${index}`} className="border-b border-border/60">
                    <td className="px-3 py-2" colSpan={9}>
                      <div className="h-5 w-full animate-pulse rounded bg-muted/40" />
                    </td>
                  </tr>
                ))
              ) : filteredRows.length > 0 ? (
                filteredRows.map((row) => (
                  <tr
                    key={`${activeTab}-${row.symbol}`}
                    className="border-b border-border/60 transition-colors hover:bg-muted/25"
                  >
                    <td className="px-3 py-2 font-semibold text-foreground">
                      <Link
                        href={researchUrl(row.symbol)}
                        className="font-semibold text-foreground hover:underline focus-visible:outline-none focus-visible:underline"
                        aria-label={`Research ${row.symbol}`}
                      >
                        {row.symbol}
                      </Link>
                      <p className="mt-0.5 text-[11px] font-normal text-muted-foreground">
                        {row.exchange || '-'}
                      </p>
                    </td>
                    <td className="px-3 py-2 text-foreground">
                      <p className="line-clamp-1">{row.name}</p>
                      <div className="flex gap-3 text-xs text-muted-foreground">
                        <Link className="hover:underline" href={workspaceUrl('TechnicalAnalysis') + '&symbol=' + encodeURIComponent(row.symbol)}>Chart ↗</Link>
                        <Link className="hover:underline" href={comparisonUrl(row.symbol)} aria-label={`Compare ${row.symbol}`}>Compare</Link>
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right text-foreground">
                      {formatPrice(row.price, row.currency)}
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-semibold ${toneClass(row.changePercent)}`}
                    >
                      {formatSignedPercent(row.changePercent)}
                    </td>
                    <td className={`px-3 py-2 text-right font-semibold ${toneClass(row.change)}`}>
                      {formatSignedPrice(row.change, row.currency)}
                    </td>
                    <td className="px-3 py-2 text-right text-foreground">
                      {formatCompactNumber(row.volume)}
                    </td>
                    <td className="px-3 py-2 text-right text-foreground">
                      {formatRelativeVolume(row.volume, row.averageVolume)}
                    </td>
                    <td className="px-3 py-2 text-right text-foreground">
                      {formatCompactNumber(row.marketCap)}
                    </td>
                    <td className="px-3 py-2 text-right">{row[measure]?.toFixed(2) ?? '—'}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td className="px-3 py-6 text-center text-sm text-muted-foreground" colSpan={9}>
                    {emptyText}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
