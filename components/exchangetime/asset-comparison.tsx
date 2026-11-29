'use client';

import { Link2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { isPriceSymbol } from '@/lib/asset-directory';
import { isBacktestCurrency } from '@/lib/backtest-preset';
import { downloadCsv } from '@/lib/csv-export';
import { comparePortfolio, portfolioRisk, type PortfolioObservation } from '@/lib/portfolio-risk';

import ComparisonInstrumentField from './comparison-instrument-field';
import FinancialTooltip from './financial-tooltip';
import { backtestUrl, comparisonUrl, researchUrl } from './product-model';
import { ToolSegmented } from './tool-ui';
import { signedPercent, useMarketSeries, type MarketSeries } from './use-market-series';

function observations(series?: MarketSeries): PortfolioObservation[] {
  return (
    series?.prices.map((value, index) => ({
      date: new Date(series.timestamps[index]).toISOString().slice(0, 10),
      value,
    })) ?? []
  );
}

const periods = [
  { value: '5', label: '5 sessions', sessions: 5 },
  { value: '21', label: '21 sessions', sessions: 21 },
  { value: '3mo', label: '3 months', sessions: 0 },
  { value: '1y', label: '1 year', sessions: 0 },
];

const benchmarks = [
  { symbol: '^GSPC', name: 'S&P 500' },
  { symbol: '^NDX', name: 'Nasdaq 100' },
  { symbol: '^GDAXI', name: 'DAX' },
];

export default function AssetComparison() {
  const params = useSearchParams();
  const first = params?.get('symbol')?.trim().toUpperCase() ?? '';
  const second = params?.get('against')?.trim().toUpperCase() ?? '';
  const period = periods.find(({ value }) => value === params?.get('period')) ?? periods[2];
  return (
    <Comparison
      key={JSON.stringify([first, second])}
      initialFirst={first}
      initialSecond={second}
      period={period}
    />
  );
}

function Comparison({
  initialFirst,
  initialSecond,
  period,
}: {
  initialFirst: string;
  initialSecond: string;
  period: (typeof periods)[number];
}) {
  const router = useRouter();
  const [first, setFirst] = useState(initialFirst);
  const [second, setSecond] = useState(initialSecond);
  const pair =
    isPriceSymbol(initialFirst) && isPriceSymbol(initialSecond) && initialFirst !== initialSecond
      ? [initialFirst, initialSecond]
      : [];
  const [error, setError] = useState('');
  const [share, setShare] = useState<{ url: string; fallback?: string }>();
  const historyRange = period.value === '1y' ? '1y' : '3mo';
  const { entries, refresh } = useMarketSeries(pair, historyRange);
  const [left, right] = pair.map((symbol) => entries[symbol]);
  const all = comparePortfolio(observations(left?.data), observations(right?.data));
  const recent = period.sessions > 0 ? all.slice(-(period.sessions + 1)) : all;
  const points =
    recent.length === all.length
      ? all
      : comparePortfolio(
          recent.map((point) => ({ date: point.date, value: point.portfolio })),
          recent.map((point) => ({ date: point.date, value: point.benchmark })),
        );
  const last = points.at(-1);
  const sharedCurrency =
    left?.data?.currency === right?.data?.currency ? left?.data?.currency : null;
  const returnGap = last ? last.portfolio - last.benchmark : null;
  const firstSymbol = first.trim().toUpperCase();
  const warnings = pair.filter((symbol) => entries[symbol]?.error);
  const comparisonLink = pair.length ? comparisonUrl(pair[0], pair[1], period.value) : '';
  const shareStatus = share?.url === comparisonLink ? share : undefined;

  function compareWith(value: string) {
    const against = value.trim().toUpperCase();
    if (!isPriceSymbol(firstSymbol) || !isPriceSymbol(against) || firstSymbol === against) {
      setError('Enter two distinct ticker symbols.');
      return;
    }
    setError('');
    if (firstSymbol === initialFirst && against === initialSecond) refresh();
    else router.push(comparisonUrl(firstSymbol, against, period.value), { scroll: false });
  }

  function updateFirst(symbol: string) {
    setFirst(symbol);
    setError('');
  }

  function updateSecond(symbol: string) {
    setSecond(symbol);
    setError('');
  }

  async function copyComparison() {
    const link = new URL(comparisonLink, window.location.origin).href;
    try {
      await navigator.clipboard.writeText(link);
      setShare({ url: comparisonLink });
    } catch {
      setShare({ url: comparisonLink, fallback: link });
    }
  }

  return (
    <section className="compare-workspace">
      <form
        className="compare-form"
        onSubmit={(event) => {
          event.preventDefault();
          compareWith(second);
        }}
      >
        <ComparisonInstrumentField
          name="symbol"
          label="First ticker"
          searchLabel="Find first instrument"
          value={first}
          otherSymbol={second}
          onChange={updateFirst}
        />
        <ComparisonInstrumentField
          name="against"
          label="Compare with"
          searchLabel="Find comparison instrument"
          value={second}
          otherSymbol={first}
          onChange={updateSecond}
        />
        <button type="submit" className="terminal-button primary">
          Compare prices
        </button>
      </form>
      {isPriceSymbol(firstSymbol) && (
        <div className="comparison-benchmarks" role="group" aria-label="Benchmark shortcuts">
          <span>Benchmarks</span>
          {benchmarks
            .filter(({ symbol }) => symbol !== firstSymbol)
            .map(({ symbol, name }) => (
              <button
                type="button"
                key={symbol}
                className="terminal-button"
                onClick={() => compareWith(symbol)}
              >
                {name}
              </button>
            ))}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {comparisonLink && (
        <div className="comparison-controls">
          <ToolSegmented
            value={period.value}
            onChange={(next) => {
              if (next !== period.value)
                router.replace(comparisonUrl(pair[0], pair[1], next), { scroll: false });
              setShare(undefined);
            }}
            label="Comparison period"
            options={periods}
          />
          <button type="button" className="terminal-button" onClick={copyComparison}>
            <Link2 size={15} aria-hidden /> Copy comparison link
          </button>
        </div>
      )}
      {shareStatus && (
        <div className="market-share-notice">
          <p role="status">
            {shareStatus.fallback ? 'Copy the comparison link below.' : 'Comparison link copied.'}
          </p>
          {shareStatus.fallback && (
            <input
              className="terminal-input"
              aria-label="Comparison link"
              readOnly
              value={shareStatus.fallback}
              onFocus={(event) => event.target.select()}
            />
          )}
        </div>
      )}
      {pair.length > 0 && (!left || !right) && (
        <p role="status">Fetching observed prices for {pair.join(' and ')}…</p>
      )}
      {warnings.length > 0 && (
        <p role="status">
          Latest request unavailable for {warnings.join(', ')}. Cached observations are used only
          when available.{' '}
          <button className="underline" onClick={refresh}>
            Retry
          </button>
        </p>
      )}
      {left?.data && right?.data && !last && (
        <p role="status">
          A comparison needs two common dates with published prices. No missing prices have been
          filled in.
        </p>
      )}
      {last && (
        <>
          <header className="comparison-header">
            <h2>Price returns</h2>
            <p>
              {points[0].date} – {last.date} · {points.length} shared dates
            </p>
            {period.sessions > points.length - 1 && (
              <p>Only {points.length - 1} shared sessions available.</p>
            )}
          </header>
          <dl className="comparison-values compare-results">
            {pair.map((symbol, index) => {
              const instrument = entries[symbol]?.data;
              const instrumentType = instrument?.instrumentType;
              return (
                <div key={symbol}>
                  <dt>
                    <i className="comparison-line" aria-hidden />
                    <Link
                      href={researchUrl(
                        symbol,
                        Boolean(instrumentType && instrumentType !== 'EQUITY'),
                      )}
                    >
                      {symbol}
                    </Link>
                  </dt>
                  <dd>{signedPercent((index ? last.benchmark : last.portfolio) - 100)}</dd>
                  <dd className="comparison-risk">
                    Max drawdown{' '}
                    {signedPercent(
                      portfolioRisk(
                        points.map((point) => ({
                          date: point.date,
                          value: index ? point.benchmark : point.portfolio,
                        })),
                      ).maxDrawdownPct,
                    )}
                  </dd>
                  {isBacktestCurrency(instrument?.currency) && (
                    <dd className="comparison-backtest-link">
                      <Link
                        className="terminal-button"
                        href={backtestUrl([symbol], points[0].date, last.date, instrument.currency)}
                        aria-label={`Backtest ${symbol}`}
                      >
                        Backtest
                      </Link>
                    </dd>
                  )}
                </div>
              );
            })}
          </dl>
          {returnGap !== null && (
            <p className="comparison-spread">
              Return gap ({pair[0]} minus {pair[1]}){' '}
              <strong>
                {returnGap >= 0 ? '+' : ''}
                {returnGap.toFixed(2)} pp
              </strong>
            </p>
          )}
          {isBacktestCurrency(sharedCurrency) && (
            <Link
              className="terminal-button comparison-portfolio-backtest"
              href={backtestUrl(pair, points[0].date, last.date, sharedCurrency)}
            >
              Backtest as portfolio
            </Link>
          )}
          <div
            className="h-64"
            role="img"
            aria-label={'Indexed closing prices for ' + pair.join(' and ')}
          >
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={points} margin={{ left: 0, right: 10, top: 10, bottom: 5 }}>
                <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
                <XAxis dataKey="date" minTickGap={50} tick={{ fontSize: 10 }} />
                <YAxis domain={['auto', 'auto']} width={42} tick={{ fontSize: 10 }} />
                <Tooltip content={<FinancialTooltip formatValue={(value) => value.toFixed(2)} />} />
                <Line
                  name={pair[0]}
                  dataKey="portfolio"
                  stroke="var(--chart-color)"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  name={pair[1]}
                  dataKey="benchmark"
                  stroke="var(--app-secondary)"
                  strokeDasharray="5 4"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <details className="instrument-observations">
            <summary>Indexed prices · {points.length} dates</summary>
            <button
              type="button"
              className="terminal-button"
              onClick={() =>
                downloadCsv(`indexed-prices-${pair.join('-')}-${period.value}.csv`, [
                  ['Date (UTC)', ...pair],
                  ...points.map((point) => [point.date, point.portfolio, point.benchmark]),
                ])
              }
            >
              Export indexed prices
            </button>
            <div
              className="tool-table-scroll"
              tabIndex={0}
              role="region"
              aria-label="Indexed prices"
            >
              <table>
                <thead>
                  <tr>
                    <th>Date (UTC)</th>
                    <th>{pair[0]}</th>
                    <th>{pair[1]}</th>
                  </tr>
                </thead>
                <tbody>
                  {[...points].reverse().map((point) => (
                    <tr key={point.date}>
                      <td>{point.date}</td>
                      <td>{point.portfolio.toFixed(2)}</td>
                      <td>{point.benchmark.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
      {pair.length > 0 && (
        <details className="data-details">
          <summary>Yahoo Finance · Daily · May be delayed</summary>
          <p>
            Daily prices in each instrument’s quote currency, indexed to 100 on the first shared UTC
            date. The comparison applies no additional dividend adjustments or FX conversion. The
            current session can change before close.
          </p>
        </details>
      )}
    </section>
  );
}
