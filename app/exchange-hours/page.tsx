import type { Metadata } from 'next';
import Link from 'next/link';

import Layout from '@/components/exchangetime/layout';
import PublicExchangeHours from '@/components/exchangetime/public-exchange-hours';
import { EXCHANGE_CALENDAR_YEAR, EXCHANGE_HOURS_DESCRIPTION, EXCHANGE_HOURS_PATH, EXCHANGE_HOURS_TITLE, exchangeCoverageLabel, exchangeRegularHours, type ExchangeDirectoryRow } from '@/lib/exchange-directory';
import { exchangeCalendarCoverage, type ExchangeSchedule } from '@/lib/exchange-session';
import marketHours, { exchangeInfo } from '@/lib/exchangeinfo.js';
import { serializeJsonLd, SITE_URL } from '@/lib/seo-assets';

export const metadata: Metadata = {
  title: EXCHANGE_HOURS_TITLE,
  description: EXCHANGE_HOURS_DESCRIPTION,
  alternates: { canonical: EXCHANGE_HOURS_PATH },
  robots: { index: true, follow: true },
  openGraph: { type: 'website', title: EXCHANGE_HOURS_TITLE, description: EXCHANGE_HOURS_DESCRIPTION, url: EXCHANGE_HOURS_PATH },
  twitter: { card: 'summary', title: EXCHANGE_HOURS_TITLE, description: EXCHANGE_HOURS_DESCRIPTION },
};

const info = exchangeInfo as Record<string, { name: string; website?: string }>;
const rows: ExchangeDirectoryRow[] = Object.entries(marketHours as Record<string, ExchangeSchedule & { city: string; region: string }>).map(([code, schedule]) => ({
  code, name: code === 'NASDAQ' ? 'Nasdaq Stock Market' : info[code]?.name ?? code, city: schedule.city, region: schedule.region, website: info[code]?.website, schedule,
}));
const calendar = rows.filter(row => exchangeCalendarCoverage(row.schedule, EXCHANGE_CALENDAR_YEAR) === 'calendar').length;
const partial = rows.filter(row => exchangeCalendarCoverage(row.schedule, EXCHANGE_CALENDAR_YEAR) === 'partial').length;
const structured = { '@context': 'https://schema.org', '@graph': [
  { '@type': 'WebPage', '@id': SITE_URL + EXCHANGE_HOURS_PATH, name: EXCHANGE_HOURS_TITLE, description: EXCHANGE_HOURS_DESCRIPTION, inLanguage: 'en', isPartOf: { '@type': 'WebSite', name: 'Exchange Time', url: SITE_URL } },
  { '@type': 'BreadcrumbList', itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Markets', item: SITE_URL + '/dashboard' },
    { '@type': 'ListItem', position: 2, name: 'Exchange hours', item: SITE_URL + EXCHANGE_HOURS_PATH },
  ] },
] };

