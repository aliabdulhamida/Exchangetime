import { describe, expect, it } from 'vitest';

import { convertExchangeTime, exchangeCoverageLabel, exchangeDay, exchangeRegularHours, exchangeWeekdayLabel, isCalendarDate } from './exchange-directory';
import marketHours from './exchangeinfo';

describe('public exchange-hours directory', () => {
  it('uses the same 45 markets and calendar coverage as the dashboard', () => {
    const markets = Object.values(marketHours);
    expect(markets).toHaveLength(45);
    expect(markets.filter(schedule => exchangeCoverageLabel(schedule) === 'Calendar available')).toHaveLength(30);
    expect(markets.filter(schedule => exchangeCoverageLabel(schedule) === 'Partial calendar')).toHaveLength(4);
    expect(markets.filter(schedule => exchangeCoverageLabel(schedule) === 'Schedule only')).toHaveLength(11);
    expect(markets.every(schedule => exchangeRegularHours(schedule).length > 0)).toBe(true);
  });

  it('converts NYSE sessions with the date-specific US and European daylight saving rules', () => {
    expect(exchangeDay(marketHours.NYSE, '2027-01-04', 'Europe/Berlin')).toMatchObject({ status: 'Scheduled', local: '09:30–16:00', converted: '15:30–22:00' });
    expect(exchangeDay(marketHours.NYSE, '2027-03-15', 'Europe/Berlin')).toMatchObject({ converted: '14:30–21:00' });
    expect(exchangeDay(marketHours.NYSE, '2027-04-06', 'Europe/Berlin')).toMatchObject({ converted: '15:30–22:00' });
    expect(exchangeDay(marketHours.NYSE, '2027-11-26', 'Europe/Berlin')).toMatchObject({ status: 'Special hours', local: '09:30–13:00', converted: '15:30–19:00' });
  });

  it('converts both Tokyo cash sessions and indicates previous/next-day boundaries', () => {
    expect(exchangeDay(marketHours.JPX, '2027-01-04', 'Europe/Berlin')).toMatchObject({ converted: '01:00–03:30 / 04:30–07:30' });
    expect(convertExchangeTime('2027-01-04', '09:00', 'Asia/Tokyo', 'America/New_York')).toBe('19:00 (-1d)');
    expect(convertExchangeTime('2027-01-04', '16:00', 'America/New_York', 'Asia/Tokyo')).toBe('06:00 (+1d)');
    expect(convertExchangeTime('2027-03-14', '02:30', 'America/New_York', 'Europe/Berlin')).toBe('Unavailable');
  });

  it('keeps holidays, weekends, unconfirmed dates and partial years distinct', () => {
    expect(exchangeDay(marketHours.NYSE, '2027-01-01', 'UTC')).toMatchObject({ status: 'Closed', converted: '' });
    expect(exchangeDay(marketHours.NYSE, '2027-01-02', 'UTC')).toMatchObject({ status: 'Closed', converted: '' });
    expect(exchangeDay(marketHours.XETRA, '2027-12-30', 'UTC')).toMatchObject({ status: 'Unconfirmed', converted: '' });
    expect(exchangeDay(marketHours.KRX, '2027-01-01', 'UTC')).toMatchObject({ status: 'Closed' });
    expect(exchangeDay(marketHours.KRX, '2027-01-04', 'UTC')).toMatchObject({ status: 'Special hours', local: '10:00–15:30' });
    expect(exchangeDay(marketHours.KRX, '2027-07-01', 'UTC')).toMatchObject({ status: 'Unconfirmed', converted: '' });
    expect(exchangeDay(marketHours.IDX, '2027-07-01', 'UTC')).toMatchObject({ status: 'Unconfirmed' });
  });

  it('accounts for weekly short sessions and does not normalize invalid dates', () => {
    expect(exchangeWeekdayLabel(marketHours.TASE)).toContain('Fri closes 13:34');
    expect(exchangeDay(marketHours.TASE, '2027-01-08', 'UTC')).toMatchObject({ status: 'Special hours', local: '10:00–13:34' });
    expect(isCalendarDate('2027-02-30')).toBe(false);
    expect(exchangeDay(marketHours.NYSE, '2027-02-30', 'UTC')).toBeNull();
  });
});
