'use client';

import { AlertTriangle, Calendar, Play, Settings } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useCallback, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import BacktestRunComparison from '@/components/exchangetime/backtest-run-comparison';
import BacktestScenarios from '@/components/exchangetime/backtest-scenarios';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ChartContainer } from '@/components/ui/chart';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { isPriceSymbol } from '@/lib/asset-directory';
import { runBacktestCalculation, computeXirrPercent } from '@/lib/backtest';
import { backtestExportRows, type BacktestExportContext } from '@/lib/backtest-export';
import { formatCompactCurrencyAxis } from '@/lib/backtest-format';
import {
  backtestCurrencies,
  backtestQuotePeriod,
  isBacktestCurrency,
  maxBacktestTickers,
  readBacktestPreset,
  type BacktestPreset,
  type BacktestQuotePeriod,
} from '@/lib/backtest-preset';
import type { BacktestRun } from '@/lib/backtest-run-comparison';
import type { BacktestScenario } from '@/lib/backtest-scenarios';
import { downloadCsv } from '@/lib/csv-export';
import { portfolioReturnIndex, portfolioRisk } from '@/lib/portfolio-risk';

interface BacktestResult extends BacktestRun {
  sharpeRatio: number | null;
  dividendsReinvested: number;
  totalShares: number;
}

type PricePoint = {
  date: string;
  close: number;
};

type DividendPoint = {
  date: string;
  amount: number;
};

type PortfolioPoint = {
  date: string;
  value: number;
};

type DividendHistoryPoint = {
  date: string;
  amount: number;
};

function getTodayIsoLocalDate(): string {
  const now = new Date();
  const offsetMs = now.getTimezoneOffset() * 60_000;
  return new Date(now.getTime() - offsetMs).toISOString().slice(0, 10);
}

type ParsedTickerInput = {
  validTickers: string[];
  invalidTickers: string[];
};

type ParsedWeightInput = {
  values: number[];
  invalidTokens: string[];
};

function splitTickerTokens(input: string): string[] {
  return input
    .split(/[\s,;|]+/)
    .map((part) => part.trim().toUpperCase())
    .filter(Boolean);
}

