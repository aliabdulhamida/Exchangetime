import type { BacktestScenario } from './backtest-scenarios';

export type BacktestRun = {
  scenario: BacktestScenario;
  observedDates: { start: string; end: string };
  initialValue: number;
  finalValue: number;
  totalReturn: number;
  annualizedReturn: number | null;
  maxDrawdown: number | null;
};

type MetricUnit = 'currency' | 'percent';
const metrics: { label: string; unit: MetricUnit; read: (run: BacktestRun) => number | null }[] = [
  { label: 'Total invested', unit: 'currency', read: (run) => run.initialValue },
  { label: 'Final value', unit: 'currency', read: (run) => run.finalValue },
  { label: 'Net gain', unit: 'currency', read: (run) => run.finalValue - run.initialValue },
  {
    label: 'Total return',
    unit: 'percent',
    read: (run) => (run.initialValue > 0 ? run.totalReturn : null),
  },
  {
    label: 'Annualized money-weighted return',
    unit: 'percent',
    read: (run) => run.annualizedReturn,
  },
  { label: 'Flow-adjusted maximum drawdown', unit: 'percent', read: (run) => run.maxDrawdown },
];

function finite(value: number | null) {
  return value !== null && Number.isFinite(value) ? value : null;
}

export function compareBacktestRuns(baseline: BacktestRun, current: BacktestRun) {
  const commonCurrency =
    current.scenario.currency === baseline.scenario.currency ? current.scenario.currency : null;
  const sameDates =
    current.observedDates.start === baseline.observedDates.start &&
    current.observedDates.end === baseline.observedDates.end;

  return {
    commonCurrency,
    sameDates,
    rows: metrics.map(({ label, unit, read }) => {
      const before = finite(read(baseline));
      const after = finite(read(current));
      return {
        label,
        unit,
        before,
        after,
        change:
          commonCurrency && sameDates && before !== null && after !== null
            ? finite(after - before)
            : null,
      };
    }),
  };
}
