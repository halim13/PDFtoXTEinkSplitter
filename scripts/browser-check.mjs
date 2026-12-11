import { chromium } from 'playwright-core';
import { writeFileSync } from 'node:fs';

const base = process.env.APP_URL || 'http://localhost:4173/';
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

const problems = [];
const external = [];
const uploads = [];
page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
page.on('request', (request) => {
  const url = new URL(request.url());
  if (url.protocol === 'data:' || url.protocol === 'blob:') return;
  if (!['localhost', '127.0.0.1'].includes(url.hostname)) external.push(request.url());
  if (request.method() !== 'GET') uploads.push(`${request.method()} ${url.pathname}`);
});
page.on('response', (response) => {
  if (response.status() >= 400) problems.push(`http ${response.status()}: ${response.url()}`);
});
page.on('console', (message) => {
  if (message.type() === 'error') problems.push(`console: ${message.text()}`);
});

const steps = [];
const step = (name, value = 'ok') => steps.push(`${name} -> ${value}`);

const tonesOfFirstPanel = () =>
  page.locator('#panels canvas').first().evaluate((canvas) => {
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    const seen = new Set();
    for (let i = 0; i < data.length; i += 4) seen.add(data[i]);
    return [...seen].sort((a, b) => a - b);
  });

await page.goto(base, { waitUntil: 'networkidle' });
await page.screenshot({ path: 'test/shot-1-empty.png', fullPage: true });
step('empty screen', await page.locator('#empty').innerText());

await page.setInputFiles('#file', 'test/sample.pdf');
await page.waitForFunction(() => document.querySelectorAll('#panels canvas').length > 0);
step('file loaded', await page.locator('#file-note').innerText());
step('preview panels (split 1)', String(await page.locator('#panels canvas').count()));
step('overlap disabled at split 1', String(await page.locator('#overlap').isDisabled()));
step('overlap hint at split 1', await page.locator('#overlap-hint').innerText());
await page.screenshot({ path: 'test/shot-2-loaded.png', fullPage: true });

await page.check('input[name="split"][value="3"]');
await page.waitForFunction(() => document.querySelectorAll('#panels canvas').length === 3);
step('split 3', await page.locator('#cap').innerText());
step('overlap enabled at split 3', String(await page.locator('#overlap').isEnabled()));
step('convert label', await page.locator('#convert').innerText());

const tones1 = await tonesOfFirstPanel();
step('1-bit preview tones', tones1.join(' '));
if (!tones1.every((tone) => tone === 0 || tone === 255)) {
  problems.push(`1-bit preview produced tones outside black and white: ${tones1.join(' ')}`);
}

await page.check('input[name="orientation"][value="landscape"]');
await page.waitForFunction(
  () => document.querySelector('#panels canvas')?.width === 800,
  undefined,
  { timeout: 30_000 },
);
step('landscape canvas', await page.locator('#panels canvas').first().evaluate((c) => `${c.width}x${c.height}`));

await page.locator('#overlap').fill('15');
await page.selectOption('#dither', 'atkinson');
await page.waitForTimeout(400);
step('overlap output', await page.locator('#overlap-out').innerText());
step('dither hint', await page.locator('#dither-hint').innerText());
await page.screenshot({ path: 'test/shot-3-options.png', fullPage: true });

await page.click('#convert');
await page.waitForSelector('#result:not([hidden])', { timeout: 120_000 });
step('result', await page.locator('#result-meta').innerText());
step('download label', await page.locator('#download').innerText());

const [download1] = await Promise.all([
  page.waitForEvent('download'),
  page.click('#download'),
]);
await download1.saveAs('test/out-1bit.xtc');
step('1-bit download', download1.suggestedFilename());

await page.check('input[name="bits"][value="2"]');
await page.waitForTimeout(400);
const tones2 = await tonesOfFirstPanel();
step('2-bit preview tones', tones2.join(' '));
if (!tones2.every((tone) => [0, 85, 170, 255].includes(tone))) {
  problems.push(`2-bit preview produced unexpected tones: ${tones2.join(' ')}`);
}
await page.click('#convert');
await page.waitForSelector('#result:not([hidden])', { timeout: 120_000 });
const [download2] = await Promise.all([
  page.waitForEvent('download'),
  page.click('#download'),
]);
await download2.saveAs('test/out-2bit.xtch');
step('2-bit download', download2.suggestedFilename());
await page.screenshot({ path: 'test/shot-4-done.png', fullPage: true });

