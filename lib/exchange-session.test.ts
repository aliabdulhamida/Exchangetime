import { expect, it } from 'vitest';

import { exchangeSession } from './exchange-session';
import marketHours from './exchangeinfo';

it('uses the local exchange date across UTC midnight', () => {
  const state = exchangeSession(marketHours.NYSE, new Date('2026-11-27T02:00:00Z'));
  expect(state.date).toBe('2026-11-26');
  expect(state.status).toBe('Closed');
  expect(state.next).toBe('Opens 2026-11-27 · 09:30');
});
it('ends the NYSE session exactly at the configured early close', () => {
  expect(exchangeSession(marketHours.NYSE, new Date('2026-11-27T17:59:59Z')).status).toBe('Open');
  expect(exchangeSession(marketHours.NYSE, new Date('2026-11-27T18:00:00Z')).next).toBe(
    'Opens 2026-11-30 · 09:30',
  );
});
it('uses both Tokyo sessions and excludes the lunch break', () => {
  expect(exchangeSession(marketHours.JPX, new Date('2026-11-17T02:30:00Z')).next).toBe(
    'Opens 12:30',
  );
  expect(exchangeSession(marketHours.JPX, new Date('2026-11-17T06:29:00Z')).status).toBe('Open');
  expect(exchangeSession(marketHours.JPX, new Date('2026-11-17T06:30:00Z')).status).toBe('Closed');
});
it('does not claim an open session in a year without calendar coverage', () => {
  expect(exchangeSession(marketHours.NYSE, new Date('2040-11-16T15:00:00Z')).status).toBe(
    'Schedule only',
  );
});

it.each([
  ['NYSE', marketHours.NYSE, '09:30', '16:00'],
  ['Nasdaq', marketHours.NASDAQ, '09:30', '16:00'],
  ['Xetra', marketHours.XETRA, '09:00', '17:30'],
  ['LSE', marketHours.LSE, '08:00', '16:30'],
] as const)('uses the 2027 calendar for %s', (_market, schedule, open, close) => {
  expect(exchangeSession(schedule, new Date('2027-01-01T15:00:00Z'))).toMatchObject({
    status: 'Closed',
    holiday: "New Year's Day",
    next: 'Opens 2027-01-04 · ' + open,
  });
  expect(exchangeSession(schedule, new Date('2027-01-04T15:00:00Z'))).toMatchObject({
    status: 'Open',
    next: 'Closes ' + close,
  });
});

it('finds the next Xetra opening across the year boundary', () => {
  expect(exchangeSession(marketHours.XETRA, new Date('2026-12-30T13:00:00Z'))).toMatchObject({
    status: 'Closed',
    next: 'Opens 2027-01-04 · 09:00',
  });
});

it.each([
  ['NYSE', marketHours.NYSE, '2027-11-26T17:59:59Z', '2027-11-26T18:00:00Z', '13:00'],
  ['Nasdaq', marketHours.NASDAQ, '2027-11-26T17:59:59Z', '2027-11-26T18:00:00Z', '13:00'],
  ['LSE', marketHours.LSE, '2027-12-24T12:29:59Z', '2027-12-24T12:30:00Z', '12:30'],
] as const)(
  'uses the published 2027 early close for %s',
  (_market, schedule, before, at, close) => {
    expect(exchangeSession(schedule, new Date(before))).toMatchObject({
      status: 'Open',
      next: 'Closes ' + close,
    });
    expect(exchangeSession(schedule, new Date(at)).status).toBe('Closed');
  },
);

it('does not guess at the unconfirmed Xetra year-end session', () => {
  expect(exchangeSession(marketHours.XETRA, new Date('2027-12-29T17:00:00Z'))).toMatchObject({
    status: 'Closed',
    next: '',
  });
  expect(exchangeSession(marketHours.XETRA, new Date('2027-12-30T12:00:00Z'))).toMatchObject({
    status: 'Schedule only',
    next: '',
  });
});

it('leaves other markets in schedule-only mode until their 2027 calendars are verified', () => {
  expect(exchangeSession(marketHours.JPX, new Date('2028-01-04T01:00:00Z')).status).toBe(
    'Schedule only',
  );
});

