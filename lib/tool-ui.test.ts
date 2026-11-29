import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

import { buildCalendarWeek } from './calendar-view';
import * as files from './download-file';
import {
  CalendarAgenda,
  CalendarExportButton,
  CalendarResultSummary,
} from '../components/exchangetime/event-calendar-view';
import {
  CalendarWeekStrip,
  ToolEmptyState,
  ToolSegmented,
} from '../components/exchangetime/tool-ui';

it('renders a named segmented control with one selected option', () => {
  const html = renderToStaticMarkup(
    createElement(ToolSegmented, {
      label: 'Appearance',
      value: 'dark',
      onChange: () => {},
      options: [
        { value: 'light', label: 'Light' },
        { value: 'dark', label: 'Dark' },
      ],
    }),
  );
  expect(html).toContain('aria-label="Appearance"');
  expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
});

it('renders seven clearly named dates with a single selected date', () => {
  const dates = Array.from({ length: 7 }, (_, index) => new Date(2026, 10, 16 + index, 12));
  const html = renderToStaticMarkup(
    createElement(CalendarWeekStrip, {
      dates,
      selected: 3,
      onSelect: () => {},
      counts: [null, 0, 1, 2, null, null, null],
    }),
  );
  expect(html.match(/<button/g)).toHaveLength(7);
  expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
  expect(html).toContain('Thursday, 19 November 2026, 2 events');
  expect(html).toContain('Tuesday, 17 November 2026, 0 events');
  expect(html).toContain('Monday, 16 November 2026"');
});

it('shows explanatory empty states instead of fabricated values', () => {
  const html = renderToStaticMarkup(
    createElement(ToolEmptyState, {
      icon: null,
      title: 'No transactions',
      description: 'Add a real broker transaction to begin.',
    }),
  );
  expect(html).toContain('No transactions');
  expect(html).toContain('Add a real broker transaction');
});

it('renders dated agenda groups with research links and shows partial feed coverage', () => {
  const week = buildCalendarWeek(
    new Date(2026, 10, 16, 12),
    {
      '2026-11-16': [
        { symbol: 'AAA', company: 'First issuer' },
        { symbol: 'BBB', company: 'Filtered issuer' },
      ],
      '2026-11-17': [],
      '2026-11-18': [{ symbol: 'CCC', company: 'Second issuer' }],
    },
    ({ symbol }) => symbol !== 'BBB',
  );
  const agenda = renderToStaticMarkup(
    createElement(CalendarAgenda, {
      week,
      openDay: () => {},
      describe: () => 'After Market',
    }),
  );
  const summary = renderToStaticMarkup(
    createElement(CalendarResultSummary, {
      scope: 'week',
      count: 2,
      total: 3,
      coveredDays: 3,
    }),
  );

  expect(agenda).toMatch(/datetime="2026-11-16"/i);
  expect(agenda).toMatch(/datetime="2026-11-18"/i);
  expect(agenda).not.toMatch(/datetime="2026-11-17"/i);
  expect(agenda).not.toContain('Filtered issuer');
  expect(agenda).toContain('view=StockAnalysis&amp;symbol=CCC');
  expect(summary).toContain('2 of 3 events');
  expect(summary).toContain('3 of 7 days covered');
});

it('downloads the selected calendar scope as an .ics file and hides export for empty results', async () => {
  const week = buildCalendarWeek(
    new Date(2026, 10, 16, 12),
    {
      '2026-11-16': [{ symbol: 'AAA', company: 'First issuer' }],
      '2026-11-18': [{ symbol: 'CCC', company: 'Second issuer' }],
    },
    () => true,
  );
  const download = vi.spyOn(files, 'downloadFile').mockImplementation(() => {});
  try {
    const props = { kind: 'dividend', scope: 'day', visibleDays: [week[2]], count: 1 } as const;
    expect(CalendarExportButton({ ...props, count: 0 })).toBeNull();
    CalendarExportButton(props)!.props.onClick();

    expect(download).toHaveBeenCalledTimes(1);
    const [filename, blob] = download.mock.calls[0];
    expect(filename).toBe('exchange-time-dividend-day-2026-11-18.ics');
    expect(blob.type).toBe('text/calendar;charset=utf-8');
    const content = await blob.text();
    expect(content).toContain('SUMMARY:CCC ex-dividend date');
    expect(content).toContain(
      'URL:https://www.exchangetime.de/dashboard?view=StockAnalysis&symbol=CCC',
    );
    expect(content).not.toContain('AAA');
  } finally {
    download.mockRestore();
  }
});
