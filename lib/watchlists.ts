import { isPriceSymbol } from './asset-directory';

export type WatchlistEntry = { ticker: string; name?: string };
export type WatchlistRecord = { id: string; title: string; items: WatchlistEntry[] };
export type WatchlistSort = 'saved' | 'ticker' | 'change' | 'losses';
export type WatchlistQuote = {
  price: number;
  unit: string | undefined;
  changePercent: number | null;
  observedAt: string | undefined;
};

export const WATCHLISTS_STORAGE_KEY = 'et_watchlists';
export const ACTIVE_WATCHLIST_STORAGE_KEY = 'et_active_watchlist_id';
export const LEGACY_WATCHLIST_STORAGE_KEY = 'et_watchlist';
export const LEGACY_WATCHLIST_TITLE_STORAGE_KEY = 'et_watchlist_title';

export const WATCHLISTS_UPDATED_EVENT = 'et-watchlists-updated';

export function toggleWatchlistComparison(tickers: string[], ticker: string) {
  if (tickers.includes(ticker)) return tickers.filter((selected) => selected !== ticker);
  return tickers.length < 2 ? [...tickers, ticker] : tickers;
}

export function addWatchlistTicker(
  watchlists: WatchlistRecord[],
  listId: string,
  ticker: string,
  name?: string,
) {
  const symbol = ticker.trim().toUpperCase();
  if (!isPriceSymbol(symbol)) return null;
  const list = watchlists.find(({ id }) => id === listId);
  if (!list || list.items.some((item) => item.ticker === symbol)) return null;
  const item = watchlistEntry(symbol, name);
  return watchlists.map((entry) =>
    entry === list ? { ...list, items: [...list.items, item] } : entry,
  );
}

function watchlistEntry(ticker: string, rawName: unknown): WatchlistEntry {
  const name = typeof rawName === 'string' ? rawName.trim() : '';
  return name && name !== ticker ? { ticker, name } : { ticker };
}

function normalizeSearch(text: string) {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function visibleWatchlistEntries(
  entries: readonly WatchlistEntry[],
  {
    query,
    sort,
    names,
    changes,
    unavailable,
  }: {
    query: string;
    sort: WatchlistSort;
    names: Partial<Record<string, string>>;
    changes: Partial<Record<string, number | null>>;
    unavailable: readonly string[];
  },
) {
  const terms = normalizeSearch(query).trim().split(/\s+/).filter(Boolean);
  const visible = entries.filter(({ ticker, name }) => {
    if (!terms.length) return true;
    const searchable = normalizeSearch(`${ticker} ${name ?? ''} ${names[ticker] ?? ''}`);
    return terms.every((term) => searchable.includes(term));
  });
  if (sort === 'ticker')
    return visible.sort((left, right) => left.ticker.localeCompare(right.ticker));
  if (sort === 'saved') return visible;

  const stale = new Set(unavailable);
  function changeFor(ticker: string) {
    const change = changes[ticker];
    return typeof change === 'number' && Number.isFinite(change) && !stale.has(ticker)
      ? change
      : null;
  }
  return visible.sort((left, right) => {
    const a = changeFor(left.ticker);
    const b = changeFor(right.ticker);
    if (a === null) return b === null ? 0 : 1;
    if (b === null) return -1;
    return sort === 'losses' ? a - b : b - a;
  });
}

export function watchlistCsvRows(
  entries: readonly WatchlistEntry[],
  quotes: Partial<Record<string, WatchlistQuote>>,
  names: Partial<Record<string, string>>,
  unavailable: readonly string[],
) {
  const failed = new Set(unavailable);
  return [
    ['Symbol', 'Name', 'Quote unit', 'Last price', 'Day change (%)', 'Observed at (UTC)', 'Status'],
    ...entries.map(({ ticker, name }) => {
      const quote = quotes[ticker];
      const status = failed.has(ticker) ? (quote ? 'Stale' : 'Unavailable') : (quote ? 'Reported' : 'Pending');
      return [
        ticker,
        names[ticker] ?? name ?? '',
        quote?.unit ?? '',
        quote?.price ?? '',
        quote?.changePercent ?? '',
        quote?.observedAt ?? '',
        status,
      ];
    }),
  ];
}

export function sanitizeWatchlistTitle(raw: unknown): string {
  if (typeof raw !== 'string') return 'Watchlist';
  const trimmed = raw.trim();
  return trimmed || 'Watchlist';
}

function parseStorageJson(
  storage: Pick<Storage, 'getItem'> | undefined,
  key: string,
): unknown | null {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function sanitizeWatchlistItems(raw: unknown): WatchlistEntry[] {
  if (!Array.isArray(raw)) return [];

  const unique = new Set<string>();
  const sanitized: WatchlistEntry[] = [];

  for (const item of raw) {
    const itemRecord = item && typeof item === 'object' ? (item as Record<string, unknown>) : null;
    const tickerRaw =
      typeof item === 'string'
        ? item
        : itemRecord && typeof itemRecord.ticker === 'string'
          ? itemRecord.ticker
          : '';
    const ticker = tickerRaw.trim().toUpperCase();
    if (!isPriceSymbol(ticker) || unique.has(ticker)) continue;
    unique.add(ticker);
    sanitized.push(watchlistEntry(ticker, itemRecord?.name));
  }

  return sanitized;
}

export function sanitizeWatchlists(raw: unknown): WatchlistRecord[] {
  if (!Array.isArray(raw)) return [];

  const usedIds = new Set<string>();
  const sanitized: WatchlistRecord[] = [];

  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index];
    if (!item || typeof item !== 'object') continue;
    const itemRecord = item as Record<string, unknown>;

    const idRaw = typeof itemRecord.id === 'string' ? itemRecord.id.trim() : '';
    const baseId = idRaw || `wl_${index + 1}`;
    let id = baseId;
    let suffix = 1;
    while (usedIds.has(id)) {
      id = `${baseId}_${suffix}`;
      suffix += 1;
    }
    usedIds.add(id);

    const title = sanitizeWatchlistTitle(itemRecord.title);
    const items = sanitizeWatchlistItems(itemRecord.items);
    sanitized.push({ id, title, items });
  }

  return sanitized;
}

export function readWatchlists(storage?: Pick<Storage, 'getItem'>): WatchlistRecord[] {
  const storedWatchlists = sanitizeWatchlists(parseStorageJson(storage, WATCHLISTS_STORAGE_KEY));
  if (storedWatchlists.length > 0) return storedWatchlists;

  const legacyItems = sanitizeWatchlistItems(
    parseStorageJson(storage, LEGACY_WATCHLIST_STORAGE_KEY),
  );
  let legacyTitle = 'Watchlist';
  try {
    legacyTitle = sanitizeWatchlistTitle(storage?.getItem(LEGACY_WATCHLIST_TITLE_STORAGE_KEY));
  } catch {}

  return [
    {
      id: 'wl_default',
      title: legacyTitle,
      items: legacyItems,
    },
  ];
}
