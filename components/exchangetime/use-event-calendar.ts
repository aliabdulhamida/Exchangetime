'use client';

import { useEffect, useState } from 'react';

import { buildCalendarWeek, calendarEmptyMessage, toWeekStart } from '@/lib/calendar-view';
import {
  LEGACY_WATCHLIST_STORAGE_KEY,
  WATCHLISTS_STORAGE_KEY,
  WATCHLISTS_UPDATED_EVENT,
  readWatchlists,
} from '@/lib/watchlists';

type CalendarScope = 'day' | 'week';

export function useEventCalendar<Row extends { symbol: string }>(
  data: Record<string, Row[]>,
  matches: (row: Row) => boolean,
  loading: boolean,
  notice: string,
) {
  const [selectedDate, setDate] = useState(() => new Date());
  const [scope, setScope] = useState<CalendarScope>('day');
  const [watchlistOnly, setWatchlistOnly] = useState(false);
  const [watchlistTickers, setWatchlistTickers] = useState<Set<string> | null>(null);

  useEffect(() => {
    function read() {
      let tickers: string[] = [];
      try {
        tickers = readWatchlists(window.localStorage).flatMap(({ items }) =>
          items.map(({ ticker }) => ticker),
        );
      } catch {}
      setWatchlistTickers(new Set(tickers));
    }
    function storageChanged(event: StorageEvent) {
      if (
        event.key === null ||
        event.key === WATCHLISTS_STORAGE_KEY ||
        event.key === LEGACY_WATCHLIST_STORAGE_KEY
      )
        read();
    }
    read();
    window.addEventListener(WATCHLISTS_UPDATED_EVENT, read);
    window.addEventListener('storage', storageChanged);
    return () => {
      window.removeEventListener(WATCHLISTS_UPDATED_EVENT, read);
      window.removeEventListener('storage', storageChanged);
    };
  }, []);

  const week = buildCalendarWeek(
    toWeekStart(selectedDate),
    data,
    (row) =>
      (!watchlistOnly || watchlistTickers?.has(row.symbol.trim().toUpperCase()) === true) &&
      matches(row),
  );
  const selectedIndex = (selectedDate.getDay() + 6) % 7;
  const day = week[selectedIndex];
  const visibleDays = scope === 'week' ? week : [day];
  const coveredDays = visibleDays.filter(({ covered }) => covered).length;
  const total = visibleDays.reduce((sum, entry) => sum + entry.total, 0);
  const count = visibleDays.reduce((sum, entry) => sum + entry.events.length, 0);

  function shiftWeek(offset: number) {
    setDate((current) => {
      const next = new Date(current);
      next.setDate(current.getDate() + offset * 7);
      return next;
    });
  }

  function openDay(index: number) {
    setDate(week[index].date);
    setScope('day');
  }

  return {
    selectedDate,
    setDate,
    shiftWeek,
    scope,
    setScope,
    week,
    day,
    visibleDays,
    selectedIndex,
    openDay,
    watchlistOnly,
    setWatchlistOnly,
    watchlistEmpty: watchlistTickers?.size === 0,
    coveredDays,
    total,
    count,
    empty: calendarEmptyMessage(loading, notice, coveredDays > 0, total, scope),
  };
}
