import { expect, it } from 'vitest';

import { createCalendarExport } from './calendar-export';
import { buildCalendarWeek, parseCalendarDate } from './calendar-view';

const now = new Date('2026-11-29T20:01:02.345Z');
const researchLink = (symbol: string) =>
  `https://www.exchangetime.de/dashboard?symbol=${encodeURIComponent(symbol)}`;
const week = buildCalendarWeek(
  parseCalendarDate('2026-12-28')!,
  {
    '2026-12-28': [{ symbol: ' AAA ', company: 'First Issuer' }],
    '2026-12-29': [{ symbol: 'BBB', company: 'Filtered Issuer' }],
    '2026-12-30': [
      { symbol: 'AAA', company: 'First Issuer' },
      { symbol: 'aaa', company: 'Duplicate' },
    ],
  },
  ({ symbol }) => symbol !== 'BBB',
);

it('exports the filtered week and selected day with calendar dates and stable identifiers', () => {
  const weekly = createCalendarExport('earnings', week, researchLink, now)!;
  const daily = createCalendarExport('earnings', [week[2]], researchLink, now)!;
  const dividend = createCalendarExport('dividend', [week[2]], researchLink, now)!;

  expect(weekly.match(/BEGIN:VEVENT/g)).toHaveLength(2);
  expect(weekly).not.toContain('BBB');
  expect(weekly).not.toContain('Duplicate');
  expect(weekly).toContain('UID:earnings-20261228-AAA@exchangetime.de');
  expect(weekly).toContain('UID:earnings-20261230-AAA@exchangetime.de');
  expect(daily.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  expect(daily).toContain('UID:earnings-20261230-AAA@exchangetime.de');
  expect(daily).toContain(
    'DTSTAMP:20261129T200102Z\r\nDTSTART;VALUE=DATE:20261230\r\nTRANSP:TRANSPARENT',
  );
  expect(daily).toContain(`URL:${researchLink('AAA')}`);
  expect(dividend).toContain('UID:dividend-20261230-AAA@exchangetime.de');
  expect(dividend).toContain('SUMMARY:AAA ex-dividend date');
  expect(createCalendarExport('earnings', [week[1]], researchLink, now)).toBeNull();
});

it('escapes provider text and folds UTF-8 content without introducing new properties', () => {
  const name = 'Müller, 東京; Grüße\\' + '🚀'.repeat(30) + '\r\nATTENDEE:unexpected';
  const [day] = buildCalendarWeek(
    parseCalendarDate('2026-12-28')!,
    {
      '2026-12-28': [{ symbol: 'ABC', company: name }],
    },
    () => true,
  );
  const contents = createCalendarExport('earnings', [day], researchLink, now)!;
  const unfolded = contents.replace(/\r\n /g, '');

  expect(contents).toMatch(/\r\nEND:VCALENDAR\r\n$/);
  expect(contents.split('\r\n').every((line) => Buffer.byteLength(line) <= 75)).toBe(true);
  expect(unfolded).toContain(
    'DESCRIPTION:Müller\\, 東京\\; Grüße\\\\' + '🚀'.repeat(30) + '\\nATTENDEE:unexpected',
  );
  expect(unfolded).not.toContain('\r\nATTENDEE:');
  expect(unfolded).toContain('Source: EarningsHub via Exchange Time.');
});
