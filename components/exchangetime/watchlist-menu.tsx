'use client';

import { Download, GitCompareArrows, Pencil, RotateCw, Search, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';

import { Command, CommandInput, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { assetKinds, isPriceSymbol, type AssetMatch } from '@/lib/asset-directory';
import { downloadCsv } from '@/lib/csv-export';
import { readBackup } from '@/lib/personal-backup';
import { formatQuote } from '@/lib/research-history';
import {
  ACTIVE_WATCHLIST_STORAGE_KEY,
  LEGACY_WATCHLIST_STORAGE_KEY,
  LEGACY_WATCHLIST_TITLE_STORAGE_KEY,
  WATCHLISTS_STORAGE_KEY,
  WATCHLISTS_UPDATED_EVENT,
  addWatchlistTicker,
  readWatchlists,
  sanitizeWatchlists,
  sanitizeWatchlistTitle,
  toggleWatchlistComparison,
  visibleWatchlistEntries,
  watchlistCsvRows,
  type WatchlistEntry,
  type WatchlistQuote,
  type WatchlistRecord,
  type WatchlistSort,
} from '@/lib/watchlists';

import AssetSearchResults from './asset-search-results';
import { comparisonUrl, researchUrl } from './product-model';
import RecordError from './record-error';



interface WatchlistMenuProps {
  suggestedTicker?: string;
  trigger: (state: { open: boolean }) => React.ReactElement;
  contentClassName?: string;
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'right' | 'bottom' | 'left';
  sideOffset?: number;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

const EMPTY_WATCHLIST: WatchlistEntry[] = [];
const WATCHLIST_SESSION_GAP_SECONDS = 3 * 60 * 60;
const WATCHLIST_MIN_SESSION_POINTS = 6;

type TimedClosePoint = { timestamp: number; close: number };

function loadInitialWatchlists() {
  try { return readWatchlists(window.localStorage); } catch { return readWatchlists(); }
}

function loadInitialActiveWatchlistId(watchlists: WatchlistRecord[]): string {
  if (watchlists.length === 0) return 'wl_default';
  if (typeof window === 'undefined') return watchlists[0].id;

  try {
    const stored = window.localStorage.getItem(ACTIVE_WATCHLIST_STORAGE_KEY);
    if (stored && watchlists.some((watchlist) => watchlist.id === stored)) {
      return stored;
    }
  } catch {}

  return watchlists[0].id;
}

function buildWatchlistName(watchlists: WatchlistRecord[]): string {
  const taken = new Set(
    watchlists.map((watchlist) => watchlist.title.trim().toLowerCase()).filter(Boolean),
  );

  let number = watchlists.length + 1;
  let candidate = `Watchlist ${number}`;
  while (taken.has(candidate.toLowerCase())) {
    number += 1;
    candidate = `Watchlist ${number}`;
  }

  return candidate;
}

function makeWatchlistId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `wl_${crypto.randomUUID().slice(0, 8)}`;
  }

  return `wl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function extractTimedClosePoints(chartPayload: any): TimedClosePoint[] {
  const result = chartPayload?.chart?.result?.[0];
  const timestampsRaw = Array.isArray(result?.timestamp)
    ? result.timestamp
    : Array.isArray(chartPayload?.timestamps)
      ? chartPayload.timestamps
      : [];
  const closesRaw = Array.isArray(result?.indicators?.quote?.[0]?.close)
    ? result.indicators.quote[0].close
    : Array.isArray(chartPayload?.series)
      ? chartPayload.series
      : [];

  if (!Array.isArray(timestampsRaw) || !Array.isArray(closesRaw) || timestampsRaw.length === 0) {
    return [];
  }

  const pointCount = Math.min(timestampsRaw.length, closesRaw.length);
  const points: TimedClosePoint[] = [];

  for (let index = 0; index < pointCount; index += 1) {
    const timestamp = timestampsRaw[index];
    const close = closesRaw[index];
    if (
      typeof timestamp !== 'number' ||
      !Number.isFinite(timestamp) ||
      typeof close !== 'number' ||
      !Number.isFinite(close)
    ) {
      continue;
    }

    points.push({ timestamp, close });
  }

  return points;
}

function splitPointsIntoSessions(points: TimedClosePoint[]): TimedClosePoint[][] {
  if (points.length === 0) return [];

  const sorted = [...points].sort((a, b) => a.timestamp - b.timestamp);
  const sessions: TimedClosePoint[][] = [[sorted[0]]];

  for (let index = 1; index < sorted.length; index += 1) {
    const point = sorted[index];
    const previous = sorted[index - 1];
    if (point.timestamp - previous.timestamp > WATCHLIST_SESSION_GAP_SECONDS) {
      sessions.push([point]);
      continue;
    }

    sessions[sessions.length - 1].push(point);
  }

  return sessions;
}

function selectWatchlistSparklineSeries(points: TimedClosePoint[]): number[] {
  const sessions = splitPointsIntoSessions(points);
  if (sessions.length === 0) return [];

  for (let index = sessions.length - 1; index >= 0; index -= 1) {
    const session = sessions[index];
    if (session.length >= WATCHLIST_MIN_SESSION_POINTS) {
      return session.map((point) => point.close);
    }
  }

  const latestSession = sessions[sessions.length - 1];
  if (latestSession.length >= 2) {
    return latestSession.map((point) => point.close);
  }

  for (let index = sessions.length - 2; index >= 0; index -= 1) {
    const session = sessions[index];
    if (session.length >= 2) {
      return session.map((point) => point.close);
    }
  }

  return [];
}

function extractWatchlistSparklineSeries(chartPayload: any): number[] {
  const timedPoints = extractTimedClosePoints(chartPayload);
  if (timedPoints.length >= 2) {
    const selectedSession = selectWatchlistSparklineSeries(timedPoints);
    if (selectedSession.length >= 2) {
      return selectedSession;
    }
  }

  const fallbackSeries = Array.isArray(chartPayload?.series)
    ? chartPayload.series
    : chartPayload?.chart?.result?.[0]?.indicators?.quote?.[0]?.close;
  if (!Array.isArray(fallbackSeries)) return [];

  return fallbackSeries.filter(
    (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value),
  );
}

function buildSparklinePath(points: number[], width: number, height: number): string {
  if (points.length < 2) return '';

  const min = Math.min(...points);
  const max = Math.max(...points);
  const range = max - min || 1;
  const stepX = width / (points.length - 1);

  return points
    .map((point, index) => {
      const x = index * stepX;
      const y = height - ((point - min) / range) * height;
      return `${index === 0 ? 'M' : 'L'}${x.toFixed(2)} ${y.toFixed(2)}`;
    })
    .join(' ');
}

function DaySparkline({ series }: { series: number[] }) {
  if (series.length < 2) return null;

  const width = 110;
  const height = 24;
  const isPositive = series[series.length - 1] >= series[0];
  const strokeColor = isPositive ? 'hsl(var(--foreground))' : 'hsl(var(--destructive))';
  const path = buildSparklinePath(series, width, height);

  if (!path) return null;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="h-6 w-full overflow-visible"
      aria-hidden="true"
    >
      <path d={path} fill="none" stroke={strokeColor} strokeWidth="1.35" strokeLinecap="round" />
    </svg>
  );
}

export default function WatchlistMenu({
  suggestedTicker = '',
  trigger,
  contentClassName = 'et-dropdown-panel min-w-[300px] max-w-[94vw] p-0',
  align = 'start',
  side = 'bottom',
  sideOffset = 4,
  open: controlledOpen,
  onOpenChange,
}: WatchlistMenuProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const [watchlists, setWatchlists] = useState<WatchlistRecord[]>(() => loadInitialWatchlists());
  const [activeWatchlistId, setActiveWatchlistId] = useState(() =>
    loadInitialActiveWatchlistId(loadInitialWatchlists()),
  );
  const [addMode, setAddMode] = useState<'closed' | 'search' | 'ticker'>('closed');
  const [searchQuery, setSearchQuery] = useState('');
  const [newTicker, setNewTicker] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  const [addNotice, setAddNotice] = useState('');
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [quotes, setQuotes] = useState<Partial<Record<string, WatchlistQuote>>>({});
  const [quoteNames, setQuoteNames] = useState<Partial<Record<string, string>>>({});
  const [kinds, setKinds] = useState<Partial<Record<string, AssetMatch['kind']>>>({});
  const [daySeries, setDaySeries] = useState<{ [ticker: string]: number[] }>({});
  const [loading, setLoading] = useState(false);
  const [sort, setSort] = useState<WatchlistSort>('saved');
  const [listFilter, setListFilter] = useState('');
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [storageError, setStorageError] = useState('');
  const [storageReady, setStorageReady] = useState(false);
  const storedLists = useRef<string | null>(null);
  const writable = useRef(false);
  const [removed, setRemoved] = useState<{ list: string; entry: WatchlistEntry; index: number } | null>(null);
  const [comparison, setComparison] = useState<string[] | null>(null);
  const open = controlledOpen ?? internalOpen;
  const activeWatchlist =
    watchlists.find((watchlistItem) => watchlistItem.id === activeWatchlistId) ?? watchlists[0];
  const watchlist = activeWatchlist?.items ?? EMPTY_WATCHLIST;
  const activeWatchlistTitle = activeWatchlist?.title ?? 'Watchlist';
  const selected = comparison?.filter((ticker) => watchlist.some((entry) => entry.ticker === ticker)) ?? [];
  const [first, second] = selected;

  function setPanelOpen(nextOpen: boolean) {
    if (controlledOpen === undefined) setInternalOpen(nextOpen);
    onOpenChange?.(nextOpen);
  }

  useEffect(() => {
    setComparison(null);
    setListFilter('');
  }, [activeWatchlistId, open]);

  const activeRequest = useRef<AbortController | null>(null);
  const fetchPrices=useCallback(async()=>{
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    setLoading(true);
    setError(null);
    const nextQuotes: Record<string, WatchlistQuote> = {};
    const nextSeries:Record<string,number[]>={};
    const nextKinds: Partial<Record<string, AssetMatch['kind']>> = {};
    const nextNames: Record<string, string> = {};
    const failed: string[] = [];
    await Promise.allSettled(watchlist.map(async stock=>{
      const symbol=encodeURIComponent(stock.ticker);
      const quoteRequest=fetch('/api/quote?symbol='+symbol,{cache:'no-store',signal:controller.signal});
      const chartRequest=fetch('/api/quote?symbol='+symbol+'&chart=1&range=1d&interval=5m&includePrePost=false',{signal:controller.signal});
      const [quoteResult,chartResult]=await Promise.allSettled([quoteRequest,chartRequest]);
      try {
        if(quoteResult.status!=='fulfilled'||!quoteResult.value.ok) throw new Error('Unavailable');
        const quote=await quoteResult.value.json();
        const name = [quote.company?.longName, quote.company?.shortName, quote.meta?.longName, quote.meta?.shortName]
          .find((value): value is string => typeof value === 'string' && value.trim() !== '' && value.trim() !== stock.ticker);
        if (name) nextNames[stock.ticker] = name.trim();
        if(typeof quote.price!=='number'||!Number.isFinite(quote.price)) throw new Error('Unavailable');
        const quoteKind: unknown = quote.company?.quoteType;
        const kind = typeof quoteKind === 'string' && Object.hasOwn(assetKinds, quoteKind)
          ? quoteKind
          : quote.meta?.instrumentType;
        if (typeof kind === 'string' && Object.hasOwn(assetKinds, kind)) {
          nextKinds[stock.ticker] = kind as AssetMatch['kind'];
        }
        const previousClose = quote.previousClose;
        const changePercent = typeof previousClose === 'number' && Number.isFinite(previousClose) && previousClose > 0
          ? (quote.price / previousClose - 1) * 100
          : null;
        const marketTime = quote.meta?.regularMarketTime;
        const observation = typeof marketTime === 'number' && marketTime > 0 ? new Date(marketTime * 1000) : undefined;
        nextQuotes[stock.ticker] = {
          price: quote.price,
          unit: kind === 'INDEX' ? 'points' : typeof quote.currency === 'string' ? quote.currency : undefined,
          changePercent: Number.isFinite(changePercent) ? changePercent : null,
          observedAt: observation && Number.isFinite(observation.getTime()) ? observation.toISOString() : undefined,
        };
      } catch { failed.push(stock.ticker); }
      try {
        if(chartResult.status==='fulfilled'&&chartResult.value.ok) {
          const series=extractWatchlistSparklineSeries(await chartResult.value.json());
          if(series.length>=2) nextSeries[stock.ticker]=series;
        }
      } catch {}
    }));
    window.clearTimeout(timeout);
    if(activeRequest.current !== controller) return;
    activeRequest.current = null;
    setQuotes(previous => ({ ...previous, ...nextQuotes }));
    setKinds(previous => ({ ...previous, ...nextKinds }));
    setQuoteNames(previous => ({ ...previous, ...nextNames }));
    setDaySeries(nextSeries);
    setUnavailable(failed);
    setError(failed.length ? 'Quote refresh unavailable: ' + failed.join(', ') : null);
    setLoading(false);
  },[watchlist]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(WATCHLISTS_STORAGE_KEY);
      storedLists.current = raw;
      if (raw !== null) {
        readBackup(JSON.stringify({format: 'exchange-time/personal', version: 1, records: {[WATCHLISTS_STORAGE_KEY]: raw}}));
        const original = JSON.parse(raw) as WatchlistRecord[];
        const normalized = sanitizeWatchlists(original);
        if (normalized.length !== original.length || original.some((list, index) => list.items.length !== normalized[index].items.length))
          throw new Error('Unreadable items');
      }
      writable.current = true;
    } catch {
      setStorageError('Saved watchlists could not be read. Original data was not overwritten. Use Backup & recovery to preserve it.');
    }
    setStorageReady(true);
    function changed(event: StorageEvent) {
      if (event.key === WATCHLISTS_STORAGE_KEY || event.key === null) {
        writable.current = false;
        setStorageError('Watchlists changed in another tab. Reload saved records before continuing.');
      }
    }
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, []);

  useEffect(() => {
    if (watchlists.length === 0) return;
    if (!watchlists.some((watchlistItem) => watchlistItem.id === activeWatchlistId)) {
      setActiveWatchlistId(watchlists[0].id);
    }
  }, [watchlists, activeWatchlistId]);

  const persistWatchlists = useCallback((next: WatchlistRecord[]) => {
    if (!writable.current) return false;
    try {
      if (localStorage.getItem(WATCHLISTS_STORAGE_KEY) !== storedLists.current) {
        writable.current = false;
        setStorageError('Watchlists changed in another tab. Reload saved records before continuing.');
        return false;
      }
      const raw = JSON.stringify(next);
      if (raw === storedLists.current) return true;
      window.localStorage.setItem(WATCHLISTS_STORAGE_KEY, raw);
      storedLists.current = raw;
      window.dispatchEvent(new Event(WATCHLISTS_UPDATED_EVENT));
      return true;
    } catch {
      writable.current = false;
      setStorageError('Watchlist changes could not be saved. Browser storage may be full or disabled.');
      return false;
    }
  }, []);

  useEffect(() => {
    if (storageReady) persistWatchlists(watchlists);
  }, [watchlists, storageReady, persistWatchlists]);

  useEffect(() => {
    if (!storageReady || !writable.current) return;
    try {
      window.localStorage.setItem(ACTIVE_WATCHLIST_STORAGE_KEY, activeWatchlistId);
    } catch {}
  }, [activeWatchlistId, storageReady]);

  useEffect(() => {
    if (!storageReady || !writable.current) return;
    try {
      window.localStorage.setItem(LEGACY_WATCHLIST_STORAGE_KEY, JSON.stringify(watchlist));
    } catch {}
  }, [watchlist, storageReady]);

  useEffect(() => {
    if (!storageReady || !writable.current) return;
    try {
      window.localStorage.setItem(LEGACY_WATCHLIST_TITLE_STORAGE_KEY, activeWatchlistTitle);
    } catch {}
  }, [activeWatchlistTitle, storageReady]);

  useEffect(() => {
    setAddMode(isPriceSymbol(suggestedTicker) ? 'ticker' : 'closed');
    setNewTicker(suggestedTicker);
    setSearchQuery('');
    setInputError(null);
    setAddNotice('');
    setEditingTitle(false);
    setTitleDraft(activeWatchlistTitle);
  }, [activeWatchlistId, activeWatchlistTitle, suggestedTicker]);

  useEffect(() => {
    if (!open || !watchlist.length) { setError(null); setLoading(false); return; }
    function update() {
      if (document.visibilityState === 'visible' && !activeRequest.current) void fetchPrices();
    }
    update();
    document.addEventListener('visibilitychange', update);
    const interval = setInterval(update, 60000);

    return () => {
      activeRequest.current?.abort();
      activeRequest.current = null;
      document.removeEventListener('visibilitychange', update);
      clearInterval(interval);
    };
  }, [open, watchlist.length, fetchPrices]);

  const changes = Object.fromEntries(watchlist.map(({ ticker }) => [ticker, quotes[ticker]?.changePercent]));
  const visible = visibleWatchlistEntries(watchlist, { query: listFilter, sort, names: quoteNames, changes, unavailable });

  const finishTitleEdit = () => {
    const nextTitle = sanitizeWatchlistTitle(titleDraft);
    setWatchlists((currentWatchlists) =>
      currentWatchlists.map((watchlistItem) =>
        watchlistItem.id === activeWatchlistId ? { ...watchlistItem, title: nextTitle } : watchlistItem,
      ),
    );
    setTitleDraft(nextTitle);
    setEditingTitle(false);
  };

  const handleCreateWatchlist = () => {
    const newWatchlist: WatchlistRecord = {
      id: makeWatchlistId(),
      title: buildWatchlistName(watchlists),
      items: [],
    };

    setWatchlists((currentWatchlists) => [...currentWatchlists, newWatchlist]);
    setActiveWatchlistId(newWatchlist.id);
  };

  const handleDeleteActiveWatchlist = () => {
    if (watchlists.length <= 1 || !activeWatchlist) return;
    if (!window.confirm('Delete the watchlist “' + activeWatchlist.title + '” and its saved tickers?')) return;

    const currentIndex = watchlists.findIndex((watchlistItem) => watchlistItem.id === activeWatchlist.id);
    const fallbackId =
      watchlists[currentIndex - 1]?.id ??
      watchlists[currentIndex + 1]?.id ??
      watchlists[0]?.id ??
      'wl_default';

    setWatchlists((currentWatchlists) =>
      currentWatchlists.filter((watchlistItem) => watchlistItem.id !== activeWatchlist.id),
    );
    setActiveWatchlistId(fallbackId);
  };

  function addTicker(ticker: string, instrument?: Pick<AssetMatch, 'name' | 'kind'>) {
    if (!storageReady || !writable.current || !activeWatchlist) return;
    const normalizedTicker = ticker.trim().toUpperCase();
    setAddNotice('');
    if (!isPriceSymbol(normalizedTicker)) {
      setInputError('Enter a valid ticker, including any exchange suffix.');
      return;
    }

    const next = addWatchlistTicker(watchlists, activeWatchlist.id, normalizedTicker, instrument?.name);
    if (!next) {
      setInputError(`${normalizedTicker} is already in your watchlist.`);
      return;
    }

    if (!persistWatchlists(next)) return;
    setWatchlists(next);
    if (instrument) setKinds((previous) => ({ ...previous, [normalizedTicker]: instrument.kind }));
    setNewTicker('');
    setInputError(null);
    setAddNotice(`Added ${normalizedTicker} to ${activeWatchlistTitle}.`);
    if (addMode === 'ticker') setAddMode('closed');
  }

  function showSearch() {
    setComparison(null);
    setSearchQuery(newTicker);
    setInputError(null);
    setAddMode('search');
  }

  return (
    <Popover
      modal
      open={open}
      onOpenChange={setPanelOpen}
    >
      <PopoverTrigger asChild>{trigger({ open })}</PopoverTrigger>
      <PopoverContent
        aria-label="Watchlist"
        align={align}
        side={side}
        sideOffset={sideOffset}
        className={`watchlist-panel ${contentClassName || ''}`}
      >
        <div className="overflow-hidden rounded-[inherit]">
          {storageError && <RecordError message={storageError} />}
          {removed && <div className="watchlist-undo" role="status"><span>{removed.entry.ticker} removed</span>
            <button type="button" disabled={!watchlists.some(list => list.id === removed.list)} onClick={() => {
              setWatchlists(lists => lists.map(list => {
                if (list.id !== removed.list || list.items.some(item => item.ticker === removed.entry.ticker)) return list;
                const items = [...list.items];
                items.splice(removed.index, 0, removed.entry);
                return {...list, items};
              }));
              setRemoved(null);
            }}>Undo</button></div>}
          <p className="border-b border-border px-3 py-2 text-[10px] text-muted-foreground">Yahoo Finance · Refresh 60s · Quotes may be delayed</p>
          <div className="border-b border-border/70 bg-card/70 px-3.5 py-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1">
                {editingTitle ? (
                  <input
                    type="text"
                    className="w-full min-w-[120px] border-b border-border bg-transparent px-1 py-0.5 text-sm font-semibold text-foreground outline-none focus:border-primary"
                    value={titleDraft}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onBlur={finishTitleEdit}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') finishTitleEdit();
                    }}
                    autoFocus
                  />
                ) : (
                  <>
                    <span className="truncate text-sm font-semibold text-foreground" title="Watchlist title">
                      {activeWatchlistTitle}
                    </span>
                    <button
                      type="button"
                      className="et-module-action h-7 w-7"
                      title="Edit watchlist title"
                      aria-label="Edit watchlist title"
                      onClick={() => {
                        setTitleDraft(activeWatchlistTitle);
                        setEditingTitle(true);
                      }}
                    >
                      <Pencil size={13} />
                    </button>
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  fetchPrices().catch((err) => {
                    if (typeof window !== 'undefined') console.error('fetchPrices error', err);
                  });
                }}
                title="Reload prices"
                aria-label="Reload prices"
                disabled={loading}
                className="et-module-action h-7 w-7 disabled:opacity-60"
              >
                <RotateCw className={`h-4 w-4${loading ? ' animate-spin' : ''}`} />
              </button>
            </div>
            {addMode !== 'search' && (
              <div className="watchlist-sort">
                <span role="status">{listFilter.trim() ? `${visible.length} of ` : ''}{watchlist.length} {watchlist.length === 1 ? 'symbol' : 'symbols'}</span>
                {watchlist.length > 1 && (
                  <select aria-label="Sort watchlist" value={sort} onChange={(event) => setSort(event.target.value as WatchlistSort)}>
                    <option value="saved">Saved order</option>
                    <option value="change">Biggest gainers first</option>
                    <option value="losses">Biggest losers first</option>
                    <option value="ticker">Ticker A–Z</option>
                  </select>
                )}
              </div>
            )}
            <div className="mt-2 flex items-center gap-1.5">
              <select
                value={activeWatchlistId}
                onChange={(event) => setActiveWatchlistId(event.target.value)}
                className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none transition focus:border-primary"
                aria-label="Select watchlist"
              >
                {watchlists.map((watchlistItem) => (
                  <option key={watchlistItem.id} value={watchlistItem.id}>
                    {watchlistItem.title}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="rounded-md border border-border bg-card px-2 py-1 text-[11px] text-foreground transition hover:bg-secondary/50"
                onClick={handleCreateWatchlist}
              >
                New
              </button>
              <button
                type="button"
                className="rounded-md border border-border bg-card px-2 py-1 text-[11px] text-muted-foreground transition hover:bg-secondary/50 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                onClick={handleDeleteActiveWatchlist}
                disabled={watchlists.length <= 1}
              >
                Delete
              </button>
            </div>
          </div>

          {error && <p className="border-b border-border/60 px-3.5 py-2 text-xs text-red-500">{error}</p>}

          {addMode !== 'search' && watchlist.length > 0 && (
            <div className="watchlist-list-filter">
              <input
                aria-label="Filter this watchlist"
                type="search"
                placeholder="Filter this list…"
                value={listFilter}
                onChange={(event) => setListFilter(event.target.value)}
              />
              <button
                type="button"
                className="terminal-button"
                aria-label="Export visible watchlist as CSV"
                disabled={visible.length === 0}
                onClick={() => downloadCsv('exchange-time-watchlist.csv', watchlistCsvRows(visible, quotes, quoteNames, unavailable))}
              >
                <Download size={15} aria-hidden /> Export CSV
              </button>
            </div>
          )}

          {addMode !== 'search' && (watchlist.length >= 2 || comparison !== null) && (
            <div className="watchlist-compare-toolbar">
              <button
                type="button"
                className="terminal-button"
                onClick={() => setComparison((current) => current === null ? [] : null)}
              >
                <GitCompareArrows size={15} aria-hidden /> {comparison === null ? 'Compare two' : 'Cancel comparison'}
              </button>
              {first && second && (
                <Link
                  className="terminal-button primary"
                  href={comparisonUrl(first, second)}
                  aria-label={`Compare ${first} and ${second}`}
                  onClick={() => setPanelOpen(false)}
                >
                  Compare selected
                </Link>
              )}
              {comparison !== null && (
                <p role="status">{second ? `${first} vs ${second}` : first ? `${first} · Choose one more symbol` : 'Choose two symbols'}</p>
              )}
            </div>
          )}

          {addMode !== 'search' && <div className="et-scrollbar max-h-[50vh] overflow-y-auto px-2.5 py-2">
            {watchlist.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border/80 p-5 text-center text-xs text-muted-foreground">
                Your list is empty. Add a ticker to follow its price.
              </div>
            ) : visible.length === 0 ? (
              <div className="watchlist-no-matches">
                <p>No instruments match this filter.</p>
                <button type="button" className="terminal-button" onClick={() => setListFilter('')}>Clear filter</button>
              </div>
            ) : (
              <div className="space-y-2">
                {visible.map((stock) => {
                  const quote = quotes[stock.ticker];
                  const tickerChange = quote?.changePercent;
                  const observedAt = quote?.observedAt;
                  const kind = kinds[stock.ticker];
                  const instrumentName = quoteNames[stock.ticker] ?? stock.name;
                  const chosen = selected.includes(stock.ticker);
                  const hasTickerChange = typeof tickerChange === 'number' && Number.isFinite(tickerChange);

                  return (
                    <div
                      key={stock.ticker}
                      className="watchlist-row px-2.5 py-2 transition-colors"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        {comparison !== null && (
                          <label className="watchlist-compare-checkbox">
                            <input
                              type="checkbox"
                              aria-label={`Select ${stock.ticker} for comparison`}
                              checked={chosen}
                              disabled={!chosen && selected.length === 2}
                              onChange={() => setComparison((current) =>
                                current === null ? null : toggleWatchlistComparison(current, stock.ticker),
                              )}
                            />
                          </label>
                        )}
                        <Link
                          href={researchUrl(stock.ticker, kind !== undefined && kind !== 'EQUITY')}
                          onClick={() => setPanelOpen(false)}
                          className="inline-flex min-w-[58px] items-center rounded-md bg-secondary/50 px-1.5 py-0.5 text-xs font-semibold text-foreground hover:underline"
                        >
                          {stock.ticker}
                        </Link>
                        <span className="ml-auto text-right font-mono text-xs text-foreground">
                          {loading && !quote ? (
                            <span className="text-muted-foreground">…</span>
                          ) : quote ? (
                            <>
                              {formatQuote(quote.price, quote.unit)}
                              {hasTickerChange && (
                                <span
                                  className={
                                    tickerChange > 0
                                      ? 'ml-2 font-medium text-emerald-600 dark:text-emerald-400'
                                      : tickerChange < 0
                                        ? 'ml-2 font-medium text-red-500'
                                        : 'ml-2 text-muted-foreground'
                                  }
                                >
                                  {tickerChange > 0 ? '+' : ''}
                                  {tickerChange.toFixed(2)}%
                                </span>
                              )}
                            </>
                          ) : (
                            <span className="text-muted-foreground">Unavailable</span>
                          )}
                        </span>
                        <button
                          type="button"
                          className="et-module-action et-module-action-danger h-7 w-7"
                          title={`Delete ${stock.ticker}`}
                          aria-label={`Delete ${stock.ticker}`}
                          onClick={() => {
                            setRemoved({list: activeWatchlistId, entry: stock, index: watchlist.findIndex(item => item.ticker === stock.ticker)});
                            setComparison((current) => current?.filter((ticker) => ticker !== stock.ticker) ?? null);
                            setWatchlists((currentWatchlists) =>
                              currentWatchlists.map((watchlistItem) =>
                                watchlistItem.id === activeWatchlistId
                                  ? {
                                      ...watchlistItem,
                                      items: watchlistItem.items.filter(item => item.ticker !== stock.ticker),
                                    }
                                  : watchlistItem,
                              ),
                            );
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                      {instrumentName && <p className="watchlist-instrument-name" title={instrumentName}>{instrumentName}</p>}
                      {daySeries[stock.ticker] ? (
                        <div className="mt-2 rounded-md bg-secondary/30 px-2 py-1">
                          <DaySparkline series={daySeries[stock.ticker]} />
                        </div>
                      ) : loading ? (
                        <div className="mt-2 h-6 animate-pulse rounded-md bg-secondary/35" />
                      ) : null}
                      <p className="mt-2 text-[11px] text-muted-foreground">
                        {quote && unavailable.includes(stock.ticker) ? 'Stale · ' : ''}
                        {observedAt ? `Observed ${new Date(observedAt).toLocaleString()}` : 'Observation time unavailable'}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>}

          <div className="border-t border-border/70 bg-card/50 px-3.5 pb-3 pt-2.5">
            {addNotice && <p role="status" className="watchlist-add-notice">{addNotice}</p>}
            {addMode === 'search' ? (
              <>
                <Command shouldFilter={false} className="watchlist-instrument-search">
                  <CommandInput
                    autoFocus
                    aria-label="Search watchlist instruments"
                    placeholder="Name or ticker…"
                    value={searchQuery}
                    onValueChange={(value) => {
                      setSearchQuery(value);
                      setInputError(null);
                      setAddNotice('');
                    }}
                  />
                  <CommandList>
                    <AssetSearchResults
                      query={searchQuery}
                      unavailableReason={({ symbol }) => {
                        if (storageError || !storageReady) return 'Watchlist unavailable for editing';
                        return watchlist.some((entry) => entry.ticker === symbol) ? 'Already in this list' : undefined;
                      }}
                      onSelect={(instrument) => addTicker(instrument.symbol, instrument)}
                    />
                  </CommandList>
                </Command>
                {inputError && <p role="alert" className="text-xs text-red-500">{inputError}</p>}
                <div className="watchlist-add-actions">
                  <button
                    type="button"
                    className="terminal-button"
                    disabled={!storageReady || !!storageError}
                    onClick={() => {
                      const symbol = searchQuery.trim().toUpperCase();
                      setNewTicker(isPriceSymbol(symbol) ? symbol : '');
                      setInputError(null);
                      setAddMode('ticker');
                    }}
                  >
                    Add by ticker
                  </button>
                  <button type="button" className="terminal-button" onClick={() => setAddMode('closed')}>Done</button>
                </div>
              </>
            ) : addMode === 'ticker' ? (
              <form
                className="space-y-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  addTicker(newTicker);
                }}
              >
                <input
                  type="text"
                  placeholder="Ticker"
                  aria-label="Watchlist ticker"
                  maxLength={16}
                  className="w-full rounded-md border border-border bg-card px-2.5 py-1.5 text-xs uppercase text-foreground outline-none transition focus:border-primary"
                  value={newTicker}
                  onChange={(e) => {
                    setNewTicker(e.target.value.toUpperCase());
                    if (inputError) setInputError(null);
                  }}
                  autoFocus
                />
                {inputError && <p role="alert" className="text-xs text-red-500">{inputError}</p>}
                <div className="watchlist-add-actions">
                  <button
                    type="submit"
                    disabled={!storageReady || !!storageError}
                    className="rounded-md border border-border bg-foreground px-2.5 py-1 text-xs font-medium text-background hover:opacity-90"
                  >
                    Add
                  </button>
                  <button type="button" className="terminal-button" onClick={showSearch} disabled={!storageReady || !!storageError}>Search by name</button>
                  <button
                    type="button"
                    className="rounded-md border border-border bg-card px-2.5 py-1 text-xs text-foreground hover:bg-secondary/50"
                    onClick={() => {
                      setAddMode('closed');
                      setNewTicker('');
                      setInputError(null);
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <button
                type="button"
                className="terminal-button w-full justify-center"
                onClick={showSearch}
                disabled={!storageReady || !!storageError}
              >
                <Search size={15} aria-hidden /> Add instrument
              </button>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
