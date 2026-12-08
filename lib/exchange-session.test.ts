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
  expect(exchangeSession(marketHours.JPX, new Date('2027-01-04T01:00:00Z')).status).toBe(
    'Schedule only',
  );
});
