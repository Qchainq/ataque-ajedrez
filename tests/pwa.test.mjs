import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(ROOT, 'site');
const chromeCandidates = [
  process.env.CHROME_PATH,
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);
const executablePath = chromeCandidates.find((candidate) => existsSync(candidate));

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

let browser;

before(async () => {
  if (!executablePath) return;
  browser = await chromium.launch({
    headless: true,
    executablePath,
    args: ['--allow-file-access-from-files'],
  });
});

after(async () => {
  await browser?.close();
});

test('instalable en iPhone y operativa sin conexión', { skip: !executablePath ? 'No hay Chrome/Chromium instalado.' : false }, async () => {
  const manifest = JSON.parse(await readFile(path.join(SITE, 'manifest.webmanifest'), 'utf8'));
  const packageVersion = JSON.parse(await readFile(path.join(ROOT, 'package.json'), 'utf8')).version;
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, './');
  assert.ok(manifest.icons.some((icon) => icon.sizes === '192x192'));
  assert.ok(manifest.icons.some((icon) => icon.sizes === '512x512'));
  assert.equal((await readFile(path.join(SITE, 'icons', 'apple-touch-icon.png'))).length > 1000, true);
  const swSource = await readFile(path.join(SITE, 'sw.js'), 'utf8');
  const buildId = /const VERSION = '([a-f0-9]{12})'/.exec(swSource)?.[1];
  assert.ok(buildId);

  const server = http.createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url || '/', 'http://localhost').pathname);
      const file = path.join(SITE, pathname.endsWith('/') ? `${pathname}index.html` : pathname);
      if (!file.startsWith(SITE + path.sep)) throw new Error('outside');
      const data = await readFile(file);
      res.writeHead(200, {
        'content-type': types[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'cache-control': 'no-cache',
      });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.addInitScript(() => {
    window.__ATAQUE_TEST_HOOK__ = true;
  });

  try {
    await page.goto(url, { timeout: 30000 });
    await page.waitForSelector('#side-dialog[open]', { timeout: 15000 });
    assert.equal(
      await page.locator('#app-version').innerText(),
      `Versión ${packageVersion} · ${buildId}`,
    );
    assert.equal(await page.locator('link[rel="manifest"]').count(), 1);
    assert.equal(await page.locator('link[rel="apple-touch-icon"]').count(), 1);
    assert.equal(await page.locator('meta[name="apple-mobile-web-app-capable"]').getAttribute('content'), 'yes');

    const servedManifest = await page.evaluate(async () => (
      await (await fetch(document.querySelector('link[rel="manifest"]').href)).json()
    ));
    assert.equal(servedManifest.short_name, 'Ataque');

    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 15000 });
    const cacheNames = await page.evaluate(() => caches.keys());
    assert.ok(cacheNames.some((name) => name.startsWith('ataque-')));

    // Sin red: Safari/Chrome debe servir la app desde la caché del iPhone.
    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 15000 });
    await page.waitForSelector('#side-dialog[open]', { timeout: 15000 });
    await page.click('[data-choice="w"]');
    await page.waitForSelector('.suggestion-result', { state: 'attached', timeout: 30000 });
    const suggestion = await page.evaluate(() => window.__ataque.getSuggestion());
    assert.equal(suggestion.engine, 'stockfish');
    assert.equal(suggestion.san, 'e4');
    assert.ok(suggestion.depth > 6);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
