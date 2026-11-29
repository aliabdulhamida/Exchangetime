import { describe, expect, it } from 'vitest';

import { backtestScenariosKey, savedBacktestScenariosSchema } from './backtest-scenarios';
import { exportBackup, exportRecoveryCopy, readBackup, restoreBackup } from './personal-backup';

function storage(initial: Record<string, string>) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  };
}
const records = { portfolioBaseCurrency: 'EUR', 'et.goals.v1': '[]' };
it('restores watchlist names alongside entries from older ticker-only lists', () => {
  const watchlists = JSON.stringify([{ id: 'funds', title: 'Funds', items: [
    { ticker: 'EUNL.DE', name: 'World ETF' }, { ticker: 'SXR8.DE' },
  ] }]);
  const target = storage({});
  restoreBackup(target, exportBackup(storage({ et_watchlists: watchlists })));
  expect(target.getItem('et_watchlists')).toBe(watchlists);
});
const scenario = {
  symbols: ['EUNL.DE', 'SXR8.DE'],
  weights: [67.125, 32.875],
  currency: 'EUR',
  start: '2020-01-01',
  end: '2024-02-29',
  initialAmount: 5000,
  monthlyAmount: 325.5,
  feePct: 0.2,
  slippagePct: 0.05,
  dividendTaxPct: 15,
  reinvest: false,
};

it('round trips a saved backtest with exact weights and assumptions without touching other groups', () => {
  const saved = JSON.stringify([{ name: 'ETF scenario', scenario }]);
  const target = storage({ portfolioBaseCurrency: 'USD' });
  const file = exportBackup(storage({ [backtestScenariosKey]: saved, portfolioBaseCurrency: 'EUR' }));
  expect(readBackup(file).find(({ key }) => key === backtestScenariosKey)).toMatchObject({ count: 1 });
  restoreBackup(target, file, [backtestScenariosKey]);
  expect(target.getItem(backtestScenariosKey)).toBe(saved);
  expect(target.getItem('portfolioBaseCurrency')).toBe('USD');
});

it('rejects saved backtests with mismatched weights or invalid model assumptions', () => {
  for (const overrides of [{ weights: [100] }, { symbols: ['EUNL.DE', 'EUNL.DE'] }, { end: '2024-02-30' }, { feePct: 100 }, { monthlyAmount: -100 }]) {
    expect(savedBacktestScenariosSchema.safeParse([{ name: 'Invalid', scenario: { ...scenario, ...overrides } }]).success).toBe(false);
  }
  expect(savedBacktestScenariosSchema.safeParse([{ name: 'Equal weights', scenario: { ...scenario, weights: [] } }]).success).toBe(true);
});
describe('personal backup', () => {
  it('backs up and restores saved screens, including recovery of unreadable screens', () => {
    const screens = JSON.stringify([{name: 'Growth', tab: 'gainers', query: '', volume: '0', relative: '0', order: 'provider'}]);
    const target = storage({});
    restoreBackup(target, exportBackup(storage({'et.screens.v1': screens})));
    expect(target.getItem('et.screens.v1')).toBe(screens);
    expect(JSON.parse(exportRecoveryCopy(storage({'et.screens.v1': '{broken'}))).unreadable).toEqual(['et.screens.v1']);
  });
  it('preserves unreadable raw values in a separate recovery file, without unrelated keys', () => {
    const recovery = exportRecoveryCopy(storage({'et.goals.v1': '{broken', secret: 'private'}));
    expect(JSON.parse(recovery).records['et.goals.v1']).toBe('{broken');
    expect(JSON.parse(recovery).unreadable).toEqual(['et.goals.v1']);
    expect(recovery).not.toContain('secret');
    expect(() => readBackup(recovery)).toThrow();
  });
  it('restores only explicitly selected groups', () => {
    const target = storage({portfolioBaseCurrency: 'USD', 'et.goals.v1': '[]'});
    restoreBackup(target, exportBackup(storage(records)), ['et.goals.v1']);
    expect(target.getItem('portfolioBaseCurrency')).toBe('USD');
  });
  it('rejects changed preview baselines before writing any group', () => {
    const target = storage({portfolioBaseCurrency: 'USD', 'et.goals.v1': '[]'});
    expect(() => restoreBackup(target, exportBackup(storage(records)), ['portfolioBaseCurrency'],
      {portfolioBaseCurrency: 'GBP'})).toThrow('changed since');
    expect(target.getItem('portfolioBaseCurrency')).toBe('USD');
  });
  it('rejects empty or unknown restore selections', () => {
    for (const selection of [[], ['unknown']])
      expect(() => restoreBackup(storage({}), exportBackup(storage(records)), selection)).toThrow();
  });
  it('round trips supported groups without copying unrelated data', () => {
    const file = exportBackup(storage({ ...records, secret: 'private' }));
    expect(file).not.toContain('secret');
    expect(readBackup(file)).toHaveLength(2);
    const target = storage({ portfolioBaseCurrency: 'USD', unrelated: 'keep' });
    restoreBackup(target, file);
    expect(target.getItem('portfolioBaseCurrency')).toBe('EUR');
    expect(target.getItem('unrelated')).toBe('keep');
  });
  it.each(['unknown', 'et.goals.v1', 'constructor'])('rejects invalid %s before writing', key => {
    const backup = JSON.parse(exportBackup(storage(records)));
    backup.records[key] = '[{}]';
    const target = storage({});
    expect(() => restoreBackup(target, JSON.stringify(backup))).toThrow();
    expect(target.getItem('portfolioBaseCurrency')).toBeNull();
  });
  it('rolls back completed writes on quota failure', () => {
    const target = storage({ portfolioBaseCurrency: 'GBP' });
    const write = target.setItem;
    target.setItem = (key, value) => {
      if (key === 'et.goals.v1') throw new Error('quota');
      write(key, value);
    };
    expect(() => restoreBackup(target, exportBackup(storage(records)))).toThrow();
    expect(target.getItem('portfolioBaseCurrency')).toBe('GBP');
  });
});