export default function ExchangeHoursPage() {
  return <Layout><article className="asset-page public-exchange-page">
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(structured) }} />
    <nav aria-label="Breadcrumb" className="asset-breadcrumb"><Link href="/dashboard">Markets</Link><span aria-hidden="true">/</span><span>Exchange hours</span></nav>
    <header className="public-exchange-hero">
      <p className="terminal-note">GLOBAL MARKETS · REGULAR TRADING SESSIONS</p>
      <h1>World stock market opening hours</h1>
      <p>Find when stock exchanges open and close, compare local sessions with your own time zone, and check market holidays, lunch breaks and special trading hours.</p>
      <div className="public-exchange-metrics"><div><strong>{rows.length}</strong><span>Stock exchanges</span></div><div><strong>{calendar}</strong><span>2027 calendars available</span></div><div><strong>{partial}</strong><span>Partial 2027 calendars</span></div><div><strong>{rows.length - calendar - partial}</strong><span>2027 schedule only</span></div></div>
      <Link className="terminal-button" href="/dashboard?view=ExchangeTimes">Open live market clock ↗</Link>
    </header>
    <PublicExchangeHours rows={rows} />
    <section className="asset-context" aria-labelledby="holiday-calendar-title">
      <h2 id="holiday-calendar-title">Stock market holidays and early closes in {EXCHANGE_CALENDAR_YEAR}</h2>
      <p>Browse the dates currently recorded in the Exchange Time calendar. A calendar may include dates awaiting official confirmation, shown separately. Partial calendars and exchanges with no {EXCHANGE_CALENDAR_YEAR} holiday data are not treated as confirmed open on unverified dates. Consult the exchange for its latest announcements.</p>
      <div className="public-exchange-holidays">
        {rows.map(row => {
          const entries = Object.entries(row.schedule.holidays).filter(([date]) => date.startsWith(EXCHANGE_CALENDAR_YEAR + '-')).sort(([left], [right]) => left.localeCompare(right));
          const pending = row.schedule.unconfirmedSessionDates?.filter(date => date.startsWith(EXCHANGE_CALENDAR_YEAR + '-')) ?? [];
          const overrides = Object.entries(row.schedule.dateSessionOverrides ?? {}).filter(([date]) => date.startsWith(EXCHANGE_CALENDAR_YEAR + '-')).sort(([left], [right]) => left.localeCompare(right));
          return <details key={row.code}><summary><strong>{row.code} · {row.city}</strong><span>{exchangeCoverageLabel(row.schedule)} · {entries.length} holiday entries</span></summary>
            {entries.length ? <ul>{entries.map(([date, holiday]) => <li key={date}><time dateTime={date}>{date}</time><span>{holiday.reason ?? 'Holiday'}{holiday.closeEarly ? ` · Early close ${holiday.earlyCloseTime ?? 'time not specified'}` : ' · Closed'}</span></li>)}</ul> : <p>No {EXCHANGE_CALENDAR_YEAR} holiday entries available. Check the exchange's calendar.</p>}
            {overrides.length > 0 && <ul>{overrides.map(([date, sessions]) => <li key={date}><time dateTime={date}>{date}</time><span>Special session · {sessions.map(({ open, close }) => `${open}–${close}`).join(' / ')}</span></li>)}</ul>}
            {pending.length > 0 && <p className="terminal-note">Unconfirmed special sessions: {pending.join(', ')}. These are not treated as confirmed trading sessions.</p>}
            {row.website && <p><a className="public-exchange-source" href={row.website} target="_blank" rel="noopener noreferrer">Verify on the exchange website ↗</a></p>}
          </details>;
        })}
      </div>
    </section>
    <section className="asset-faq" aria-labelledby="exchange-faq-title">
      <h2 id="exchange-faq-title">Frequently asked questions about exchange hours</h2>
      <details open><summary>When does the NYSE and Nasdaq open?</summary><p>The New York Stock Exchange and Nasdaq regular equity sessions normally run at {exchangeRegularHours(marketHours.NYSE)} New York time, Monday through Friday. US holidays and early closes change the schedule. The regular session is distinct from pre-market, after-hours or overnight trading.</p></details>
      <details open><summary>When do Xetra, the London Stock Exchange and Tokyo open?</summary><p>Xetra's regular session is {exchangeRegularHours(marketHours.XETRA)} in Frankfurt. The London Stock Exchange normally trades {exchangeRegularHours(marketHours.LSE)} London time. Japan Exchange Group in Tokyo has two regular cash sessions, {exchangeRegularHours(marketHours.JPX)} Tokyo time. Holiday or special-session exceptions apply.</p></details>
      <details open><summary>Why do stock market opening hours change in my time zone?</summary><p>Daylight saving time starts and ends on different dates in different countries. Select a calendar date and a time zone to convert the exchange's scheduled sessions using the applicable time-zone rules. The exchange date is local to the exchange, and a converted session can fall on a different calendar day.</p></details>
      <details open><summary>Are these live exchange-status feeds?</summary><p>No. The timetable is based on the bundled Exchange Time schedules and holiday entries. It excludes unplanned outages and closures and does not guarantee execution at a broker. Where indicated, the regular session excludes auctions or trade-at-last sessions. Check the official venue before trading, especially on holidays or dates with incomplete coverage.</p></details>
    </section>
    <footer className="asset-context"><p>Want a live countdown with favorites and regions? <Link href="/dashboard?view=ExchangeTimes" className="public-exchange-source">Open the Exchange Time dashboard →</Link></p></footer>
  </article></Layout>;
}