// Year rollover, ordinary cash-equity lunch and short-session boundaries.
it.each([
  ["JPX","2026-12-30T06:30:00Z","Closed","Opens 2027-01-04 · 09:00"],
  ["JPX","2027-01-04T00:00:00Z","Open","Closes 11:30"],
  ["JPX","2027-01-04T02:30:00Z","Closed","Opens 12:30"],
  ["JPX","2027-01-04T03:30:00Z","Open","Closes 15:30"],
  ["JPX","2027-05-04T00:00:00Z","Closed","Opens 2027-05-06 · 09:00"],
  ["HKEX","2027-01-04T04:30:00Z","Closed","Opens 13:00"],
  ["HKEX","2027-02-05T04:00:00Z","Closed","Opens 2027-02-10 · 09:30"],
  ["SGX","2027-01-04T04:00:00Z","Closed","Opens 13:00"],
  ["TASE","2027-01-08T11:33:00Z","Open","Closes 13:34"],
  ["TASE","2027-01-08T11:34:00Z","Closed","Opens 2027-01-11 · 10:00"],
  ["TASE","2027-04-26T11:14:00Z","Closed","Opens 2027-04-29 · 10:00"],
] as const)('uses verified %s session at %s', (market, date, status, next) => {
  expect(exchangeSession(marketHours[market], new Date(date))).toMatchObject({ status, next });
});

