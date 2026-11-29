import { isPriceSymbol } from './asset-directory';

export type WatchlistEntry = { ticker: string };
export type WatchlistRecord = { id: string; title: string; items: WatchlistEntry[] };

export const WATCHLISTS_STORAGE_KEY = 'et_watchlists';
export const ACTIVE_WATCHLIST_STORAGE_KEY = 'et_active_watchlist_id';
export const LEGACY_WATCHLIST_STORAGE_KEY = 'et_watchlist';
export const LEGACY_WATCHLIST_TITLE_STORAGE_KEY = 'et_watchlist_title';

export const WATCHLISTS_UPDATED_EVENT = 'et-watchlists-updated';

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
    sanitized.push({ ticker });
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
