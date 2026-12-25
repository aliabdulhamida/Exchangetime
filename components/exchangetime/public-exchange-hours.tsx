'use client';

import { useEffect, useMemo, useState } from 'react';

import { exchangeCoverageLabel, exchangeDay, exchangeRegularHours, exchangeWeekdayLabel, localCalendarDate, type ExchangeDirectoryRow } from '@/lib/exchange-directory';

const commonZones = ['Europe/Berlin', 'Europe/London', 'America/New_York', 'America/Los_Angeles', 'UTC', 'Asia/Dubai', 'Asia/Kolkata', 'Asia/Hong_Kong', 'Asia/Tokyo', 'Australia/Sydney'];

export default function PublicExchangeHours({ rows }: { rows: ExchangeDirectoryRow[] }) {
  const [query, setQuery] = useState('');
  const [region, setRegion] = useState('');
  const [date, setDate] = useState('');
  const [zone, setZone] = useState('Europe/Berlin');
  const [browserZone, setBrowserZone] = useState('');
  const regions = useMemo(() => [...new Set(rows.map(row => row.region))].sort(), [rows]);
  useEffect(() => {
    const detected = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    setBrowserZone(detected);
    setZone(detected);
    setDate(localCalendarDate(new Date(), detected));
  }, []);
  const zones = [...new Set([...(browserZone ? [browserZone] : []), ...commonZones])];
  const filtered = rows.filter(row => (!region || row.region === region) && `${row.code} ${row.name} ${row.city}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="public-exchange-directory" aria-labelledby="exchange-directory-heading">
    <header className="public-exchange-toolbar">
      <div><h2 id="exchange-directory-heading">Stock exchange trading hours</h2><p className="terminal-note">Regular schedules in exchange-local time, plus date-specific hours in your chosen time zone.</p></div>
      <div className="public-exchange-controls">
        <label>Find an exchange<input type="search" className="terminal-input" placeholder="NYSE, Tokyo, London…" value={query} onChange={event => setQuery(event.target.value)} /></label>
        <label>Region<select className="terminal-input" value={region} onChange={event => setRegion(event.target.value)}><option value="">All regions</option>{regions.map(name => <option key={name}>{name}</option>)}</select></label>
        <label>Exchange calendar date<input className="terminal-input" type="date" value={date} onChange={event => setDate(event.target.value)} /></label>
        <label>Your time zone<select className="terminal-input" value={zone} onChange={event => setZone(event.target.value)}>{zones.map(name => <option key={name} value={name}>{name}{name === browserZone ? ' (your device)' : ''}</option>)}</select></label>
      </div>
      <p className="terminal-note" aria-live="polite">{filtered.length} of {rows.length} exchanges{date ? ` · ${date} in each exchange's local calendar` : ''}. Day offsets (+1d / −1d) indicate a different date in your time zone.</p>
    </header>
    <div className="public-exchange-table-wrap" tabIndex={0} role="region" aria-label="Exchange hours table">
      <table className="public-exchange-table">
        <thead><tr><th scope="col">Exchange</th><th scope="col">Regular local hours</th><th scope="col">2027 calendar</th><th scope="col">{date ? `Selected date · ${zone}` : 'Your time zone'}</th></tr></thead>
        <tbody>{filtered.map(row => {
          const day = date ? exchangeDay(row.schedule, date, zone) : null;
          return <tr key={row.code}>
            <th scope="row"><strong>{row.code === 'NASDAQ' ? 'Nasdaq' : row.code}</strong><span>{row.name} · {row.city}</span></th>
            <td><strong className="public-exchange-time">{exchangeRegularHours(row.schedule)}</strong><span>{exchangeWeekdayLabel(row.schedule)} · {row.schedule.timezone}</span></td>
            <td><span className="public-exchange-coverage">{exchangeCoverageLabel(row.schedule)}</span>{row.website && <a className="public-exchange-source" href={row.website} target="_blank" rel="noopener noreferrer">Exchange website ↗</a>}</td>
            <td>{day ? <><strong data-status={day.status} className="public-exchange-status">{day.converted || day.status}</strong><span>{day.converted ? day.status + (day.reason ? ' · ' + day.reason : '') : day.reason}</span>{day.local && <span>Local: {day.local}</span>}</> : <span>Select a date to convert opening and closing times.</span>}</td>
          </tr>;
        })}</tbody>
      </table>
      {!filtered.length && <p className="terminal-empty">No matching exchanges. Try another name or region.</p>}
    </div>
  </section>;
}
