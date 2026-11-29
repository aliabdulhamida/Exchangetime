import assert from 'node:assert/strict';
import puppeteer from 'puppeteer';

const browser = await puppeteer.launch();
try {
  for (const width of [390, 1440]) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({ width, height: 900 });
    await page.setRequestInterception(true);
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname === '/api/asset-search' && url.searchParams.get('q') === 'World ETF') {
        return request.respond({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            fetchedAt: '2026-11-29T12:00:00Z',
            matches: [{ symbol: 'EUNL.DE', name: 'World ETF', kind: 'ETF', exchange: 'XETRA' }],
          }),
        });
      }
      return request.url().includes('/api/')
        ? request.respond({ status: 503, body: '{}' })
        : request.continue();
    });
    await page.goto(
      (process.env.CHECK_BASE_URL || 'http://localhost:3000') + '/dashboard?view=LoanPlanner',
    );
    await page.waitForSelector('.planner-fields');
    await page.evaluate(() => {
      localStorage.setItem(
        'et_watchlists',
        JSON.stringify([
          {
            id: 'test',
            title: 'Test list',
            items: [{ ticker: 'AAA' }, { ticker: 'BBB' }, { ticker: 'CCC' }],
          },
          { id: 'funds', title: 'Funds', items: [] },
        ]),
      );
      window.dispatchEvent(new Event('et-watchlist'));
    });
    await page.waitForSelector('[aria-label="Delete AAA"]');
    await page.click('[aria-label="Delete AAA"]');
    await page.waitForFunction(
      () => JSON.parse(localStorage.getItem('et_watchlists'))[0].items.length === 2,
    );
    await page.click('.watchlist-undo button');
    await page.waitForFunction(
      () => JSON.parse(localStorage.getItem('et_watchlists'))[0].items[0].ticker === 'AAA',
    );
    await page.select('[aria-label="Select watchlist"]', 'funds');
    await page
      .locator('.watchlist-panel button')
      .filter((node) => node.textContent.trim() === 'Add instrument')
      .click();
    await page.waitForSelector('[aria-label="Search watchlist instruments"]');
    await page.type('[aria-label="Search watchlist instruments"]', 'World ETF');
    const result = '[cmdk-item][data-value="EUNL.DE"]';
    await page.waitForSelector(`${result}[data-selected=true]`);
    await page.keyboard.press('Enter');
    await page.waitForSelector(`${result}[aria-disabled=true]`);
    assert.match(await page.$eval(result, (node) => node.textContent), /Already in this list/);
    assert.deepEqual(
      await page.evaluate(() =>
        JSON.parse(localStorage.getItem('et_watchlists')).map((list) =>
          list.items.map((item) => item.ticker),
        ),
      ),
      [['AAA', 'BBB', 'CCC'], ['EUNL.DE']],
    );
    await page
      .locator('.watchlist-add-actions button')
      .filter((node) => node.textContent.trim() === 'Add by ticker')
      .click();
    await page.locator('[aria-label="Watchlist ticker"]').fill('^GDAXI');
    await page.locator('.watchlist-panel form button[type="submit"]').click();
    await page.waitForSelector('.watchlist-row a[href*="symbol=%5EGDAXI"]');
    const filter = '[aria-label="Filter this watchlist"]';
    await page.locator(filter).fill('world etf');
    await page.waitForFunction(() => document.querySelectorAll('.watchlist-row').length === 1);
    assert.equal(await page.$eval('.watchlist-row a', (node) => node.textContent), 'EUNL.DE');
    await page.locator(filter).fill('missing ticker');
    await page.waitForSelector('.watchlist-no-matches');
    await page.click('.watchlist-no-matches button');
    await page.waitForFunction(() => document.querySelectorAll('.watchlist-row').length === 2);
    await page.select('[aria-label="Select watchlist"]', 'test');
    await page.click('.watchlist-compare-toolbar button');
    const check = (ticker) => `[aria-label="Select ${ticker} for comparison"]`;
    await page.waitForSelector(check('BBB'));
    await page.focus(check('BBB'));
    await page.keyboard.press('Space');
    await page.waitForSelector(`${check('BBB')}:checked`);
    await page.click(check('AAA'));
    await page.waitForSelector(`${check('CCC')}:disabled`);
    await page.locator('[aria-label="Compare BBB and AAA"]').click();
    await page.waitForSelector('.compare-form');
    assert.equal(
      await page.$eval('.compare-form input[name="symbol"]', (node) => node.value),
      'BBB',
    );
    assert.equal(
      await page.$eval('.compare-form input[name="against"]', (node) => node.value),
      'AAA',
    );
    await page.evaluate(() => localStorage.setItem('et_watchlists', '{broken'));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.compare-form');
    await page.evaluate(() => window.dispatchEvent(new Event('et-watchlist')));
    await page.waitForSelector('.watchlist-panel .record-error');
    assert.equal(await page.evaluate(() => localStorage.getItem('et_watchlists')), '{broken');
    assert.equal(
      await page.$eval('.watchlist-panel', (node) => node.scrollWidth > node.clientWidth + 1),
      false,
    );
    await context.close();
    console.log(width + 'px: watchlist lookup, manual add, comparison and recovery passed');
  }
} finally {
  await browser.close();
}
