import { formatCurrencyAmount, formatPercentValue } from '@/lib/backtest-format';
import { compareBacktestRuns, type BacktestRun } from '@/lib/backtest-run-comparison';
import type { BacktestScenario } from '@/lib/backtest-scenarios';

function RunContext({ run }: { run: BacktestRun }) {
  return (
    <small className="backtest-run-context">
      <span>
        {run.scenario.symbols.join(', ')} · {run.scenario.currency}
      </span>
      <span>
        {run.observedDates.start} to {run.observedDates.end}
      </span>
    </small>
  );
}

const assumptions: { label: string; read: (scenario: BacktestScenario) => string }[] = [
  {
    label: 'Starting capital',
    read: (model) => formatCurrencyAmount(model.initialAmount, model.currency),
  },
  {
    label: 'Monthly deposit',
    read: (model) => formatCurrencyAmount(model.monthlyAmount, model.currency),
  },
  {
    label: 'Allocation weights',
    read: (model) => {
      if (!model.weights.length) return 'Equal weights';
      const total = model.weights.reduce((sum, weight) => sum + weight, 0);
      return model.symbols
        .map((symbol, index) => `${symbol} ${(100 * (model.weights[index] / total)).toFixed(2)}%`)
        .join(', ');
    },
  },
  { label: 'Purchase fee', read: (model) => `${model.feePct}%` },
  { label: 'Buy slippage', read: (model) => `${model.slippagePct}%` },
  { label: 'Dividend withholding', read: (model) => `${model.dividendTaxPct}%` },
  { label: 'Dividends', read: (model) => (model.reinvest ? 'Reinvested' : 'Held in cash') },
];

export default function BacktestRunComparison({
  baseline,
  current,
  clear,
}: {
  baseline: BacktestRun;
  current: BacktestRun | null;
  clear: () => void;
}) {
  const next = current !== baseline ? current : null;
  const comparison = next && compareBacktestRuns(baseline, next);
  const comparableCurrency = comparison?.sameDates ? comparison.commonCurrency : null;

  return (
    <section className="tool-surface backtest-run-comparison" aria-label="Backtest comparison">
      <div className="backtest-comparison-heading">
        <h2>{next ? 'Backtest comparison' : 'Baseline saved for this tab'}</h2>
        <button className="terminal-button" type="button" onClick={clear}>
          Clear baseline
        </button>
      </div>
      {next && comparison ? (
        <>
          {!comparableCurrency && (
            <p className="terminal-note" role="status">
              Differences require matching currencies and observed date ranges.
            </p>
          )}
          <div
            className="tool-table-scroll"
            tabIndex={0}
            role="region"
            aria-label="Backtest metrics"
          >
            <table>
              <thead>
                <tr>
                  <th scope="col">Metric</th>
                  <th scope="col">
                    Baseline
                    <RunContext run={baseline} />
                  </th>
                  <th scope="col">
                    Current
                    <RunContext run={next} />
                  </th>
                  {comparableCurrency && (
                    <th scope="col" title="Current minus baseline">
                      Change
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {comparison.rows.map(({ label, unit, before, after, change }) => (
                  <tr key={label}>
                    <th scope="row">{label}</th>
                    <td>
                      {unit === 'currency'
                        ? formatCurrencyAmount(before, baseline.scenario.currency)
                        : formatPercentValue(before)}
                    </td>
                    <td>
                      {unit === 'currency'
                        ? formatCurrencyAmount(after, next.scenario.currency)
                        : formatPercentValue(after)}
                    </td>
                    {comparableCurrency && (
                      <td>
                        {change === null
                          ? '—'
                          : `${change > 0 ? '+' : ''}${unit === 'currency' ? formatCurrencyAmount(change, comparableCurrency) : change.toFixed(2) + ' pp'}`}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <details className="data-details">
            <summary>Inputs used</summary>
            <div
              className="tool-table-scroll"
              tabIndex={0}
              role="region"
              aria-label="Backtest inputs compared"
            >
              <table>
                <thead>
                  <tr>
                    <th scope="col">Input</th>
                    <th scope="col">Baseline</th>
                    <th scope="col">Current</th>
                  </tr>
                </thead>
                <tbody>
                  {assumptions.map(({ label, read }) => (
                    <tr key={label}>
                      <th scope="row">{label}</th>
                      <td>{read(baseline.scenario)}</td>
                      <td>{read(next.scenario)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      ) : (
        <>
          <RunContext run={baseline} />
          <p className="terminal-note">Run another scenario to compare it with this baseline.</p>
        </>
      )}
    </section>
  );
}