it.each(["JPX","HKEX","SSE","SZSE","TWSE","NSE","BSE","Euronext","BorsaItaliana","ISE","OSE","BME","OMX","SIX","WSE","SGX","SET","HOSE","TASE","TSX","BMV","B3","ASX","NZX","CSE","JSE"] as const)('covers all published 2027 dates for %s without assuming 2028', (market) => {
  const schedule = marketHours[market];
  const entries = Object.entries(schedule.holidays).filter(([date]) => date.startsWith('2027-'));
  expect(entries.length).toBeGreaterThan(0);
  for (const [date, holiday] of entries) {
    // Derive UTC instant that falls on local noon of the published date.
    const base = Date.parse(date + 'T12:00:00Z');
    const formatter = new Intl.DateTimeFormat('en-GB', { timeZone: schedule.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const localHours = Number(formatter.format(new Date(base)).slice(0, 2));
    let target = base + (12-localHours) * 3600000;
    // NZX and other date-boundary offsets may need a day correction.
    let state = exchangeSession(schedule, new Date(target));
    if (state.date < date) state = exchangeSession(schedule, new Date(target + 86400000));
    if (state.date > date) state = exchangeSession(schedule, new Date(target - 86400000));
    expect(state.date).toBe(date);
    expect(state.holiday).toBe(holiday.reason);
    if (!holiday.closeEarly) expect(state.status).toBe('Closed');
  }
  expect(exchangeSession(schedule, new Date('2028-07-01T12:00:00Z')).status).toBe('Schedule only');
});

it.each(["MOEX","KRX","IDX","PSE","DFM","ADX","EGX","NSE_Nigeria","ZSE","GSE","NSE_Kenya","Santiago","BVC","BVL","BVBA"] as const)('does not claim 2027 coverage for %s without a complete calendar', (market) => {
  expect(exchangeSession(marketHours[market], new Date('2027-07-01T12:00:00Z')).status).toBe('Schedule only');
});

it.each([
  ["NSE","2027-10-29"],
  ["BSE","2027-10-29"],
  ["Euronext","2027-12-24"],
  ["Euronext","2027-12-31"],
  ["BorsaItaliana","2027-12-24"],
  ["BorsaItaliana","2027-12-31"],
  ["ISE","2027-12-24"],
  ["ISE","2027-12-31"],
  ["OSE","2027-03-24"],
  ["BME","2027-12-24"],
  ["BME","2027-12-31"],
  ["NZX","2027-12-24"],
  ["NZX","2027-12-31"],
  ["JSE","2027-12-24"],
  ["JSE","2027-12-31"],
] as const)('keeps %s on schedule-only mode for pending special date %s', (market, date) => {
  let instant = Date.parse(date + 'T12:00:00Z');
  const schedule = marketHours[market];
  if (exchangeSession(schedule, new Date(instant)).date > date) instant -= 43200000;
  if (exchangeSession(schedule, new Date(instant)).date < date) instant += 43200000;
  expect(exchangeSession(schedule, new Date(instant))).toMatchObject({ date, status: 'Schedule only', next: '' });
});

it.each([
  ['2027-02-09T15:00:00Z', 'Closed', 'Opens 2027-02-10 · 13:00'],
  ['2027-02-10T15:59:59Z', 'Closed', 'Opens 13:00'],
  ['2027-02-10T16:00:00Z', 'Open', 'Closes 17:55'],
  ['2027-02-10T20:54:59Z', 'Open', 'Closes 17:55'],
  ['2027-02-10T20:55:00Z', 'Closed', 'Opens 2027-02-11 · 10:00'],
] as const)('uses the B3 Ash Wednesday override at %s', (date, status, next) => {
  expect(exchangeSession(marketHours.B3, new Date(date))).toMatchObject({ status, next });
});

it('displays the B3 Ash Wednesday hours only on the date of the override', () => {
  expect(exchangeSession(marketHours.B3, new Date('2027-02-10T16:00:00Z')).hours).toBe(
    '13:00–17:55',
  );
  expect(exchangeSession(marketHours.B3, new Date('2027-02-11T16:00:00Z')).hours).toBe(
    '10:00–17:00',
  );
});

it('does not imply calendar coverage based on a date override alone', () => {
  const schedule = {
    ...marketHours.B3,
    dateSessionOverrides: { '2028-02-09': [{ open: '13:00', close: '17:55' }] },
  };
  expect(exchangeSession(schedule, new Date('2028-02-09T16:00:00Z'))).toMatchObject({
    status: 'Schedule only',
    next: '',
  });
});

it('shows the same NYSE Christmas Eve hours in the label and countdown', () => {
  expect(exchangeSession(marketHours.NYSE, new Date('2026-12-24T17:59:00Z'))).toMatchObject({
    status: 'Open', next: 'Closes 13:00', hours: '09:30–13:00',
  });
  expect(exchangeSession(marketHours.NYSE, new Date('2026-12-24T18:00:00Z'))).toMatchObject({
    status: 'Closed', hours: '09:30–13:00',
  });
  expect(exchangeSession(marketHours.NYSE, new Date('2026-12-23T17:59:00Z')).hours).toBe('09:30–16:00');
});

it('removes the HKEX afternoon segment from the Christmas Eve hours label', () => {
  expect(exchangeSession(marketHours.HKEX, new Date('2026-12-24T03:59:00Z'))).toMatchObject({
    status: 'Open', next: 'Closes 12:00', hours: '09:30–12:00 (regular session)',
  });
  expect(exchangeSession(marketHours.HKEX, new Date('2026-12-24T04:00:00Z'))).toMatchObject({
    status: 'Closed', hours: '09:30–12:00 (regular session)',
  });
});

it('closes IDX on Christmas Eve according to the exchange calendar', () => {
  expect(exchangeSession(marketHours.IDX, new Date('2026-12-24T04:00:00Z'))).toMatchObject({
    status: 'Closed', next: 'Opens 2026-12-28 · 09:00',
  });
});

it('closes BYMA for the whole New Year’s Eve session', () => {
  expect(exchangeSession(marketHours.BVBA, new Date('2026-12-31T15:00:00Z'))).toMatchObject({
    status: 'Closed', next: '',
  });
});


// The clock represents continuous cash-equity sessions, not auctions or trade-at-last.
it.each(['SSE', 'SZSE'] as const)('uses the verified %s lunch and closing auction boundaries', (market) => {
  const schedule = marketHours[market];
  expect(exchangeSession(schedule, new Date('2027-01-04T01:30:00Z'))).toMatchObject({
    status: 'Open', next: 'Closes 11:30', hours: '09:30–11:30 / 13:00–14:57 (regular session)',
  });
  expect(exchangeSession(schedule, new Date('2027-01-04T03:29:59Z')).status).toBe('Open');
  expect(exchangeSession(schedule, new Date('2027-01-04T03:30:00Z'))).toMatchObject({ status: 'Closed', next: 'Opens 13:00' });
  expect(exchangeSession(schedule, new Date('2027-01-04T04:59:59Z')).status).toBe('Closed');
  expect(exchangeSession(schedule, new Date('2027-01-04T05:00:00Z'))).toMatchObject({ status: 'Open', next: 'Closes 14:57' });
  expect(exchangeSession(schedule, new Date('2027-01-04T06:56:59Z')).status).toBe('Open');
  expect(exchangeSession(schedule, new Date('2027-01-04T06:57:00Z'))).toMatchObject({ status: 'Closed', next: 'Opens 2027-01-05 · 09:30' });
});

it.each(['SSE', 'SZSE'] as const)('uses %s official 2027 closures and reopening', (market) => {
  const schedule = marketHours[market];
  expect(exchangeSession(schedule, new Date('2027-01-01T04:00:00Z'))).toMatchObject({ status: 'Closed', next: 'Opens 2027-01-04 · 09:30' });
  expect(exchangeSession(schedule, new Date('2027-02-05T04:00:00Z'))).toMatchObject({ status: 'Closed', next: 'Opens 2027-02-15 · 09:30' });
  expect(exchangeSession(schedule, new Date('2027-09-15T04:00:00Z'))).toMatchObject({ status: 'Closed', next: 'Opens 2027-09-16 · 09:30' });
  expect(exchangeSession(schedule, new Date('2027-10-07T04:00:00Z'))).toMatchObject({ status: 'Closed', next: 'Opens 2027-10-08 · 09:30' });
  expect(exchangeSession(schedule, new Date('2027-02-15T01:30:00Z')).status).toBe('Open');
});

it('uses the PSE lunch and regular close, excluding closing phases', () => {
  const schedule = marketHours.PSE;
  expect(exchangeSession(schedule, new Date('2026-12-28T01:30:00Z'))).toMatchObject({
    status: 'Open', next: 'Closes 12:00', hours: '09:30–12:00 / 13:00–14:45 (regular session)',
  });
  expect(exchangeSession(schedule, new Date('2026-12-28T03:59:59Z')).status).toBe('Open');
  expect(exchangeSession(schedule, new Date('2026-12-28T04:00:00Z'))).toMatchObject({ status: 'Closed', next: 'Opens 13:00' });
  expect(exchangeSession(schedule, new Date('2026-12-28T05:00:00Z'))).toMatchObject({ status: 'Open', next: 'Closes 14:45' });
  expect(exchangeSession(schedule, new Date('2026-12-28T06:44:59Z')).status).toBe('Open');
  expect(exchangeSession(schedule, new Date('2026-12-28T06:45:00Z'))).toMatchObject({ status: 'Closed', next: 'Opens 2026-12-29 · 09:30' });
});

it.each(['DFM', 'ADX'] as const)('uses %s regular continuous session and confirmed reopening', (market) => {
  const schedule = marketHours[market];
  expect(exchangeSession(schedule, new Date('2026-12-28T10:00:00Z'))).toMatchObject({
    status: 'Open', next: 'Closes 14:45', hours: '10:00–14:45 (regular session)',
  });
  expect(exchangeSession(schedule, new Date('2026-12-28T10:44:59Z')).status).toBe('Open');
  expect(exchangeSession(schedule, new Date('2026-12-28T10:45:00Z'))).toMatchObject({ status: 'Closed', next: 'Opens 2026-12-29 · 10:00' });
  expect(exchangeSession(schedule, new Date('2027-01-01T07:00:00Z'))).toMatchObject({ status: 'Closed', next: 'Opens 2027-01-04 · 10:00' });
  expect(exchangeSession(schedule, new Date('2027-01-04T06:00:00Z'))).toMatchObject({ status: 'Open', next: 'Closes 14:45' });
  expect(exchangeSession(schedule, new Date('2027-01-05T07:00:00Z'))).toMatchObject({ status: 'Schedule only', next: '' });
});

it('shows only the confirmed PSE New Year closure and does not assume the rest of 2027', () => {
  expect(exchangeSession(marketHours.PSE, new Date('2027-01-01T04:00:00Z'))).toMatchObject({ status: 'Closed', holiday: "New Year's Day", next: '' });
  expect(exchangeSession(marketHours.PSE, new Date('2027-01-04T02:00:00Z'))).toMatchObject({ status: 'Schedule only', next: '' });
});

it('honours the KRX first trading day even though the full 2027 calendar is unknown', () => {
  const schedule = marketHours.KRX;
  expect(exchangeSession(schedule, new Date('2026-12-31T02:00:00Z'))).toMatchObject({ status: 'Closed', next: 'Opens 2027-01-04 · 10:00' });
  expect(exchangeSession(schedule, new Date('2027-01-01T02:00:00Z'))).toMatchObject({ status: 'Closed', next: 'Opens 2027-01-04 · 10:00' });
  expect(exchangeSession(schedule, new Date('2027-01-04T00:59:59Z'))).toMatchObject({ status: 'Closed', next: 'Opens 10:00', hours: '10:00–15:30' });
  expect(exchangeSession(schedule, new Date('2027-01-04T01:00:00Z'))).toMatchObject({ status: 'Open', next: 'Closes 15:30' });
  expect(exchangeSession(schedule, new Date('2027-01-04T06:30:00Z'))).toMatchObject({ status: 'Closed', next: '' });
  expect(exchangeSession(schedule, new Date('2027-01-05T01:00:00Z'))).toMatchObject({ status: 'Schedule only', next: '', hours: '09:00–15:30' });
});

it('uses the BSE 2027 equity schedule without guessing the Muhurat session', () => {
  expect(exchangeSession(marketHours.BSE, new Date('2027-01-26T06:00:00Z'))).toMatchObject({ status: 'Closed', next: 'Opens 2027-01-27 · 09:15' });
  expect(exchangeSession(marketHours.BSE, new Date('2027-10-29T06:00:00Z'))).toMatchObject({ status: 'Schedule only', next: '' });
});
