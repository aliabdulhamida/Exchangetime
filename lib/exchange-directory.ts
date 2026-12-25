import { effectiveExchangeSessions, exchangeCalendarCoverage, exchangeDateIsConfirmed, regularExchangeSessions, type ExchangeSchedule } from './exchange-session';

export const EXCHANGE_HOURS_PATH = '/exchange-hours';
export const EXCHANGE_CALENDAR_YEAR = '2027';
export const EXCHANGE_HOURS_TITLE = 'World Stock Market Opening Hours & 2027 Holidays | Exchange Time';
export const EXCHANGE_HOURS_DESCRIPTION = 'Compare regular stock market opening and closing times across 45 exchanges worldwide, including NYSE, Nasdaq, Xetra, London and Tokyo. Convert sessions to your time zone and check 2027 holiday coverage.';

export type ExchangeDirectoryRow = { code: string; name: string; city: string; region: string; website?: string; schedule: ExchangeSchedule };
const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const formatters = new Map<string, Intl.DateTimeFormat>();

function localParts(instant: Date, zone: string) {
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    formatters.set(zone, formatter);
  }
  const parts = Object.fromEntries(formatter.formatToParts(instant).map(part => [part.type, part.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

export function localCalendarDate(instant: Date, zone: string) { return localParts(instant, zone).date; }

export function isCalendarDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const instant = new Date(date + 'T00:00:00Z');
  return Number.isFinite(instant.getTime()) && instant.toISOString().slice(0, 10) === date;
}

// Interpret a clock time on the exchange's calendar date, never using a fixed UTC offset.
function localTimeToInstant(date: string, time: string, zone: string): Date | null {
  const desired = Date.parse(`${date}T${time}:00Z`);
  if (!Number.isFinite(desired)) return null;
  let guess = desired;
  for (let attempt = 0; attempt < 4; attempt++) {
    const observed = localParts(new Date(guess), zone);
    if (observed.date === date && observed.time === time) return new Date(guess);
    guess += desired - Date.parse(`${observed.date}T${observed.time}:00Z`);
  }
  return null; // Nonexistent local times must not be silently normalized.
}

export function convertExchangeTime(date: string, time: string, exchangeZone: string, visitorZone: string): string {
  const instant = localTimeToInstant(date, time, exchangeZone);
  if (!instant) return 'Unavailable';
  const converted = localParts(instant, visitorZone);
  const dayOffset = (Date.parse(converted.date + 'T00:00:00Z') - Date.parse(date + 'T00:00:00Z')) / 86400000;
  return converted.time + (dayOffset ? ` (${dayOffset > 0 ? '+' : ''}${dayOffset}d)` : '');
}

export function exchangeRegularHours(schedule: ExchangeSchedule) {
  return regularExchangeSessions(schedule).map(pair => pair.join('–')).join(' / ');
}

export function exchangeWeekdayLabel(schedule: ExchangeSchedule) {
  const days = schedule.weekdays ?? [1, 2, 3, 4, 5];
  const label = days.join(',') === '1,2,3,4,5' ? 'Mon–Fri' : days.map(day => weekdays[day]).join(', ');
  const exceptions = Object.entries(schedule.weekdayCloseTimes ?? {}).map(([day, close]) => `${weekdays[Number(day)]} closes ${close}`);
  return [label, ...exceptions].join(' · ');
}

export function exchangeCoverageLabel(schedule: ExchangeSchedule, year = EXCHANGE_CALENDAR_YEAR) {
  const coverage = exchangeCalendarCoverage(schedule, year);
  return coverage === 'calendar' ? 'Calendar available' : coverage === 'partial' ? 'Partial calendar' : 'Schedule only';
}

export function exchangeDay(schedule: ExchangeSchedule, date: string, visitorZone: string) {
  if (!isCalendarDate(date)) return null;
  const holiday = schedule.holidays[date];
  if (!exchangeDateIsConfirmed(schedule, date)) return { status: 'Unconfirmed', reason: 'Check the exchange calendar', local: '', converted: '' };
  const day = new Date(date + 'T00:00:00Z').getUTCDay();
  if ((holiday && !holiday.closeEarly) || !(schedule.weekdays ?? [1, 2, 3, 4, 5]).includes(day)) {
    return { status: 'Closed', reason: holiday?.reason ?? 'Non-trading weekday', local: '', converted: '' };
  }
  const sessions = effectiveExchangeSessions(schedule, date);
  if (!sessions.length) return { status: 'Closed', reason: holiday?.reason ?? 'No regular session', local: '', converted: '' };
  return {
    status: holiday?.closeEarly || schedule.dateSessionOverrides?.[date] || schedule.weekdayCloseTimes?.[day] ? 'Special hours' : 'Scheduled',
    reason: holiday?.reason ?? '',
    local: sessions.map(pair => pair.join('–')).join(' / '),
    converted: sessions.map(([open, close]) => `${convertExchangeTime(date, open, schedule.timezone, visitorZone)}–${convertExchangeTime(date, close, schedule.timezone, visitorZone)}`).join(' / '),
  };
}