function splitWeightTokens(input: string): string[] {
  return input
    .split(/[\s,;|]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function analyzeTickerInput(input: string): ParsedTickerInput {
  const validSeen = new Set<string>();
  const invalidSeen = new Set<string>();
  const validTickers: string[] = [];
  const invalidTickers: string[] = [];

  for (const token of splitTickerTokens(input)) {
    if (!isPriceSymbol(token)) {
      if (invalidSeen.has(token)) continue;
      invalidSeen.add(token);
      invalidTickers.push(token);
      continue;
    }
    if (validSeen.has(token)) continue;
    validSeen.add(token);
    validTickers.push(token);
  }

  return { validTickers, invalidTickers };
}

function analyzeWeightInput(input: string): ParsedWeightInput {
  const values: number[] = [];
  const invalidTokens: string[] = [];

  for (const rawToken of splitWeightTokens(input)) {
    const normalizedToken = rawToken.endsWith('%') ? rawToken.slice(0, -1) : rawToken;
    const value = Number.parseFloat(normalizedToken);
    if (!Number.isFinite(value) || value <= 0) {
      invalidTokens.push(rawToken);
      continue;
    }
    values.push(value);
  }

  return { values, invalidTokens };
}

function aggregatePortfolioHistories(histories: PortfolioPoint[][]): PortfolioPoint[] {
  if (!histories.length) return [];

  const allDates = Array.from(new Set(histories.flatMap((history) => history.map((point) => point.date)))).sort();
  const cursors = histories.map(() => 0);
  const lastValues = histories.map(() => 0);
  const aggregated: PortfolioPoint[] = [];

  for (const date of allDates) {
    for (let index = 0; index < histories.length; index += 1) {
      const history = histories[index];
      while (cursors[index] < history.length && history[cursors[index]].date <= date) {
        lastValues[index] = history[cursors[index]].value;
        cursors[index] += 1;
      }
    }

    const totalValue = lastValues.reduce((sum, value) => sum + value, 0);
    aggregated.push({ date, value: totalValue });
  }

  return aggregated;
}

function aggregateDividendHistories(histories: DividendHistoryPoint[][]): DividendHistoryPoint[] {
  const byDate = new Map<string, number>();

  for (const history of histories) {
    for (const point of history) {
      byDate.set(point.date, (byDate.get(point.date) ?? 0) + point.amount);
    }
  }

  return Array.from(byDate.entries())
    .map(([date, amount]) => ({ date, amount }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

function formatPercent(value: number | null, digits = 2) {
  if (value===null || !Number.isFinite(value)) return '-';
  return `${value.toFixed(digits)}%`;
}

function formatCompact(value: number, digits = 1) {
  if (!Number.isFinite(value)) return '-';
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(digits)}B`;
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(digits)}M`;
  if (abs >= 1_000) return `${(value / 1_000).toFixed(digits)}K`;
  return value.toLocaleString('en-US', { maximumFractionDigits: digits });
}

function formatShortDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
}

function formatFullDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' });
}

async function fetchStockData(stockSymbol: string, { period1, period2 }: BacktestQuotePeriod) {
  try {
    const url = `/api/quote?symbol=${encodeURIComponent(stockSymbol)}&chart=1&period1=${period1}&period2=${period2}&interval=1d`;
    const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error('Network response was not ok');

    const data = await response.json();
    if (!data.chart || !data.chart.result || !data.chart.result[0]) {
      throw new Error('Invalid data format received');
    }

    const timestamps = data.chart.result[0].timestamp;
    const closePrices = data.chart.result[0].indicators.quote[0].close;
    const points: PricePoint[] = timestamps
      .map((timestamp: number, index: number) => ({
        date: new Date(timestamp * 1000).toISOString().split('T')[0],
        close: closePrices[index],
      }))
      .filter((item: PricePoint) => item.close !== null);
    return {points,currency:data.chart.result[0].meta?.currency as string|undefined};
  } catch (error: unknown) {
    return { error: error instanceof Error ? error.message : 'Unknown error' };
  }
}

async function fetchDividendData(stockSymbol: string, { period1, period2 }: BacktestQuotePeriod) {
  try {
    const url = `/api/quote?symbol=${encodeURIComponent(stockSymbol)}&chart=1&period1=${period1}&period2=${period2}&interval=1d&events=div`;
    const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error('Network response was not ok');

    const data = await response.json();
    if (!data.chart || !data.chart.result || !data.chart.result[0]) throw new Error('Invalid dividend history');

    const result = data.chart.result[0];
    const dividends = result.events?.dividends
      ? Object.values(result.events.dividends).sort((a: any, b: any) => a.date - b.date)
      : [];

    return dividends.map((div: any) => ({
      date: new Date(div.date * 1000).toISOString().split('T')[0],
      amount: div.amount,
    }));
  } catch {
    return { error: 'Dividend history unavailable' };
  }
}

export default function BacktestTool() {
  const preset = readBacktestPreset(useSearchParams());
  return <Backtest key={JSON.stringify(preset)} preset={preset} />;
}

function Backtest({ preset }: { preset: BacktestPreset }) {
  const [currency, setCurrency] = useState(preset.currency ?? 'USD');
  const [coverage,setCoverage]=useState<string[]>([]);
  const formatCurrency = useCallback((value:number,digits=2) => {
    return Number.isFinite(value)?value.toLocaleString(undefined,{style:'currency',currency,minimumFractionDigits:digits,maximumFractionDigits:digits}):'—';
  }, [currency]);
  const [symbolsInput, setSymbolsInput] = useState(preset.symbols.join(', ') || 'SPY');
  const [weightsInput, setWeightsInput] = useState('');
  const [initialAmount, setInitialAmount] = useState('10000');
  const [monthlyAmount, setMonthlyAmount] = useState('0');
  const [startDate, setStartDate] = useState(preset.dates?.start ?? '2020-01-01');
  const [endDate, setEndDate] = useState(() => preset.dates?.end ?? getTodayIsoLocalDate());
  const [transactionFeePct,setTransactionFeePct]=useState('0');
  const [slippagePct,setSlippagePct]=useState('0');
  const [dividendTaxPct,setDividendTaxPct]=useState('0');
  const [reinvestDividends, setReinvestDividends] = useState(true);
  const [activeSymbols, setActiveSymbols] = useState<string[]>([]);
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [baseline, setBaseline] = useState<BacktestRun | null>(null);
  const [runContext, setRunContext] = useState<BacktestExportContext | null>(null);
  const [historyLimit, setHistoryLimit] = useState(50);
  const [portfolioHistory, setPortfolioHistory] = useState<PortfolioPoint[] | null>(null);
  const [dividendHistory, setDividendHistory] = useState<DividendHistoryPoint[] | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tickerInputAnalysis = useMemo(() => analyzeTickerInput(symbolsInput), [symbolsInput]);
  const parsedSymbols = tickerInputAnalysis.validTickers;
  const invalidSymbols = tickerInputAnalysis.invalidTickers;
  const normalizedSymbolsInput = parsedSymbols.join(', ');
  const hasSymbolsOverLimit = parsedSymbols.length > maxBacktestTickers;
  const hasCustomWeights = weightsInput.trim().length > 0;
  const weightInputAnalysis = useMemo(() => analyzeWeightInput(weightsInput), [weightsInput]);
  const parsedWeights = weightInputAnalysis.values;
  const invalidWeightTokens = weightInputAnalysis.invalidTokens;
  const normalizedWeightInput = parsedWeights.join(', ');
  const parsedWeightSum = parsedWeights.reduce((sum, value) => sum + value, 0);
  const showWeightsInput = parsedSymbols.length > 1;
  const useCustomWeights = showWeightsInput && hasCustomWeights;
  const hasWeightCountMismatch = useCustomWeights && parsedWeights.length !== parsedSymbols.length;
  const normalizedWeightPercents = useMemo(() => {
    if (!useCustomWeights || parsedWeights.length === 0 || parsedWeightSum <= 0) return [];
    return parsedWeights.map((value) => (value / parsedWeightSum) * 100);
  }, [useCustomWeights, parsedWeightSum, parsedWeights]);
  const weightPreview = useMemo(() => {
    if (normalizedWeightPercents.length !== parsedSymbols.length || parsedSymbols.length === 0) return '';
    const pairs = parsedSymbols.map((symbol, index) => `${symbol} ${normalizedWeightPercents[index].toFixed(1)}%`);
    const shown = pairs.slice(0, 4).join(' · ');
    return pairs.length > 4 ? `${shown} · ...` : shown;
  }, [normalizedWeightPercents, parsedSymbols]);

  const portfolioColor = useMemo(() => {
    if (!result) return '#e5e7eb';
    if (result.totalReturn > 0) return '#34d399';
    if (result.totalReturn < 0) return '#fb7185';
    return '#e5e7eb';
  }, [result]);

  const summaryCards = useMemo(() => {
    if (!result) return [];
    return [
      {
        label: 'Total Investment',
        value: formatCurrency(result.initialValue, 0),
        className: 'text-foreground',
      },
      {
        label: 'Final Value',
        value: formatCurrency(result.finalValue, 0),
        className: 'text-foreground',
      },
      {
        label: 'Total Return',
        value: formatPercent(result.totalReturn),
        className: result.totalReturn >= 0 ? 'text-emerald-300' : 'text-rose-300',
      },
      {
        label: 'Annualized money-weighted',
        value: formatPercent(result.annualizedReturn),
        className: (result.annualizedReturn ?? 0) >= 0 ? 'text-emerald-300' : 'text-rose-300',
      },
      {
        label: `Dividends ${reinvestDividends ? 'Reinvested' : 'Cash'}`,
        value: formatCurrency(result.dividendsReinvested, 0),
        className: 'text-foreground',
      },
      {
        label: activeSymbols.length > 1 ? 'Shares Held (Sum)' : 'Shares Held',
        value: Number.isFinite(result.totalShares) ? result.totalShares.toFixed(2) : '-',
        className: 'text-foreground',
      },
    ];
  }, [activeSymbols.length, result, reinvestDividends, formatCurrency]);
  const portfolioStats = useMemo(() => {
    if (!portfolioHistory || portfolioHistory.length === 0) return null;
    const values = portfolioHistory
      .map((point) => point.value)
      .filter((value) => typeof value === 'number' && Number.isFinite(value));
    if (!values.length) return null;
    const high = Math.max(...values);
    const last = values[values.length - 1];
    let runningPeak = values[0];
    let maxDrawdownPct = 0;
    for (const value of values) {
      if (value > runningPeak) runningPeak = value;
      if (runningPeak > 0) {
        const drawdownPct = ((runningPeak - value) / runningPeak) * 100;
        if (drawdownPct > maxDrawdownPct) maxDrawdownPct = drawdownPct;
      }
    }
    return { high, last, maxDrawdownPct };
  }, [portfolioHistory]);
  const dividendStats = useMemo(() => {
    if (!dividendHistory || dividendHistory.length === 0) return null;
    const payouts = dividendHistory
      .map((point) => point.amount)
      .filter((value) => typeof value === 'number' && Number.isFinite(value));
    if (!payouts.length) return null;
    const payoutCount = payouts.length;
    const rangeStart = portfolioHistory?.[0]?.date ?? startDate;
    const rangeEnd = portfolioHistory?.[portfolioHistory.length - 1]?.date ?? endDate;
    const startTs = Date.parse(`${rangeStart}T00:00:00Z`);
    const endTs = Date.parse(`${rangeEnd}T00:00:00Z`);
    const rangeMs = Number.isFinite(startTs) && Number.isFinite(endTs) ? Math.max(endTs - startTs, 0) : 0;
    const years = Math.max(rangeMs / (365.25 * 24 * 60 * 60 * 1000), 1);
    const total = payouts.reduce((sum, amount) => sum + amount, 0);
    const avg = total / payouts.length;
    const peak = Math.max(...payouts);
    const payoutsPerYear = payoutCount / years;
    return { total, avg, peak, payoutsPerYear };
  }, [dividendHistory, endDate, portfolioHistory, startDate]);
  const hasPortfolioSection = Boolean(portfolioHistory && portfolioHistory.length > 0);
  const hasDividendSection = Boolean(dividendHistory && dividendHistory.length > 0);

  const renderPortfolioSection = (gradientId: string) => {
    if (!hasPortfolioSection || !portfolioHistory) return null;

    return (
      <div className={sectionClass}>
        <div className="mb-2">
          <p className={captionClass}>Portfolio Value</p>
        </div>
        {portfolioStats && (
          <div className="mb-2 grid grid-cols-3 gap-1.5 text-[10px]">
            <div className="rounded-md border border-border/80 bg-background/70 px-1.5 py-1">
              <span className="text-muted-foreground">Max Drawdown</span>
              <div className="mt-0.5 font-semibold tabular-nums text-rose-300">
                {portfolioStats.maxDrawdownPct > 0
                  ? `-${portfolioStats.maxDrawdownPct.toFixed(2)}%`
                  : '0.00%'}
              </div>
            </div>
            <div className="rounded-md border border-border/80 bg-background/70 px-1.5 py-1">
              <span className="text-muted-foreground">Peak</span>
              <div className="mt-0.5 font-semibold tabular-nums text-foreground">
                {formatCompactCurrencyAxis(portfolioStats.high, currency)}
              </div>
            </div>
            <div className="rounded-md border border-border/80 bg-background/70 px-1.5 py-1">
              <span className="text-muted-foreground">Last</span>
              <div className="mt-0.5 font-semibold tabular-nums text-foreground">
                {formatCompactCurrencyAxis(portfolioStats.last, currency)}
              </div>
            </div>
          </div>
        )}
        <ChartContainer
          className="h-[180px] !aspect-auto sm:h-[220px]"
          config={{ value: { label: 'Portfolio Value', color: portfolioColor } }}
        >
          <AreaChart data={portfolioHistory} margin={{ top: 8, right: 6, left: 2, bottom: 0 }}>
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="4%" stopColor={portfolioColor} stopOpacity={0.66} />
                <stop offset="96%" stopColor={portfolioColor} stopOpacity={0.04} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="rgba(161,161,170,0.18)" strokeDasharray="3 3" />
            <XAxis
              dataKey="date"
              tick={{ fill: '#a1a1aa', fontSize: 11 }}
              tickFormatter={(value: string) => formatShortDate(value)}
              axisLine={false}
              tickLine={false}
              minTickGap={24}
            />
            <YAxis
              tick={{ fill: '#a1a1aa', fontSize: 11 }}
              tickFormatter={(value: number) => formatCompact(value, 1)}
              axisLine={false}
              tickLine={false}
              width={44}
            />
            <ReferenceLine
              y={result?.initialValue ?? 0}
              stroke="rgba(161,161,170,0.35)"
              strokeDasharray="4 4"
              ifOverflow="extendDomain"
            />
            <Tooltip
              cursor={{ stroke: 'rgba(161,161,170,0.35)', strokeDasharray: '4 4' }}
              content={({ active, payload, label }) => {
                if (!active || !payload?.length) return null;
                const point = payload[0]?.payload as PortfolioPoint | undefined;
                if (!point) return null;
                return (
                  <div className="rounded-lg border border-border bg-background/95 px-2 py-1 text-[10px] text-foreground shadow-sm">
                    <div className="font-medium text-muted-foreground">
                      {formatFullDate(label || point.date)}
                    </div>
                    <div className="mt-0.5 tabular-nums text-xs font-semibold text-foreground">
                      {formatCurrency(point.value)}
                    </div>
                  </div>
                );
              }}
            />
            <Area
              type="monotone"
              dataKey="value"
              stroke={portfolioColor}
              fill={`url(#${gradientId})`}
              strokeWidth={2}
              dot={false}
              isAnimationActive={true}
              animationDuration={450}
              activeDot={{
                r: 2.5,
                strokeWidth: 1,
                stroke: portfolioColor,
                fill: '#0a0a0a',
              }}
            />
          </AreaChart>
        </ChartContainer>
      </div>
    );
  };

  const renderDividendSection = (gradientId: string) => {
    if (!hasDividendSection || !dividendHistory) return null;

    return (
      <div className={sectionClass}>
        <div className="mb-2">
          <p className={captionClass}>Dividend Cashflow</p>
        </div>
        {dividendStats && (
          <div className="mb-2 flex gap-1 overflow-x-auto pb-1 text-[10px] sm:grid sm:grid-cols-4 sm:gap-1.5 sm:overflow-visible sm:pb-0">
            <div className="min-w-[6.5rem] shrink-0 rounded-md border border-border/80 bg-background/70 px-1 py-0.5 sm:min-w-0 sm:px-1.5 sm:py-1">
              <span className="text-muted-foreground">Total</span>
              <div className="mt-0.5 font-semibold tabular-nums text-foreground">
                {formatCompactCurrencyAxis(dividendStats.total, currency)}
              </div>
            </div>
            <div className="min-w-[6.5rem] shrink-0 rounded-md border border-border/80 bg-background/70 px-1 py-0.5 sm:min-w-0 sm:px-1.5 sm:py-1">
              <span className="text-muted-foreground">Average</span>
              <div className="mt-0.5 font-semibold tabular-nums text-foreground">
                {formatCompactCurrencyAxis(dividendStats.avg, currency)}
              </div>
            </div>
            <div className="min-w-[6.5rem] shrink-0 rounded-md border border-border/80 bg-background/70 px-1 py-0.5 sm:min-w-0 sm:px-1.5 sm:py-1">
              <span className="text-muted-foreground">Payouts / Year</span>
              <div className="mt-0.5 font-semibold tabular-nums text-foreground">
                {dividendStats.payoutsPerYear.toFixed(1)}
              </div>
            </div>
            <div className="min-w-[6.5rem] shrink-0 rounded-md border border-border/80 bg-background/70 px-1 py-0.5 sm:min-w-0 sm:px-1.5 sm:py-1">
              <span className="text-muted-foreground">Peak</span>
              <div className="mt-0.5 font-semibold tabular-nums text-foreground">
                {formatCompactCurrencyAxis(dividendStats.peak, currency)}
              </div>
            </div>
          </div>
        )}
        <ChartContainer
          className="h-[180px] !aspect-auto sm:h-[220px]"
          config={{ amount: { label: 'Dividend', color: '#34d399' } }}
        >
          <BarChart data={dividendHistory} margin={{ top: 8, right: 6, left: 2, bottom: 0 }}>
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#34d399" stopOpacity={0.9} />
                <stop offset="95%" stopColor="#34d399" stopOpacity={0.45} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="rgba(161,161,170,0.18)" strokeDasharray="3 3" />
            <XAxis
              dataKey="date"
              tick={{ fill: '#a1a1aa', fontSize: 11 }}
              tickFormatter={(value: string) => formatShortDate(value)}
              axisLine={false}
              tickLine={false}
              minTickGap={24}
            />
            <YAxis
              tick={{ fill: '#a1a1aa', fontSize: 11 }}
              tickFormatter={(value: number) => formatCompact(value, 1)}
              axisLine={false}
              tickLine={false}
              width={44}
            />
            <Tooltip
              cursor={{ fill: 'rgba(255,255,255,0.04)' }}
              content={({ active, payload, label }) => {
                if (!active || !payload?.length) return null;
                const point = payload[0]?.payload as DividendHistoryPoint | undefined;
                if (!point) return null;
                return (
                  <div className="rounded-lg border border-border bg-background/95 px-2 py-1 text-[10px] text-foreground shadow-sm">
                    <div className="font-medium text-muted-foreground">
                      {formatFullDate(label || point.date)}
                    </div>
                    <div className="mt-0.5 tabular-nums text-xs font-semibold text-foreground">
                      {formatCurrency(point.amount)}
                    </div>
                  </div>
                );
              }}
            />
            <Bar dataKey="amount" fill={`url(#${gradientId})`} radius={[3, 3, 0, 0]} />
          </BarChart>
        </ChartContainer>
      </div>
    );
  };

  function clearRun() {
    setError(null);
    setResult(null);
    setRunContext(null);
    setPortfolioHistory(null);
    setDividendHistory(null);
    setActiveSymbols([]);
    setCoverage([]);
  }

  function readScenario(): BacktestScenario | string {
    if (invalidSymbols.length) {
      return `Invalid ticker format: ${invalidSymbols.slice(0, 4).join(', ')}${invalidSymbols.length > 4 ? ', ...' : ''}.`;
    }
    if (!parsedSymbols.length) return 'Please enter at least one ticker symbol.';
    if (hasSymbolsOverLimit) return `Please limit the list to ${maxBacktestTickers} tickers.`;
    if (!backtestQuotePeriod(startDate, endDate)) return 'Enter valid start and end dates in chronological order.';

    if (useCustomWeights) {
      if (invalidWeightTokens.length) {
        return `Invalid weight value: ${invalidWeightTokens.slice(0, 4).join(', ')}${invalidWeightTokens.length > 4 ? ', ...' : ''}.`;
      }
      if (hasWeightCountMismatch) return `Please provide ${parsedSymbols.length} weight values (one per ticker).`;
      if (!Number.isFinite(parsedWeightSum) || parsedWeightSum <= 0) return 'Total weight must be finite and greater than 0.';
    }

    const feePct = Number(transactionFeePct);
    const slippagePctValue = Number(slippagePct);
    const withholding = Number(dividendTaxPct);
    if ([feePct, slippagePctValue, withholding].some((value) => !Number.isFinite(value) || value < 0 || value >= 100)) {
      return 'Cost and dividend tax assumptions must be at least 0% and below 100%.';
    }
    const parsedInitial = Number(initialAmount);
    const parsedMonthly = Number(monthlyAmount);
    if ([parsedInitial, parsedMonthly].some((value) => !Number.isFinite(value) || value < 0)) {
      return 'Initial capital and monthly deposits must be non-negative amounts.';
    }
    return {
      symbols: parsedSymbols,
      weights: useCustomWeights ? parsedWeights : [],
      currency,
      start: startDate,
      end: endDate,
      initialAmount: parsedInitial,
      monthlyAmount: parsedMonthly,
      feePct,
      slippagePct: slippagePctValue,
      dividendTaxPct: withholding,
      reinvest: reinvestDividends,
    };
  }

  function loadScenario(scenario: BacktestScenario) {
    clearRun();
    setSymbolsInput(scenario.symbols.join(', '));
    setWeightsInput(scenario.weights.join(', '));
    setCurrency(scenario.currency);
    setStartDate(scenario.start);
    setEndDate(scenario.end);
    setInitialAmount(String(scenario.initialAmount));
    setMonthlyAmount(String(scenario.monthlyAmount));
    setTransactionFeePct(String(scenario.feePct));
    setSlippagePct(String(scenario.slippagePct));
    setDividendTaxPct(String(scenario.dividendTaxPct));
    setReinvestDividends(scenario.reinvest);
  }

  async function runBacktest() {
    if (isRunning) return;
    const scenario = readScenario();
    if (typeof scenario === 'string') {
      setError(scenario);
      return;
    }
    const quotePeriod = backtestQuotePeriod(scenario.start, scenario.end);
    if (!quotePeriod) return;
    const { symbols, weights } = scenario;
    const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
    const allocationWeights = weights.length
      ? weights.map((weight) => weight / weightSum)
      : symbols.map(() => 1 / symbols.length);

    clearRun();
    setIsRunning(true);
    try {

      const allData = await Promise.all(
        symbols.map(async (ticker) => {
          const [quoteHistory, dividendData] = await Promise.all([
            fetchStockData(ticker, quotePeriod),
            fetchDividendData(ticker, quotePeriod),
          ]);
          return { ticker, stockData:'points' in quoteHistory?quoteHistory.points:quoteHistory, currency:'currency' in quoteHistory?quoteHistory.currency:undefined, dividendData };
        }),
      );

      const failedTickers = allData
        .filter((entry) => !Array.isArray(entry.stockData) || entry.stockData.length < 2)
        .map((entry) => entry.ticker);
      if (failedTickers.length > 0) {
        setError(`Error loading price data for: ${failedTickers.join(', ')}`);
        return;
      }
      const incompatible=allData.filter(entry=>entry.currency!==scenario.currency);
      if(incompatible.length) {
        setError('Quote currency must match '+scenario.currency+'. '+incompatible.map(entry=>entry.ticker+': '+(entry.currency||'unknown')).join(', ')+'. Choose the matching currency or use assets quoted in the same currency.');
        return;
      }
      const failedDividends=allData.filter(entry=>!Array.isArray(entry.dividendData)).map(entry=>entry.ticker);
      if(failedDividends.length) {
        setError('Dividend history unavailable for '+failedDividends.join(', ')+'. Retry when the provider is available.');
        return;
      }

      const perTickerResults = allData.map((entry, index) => {
        const stockData = entry.stockData as PricePoint[];
        const dividendData = Array.isArray(entry.dividendData) ? entry.dividendData : [];
        const outcome=runBacktestCalculation({
          symbol: entry.ticker,
          startDate: scenario.start,
          endDate: scenario.end,
          initialAmount: scenario.initialAmount * allocationWeights[index],
          monthlyAmount: scenario.monthlyAmount * allocationWeights[index],
          reinvestDividends: scenario.reinvest,
          transactionFeePct: scenario.feePct,
          slippagePct: scenario.slippagePct,
          dividendTaxPct: scenario.dividendTaxPct,
        },stockData,dividendData);
        if(!outcome.ok) throw new Error(outcome.error.message);
        const calculation=outcome.result;
        const tickerDividendHistory=calculation.dividendHistory;
        const investment={...calculation,totalDividends:calculation.dividendsCash+calculation.dividendsReinvested,cashDividends:calculation.dividendsCash};
        return {
          ticker: entry.ticker,
          investment,
          tickerDividendHistory,
        };
      });

      const combinedPortfolioHistory = aggregatePortfolioHistories(
        perTickerResults.map((entry) => entry.investment.portfolioHistory),
      );
      const firstObservation = combinedPortfolioHistory[0];
      const lastObservation = combinedPortfolioHistory.at(-1);
      if (!firstObservation || !lastObservation) throw new Error('The backtest did not produce any portfolio observations.');
      setCoverage(perTickerResults.map(entry=>entry.ticker+' · '+entry.investment.appliedWindow.start+' to '+entry.investment.appliedWindow.end));
      const combinedDividendHistory = aggregateDividendHistories(
        perTickerResults.map((entry) => entry.tickerDividendHistory),
      );
      setDividendHistory(combinedDividendHistory);
      setPortfolioHistory(combinedPortfolioHistory);
      setActiveSymbols(symbols);

      const totalInvested = perTickerResults.reduce((sum, entry) => sum + entry.investment.totalInvested, 0);
      const finalValue = perTickerResults.reduce((sum, entry) => sum + entry.investment.finalValue, 0);
      const totalShares = perTickerResults.reduce((sum, entry) => sum + entry.investment.totalShares, 0);
      const totalDividends = perTickerResults.reduce((sum, entry) => sum + entry.investment.totalDividends, 0);
      const cashDividends = perTickerResults.reduce((sum, entry) => sum + entry.investment.cashDividends, 0);

      const totalReturn = totalInvested > 0 ? ((finalValue - totalInvested) / totalInvested) * 100 : 0;
      const cashflows=perTickerResults.flatMap(item=>item.investment.cashflows).filter(flow=>flow.type!=='dividend_cash');
      const annualizedReturn=computeXirrPercent(cashflows);
      const flowAdjustedIndex=portfolioReturnIndex(combinedPortfolioHistory,cashflows.filter(flow=>flow.type==='initial_investment'||flow.type==='monthly_contribution').map(flow=>({date:flow.date,amount:-flow.amount})));
      const risk=portfolioRisk(flowAdjustedIndex);
      setRunContext({symbols: symbols.join(', '), allocation: symbols.map((symbol, index) =>
        symbol + ' ' + (allocationWeights[index] * 100).toFixed(4) + '%').join('; '),
        currency: scenario.currency, start: scenario.start, end: scenario.end,
        initialAmount: scenario.initialAmount, monthlyAmount: scenario.monthlyAmount,
        feePct: scenario.feePct, slippagePct: scenario.slippagePct, dividendTaxPct: scenario.dividendTaxPct,
        reinvest: scenario.reinvest, calculatedAt: new Date().toISOString()});
      setHistoryLimit(50);
      setResult({
        scenario,
        observedDates: { start: firstObservation.date, end: lastObservation.date },
        initialValue: totalInvested,
        finalValue,
        totalReturn,
        annualizedReturn,
        maxDrawdown: risk.maxDrawdownPct,
        sharpeRatio: risk.sharpe,
        dividendsReinvested: scenario.reinvest ? totalDividends : cashDividends,
        totalShares,
      });
    } catch(error) {
      setError(error instanceof Error?error.message:'The backtest could not complete.');
    } finally {
      setIsRunning(false);
    }
  }

  const shellClass = 'backtest-workspace mx-auto w-full max-w-[60rem] space-y-5';
  const panelClass = 'rounded-2xl border border-border/70 bg-card/70';
  const sectionClass = 'tool-surface backtest-surface';
  const captionClass = 'text-[10px] font-medium uppercase tracking-[0.16em] text-muted-foreground sm:text-[11px]';
  const dateInputClass =
    'h-8 w-full min-w-0 rounded-lg border-border bg-background/80 pr-8 text-left text-sm leading-tight [color-scheme:dark] [&::-webkit-date-and-time-value]:text-left [&::-webkit-date-and-time-value]:leading-tight [&::-webkit-datetime-edit]:leading-tight [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:opacity-0';

  return (
    <div className={shellClass}>
      <details className="data-details mb-4"><summary>Buy-and-hold / DCA assumptions</summary><p>No rebalancing. Monthly purchases on the next available price observation. Dividends use provider event dates. Purchase costs and dividend withholding apply to each asset. All assets must use the selected quote currency. Historical simulation, not a prediction.</p></details>
      <BacktestScenarios busy={isRunning} getScenario={() => result?.scenario ?? readScenario()} load={loadScenario} />
      {baseline && <BacktestRunComparison baseline={baseline} current={result} clear={() => setBaseline(null)} />}
      {!result && (
        <label className="terminal-label mb-4 max-w-48">
          Simulation currency
          <select
            className="terminal-input"
            disabled={isRunning}
            value={currency}
            onChange={(event) => {
              const code = event.target.value;
              if (isBacktestCurrency(code)) setCurrency(code);
            }}
          >
            {backtestCurrencies.map((code) => <option key={code}>{code}</option>)}
          </select>
        </label>
      )}
      {coverage.length>0&&<details className="terminal-note mb-4"><summary>Data coverage · Yahoo Finance · Daily bars</summary>{coverage.map(item=><p className="mt-2" key={item}>{item}</p>)}</details>}
      {result && <div className="flex flex-wrap gap-6 border-y border-border py-3 text-xs"><span>Flow-adjusted maximum drawdown <strong>{formatPercent(result.maxDrawdown)}</strong></span><span>Sharpe (0% risk-free) <strong>{result.sharpeRatio?.toFixed(2) ?? '—'}</strong></span><span>Dividends held in cash remain in final value.</span></div>}

      {error && (
        <Alert
          variant="destructive"
          className="flex items-start gap-2 rounded-2xl border border-rose-500/40 bg-rose-900/20 px-3 py-2.5 text-rose-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
          <span className="text-sm">{error}</span>
        </Alert>
      )}
      {!result ? (
        <>
          <fieldset className={sectionClass} aria-label="Backtest inputs" disabled={isRunning}>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="backtest-symbols" className={captionClass}>Symbols</label>
                  <span className="text-[11px] text-muted-foreground">
                    {parsedSymbols.length} {parsedSymbols.length === 1 ? 'ticker' : 'tickers'}
                  </span>
                </div>
                <Input
                  id="backtest-symbols"
                  value={symbolsInput}
                  onChange={(event) => setSymbolsInput(event.target.value.toUpperCase())}
                  onBlur={(event) => {
                    const analysis = analyzeTickerInput(event.target.value);
                    if (analysis.invalidTickers.length === 0 && analysis.validTickers.length > 0) {
                      setSymbolsInput(analysis.validTickers.join(', '));
                    }
                  }}
                  placeholder="AAPL, MSFT, NVDA"
                  className="mt-1 h-9 rounded-lg border-border bg-background/80 text-sm"
                />
                <div className="mt-1.5 text-[11px] text-muted-foreground">
                  Enter one or more tickers separated by comma or space.
                </div>
                {parsedSymbols.length > 0 && symbolsInput !== normalizedSymbolsInput && (
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Normalized: {normalizedSymbolsInput}
                  </p>
                )}
                {invalidSymbols.length > 0 && (
                  <p className="mt-2 text-[11px] text-rose-300">
                    Invalid: {invalidSymbols.slice(0, 4).join(', ')}
                    {invalidSymbols.length > 4 ? ', ...' : ''}
                  </p>
                )}
                {hasSymbolsOverLimit && (
                  <p className="mt-1 text-[11px] text-rose-300">
                    Limit is {maxBacktestTickers} tickers per run.
                  </p>
                )}
              </div>
              {showWeightsInput && (
                <div className="sm:col-span-2">
                  <label htmlFor="backtest-weights" className={captionClass}>Weights % (Optional)</label>
                  <Input
                    id="backtest-weights"
                    value={weightsInput}
                    onChange={(event) => setWeightsInput(event.target.value)}
                    onBlur={(event) => {
                      const analysis = analyzeWeightInput(event.target.value);
                      if (analysis.invalidTokens.length === 0 && analysis.values.length > 0) {
                        setWeightsInput(analysis.values.join(', '));
                      }
                    }}
                    placeholder="50, 30, 20"
                    className="mt-1 h-9 rounded-lg border-border bg-background/80 text-sm"
                  />
                  <div className="mt-1.5 text-[11px] text-muted-foreground">
                    Optional. Same order as symbols. Leave empty for equal weights.
                  </div>
                  {weightsInput.length > 0 && weightsInput !== normalizedWeightInput && parsedWeights.length > 0 && (
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      Normalized input: {normalizedWeightInput}
                    </p>
                  )}
                  {invalidWeightTokens.length > 0 && (
                    <p className="mt-1 text-[11px] text-rose-300">
                      Invalid weights: {invalidWeightTokens.slice(0, 4).join(', ')}
                      {invalidWeightTokens.length > 4 ? ', ...' : ''}
                    </p>
                  )}
                  {hasWeightCountMismatch && invalidWeightTokens.length === 0 && (
                    <p className="mt-1 text-[11px] text-rose-300">
                      Enter {parsedSymbols.length} weights for {parsedSymbols.length} tickers.
                    </p>
                  )}
                  {useCustomWeights &&
                    invalidWeightTokens.length === 0 &&
                    !hasWeightCountMismatch &&
                    weightPreview.length > 0 && (
                      <p className="mt-1 text-[11px] text-muted-foreground">Applied: {weightPreview}</p>
                    )}
                </div>
              )}
              <div>
                <label htmlFor="backtest-initial" className={captionClass}>Initial Amount</label>
                <Input
                  id="backtest-initial"
                  type="number"
                  min="0"
                  step="any"
                  value={initialAmount}
                  onChange={(event) => setInitialAmount(event.target.value)}
                  placeholder="10000"
                  className="mt-1 h-8 rounded-lg border-border bg-background/80 text-sm"
                />
              </div>
              <div>
                <label htmlFor="backtest-monthly" className={captionClass}>Monthly Amount</label>
                <Input
                  id="backtest-monthly"
                  type="number"
                  min="0"
                  step="any"
                  value={monthlyAmount}
                  onChange={(event) => setMonthlyAmount(event.target.value)}
                  placeholder="0"
                  className="mt-1 h-8 rounded-lg border-border bg-background/80 text-sm"
                />
              </div>
              <div className="grid grid-cols-3 gap-3 sm:col-span-2">
                {[
                  ['Transaction fee · %',transactionFeePct,setTransactionFeePct],
                  ['Buy slippage · %',slippagePct,setSlippagePct],
                  ['Dividend tax · %',dividendTaxPct,setDividendTaxPct],
                ].map(([label,value,setter])=><label key={String(label)} className="terminal-label">{String(label)}<input className="terminal-input" type="number" min="0" max="99" step="0.01" value={String(value)} onChange={event=>(setter as typeof setTransactionFeePct)(event.target.value)}/></label>)}
              </div>
              <div className="grid grid-cols-2 gap-2.5 sm:col-span-2">
                <div className="min-w-0">
                  <label htmlFor="backtest-start" className={captionClass}>Start Date</label>
                  <div className="relative mt-1">
                    <Input
                      id="backtest-start"
                      type="date"
                      value={startDate}
                      onChange={(event) => setStartDate(event.target.value)}
                      className={dateInputClass}
                    />
                    <Calendar className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                  </div>
                </div>
                <div className="min-w-0">
                  <label htmlFor="backtest-end" className={captionClass}>End Date</label>
                  <div className="relative mt-1">
                    <Input
                      id="backtest-end"
                      type="date"
                      value={endDate}
                      onChange={(event) => setEndDate(event.target.value)}
                      className={dateInputClass}
                    />
                    <Calendar className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                  </div>
                </div>
              </div>
            </div>

            <label htmlFor="reinvest" className="mt-2.5 flex items-center justify-between gap-3 rounded-lg border border-border bg-background/50 px-3 py-2">
              <span className="text-xs text-foreground sm:text-sm">Reinvest Dividends</span>
              <span className="relative">
                <input
                  id="reinvest"
                  type="checkbox"
                  checked={reinvestDividends}
                  onChange={(event) => setReinvestDividends(event.target.checked)}
                  className="peer sr-only"
                />
                <span className="block h-6 w-10 rounded-full border border-border bg-background transition-colors peer-checked:bg-foreground" />
                <span className="absolute left-0 top-0 h-6 w-6 rounded-full border border-border bg-card transition-transform peer-checked:translate-x-4" />
              </span>
            </label>
          </fieldset>

          <Button
            onClick={runBacktest}
            disabled={isRunning}
            className="h-9 w-full rounded-lg border border-border bg-background text-foreground hover:bg-secondary/70"
          >
            {isRunning ? (
              <>
                <Settings className="mr-2 h-4 w-4 animate-spin" />
                Running Backtest...
              </>
            ) : (
              <>
                <Play className="mr-2 h-4 w-4" />
                Run Backtest
              </>
            )}
          </Button>
        </>
      ) : (
        <div className="space-y-2.5 sm:space-y-3">
          <div className={sectionClass}>
            <p className={captionClass}>Backtest</p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <h3 className="text-[1.15rem] font-semibold tracking-tight text-foreground sm:text-[1.3rem]">
                {(activeSymbols.length > 0 ? activeSymbols : parsedSymbols).join(', ')}
              </h3>
              <span className="rounded-md border border-border bg-background px-2 py-0.5 text-[11px] text-muted-foreground">
                {result.scenario.start} to {result.scenario.end}
              </span>
              <button className="terminal-button" type="button" disabled={baseline === result} onClick={() => setBaseline(result)}>
                {baseline === result ? 'Baseline selected' : 'Use as baseline'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {summaryCards.map((card) => (
              <div key={card.label} className={`${panelClass} px-2.5 py-2`}>
                <p className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">{card.label}</p>
                <p className={`mt-1 text-xs font-semibold tabular-nums sm:text-sm ${card.className}`}>
                  {card.value}
                </p>
              </div>
            ))}
          </div>

          {hasPortfolioSection && hasDividendSection ? (
            <>
              <Tabs defaultValue="portfolio" className="sm:hidden">
                <TabsList className="grid h-auto w-full grid-cols-2 gap-2 rounded-lg border border-border bg-transparent p-1">
                  <TabsTrigger
                    value="portfolio"
                    className="rounded-md px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground data-[state=active]:bg-foreground data-[state=active]:text-background data-[state=active]:shadow-none"
                  >
                    Portfolio
                  </TabsTrigger>
                  <TabsTrigger
                    value="dividends"
                    className="rounded-md px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground data-[state=active]:bg-foreground data-[state=active]:text-background data-[state=active]:shadow-none"
                  >
                    Dividends
                  </TabsTrigger>
                </TabsList>
                <TabsContent value="portfolio" className="mt-2">
                  {renderPortfolioSection('backtestPortfolioGradientMobile')}
                </TabsContent>
                <TabsContent value="dividends" className="mt-2">
                  {renderDividendSection('backtestDividendGradientMobile')}
                </TabsContent>
              </Tabs>

              <div className="hidden space-y-2.5 sm:block sm:space-y-3">
                {renderPortfolioSection('backtestPortfolioGradientDesktop')}
                {renderDividendSection('backtestDividendGradientDesktop')}
              </div>
            </>
          ) : (
            <>
              {renderPortfolioSection('backtestPortfolioGradientSingle')}
              {renderDividendSection('backtestDividendGradientSingle')}
            </>
          )}

          {portfolioHistory && runContext && <details className="instrument-observations backtest-observations">
            <summary>Simulation observations · {portfolioHistory.length} dates</summary>
            <p className="terminal-note">Calculated {new Date(runContext.calculatedAt).toLocaleString()} · {runContext.currency} · Not live portfolio values.</p>
            <button type="button" className="terminal-button" onClick={() => downloadCsv('backtest-observations.csv',
              backtestExportRows(portfolioHistory, runContext))}>Export simulation & assumptions</button>
            <div className="tool-table-scroll" tabIndex={0} role="region" aria-label="Backtest observations">
              <table><thead><tr><th>Date (UTC)</th><th>Simulated value</th></tr></thead>
                <tbody>{[...portfolioHistory].reverse().slice(0, historyLimit).map(point => <tr key={point.date}>
                  <td>{point.date}</td><td>{formatCurrency(point.value)}</td></tr>)}</tbody></table>
            </div>
            {portfolioHistory.length > historyLimit && <button type="button" className="terminal-button"
              onClick={() => setHistoryLimit(value => value + 50)}>Show 50 older observations</button>}
          </details>}
          <Button
            onClick={clearRun}
            className="h-9 w-full rounded-lg border border-border bg-background text-foreground hover:bg-secondary/70"
          >
            <Play className="mr-2 h-4 w-4" />
            Edit inputs
          </Button>
        </div>
      )}
    </div>
  );
}
