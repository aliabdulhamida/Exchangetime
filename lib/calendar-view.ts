export function localCalendarKey(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

export function parseCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + 'T12:00:00');
  return Number.isFinite(date.getTime()) && localCalendarKey(date) === value ? date : null;
}

export function toWeekStart(date: Date) {
  const start = new Date(date);
  start.setHours(12, 0, 0, 0);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  return start;
}

export function getISOWeek(date: Date) {
  const thursday = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  thursday.setUTCDate(thursday.getUTCDate() + 4 - (thursday.getUTCDay() || 7));
  const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  return Math.ceil(((thursday.getTime() - yearStart) / 86400000 + 1) / 7);
}

export type CalendarDay<Row> = {
  date: Date;
  key: string;
  covered: boolean;
  total: number;
  events: Row[];
};

export function buildCalendarWeek<Row>(
  start: Date,
  data: Record<string, Row[]>,
  matches: (row: Row) => boolean,
): CalendarDay<Row>[] {
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(start);
    date.setDate(date.getDate() + index);
    const key = localCalendarKey(date);
    const rows = data[key] ?? [];
    return {
      date,
      key,
      covered: Object.hasOwn(data, key),
      total: rows.length,
      events: rows.filter(matches),
    };
  });
}

export function calendarEmptyMessage(
  loading: boolean,
  notice: string,
  covered: boolean,
  entries: number,
  scope: 'day' | 'week' = 'day',
) {
  const period = scope === 'week' ? 'week' : 'date';
  if (loading) return { title: 'Loading calendar', description: 'Checking reported events…' };
  if (entries > 0)
    return {
      title: 'No matching events',
      description: `Clear filters to show the reported events for this ${period}.`,
    };
  if (notice && !covered)
    return {
      title: 'Calendar unavailable',
      description: `This ${period} has no saved events. Retry the calendar feed.`,
    };
  if (!covered)
    return {
      title: scope === 'week' ? 'Week outside feed coverage' : 'Date outside feed coverage',
      description: `The provider has not supplied a calendar for this ${period}.`,
    };
  return {
    title: 'No events reported',
    description: `No events on covered ${scope === 'week' ? 'dates this week' : 'dates'}${notice ? ' in the saved snapshot' : ' from the provider'}.`,
  };
}
