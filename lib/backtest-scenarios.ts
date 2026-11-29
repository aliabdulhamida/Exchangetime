import { z } from 'zod';

import { isPriceSymbol } from './asset-directory';
import { backtestCurrencies, backtestQuotePeriod, maxBacktestTickers } from './backtest-preset';

export const backtestScenariosKey = 'et.backtest-scenarios.v1';
const amount = z.number().finite().nonnegative();
const percentage = amount.lt(100);

export const backtestScenarioSchema = z
  .object({
    symbols: z.array(z.string().refine(isPriceSymbol)).min(1).max(maxBacktestTickers),
    weights: z.array(z.number().finite().positive()).max(maxBacktestTickers),
    currency: z.enum(backtestCurrencies),
    start: z.string(),
    end: z.string(),
    initialAmount: amount,
    monthlyAmount: amount,
    feePct: percentage,
    slippagePct: percentage,
    dividendTaxPct: percentage,
    reinvest: z.boolean(),
  })
  .refine(({ start, end }) => backtestQuotePeriod(start, end) !== null)
  .refine(({ symbols }) => new Set(symbols).size === symbols.length)
  .refine(
    ({ weights, symbols }) =>
      weights.length === 0 ||
      (symbols.length > 1 &&
        weights.length === symbols.length &&
        Number.isFinite(weights.reduce((sum, weight) => sum + weight, 0))),
  );

export const savedBacktestScenariosSchema = z
  .array(
    z.object({
      name: z.string().trim().min(1).max(64),
      scenario: backtestScenarioSchema,
    }),
  )
  .refine((records) => new Set(records.map(({ name }) => name)).size === records.length);

export type BacktestScenario = z.infer<typeof backtestScenarioSchema>;
