import { parseCalendarDate, type CalendarDay } from './calendar-view';

const eventTypes = {
  earnings: { title: 'earnings', source: 'EarningsHub' },
  dividend: { title: 'ex-dividend date', source: 'Nasdaq' },
} as const;

export type CalendarExportKind = keyof typeof eventTypes;
type CalendarEvent = { symbol: string; company: string };
const encoder = new TextEncoder();

function escapeText(value: string) {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/[;,]/g, '\\$&');
}

function foldLine(line: string) {
  let bytes = 0;
  let folded = '';
  for (const character of line) {
    const width = encoder.encode(character).length;
    if (bytes + width > 75) {
      folded += '\r\n ';
      bytes = 1;
    }
    folded += character;
    bytes += width;
  }
  return folded;
}

export function createCalendarExport(
  kind: CalendarExportKind,
  days: readonly CalendarDay<CalendarEvent>[],
  researchLink: (symbol: string) => string,
  now = new Date(),
) {
  const { title, source } = eventTypes[kind];
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Exchange Time//Market Calendar//EN'];
  const timestamp = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const seen = new Set<string>();

  for (const { key, events } of days) {
    if (!parseCalendarDate(key)) continue;
    const date = key.replaceAll('-', '');
    for (const { symbol: ticker, company } of events) {
      const symbol = ticker.trim().toUpperCase();
      if (!symbol) continue;
      const uid = `${kind}-${date}-${encodeURIComponent(symbol)}@exchangetime.de`;
      if (seen.has(uid)) continue;
      seen.add(uid);

      const description = [
        typeof company === 'string' ? company.trim() : '',
        `Source: ${source} via Exchange Time. Check the source for any schedule changes.`,
      ]
        .filter(Boolean)
        .join('\n');
      lines.push(
        'BEGIN:VEVENT',
        'UID:' + uid,
        'DTSTAMP:' + timestamp,
        'DTSTART;VALUE=DATE:' + date,
        'TRANSP:TRANSPARENT',
        'SUMMARY:' + escapeText(`${symbol} ${title}`),
        'DESCRIPTION:' + escapeText(description),
        'URL:' + researchLink(symbol),
        'END:VEVENT',
      );
    }
  }

  return seen.size ? [...lines, 'END:VCALENDAR', ''].map(foldLine).join('\r\n') : null;
}
