import { expect, it } from 'vitest';

import {
  buildCalendarWeek,
  calendarEmptyMessage,
  getISOWeek,
  localCalendarKey,
  parseCalendarDate,
  toWeekStart,
} from './calendar-view';
import { readWatchlists } from './watchlists';

it('parses local calendar dates without accepting normalized invalid days', () => {
  expect(localCalendarKey(parseCalendarDate('2026-11-18')!)).toBe('2026-11-18');
  expect(parseCalendarDate('2026-02-30')).toBeNull();
  expect(parseCalendarDate('bad')).toBeNull();
});
it('distinguishes empty filters, missing coverage, no events and failures', () => {
  expect(calendarEmptyMessage(false, '', true, 2).title).toBe('No matching events');
  expect(calendarEmptyMessage(false, '', true, 0).title).toBe('No events reported');
  expect(calendarEmptyMessage(false, '', false, 0).title).toBe('Date outside feed coverage');
  expect(calendarEmptyMessage(false, 'Unavailable', false, 0).title).toBe('Calendar unavailable');
  expect(calendarEmptyMessage(false, '', false, 0, 'week').title).toBe(
    'Week outside feed coverage',
  );
  expect(calendarEmptyMessage(false, '', true, 2, 'week').description).toContain('this week');
});

it('groups a week across years and preserves the distinction between zero entries and missing coverage', () => {
  const selected = parseCalendarDate('2026-01-02')!;
  const start = toWeekStart(selected);
  const week = buildCalendarWeek(
    start,
    {
      '2025-12-29': [{ symbol: 'AAA' }, { symbol: 'BBB' }],
      '2026-01-02': [{ symbol: 'AAA' }],
      '2026-01-03': [],
    },
    ({ symbol }) => symbol === 'AAA',
  );

  expect(getISOWeek(selected)).toBe(1);
  expect(week.map(({ key }) => key)).toEqual([
    '2025-12-29',
    '2025-12-30',
    '2025-12-31',
    '2026-01-01',
    '2026-01-02',
    '2026-01-03',
    '2026-01-04',
  ]);
  expect(week[0]).toMatchObject({ covered: true, total: 2, events: [{ symbol: 'AAA' }] });
  expect(week[4]).toMatchObject({ covered: true, total: 1, events: [{ symbol: 'AAA' }] });
  expect(week[5]).toMatchObject({ covered: true, total: 0, events: [] });
  expect(week[6]).toMatchObject({ covered: false, total: 0, events: [] });
});

it('reads current lists together and uses legacy storage only when there are no current lists', () => {
  const records = new Map([['et_watchlist', JSON.stringify([' OLD '])]]);
  const storage = { getItem: (key: string) => records.get(key) ?? null };
  expect(readWatchlists(storage)[0].items).toEqual([{ ticker: 'OLD' }]);
  records.set(
    'et_watchlists',
    JSON.stringify([
      { id: 'a', title: 'A', items: [{ ticker: ' aaa ' }, { ticker: 'AAA' }] },
      { id: 'b', title: 'B', items: [{ ticker: 'BBB.DE' }] },
    ]),
  );
  expect(readWatchlists(storage).map(({ items }) => items)).toEqual([
    [{ ticker: 'AAA' }],
    [{ ticker: 'BBB.DE' }],
  ]);
  records.set('et_watchlists', JSON.stringify([{ id: 'a', title: 'A', items: [] }]));
  expect(readWatchlists(storage)[0].items).toEqual([]);
});
