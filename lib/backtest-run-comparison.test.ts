import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';

import { compareBacktestRuns, type BacktestRun } from './backtest-run-comparison';
import BacktestRunComparison from '../components/exchangetime/backtest-run-comparison';

const baseline: BacktestRun = {
  scenario: {
    symbols: ['EUNL.DE'],
    weights: [],
    currency: 'EUR',
    start: '2024-01-01',
    end: '2025-01-01',
    initialAmount: 1000,
    monthlyAmount: 0,
    feePct: 0,
    slippagePct: 0,
    dividendTaxPct: 0,
    reinvest: true,
  },
  observedDates: { start: '2024-01-02', end: '2024-12-31' },
  initialValue: 1000,
  finalValue: 1100,
  totalReturn: 10,
  annualizedReturn: 10,
  maxDrawdown: -8,
};

it('separates additional contributions from net gain and shows return changes in percentage points', () => {
  const current = {
    ...baseline,
    initialValue: 1500,
    finalValue: 1680,
    totalReturn: 12,
    annualizedReturn: 11.5,
    maxDrawdown: -7,
  };
  const { rows } = compareBacktestRuns(baseline, current);
  expect(rows.find((row) => row.label === 'Total invested')?.change).toBe(500);
  expect(rows.find((row) => row.label === 'Final value')?.change).toBe(580);
  expect(rows.find((row) => row.label === 'Net gain')?.change).toBe(80);
  expect(rows.find((row) => row.label === 'Annualized money-weighted return')?.change).toBe(1.5);

  const html = renderToStaticMarkup(
    createElement(BacktestRunComparison, { baseline, current, clear: () => {} }),
  );
  expect(html).toContain('+1.50 pp');
  expect(html).toContain('2024-01-02 to 2024-12-31');
  expect(html).toContain('Inputs used');
});

it('keeps separate metrics for mismatched actual date ranges or currencies', () => {
  const otherDates = {
    ...baseline,
    observedDates: { ...baseline.observedDates, start: '2024-07-01' },
  };
  const otherCurrency: BacktestRun = {
    ...baseline,
    scenario: { ...baseline.scenario, currency: 'USD' },
  };
  for (const current of [otherDates, otherCurrency]) {
    const { rows } = compareBacktestRuns(baseline, current);
    expect(rows.every((row) => row.change === null)).toBe(true);
    expect(rows.find((row) => row.label === 'Final value')).toMatchObject({
      before: 1100,
      after: 1100,
    });
    const html = renderToStaticMarkup(
      createElement(BacktestRunComparison, { baseline, current, clear: () => {} }),
    );
    expect(html).toContain('Differences require matching currencies and observed date ranges.');
    expect(html).not.toContain('>Change</th>');
  }
});

it('treats unavailable returns and zero invested capital as missing percentage metrics', () => {
  const current = {
    ...baseline,
    initialValue: 0,
    finalValue: 0,
    totalReturn: 0,
    annualizedReturn: null,
  };
  const { rows } = compareBacktestRuns(baseline, current);
  for (const label of ['Total return', 'Annualized money-weighted return']) {
    expect(rows.find((row) => row.label === label)).toMatchObject({
      before: 10,
      after: null,
      change: null,
    });
  }
  const html = renderToStaticMarkup(
    createElement(BacktestRunComparison, { baseline, current: baseline, clear: () => {} }),
  );
  expect(html).toContain('Run another scenario');
  expect(html).not.toContain('Backtest metrics');
});