await page.check('input[name="split"][value="2"]');
await page.waitForTimeout(400);
step('result hidden after changing settings', String(await page.locator('#result').isHidden()));

await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(300);
const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
step('mobile horizontal overflow', `${overflow}px`);
await page.screenshot({ path: 'test/shot-5-mobile.png', fullPage: true });

const bigEnough = await page.evaluate(() =>
  [...document.querySelectorAll('button, select, input, label.drop')]
    .filter((el) => el instanceof HTMLElement && el.offsetParent !== null)
    .map((el) => {
      const box = el.getBoundingClientRect();
      return { name: el.id || el.getAttribute('name') || el.tagName.toLowerCase(), w: Math.round(box.width), h: Math.round(box.height) };
    })
    .filter((target) => target.w < 44 || target.h < 44),
);
step('tap targets under 44 px', bigEnough.length ? JSON.stringify(bigEnough) : 'none');
if (bigEnough.length) problems.push(`small tap targets: ${JSON.stringify(bigEnough)}`);

const widthOverflows = [];
for (const width of [320, 360, 390, 480, 600, 768, 900, 1024, 1280]) {
  await page.setViewportSize({ width, height: 900 });
  await page.waitForTimeout(120);
  const delta = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (delta > 0) widthOverflows.push(`${width}px:+${delta}`);
}
step('width sweep 320 to 1280', widthOverflows.length ? widthOverflows.join(' ') : 'no overflow');
if (widthOverflows.length) problems.push(`horizontal overflow at ${widthOverflows.join(' ')}`);
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(200);

await page.mouse.click(6, 6);
await page.keyboard.press('Tab');
step('first tab focus', await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName));

const focusOutline = await page.locator('#drop').evaluate((el) => {
  const style = getComputedStyle(el);
  return `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`;
});
step('drop focus outline', focusOutline);
if (!focusOutline.includes('rgb(44, 74, 110)')) {
  problems.push(`focus indicator missing on the file drop: ${focusOutline}`);
}

await page.keyboard.press('Tab');
step('second tab focus', await page.evaluate(() => {
  const el = document.activeElement;
  return el instanceof HTMLInputElement ? `${el.name}=${el.value}` : el?.id || el?.tagName;
}));
const checkedOutline = await page
  .locator('input[name="split"]:checked + span')
  .evaluate((el) => getComputedStyle(el).outlineColor);
step('checked segment focus outline', checkedOutline);
if (!checkedOutline.includes('rgb(239, 234, 222)')) {
  problems.push(`focus indicator on a checked segment is not visible: ${checkedOutline}`);
}

await page.waitForTimeout(300);
await page.focus('#panels');
const before = await page.locator('#panels').evaluate((el) => el.scrollLeft);
await page.keyboard.press('ArrowRight');
await page.keyboard.press('ArrowRight');
await page.waitForTimeout(200);
const after = await page.locator('#panels').evaluate((el) => el.scrollLeft);
step('keyboard scroll of preview', `${before} -> ${after}`);

writeFileSync('test/not-a-pdf.pdf', 'bukan pdf');
await page.setInputFiles('#file', 'test/not-a-pdf.pdf');
await page.waitForSelector('#error:not([hidden])');
step('invalid file error', await page.locator('#error').innerText());
step('preview kept after rejected file', String(await page.locator('#panels canvas').count()));
await page.screenshot({ path: 'test/shot-6-error.png', fullPage: true });

step('external requests', external.length ? external.join(' ') : 'none');
step('non-GET requests', uploads.length ? uploads.join(' ') : 'none');
if (external.length) problems.push(`external request: ${external.join(' ')}`);
if (uploads.length) problems.push(`upload attempted: ${uploads.join(' ')}`);

await browser.close();

console.log(steps.join('\n'));
if (problems.length) {
  console.error('\nPROBLEMS:\n' + problems.join('\n'));
  process.exit(1);
}
console.log('\nno console or page errors');
