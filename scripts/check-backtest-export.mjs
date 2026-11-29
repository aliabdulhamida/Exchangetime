import assert from 'node:assert/strict';
import puppeteer from 'puppeteer';

const browser = await puppeteer.launch();
try {
  for (const width of [390, 1440]) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({width, height: 900});
    await page.setRequestInterception(true);
    const requests = [];
    page.on('request', request => {
      if (!request.url().includes('/api/quote')) return request.continue();
      requests.push(new URL(request.url()).searchParams);
      return request.respond({status: 200, contentType: 'application/json', body: JSON.stringify({chart: {result: [{
        meta: {currency: 'EUR'}, timestamp: Array.from({length: 60}, (_, index) => 1577836800 + index * 86400),
        indicators: {quote: [{close: Array.from({length: 60}, (_, index) => 100 + index)}]}, events: {dividends: {}},
      }]}})});
    });
    await page.goto((process.env.CHECK_BASE_URL || 'http://localhost:3000') + '/dashboard?view=BacktestTool&symbol=EUNL.DE&start=2020-01-01&end=2020-02-29&currency=EUR');
    await page.waitForSelector('.backtest-workspace');
    await page.waitForFunction(() => [...document.querySelectorAll('button')].some(node => node.textContent.includes('Run Backtest')));
    assert.equal(await page.$eval('#backtest-symbols', node => node.value), 'EUNL.DE');
    assert.equal(await page.$eval('#backtest-end', node => node.value), '2020-02-29');
    assert.equal(await page.$eval('.backtest-workspace select', node => node.value), 'EUR');
    await page.locator('#backtest-symbols').fill('EUNL.DE, SXR8.DE');
    await page.locator('#backtest-weights').fill('67.125, 32.875');
    await page.locator('#backtest-initial').fill('5000');
    await page.locator('#backtest-monthly').fill('325.5');
    await page.click('label[for="reinvest"]');
    await page.$$eval('button', nodes => nodes.find(node => node.textContent.trim() === 'Run Backtest').click());
    await page.waitForSelector('.backtest-observations');
    const historyRequests = requests.filter(params => params.get('symbol') === 'EUNL.DE');
    assert.equal(historyRequests.length, 2);
    assert.ok(historyRequests.every(params => Number(params.get('period2')) === Date.UTC(2020, 2, 1) / 1000));
    await page.click('.backtest-observations summary');
    assert.equal(await page.$$eval('.backtest-observations tbody tr', nodes => nodes.length), 50);
    await page.$$eval('.backtest-observations button', nodes => nodes.find(node => node.textContent.includes('older')).click());
    assert.equal(await page.$$eval('.backtest-observations tbody tr', nodes => nodes.length), 60);
    assert.match(await page.$eval('.backtest-observations', node => node.textContent), /Not live portfolio values/);
    await page.click('.backtest-scenarios summary');
    await page.locator('[aria-label="Scenario name"]').fill('ETF scenario');
    await page.locator('.backtest-scenario-form button[type="submit"]').click();
    await page.waitForSelector('[aria-label="Load ETF scenario"]', { visible: true });
    await page.$$eval('button', nodes => nodes.find(node => node.textContent.trim() === 'Use as baseline').click());
    await page.$$eval('button', nodes => nodes.find(node => node.textContent.trim() === 'Edit inputs').click());
    await page.waitForSelector('[aria-label="Backtest comparison"]');
    await page.locator('#backtest-monthly').fill('650');
    await page.$$eval('button', nodes => nodes.find(node => node.textContent.trim() === 'Run Backtest').click());
    await page.waitForSelector('[aria-label="Backtest metrics"]');
    const invested = await page.$$eval('[aria-label="Backtest metrics"] tbody tr:first-child td', cells => cells.map(cell => cell.textContent));
    assert.deepEqual(invested, ['€5,325.50', '€5,650.00', '+€324.50']);
    assert.match(await page.$eval('[aria-label="Backtest inputs compared"]', node => node.textContent), /Monthly deposit€325.50€650.00/);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.backtest-scenarios summary');
    await page.click('.backtest-scenarios summary');
    await page.locator('[aria-label="Load ETF scenario"]').click();
    assert.equal(await page.$eval('#backtest-symbols', node => node.value), 'EUNL.DE, SXR8.DE');
    assert.equal(await page.$eval('#backtest-weights', node => node.value), '67.125, 32.875');
    assert.equal(await page.$eval('#backtest-initial', node => node.value), '5000');
    assert.equal(await page.$eval('#backtest-monthly', node => node.value), '325.5');
    assert.equal(await page.$eval('#reinvest', node => node.checked), false);
    assert.equal(await page.$eval('main', node => node.scrollWidth > node.clientWidth + 1), false);
    await context.close();
    console.log(width + 'px: backtest, observations and saved-scenario reload passed');
  }
} finally { await browser.close(); }
