import assert from 'node:assert/strict';
import puppeteer from 'puppeteer';

const base = process.env.CHECK_BASE_URL || 'http://localhost:3000';
const launch = process.env.PUPPETEER_EXECUTABLE_PATH ? { executablePath: process.env.PUPPETEER_EXECUTABLE_PATH, args: ['--no-sandbox'] } : {};
const browser = await puppeteer.launch(launch);
try {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setJavaScriptEnabled(false);
  const response = await page.goto(base + '/exchange-hours', { waitUntil: 'domcontentloaded' });
  assert.equal(response.status(), 200);
  assert.equal(await page.$eval('link[rel=canonical]', node => node.href), 'https://www.exchangetime.de/exchange-hours');
  assert.ok(!(await page.$eval('meta[name=robots]', node => node.content)).includes('noindex'));
  assert.equal(await page.$$eval('.public-exchange-table tbody tr', rows => rows.length), 45);
  assert.match(await page.$eval('h1', node => node.textContent), /World stock market opening hours/);
  assert.match(await page.$eval('.public-exchange-table', node => node.textContent), /New York Stock Exchange/);
  assert.match(await page.$eval('.public-exchange-table', node => node.textContent), /09:30–16:00/);
  assert.ok((await (await fetch(base + '/sitemap.xml')).text()).includes('https://www.exchangetime.de/exchange-hours'));
  await page.goto(base + '/dashboard', {waitUntil:'domcontentloaded'});
  assert.equal(await page.$eval('.public-exchange-guide-link a', node => new URL(node.href).pathname), '/exchange-hours');
  await context.close();
  for (const width of [390, 1440]) {
    const interactive = await browser.createBrowserContext();
    const tab = await interactive.newPage();
    await tab.setViewport({ width, height: 900 });
    await tab.emulateTimezone('Europe/Berlin');
    const hydrationErrors = [];
    tab.on('pageerror', error => hydrationErrors.push(String(error)));
    await tab.goto(base + '/exchange-hours', { waitUntil: 'domcontentloaded' });
    await tab.waitForFunction(() => document.querySelector('.public-exchange-controls input[type=date]').value !== '');
    await tab.type('.public-exchange-controls input[type=search]', 'NYSE');
    await tab.waitForFunction(() => document.querySelectorAll('.public-exchange-table tbody tr').length === 1);
    await tab.$eval('.public-exchange-controls input[type=date]', (node) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(node, '2027-11-26');
      node.dispatchEvent(new Event('input', { bubbles: true }));
      node.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await tab.waitForFunction(() => document.querySelector('.public-exchange-table tbody tr').textContent.includes('15:30–19:00'));
    assert.equal(await tab.$eval('main', node => node.scrollWidth > node.clientWidth + 1), false);
    assert.deepEqual(hydrationErrors, []);
    await interactive.close();
    console.log(`${width}px: date conversion, filtering, and responsive layout passed`);
  }
  console.log('Public exchange hours: crawlable content, canonical, sitemap and dashboard link verified.');
} finally { await browser.close(); }
