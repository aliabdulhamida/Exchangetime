import assert from 'node:assert/strict';
import puppeteer from 'puppeteer';

const browser = await puppeteer.launch();
const base = process.env.CHECK_BASE_URL || 'http://localhost:3000';
try {
  for (const width of [390, 1440]) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({ width, height: 900 });
    await page.evaluateOnNewDocument(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async () => {
            throw new Error('Clipboard unavailable');
          },
        },
      });
      localStorage.setItem(
        'et_watchlists',
        JSON.stringify([
          { id: 'test', title: 'Test', items: [{ ticker: 'BBB' }, { ticker: 'AAA' }] },
        ]),
      );
    });
    let failed = false;
    let annualFailed = false;
    const annualRequests = new Set();
    await page.setRequestInterception(true);
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname === '/api/asset-search') {
        const matches = [{ symbol: 'AAA', name: 'First Issuer', kind: 'EQUITY', exchange: 'NYSE' }];
        if (url.searchParams.get('q') === 'Second Issuer') {
          matches.push({ symbol: 'BBB', name: 'Second Issuer', kind: 'ETF', exchange: 'Nasdaq' });
        }
        return request.respond({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ matches, fetchedAt: '2026-11-29T12:00:00Z' }),
        });
      }
      if (url.pathname === '/api/market-screener') {
        const list = {
          title: 'Test list',
          asOf: 1704067200,
          rows: [
            {
              symbol: 'AAA',
              name: 'Test issuer A',
              price: 10,
              trailingPE: 5,
              currency: 'USD',
              volume: 2000000,
            },
            {
              symbol: 'BBB',
              name: 'Test issuer B',
              price: 20,
              trailingPE: 30,
              currency: 'USD',
              volume: 10000,
            },
          ],
        };
        return request.respond({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            fetchedAt: '2024-01-01T00:00:00Z',
            source: 'yahoo',
            lists: { gainers: list, losers: list, movers: list, mostActive: list },
          }),
        });
      }
      if (url.pathname !== '/api/quote') return request.continue();
      if (failed) return request.respond({ status: 503, body: '{}' });
      const annual = url.searchParams.get('range') === '1y';
      if (annual) {
        annualRequests.add(url.searchParams.get('symbol'));
        if (annualFailed) return request.respond({ status: 503, body: '{}' });
      }
      const step = url.searchParams.get('symbol') === 'AAA' ? 2 : 1;
      const prices = Array.from({ length: annual ? 240 : 30 }, (_, index) => 100 + index * step);
      const timestamp = prices.map((_, index) => 1704067200 + index * 86400);
      const body = url.searchParams.has('chart')
        ? {
            chart: {
              result: [
                {
                  timestamp,
                  meta: { currency: 'USD' },
                  indicators: { quote: [{ close: prices }] },
                },
              ],
            },
          }
        : {
            price: prices.at(-1),
            previousClose: 100,
            currency: 'USD',
            meta: {
              regularMarketTime: timestamp.at(-1),
              instrumentType: url.searchParams.get('symbol') === 'BBB' ? 'ETF' : 'EQUITY',
            },
          };
      return request.respond({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(body),
      });
    });
    await page.goto(base + '/dashboard?view=AssetComparison');
    await page.waitForSelector('.compare-form');
    const chooser = '[role="dialog"][data-state="open"]';
    const searchInput = `${chooser} [aria-label="Search by instrument name or ticker"]`;
    await page.click('[aria-label="Find first instrument"]');
    await page.waitForSelector(searchInput, { visible: true });
    await page.type(searchInput, 'First Issuer');
    await page.locator(`${chooser} [cmdk-item][data-value="AAA"]`).click();
    await page.waitForSelector(chooser, { hidden: true });
    assert.equal(
      await page.$eval('.compare-form input[name="symbol"]', (node) => node.value),
      'AAA',
    );
    await page.locator('[aria-label="Find comparison instrument"]').click();
    await page.waitForSelector(searchInput, { visible: true });
    await page.type(searchInput, 'Second Issuer');
    await page.waitForSelector(`${chooser} [cmdk-item][data-value="AAA"][aria-disabled="true"]`);
    await page.waitForSelector(`${chooser} [cmdk-item][data-value="BBB"][data-selected="true"]`);
    await page.keyboard.press('Enter');
    await page.waitForSelector(chooser, { hidden: true });
    assert.equal(
      await page.$eval('.compare-form input[name="against"]', (node) => node.value),
      'BBB',
    );
    await page.click('.compare-form button[type="submit"]');
    await page.waitForSelector('.compare-results');
    assert.equal(new URL(page.url()).searchParams.get('against'), 'BBB');
    assert.match(await page.$eval('.compare-results', (node) => node.textContent), /\+58.00%/);
    assert.match(await page.$eval('.comparison-spread', (node) => node.textContent), /\+29.00 pp/);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.compare-results');
    await page.click('[aria-label="Comparison period"] button');
    await page.waitForFunction(() => new URLSearchParams(location.search).get('period') === '5');
    assert.equal(await page.$$eval('.tool-table-scroll tbody tr', (nodes) => nodes.length), 6);
    assert.equal(
      await page.$eval(
        '.tool-table-scroll tbody tr:last-child td:nth-child(2)',
        (node) => node.textContent,
      ),
      '100.00',
    );
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.compare-results');
    assert.equal(await page.$$eval('.tool-table-scroll tbody tr', (nodes) => nodes.length), 6);
    annualFailed = true;
    await page.click('[aria-label="Comparison period"] button:last-child');
    await page.waitForFunction(() =>
      document
        .querySelector('.compare-workspace [role=status]')
        ?.textContent.includes('Latest request unavailable'),
    );
    assert.equal(
      await page.$('.compare-results'),
      null,
      'A failed annual request must not reuse the three-month result',
    );
    annualFailed = false;
    await page.click('.compare-workspace [role=status] button');
    await page.waitForFunction(
      () => document.querySelectorAll('.tool-table-scroll tbody tr').length === 240,
    );
    assert.deepEqual([...annualRequests].sort(), ['AAA', 'BBB']);
    await page.click('.comparison-controls > button');
    await page.waitForSelector('[aria-label="Comparison link"]');
    const shareLink = await page.$eval('[aria-label="Comparison link"]', (node) => node.value);
    assert.deepEqual(Object.fromEntries(new URL(shareLink).searchParams), {
      view: 'AssetComparison',
      symbol: 'AAA',
      against: 'BBB',
      period: '1y',
    });
    await page.goto(shareLink);
    await page.waitForFunction(
      () => document.querySelectorAll('.tool-table-scroll tbody tr').length === 240,
    );
    assert.equal(
      await page.$eval(
        '[aria-label="Comparison period"] button[aria-pressed=true]',
        (node) => node.textContent,
      ),
      '1 year',
    );
    await page.click('[aria-label="Benchmark shortcuts"] button:first-of-type');
    await page.waitForFunction(
      () =>
        new URLSearchParams(location.search).get('against') === '^GSPC' &&
        document.querySelector('.compare-results'),
    );
    assert.equal(new URL(page.url()).searchParams.get('period'), '1y');
    assert.equal(
      await page.$eval('main', (node) => node.scrollWidth > node.clientWidth + 1),
      false,
    );
    await page.goto(base + '/dashboard?view=LoanPlanner');
    await page.waitForSelector('.planner-fields');
    const inputs = await page.$$('.planner-fields input');
    for (const [index, value] of ['1200', '0', '12', '100'].entries())
      await inputs[index].type(value);
    await page.click('.loan-schedule summary');
    assert.equal(
      await page.$eval('.loan-schedule tbody td:last-child', (node) => node.textContent),
      '0',
    );
    assert.match(await page.$eval('.planner-result', (node) => node.textContent), /6 months/);
    if (width === 1440) {
      await page.click('[aria-label="Open watchlist"]');
      await page.waitForFunction(() =>
        document.querySelector('.watchlist-row')?.textContent.includes('%'),
      );
      await page.select('[aria-label="Sort watchlist"]', 'losses');
      assert.equal(await page.$eval('.watchlist-row a', (node) => node.textContent), 'BBB');
      await page.select('[aria-label="Sort watchlist"]', 'change');
      assert.equal(await page.$eval('.watchlist-row a', (node) => node.textContent), 'AAA');
      assert.ok(await page.$('.watchlist-row a[href*="symbol=BBB"][href*="profile=price"]'));
      failed = true;
      await page.click('[aria-label="Reload prices"]');
      await page.waitForFunction(() =>
        document.querySelector('.watchlist-row')?.textContent.includes('Stale'),
      );
      assert.match(await page.$eval('.watchlist-row', (node) => node.textContent), /%/);
      await page.select('[aria-label="Sort watchlist"]', 'ticker');
      await page.click('[aria-label="Delete AAA"]');
      await page.waitForFunction(
        () => JSON.parse(localStorage.getItem('et_watchlists'))[0].items.length === 1,
      );
      assert.equal(await page.$eval('.watchlist-row a', (node) => node.textContent), 'BBB');
    }
    assert.equal(
      await page.$eval('main', (node) => node.scrollWidth > node.clientWidth + 1),
      false,
    );
    await page.goto(base + '/dashboard?view=MarketScreener');
    await page.waitForFunction(() =>
      document.querySelector('.screen-result-heading')?.textContent.includes('2 of 2'),
    );
    assert.equal(await page.$eval('.screen-filters', (node) => node.open), false);
    await page.click('.screen-filters summary');
    await page.type('.screen-fields input[type=number]', '10');
    await page.waitForFunction(() =>
      document.querySelector('.screen-result-heading')?.textContent.includes('1 of 2'),
    );
    await page.click('.screen-filters button');
    await page.waitForFunction(() =>
      document.querySelector('.screen-result-heading')?.textContent.includes('2 of 2'),
    );
    const screenRows = width === 390 ? '.screen-mobile-list' : '.screener-workspace table';
    await page.locator(`${screenRows} [aria-label="Compare AAA"]`).click();
    await page.waitForSelector('.compare-form');
    assert.equal(await page.$eval('.compare-form input', (node) => node.value), 'AAA');
    await page.goto(base + '/dashboard?view=MarketOverview&market=%5EGDAXI&region=Europe');
    await page.locator('.market-history a[href*="view=AssetComparison&symbol=%5EGDAXI"]').click();
    await page.waitForSelector('.compare-form');
    assert.equal(await page.$eval('.compare-form input', (node) => node.value), '^GDAXI');
    await page.goto(base + '/dashboard?view=ExchangeTimes');
    await page.waitForSelector('[aria-label="Search exchanges"]');
    await page.type('[aria-label="Search exchanges"]', 'Tokyo');
    assert.equal(await page.$eval('.exchange-identity strong', (node) => node.textContent), 'JPX');
    await page.click('[aria-label="Favorite JPX"]');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[aria-label="Favorite JPX"][aria-pressed=true]');
    await page.click('.exchange-toolbar button');
    assert.equal(await page.$$eval('.exchange-ledger li', (nodes) => nodes.length), 1);
    await page.click('.exchange-identity');
    await page.waitForSelector('[role=dialog]');
    assert.equal(
      await page.$eval('main', (node) => node.scrollWidth > node.clientWidth + 1),
      false,
    );
    await context.close();
    console.log(width + 'px analysis workflows passed');
  }
} finally {
  await browser.close();
}
