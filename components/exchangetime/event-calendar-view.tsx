'use client';

import { CalendarPlus, Star } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { createCalendarExport, type CalendarExportKind } from '@/lib/calendar-export';
import type { CalendarDay } from '@/lib/calendar-view';
import { downloadFile } from '@/lib/download-file';
import { SITE_URL } from '@/lib/seo-assets';

import { researchUrl } from './product-model';
import { ToolSegmented } from './tool-ui';

const scopes = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
];

export function CalendarViewControls({
  scope,
  setScope,
  watchlistOnly,
  setWatchlistOnly,
  watchlistEmpty,
  children,
}: {
  scope: 'day' | 'week';
  setScope: (scope: 'day' | 'week') => void;
  watchlistOnly: boolean;
  setWatchlistOnly: (only: boolean) => void;
  watchlistEmpty: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="calendar-view-controls">
      <ToolSegmented
        label="Calendar view"
        value={scope}
        onChange={(next) => setScope(next === 'week' ? 'week' : 'day')}
        options={scopes}
      />
      <button
        type="button"
        className="terminal-button calendar-watchlist-toggle"
        aria-pressed={watchlistOnly}
        onClick={() => setWatchlistOnly(!watchlistOnly)}
      >
        <Star size={15} aria-hidden /> Watchlist only
      </button>
      {children}
      {watchlistOnly && watchlistEmpty && (
        <p role="status" className="calendar-watchlist-note">
          No saved watchlist tickers.{' '}
          <button
            type="button"
            className="underline"
            onClick={() => window.dispatchEvent(new Event('et-watchlist'))}
          >
            Open watchlist
          </button>
        </p>
      )}
    </div>
  );
}

export function CalendarExportButton({
  kind,
  scope,
  visibleDays,
  count,
}: {
  kind: CalendarExportKind;
  scope: 'day' | 'week';
  visibleDays: readonly CalendarDay<{ symbol: string; company: string }>[];
  count: number;
}) {
  if (!count) return null;

  function exportEvents() {
    const contents = createCalendarExport(
      kind,
      visibleDays,
      (symbol) => SITE_URL + researchUrl(symbol),
    );
    if (!contents) return;
    const filename = `exchange-time-${kind}-${scope}-${visibleDays[0].key}.ics`;
    downloadFile(filename, new Blob([contents], { type: 'text/calendar;charset=utf-8' }));
  }

  return (
    <button
      type="button"
      className="terminal-button"
      aria-label={`Export .ics for this ${scope}`}
      title="Download the displayed events as all-day calendar entries"
      onClick={exportEvents}
    >
      <CalendarPlus size={15} aria-hidden /> Export .ics
    </button>
  );
}

export function CalendarAgenda<Row extends { symbol: string; company: string }>({
  week,
  openDay,
  describe,
}: {
  week: readonly CalendarDay<Row>[];
  openDay: (index: number) => void;
  describe: (event: Row) => string | null;
}) {
  return (
    <section className="calendar-agenda" aria-label="Weekly agenda">
      {week.map(
        ({ date, key, events }, index) =>
          events.length > 0 && (
            <section key={key} aria-labelledby={'agenda-' + key}>
              <header className="calendar-agenda-heading">
                <h3 id={'agenda-' + key}>
                  <time dateTime={key}>
                    {date.toLocaleDateString('en-GB', {
                      weekday: 'long',
                      month: 'short',
                      day: 'numeric',
                    })}
                  </time>
                </h3>
                <button
                  type="button"
                  className="terminal-button"
                  onClick={() => openDay(index)}
                  aria-label={`View ${date.toLocaleDateString('en-GB', { weekday: 'long', month: 'long', day: 'numeric' })}`}
                >
                  View day
                </button>
              </header>
              <ul>
                {events.map((event, position) => {
                  const detail = describe(event);
                  return (
                    <li key={event.symbol + '-' + position}>
                      <Link href={researchUrl(event.symbol)}>
                        <strong>{event.symbol}</strong>
                        {event.company && event.company !== event.symbol && (
                          <span>{event.company}</span>
                        )}
                      </Link>
                      {detail && <span>{detail}</span>}
                    </li>
                  );
                })}
              </ul>
            </section>
          ),
      )}
    </section>
  );
}

export function CalendarResultSummary({
  scope,
  count,
  total,
  coveredDays,
}: {
  scope: 'day' | 'week';
  count: number;
  total: number;
  coveredDays: number;
}) {
  return (
    coveredDays > 0 && (
      <p className="calendar-result-summary" aria-live="polite">
        {count === total
          ? `${total} ${total === 1 ? 'event' : 'events'}`
          : `${count} of ${total} events`}
        {scope === 'week' && <small>{coveredDays} of 7 days covered</small>}
      </p>
    )
  );
}
