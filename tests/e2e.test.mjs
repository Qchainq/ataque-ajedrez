import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAGE_URL = pathToFileURL(path.join(ROOT, 'index.html')).href;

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

async function newDesktopPage() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.goto(PAGE_URL);
  return { page, context, errors };
}

async function waitForWhiteTurn(page) {
  await page.waitForFunction(() => (
    document.querySelector('#status-title')?.textContent === 'Tu turno, blancas.' &&
    !document.querySelector('#suggest-btn')?.disabled
  ), null, { timeout: 20000 });
}

async function waitForBlackTurn(page) {
  await page.waitForFunction(() => (
    document.querySelector('#status-title')?.textContent === 'Tu turno, negras.' &&
    !document.querySelector('#suggest-btn')?.disabled
  ), null, { timeout: 20000 });
}

async function waitForTitle(page, title) {
  await page.waitForFunction(
    (expected) => document.querySelector('#status-title')?.textContent === expected,
    title,
    { timeout: 20000 },
  );
}

async function waitForSuggestion(page) {
  // En móvil la tarjeta está oculta: su contenido se ve en la barra fija.
  await page.waitForSelector('.suggestion-result', { state: 'attached', timeout: 20000 });
}

/** Hace algo dentro de Ajustes y lo cierra. */
async function inSettings(page, action) {
  await page.click('#settings-btn');
  await action();
  if (await page.locator('#settings-dialog').evaluate((dialog) => dialog.open)) await page.click('#settings-close');
}

async function chooseSide(page, color) {
  await page.waitForSelector('#side-dialog[open]', { timeout: 10000 });
  await page.click(`[data-choice="${color}"]`);
  await page.waitForFunction(() => !document.querySelector('#side-dialog')?.open);
}

test('sugerir, ver la flecha y jugar la sugerencia', { skip: !executablePath ? 'No hay Chrome/Chromium instalado.' : false }, async (context) => {
  const { page, context: pageContext, errors } = await newDesktopPage();
  try {
    // Sin partida guardada, la app pregunta por el color antes de empezar.
    await page.waitForSelector('#side-dialog[open]');
    assert.equal(await page.locator('#side-dialog-title').innerText(), '¿Con cuáles juegas?');
    assert.equal(await page.locator('#side-dialog-cancel').isHidden(), true);
    await chooseSide(page, 'w');

    assert.match(await page.locator('#app-version').innerText(), /^Versión \d+\.\d+\.\d+ · [a-f0-9]{12}$/);
    assert.equal(await page.locator('.square').count(), 64);
    assert.equal(await page.locator('.square .piece').count(), 32);
    assert.equal(await page.locator('#aggressive-toggle').isChecked(), false);
    assert.equal(await page.locator('#aggressive-help').textContent(), 'Precisión máxima: la mejor jugada.');

    // Al empezar con blancas, la primera idea también aparece sola.
    await waitForSuggestion(page);
    assert.equal(await page.locator('#mobile-suggestion').isVisible(), false);
    assert.equal(await page.locator('.result-san').innerText(), 'e4');
    assert.match(await page.locator('.result-meta').innerText(), /^Profundidad \d+ · estilo equilibrado$/);
    assert.equal(await page.locator('#arrows line').count(), 2);
    assert.equal(await page.locator('.square.suggest-from').getAttribute('data-square'), 'e2');
    assert.equal(await page.locator('.square.suggest-to').getAttribute('data-square'), 'e4');
    assert.equal(await page.locator('#suggest-btn-label').innerText(), 'Otra sugerencia');

    await page.click('[data-action="play-suggestion"]');
    await waitForTitle(page, 'Turno de las negras.');
    const moves = await page.locator('.move-btn:not(.is-placeholder)').allInnerTexts();
    assert.deepEqual(moves, ['e4']);
    assert.equal(await page.locator('#suggest-btn').isDisabled(), true);
    assert.equal(await page.locator('.suggestion-result').count(), 0);
    assert.match(await page.locator('#suggestion-content').innerText(), /Anota su jugada/);

    // El turno del rival se marca a mano; no hay respuesta automática.
    await page.click('[data-square="e7"]');
    await page.click('[data-square="e5"]');
    await waitForWhiteTurn(page);
    assert.deepEqual(await page.locator('.move-btn:not(.is-placeholder)').allInnerTexts(), ['e4', 'e5']);
    // Al marcar la jugada del rival se calculó automáticamente mi respuesta.
    assert.equal(await page.locator('.suggestion-result').count(), 1);
    assert.equal(await page.locator('#suggest-btn-label').innerText(), 'Otra sugerencia');
    assert.deepEqual(errors, []);
  } finally {
    await pageContext.close();
  }
});

test('movimiento manual, modo agresivo, réplica y deshacer', { skip: !executablePath ? 'No hay Chrome/Chromium instalado.' : false }, async (context) => {
  const { page, context: pageContext, errors } = await newDesktopPage();
  try {
    await chooseSide(page, 'w');
    await waitForSuggestion(page);
    await page.click('[data-square="e2"]');
    assert.equal(await page.locator('.square.selected').getAttribute('data-square'), 'e2');
    const legalTargets = await page.locator('.square.legal').evaluateAll((els) => els.map((el) => el.dataset.square));
    assert.ok(legalTargets.includes('e4'));
    assert.ok(legalTargets.includes('e3'));
    await page.click('[data-square="e4"]');
    await waitForTitle(page, 'Turno de las negras.');
    assert.deepEqual(await page.locator('.move-btn:not(.is-placeholder)').allInnerTexts(), ['e4']);
    await page.click('[data-square="e7"]');
    await page.click('[data-square="e5"]');
    await waitForWhiteTurn(page);
    assert.deepEqual(await page.locator('.move-btn:not(.is-placeholder)').allInnerTexts(), ['e4', 'e5']);
    // Regresión: el motor antiguo proponía Df3 aquí; Stockfish debe preferir Nf3.
    assert.equal(await page.locator('.result-san').innerText(), 'Nf3');

    // El modo equilibrado recalcula la idea con el criterio sin sesgo de ataque.
    await inSettings(page, () => page.uncheck('#aggressive-toggle'));
    await page.waitForFunction(() => (
      document.querySelector('.result-meta')?.textContent.includes('estilo equilibrado')
    ), null, { timeout: 20000 });
    assert.match(await page.locator('.result-meta').innerText(), /estilo equilibrado/);
    assert.ok((await page.locator('.result-san').innerText()).length > 0);

    // Cambiar de modo con una sugerencia visible vuelve a calcularla.
    await inSettings(page, () => page.check('#aggressive-toggle'));
    await page.waitForFunction(() => (
      document.querySelector('.result-meta')?.textContent.includes('estilo agresivo')
    ), null, { timeout: 20000 });
    await waitForSuggestion(page);
    assert.ok((await page.locator('.result-san').innerText()).length > 0);

    // Pedir otra idea.
    const firstIdea = await page.locator('.result-san').innerText();
    await page.click('#suggest-btn');
    await waitForSuggestion(page);
    assert.equal(await page.locator('.suggestion-result').count(), 1);
    assert.notEqual(await page.locator('.result-san').innerText(), firstIdea);

    // Réplica: se puede viajar al pasado y pedir una idea para esa posición.
    await page.locator('.move-btn').first().click();
    assert.equal(await page.locator('#status-title').innerText(), 'Revisando 1. e4.');
    assert.equal(await page.locator('#review-bar').isHidden(), false);
    assert.equal(await page.locator('#history-mode-label').textContent(), 'Revisión');
    await page.click('[data-square="e4"]');
    assert.match(await page.locator('#toast').innerText(), /Vista histórica/);

    await page.click('#suggest-btn');
    await waitForSuggestion(page);
    assert.ok((await page.locator('.result-san').innerText()).length > 0);
    assert.equal(await page.locator('[data-action="play-suggestion"]').count(), 0);
    await page.click('.suggestion-result [data-action="return-live"]');
    assert.equal(await page.locator('#review-bar').isHidden(), true);
    assert.equal(await page.locator('#history-mode-label').textContent(), 'En vivo');

    await page.click('#undo-btn');
    assert.deepEqual(await page.locator('.move-btn:not(.is-placeholder)').allInnerTexts(), ['e4']);
    assert.equal(await page.locator('#status-title').innerText(), 'Turno de las negras.');
    await page.click('#undo-btn');
    assert.equal(await page.locator('.move-btn').count(), 0);
    assert.equal(await page.locator('.square .piece').count(), 32);
    assert.equal(await page.locator('#undo-btn').isDisabled(), true);
    assert.equal(await page.locator('#status-title').innerText(), 'Tu turno, blancas.');
    assert.deepEqual(errors, []);
  } finally {
    await pageContext.close();
  }
});

test('arrastrar una pieza, nueva partida y vista móvil sin desbordes', { skip: !executablePath ? 'No hay Chrome/Chromium instalado.' : false }, async (context) => {
  const desktop = await newDesktopPage();
  try {
    const { page } = desktop;
    await chooseSide(page, 'w');
    await waitForSuggestion(page);
    const from = await page.locator('[data-square="d2"]').boundingBox();
    const to = await page.locator('[data-square="d4"]').boundingBox();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 + 8, from.y + from.height / 2 + 8, { steps: 3 });
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
    assert.equal(await page.locator('.square.dragging').getAttribute('data-square'), 'd2');
    assert.equal(await page.locator('.square.drag-over').getAttribute('data-square'), 'd4');
    await page.mouse.up();
    await waitForTitle(page, 'Turno de las negras.');
    assert.deepEqual(await page.locator('.move-btn:not(.is-placeholder)').allInnerTexts(), ['d4']);
    await page.waitForTimeout(260); // deja pasar la protección contra el clic posterior al arrastre
    await page.click('[data-square="e7"]');
    await page.click('[data-square="e5"]');
    await waitForWhiteTurn(page);
    assert.deepEqual(await page.locator('.move-btn:not(.is-placeholder)').allInnerTexts(), ['d4', 'e5']);
    await page.click('#new-game-btn');
    await page.waitForSelector('#side-dialog[open]');
    // Cancelar el cambio de color conserva la partida actual.
    await page.click('#side-dialog-cancel');
    await page.waitForFunction(() => !document.querySelector('#side-dialog')?.open);
    assert.deepEqual(await page.locator('.move-btn:not(.is-placeholder)').allInnerTexts(), ['d4', 'e5']);
    // Nueva partida vuelve a preguntar el color.
    await page.click('#new-game-btn');
    await chooseSide(page, 'w');
    assert.equal(await page.locator('.move-btn').count(), 0);
    assert.equal(await page.locator('.square .piece').count(), 32);
  } finally {
    await desktop.context.close().catch(() => {});
  }

  const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await mobileContext.newPage();
  try {
    await page.goto(PAGE_URL);
    await chooseSide(page, 'w');
    await waitForSuggestion(page);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);
    assert.equal(await page.locator('#suggest-btn').isDisabled(), false);
    await page.click('[data-square="e2"]');
    await page.click('[data-square="e4"]');
    await waitForTitle(page, 'Turno de las negras.');
    assert.equal(await page.locator('#suggest-btn').isDisabled(), true);
    await page.click('[data-square="e7"]');
    await page.click('[data-square="e5"]');
    await waitForWhiteTurn(page);
    assert.equal((await page.locator('.move-btn:not(.is-placeholder)').allInnerTexts())[0], 'e4');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);
    await page.waitForTimeout(450);
    assert.equal(await page.locator('.result-san').count(), 1);
    // Móviles estrechos y bajos: nada se sale y la barra no tapa los controles.
    for (const [width, height] of [[320, 568], [360, 640], [375, 560], [375, 667], [430, 932], [501, 900]]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(80);
      const fit = await page.evaluate(() => {
        const box = (selector) => document.querySelector(selector).getBoundingClientRect();
        window.scrollTo(0, 0);
        return {
          wide: document.documentElement.scrollWidth,
          settings: box('#settings-btn').right,
          tools: box('.board-tools').bottom,
          bar: box('#mobile-suggestion').top,
        };
      });
      assert.ok(fit.wide <= width && fit.settings <= width, `${width}: ${JSON.stringify(fit)}`);
      assert.ok(fit.tools <= fit.bar, `${width}x${height}: ${JSON.stringify(fit)}`);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);
  } finally {
    await mobileContext.close();
  }
});

test('promoción, enroque, jaque y mate en la interfaz', { skip: !executablePath ? 'No hay Chrome/Chromium instalado.' : false }, async (context) => {
  const pageContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await pageContext.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.addInitScript(() => {
    window.__ATAQUE_TEST_HOOK__ = true;
  });
  await page.goto(PAGE_URL);
  try {
    await chooseSide(page, 'w');
    // Elegir una pieza distinta de la dama al coronar.
    await page.evaluate(() => window.__ataque.setPosition('4k3/P7/8/8/8/8/8/4K3 w - - 0 1'));
    await page.click('[data-square="a7"]');
    await page.click('[data-square="a8"]');
    assert.equal(await page.locator('#promotion-overlay').isVisible(), true);
    assert.deepEqual(await page.locator('.promotion-option').allInnerTexts(), ['Dama', 'Torre', 'Alfil', 'Caballo']);
    await page.click('[data-promotion="r"]');
    await waitForTitle(page, 'Turno de las negras.');
    assert.equal((await page.locator('.move-btn:not(.is-placeholder)').allInnerTexts())[0], 'a8=R+');
    assert.match(await page.locator('[data-square="a8"]').getAttribute('aria-label'), /torre blanca/);

    // Enroque corto desde una posición preparada.
    await page.evaluate(() => window.__ataque.setPosition('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1'));
    await page.click('[data-square="e1"]');
    assert.ok((await page.locator('.square.legal').evaluateAll((els) => els.map((el) => el.dataset.square))).includes('g1'));
    await page.click('[data-square="g1"]');
    await waitForTitle(page, 'Turno de las negras.');
    assert.equal((await page.locator('.move-btn:not(.is-placeholder)').allInnerTexts())[0], 'O-O');

    // Jaque visible y estado final.
    await page.evaluate(() => window.__ataque.setPosition('4k3/8/8/8/8/8/4r3/4K3 w - - 0 1'));
    assert.equal(await page.locator('.square.in-check').getAttribute('data-square'), 'e1');
    assert.equal(await page.locator('#status-title').innerText(), 'Tu turno · estás en jaque.');

    await page.evaluate(() => window.__ataque.setPosition('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3'));
    assert.equal(await page.locator('#status-title').innerText(), 'Jaque mate. Gana el rival.');
    assert.equal(await page.locator('#suggest-btn').isDisabled(), true);
    assert.equal(await page.locator('.suggestion-done [data-action="new-game"]').count(), 1);
    await page.click('.suggestion-done [data-action="new-game"]');
    await chooseSide(page, 'w');
    assert.equal(await page.locator('.square .piece').count(), 32);
    assert.deepEqual(errors, []);
  } finally {
    await pageContext.close();
  }
});

test('recupera la réplica y la posición al recargar', { skip: !executablePath ? 'No hay Chrome/Chromium instalado.' : false }, async (context) => {
  const pageContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await pageContext.newPage();
  try {
    await page.goto(PAGE_URL);
    await chooseSide(page, 'w');
    await waitForSuggestion(page);
    await page.click('[data-square="e2"]');
    await page.click('[data-square="e4"]');
    await waitForTitle(page, 'Turno de las negras.');

    // Recargar conserva la posición y el turno; el rival no se mueve solo.
    await page.reload();
    assert.equal(await page.locator('#side-dialog').evaluate((dialog) => dialog.open), false);
    await waitForTitle(page, 'Turno de las negras.');
    assert.deepEqual(await page.locator('.move-btn:not(.is-placeholder)').allInnerTexts(), ['e4']);
    assert.equal(await page.locator('#suggest-btn').isDisabled(), true);
    assert.match(await page.locator('[data-square="e4"]').getAttribute('aria-label'), /peón blanco/);

    await page.click('[data-square="e7"]');
    await page.click('[data-square="e5"]');
    await waitForWhiteTurn(page);
    assert.deepEqual(await page.locator('.move-btn:not(.is-placeholder)').allInnerTexts(), ['e4', 'e5']);

    // Deshacer retrocede una sola jugada de la réplica.
    await page.click('#undo-btn');
    assert.deepEqual(await page.locator('.move-btn:not(.is-placeholder)').allInnerTexts(), ['e4']);
    assert.equal(await page.locator('#status-title').innerText(), 'Turno de las negras.');
    await page.click('#undo-btn');
    assert.equal(await page.locator('.move-btn').count(), 0);
    await page.reload();
    // Sin jugadas guardadas hay que volver a decir con qué color se juega.
    await chooseSide(page, 'w');
    await waitForTitle(page, 'Tu turno, blancas.');
    assert.equal(await page.locator('.move-btn').count(), 0);
  } finally {
    await pageContext.close();
  }
});

test('la app sigue funcionando si el navegador bloquea los Web Workers', { skip: !executablePath ? 'No hay Chrome/Chromium instalado.' : false }, async (context) => {
  const pageContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await pageContext.newPage();
  try {
    await page.addInitScript(() => {
      window.Worker = class {
        constructor() {
          throw new Error('Worker bloqueado para la prueba');
        }
      };
    });
    await page.goto(PAGE_URL);
    await chooseSide(page, 'w');
    await waitForSuggestion(page);
    // Sin worker se usa el motor de respaldo; no debe exigir una jugada concreta.
    const fallbackIdea = await page.locator('.result-san').innerText();
    assert.ok(fallbackIdea.length > 0);
    await page.click('[data-action="play-suggestion"]');
    await waitForTitle(page, 'Turno de las negras.');
    assert.deepEqual(await page.locator('.move-btn:not(.is-placeholder)').allInnerTexts(), [fallbackIdea]);
    await page.click('[data-square="e7"]');
    await page.click('[data-square="e5"]');
    await waitForWhiteTurn(page);
    assert.deepEqual(await page.locator('.move-btn:not(.is-placeholder)').allInnerTexts(), [fallbackIdea, 'e5']);
  } finally {
    await pageContext.close();
  }
});

test('jugar con negras: réplica manual con tablero girado', { skip: !executablePath ? 'No hay Chrome/Chromium instalado.' : false }, async (context) => {
  const pageContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await pageContext.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  try {
    await page.goto(PAGE_URL);
    await page.waitForSelector('#side-dialog[open]');
    assert.equal(await page.locator('#side-dialog-title').innerText(), '¿Con cuáles juegas?');
    assert.equal(await page.locator('[data-side="w"]').getAttribute('aria-pressed'), 'true');

    // El color se elige en la pregunta inicial; nadie mueve automáticamente.
    await chooseSide(page, 'b');
    await waitForTitle(page, 'Turno de las blancas.');
    assert.equal(await page.locator('#suggest-btn').isDisabled(), true);
    assert.equal(await page.locator('#suggest-btn-label').innerText(), 'Esperando al rival');
    assert.match(await page.locator('#suggestion-content').innerText(), /Anota su jugada/);
    assert.equal(await page.locator('.move-btn').count(), 0);
    assert.equal(await page.locator('[data-side="b"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('[data-side="w"]').getAttribute('aria-pressed'), 'false');
    assert.equal(await page.locator('.square').first().getAttribute('data-square'), 'h1');
    assert.equal(await page.locator('.square').last().getAttribute('data-square'), 'a8');

    // Cuando mueven las blancas, son sus piezas las que se pueden marcar.
    assert.equal(await page.locator('[data-square="a2"]').getAttribute('draggable'), 'true');
    assert.equal(await page.locator('[data-square="a7"]').getAttribute('draggable'), 'false');

    // Marco a mano la jugada blanca que vi en el otro dispositivo.
    await page.click('[data-square="e2"]');
    await page.click('[data-square="e4"]');
    await waitForBlackTurn(page);
    assert.deepEqual(await page.locator('.move-btn:not(.is-placeholder)').allInnerTexts(), ['e4']);
    assert.equal(await page.locator('[data-square="a7"]').getAttribute('draggable'), 'true');
    assert.equal(await page.locator('[data-square="a2"]').getAttribute('draggable'), 'false');

    // Ahora sí: la sugerencia apareció sola, es para mis negras y respeta el giro.
    assert.equal(await page.locator('.suggestion-result').count(), 1);
    assert.equal(await page.locator('#suggest-btn-label').innerText(), 'Otra sugerencia');
    assert.match(await page.locator('.suggest-from').getAttribute('aria-label'), /negr[oa], origen de la sugerencia/);
    assert.match(await page.locator('.suggest-to').getAttribute('aria-label'), /destino de la sugerencia/);
    assert.equal(await page.locator('#arrows line').count(), 2);

    await page.click('[data-action="play-suggestion"]');
    await waitForTitle(page, 'Turno de las blancas.');
    assert.equal(await page.locator('.move-btn:not(.is-placeholder)').count(), 2);
    assert.equal(await page.locator('#suggest-btn').isDisabled(), true);

    // Vuelvo a marcar a mano la jugada de las blancas que hicieron fuera.
    await page.click('[data-square="d2"]');
    await page.locator('.square.legal').first().click();
    await waitForBlackTurn(page);
    assert.equal(await page.locator('.move-btn:not(.is-placeholder)').count(), 3);

    // Deshacer solo quita la última jugada anotada.
    await page.click('#undo-btn');
    assert.equal(await page.locator('.move-btn:not(.is-placeholder)').count(), 2);
    assert.equal(await page.locator('#status-title').innerText(), 'Turno de las blancas.');
    await page.click('#undo-btn');
    assert.equal(await page.locator('.move-btn:not(.is-placeholder)').count(), 1);
    assert.equal(await page.locator('#status-title').innerText(), 'Tu turno, negras.');

    // Recargar conserva el lado negro, el giro y la réplica.
    await page.reload();
    assert.equal(await page.locator('#side-dialog').evaluate((dialog) => dialog.open), false);
    await waitForBlackTurn(page);
    assert.equal(await page.locator('.square').first().getAttribute('data-square'), 'h1');
    assert.equal(await page.locator('.move-btn:not(.is-placeholder)').count(), 1);

    // Cambiar de lado con una partida en curso pide confirmación.
    let asked = false;
    page.once('dialog', async (dialog) => {
      asked = true;
      assert.match(dialog.message(), /partida nueva como blancas/);
      await dialog.accept();
    });
    await inSettings(page, () => page.click('[data-side="w"]'));
    await waitForWhiteTurn(page);
    assert.equal(asked, true);
    assert.equal(await page.locator('.square').first().getAttribute('data-square'), 'a8');
    assert.equal(await page.locator('.move-btn').count(), 0);
    assert.equal(await page.locator('#suggest-btn').isDisabled(), false);
    assert.deepEqual(errors, []);
  } finally {
    await pageContext.close();
  }
});

test('anotar jugadas por texto: una, en coordenadas y una secuencia española', { skip: !executablePath ? 'No hay Chrome/Chromium instalado.' : false }, async (context) => {
  const pageContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await pageContext.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  try {
    await page.goto(PAGE_URL);
    await chooseSide(page, 'w');
    await waitForSuggestion(page);
    assert.equal(await page.locator('#move-input').isDisabled(), false);
    assert.equal(await page.locator('#move-input').getAttribute('placeholder'), 'e4, Cf3, e2e4…');

    // Una jugada ilegal no modifica la réplica y muestra una ayuda.
    await page.fill('#move-input', 'e5');
    await page.locator('#move-input').press('Enter');
    assert.match(await page.locator('#move-entry-feedback').innerText(), /No pude anotar «e5»/);
    assert.equal(await page.locator('.move-btn').count(), 0);

    await page.fill('#move-input', 'e4');
    await page.locator('#move-input').press('Enter');
    await waitForTitle(page, 'Turno de las negras.');
    assert.deepEqual(await page.locator('.move-btn:not(.is-placeholder)').allInnerTexts(), ['e4']);
    assert.equal(await page.locator('#move-entry-feedback').innerText(), 'Anotada e4.');
    assert.equal(await page.inputValue('#move-input'), '');

    // Coordenadas con guion para la jugada del rival.
    await page.fill('#move-input', 'e7-e5');
    await page.locator('#move-input').press('Enter');
    await waitForWhiteTurn(page);
    assert.deepEqual(await page.locator('.move-btn:not(.is-placeholder)').allInnerTexts(), ['e4', 'e5']);
    assert.equal(await page.locator('#move-entry-feedback').innerText(), 'Anotada e5.');
    assert.equal(await page.locator('.suggestion-result').count(), 1);

    // Varias jugadas en una sola línea, con notación española y numeración.
    await page.fill('#move-input', '1. Cf3 Cc6 2. Ab5 a6');
    await page.locator('#move-input').press('Enter');
    await waitForSuggestion(page);
    assert.deepEqual(
      await page.locator('.move-btn:not(.is-placeholder)').allInnerTexts(),
      ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'],
    );
    assert.equal(await page.locator('#status-title').innerText(), 'Tu turno, blancas.');
    assert.equal(await page.locator('#move-entry-feedback').innerText(), 'Anotadas 4 jugadas. La última fue a6.');
    assert.equal(await page.locator('.suggestion-result').count(), 1);

    // En una vista histórica no se anota, y el campo lo indica.
    await page.locator('.move-btn').first().click();
    assert.equal(await page.locator('#move-input').isDisabled(), true);
    await page.click('#return-live-btn');
    await waitForSuggestion(page);
    assert.equal(await page.locator('#move-input').isDisabled(), false);
    assert.deepEqual(errors, []);
  } finally {
    await pageContext.close();
  }
});

test('muestra «Mate en N» cuando hay un mate forzado en pocas jugadas', { skip: !executablePath ? 'No hay Chrome/Chromium instalado.' : false }, async (context) => {
  const pageContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await pageContext.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.addInitScript(() => {
    window.__ATAQUE_TEST_HOOK__ = true;
  });
  await page.goto(PAGE_URL);
  try {
    await chooseSide(page, 'w');
    assert.match(await page.locator('#aggressive-help').textContent(), /Precisión máxima/);

    await page.evaluate(() => window.__ataque.setPosition(
      'rn1qkbnr/1p2p1p1/p3bp1p/3pN3/3P4/3BP3/PP3PPP/RNBQK2R w KQkq - 0 1',
    ));
    await page.click('#suggest-btn');
    await waitForSuggestion(page);
    assert.equal(await page.locator('.result-san').innerText(), 'Bg6+');
    assert.equal(await page.locator('.suggestion-card .tag').textContent(), 'Mate en 2');
    assert.match(await page.locator('.result-detail').innerText(), /mate forzado en 2 jugadas/i);

    await page.evaluate(() => window.__ataque.setPosition(
      '2bq1k1r/r5pp/p2b1Pn1/1p1Q4/3P4/1B6/PP3PPP/2R1R1K1 w - - 0 1',
    ));
    await page.click('#suggest-btn');
    await waitForSuggestion(page);
    assert.equal(await page.locator('.result-san').innerText(), 'Qxd6+');
    assert.equal(await page.locator('.suggestion-card .tag').textContent(), 'Mate en 3');
    assert.match(await page.locator('.result-detail').innerText(), /mate forzado en 3 jugadas/i);
    assert.deepEqual(errors, []);
  } finally {
    await pageContext.close();
  }
});

test('una jugada rápida mientras Stockfish piensa no deja una sugerencia vieja', { skip: !executablePath ? 'No hay Chrome/Chromium instalado.' : false }, async () => {
  const pageContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await pageContext.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.addInitScript(() => {
    window.__ATAQUE_TEST_HOOK__ = true;
  });
  await page.goto(PAGE_URL);
  try {
    await page.waitForSelector('#side-dialog[open]');
    await page.click('[data-choice="w"]');
    await page.waitForFunction(() => !document.querySelector('#side-dialog')?.open);

    // No esperamos la sugerencia inicial: anotamos la secuencia mientras busca.
    await page.fill('#move-input', '1. e4 e5 2. Nf3 Nc6');
    await page.locator('#move-input').press('Enter');
    await waitForSuggestion(page);

    const state = await page.evaluate(() => ({
      fen: window.__ataque.getFen(),
      suggestion: window.__ataque.getSuggestion(),
    }));
    assert.equal(state.suggestion.fen, state.fen);
    assert.equal(state.suggestion.engine, 'stockfish');
    assert.equal(state.suggestion.aggressive, false);
    assert.deepEqual(await page.locator('.move-btn:not(.is-placeholder)').allInnerTexts(), [
      'e4', 'e5', 'Nf3', 'Nc6',
    ]);
    assert.equal(await page.locator('#suggest-btn-label').innerText(), 'Otra sugerencia');
    assert.deepEqual(errors, []);
  } finally {
    await pageContext.close();
  }
});

test('barra fija de sugerencia en móvil: jugar, otra idea y detalle desplegable', { skip: !executablePath ? 'No hay Chrome/Chromium instalado.' : false }, async () => {
  const pageContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await pageContext.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.addInitScript(() => {
    window.__ATAQUE_TEST_HOOK__ = true;
  });
  await page.goto(PAGE_URL);
  try {
    await chooseSide(page, 'w');
    await waitForSuggestion(page);
    await page.waitForFunction(() => (
      document.querySelector('#mobile-suggestion')?.dataset.state === 'ready' &&
      !document.querySelector('#mobile-suggestion').hidden
    ));

    const initial = await page.evaluate(() => window.__ataque.getSuggestion());
    assert.equal(await page.locator('#mobile-suggestion-san').innerText(), initial.san);
    assert.equal(await page.locator('#mobile-suggestion-tag').textContent(), initial.tag);
    assert.equal(await page.locator('#mobile-suggestion').evaluate((el) => getComputedStyle(el).position), 'fixed');

    // Tablero, controles y sugerencia caben a la vez, sin bajar por la página.
    const layout = await page.evaluate(() => {
      const box = (selector) => document.querySelector(selector).getBoundingClientRect();
      return {
        boardTop: box('#board').top,
        listBottom: box('#move-list').bottom,
        barTop: box('#mobile-suggestion').top,
        barBottom: box('#mobile-suggestion').bottom,
        height: window.innerHeight,
      };
    });
    assert.ok(layout.boardTop >= 0);
    assert.ok(layout.listBottom <= layout.barTop, JSON.stringify(layout));
    assert.ok(layout.barBottom <= layout.height);

    // Detalle desplegable, sin perder el botón ni su estado de accesibilidad.
    await page.click('#mobile-suggestion-detail-toggle');
    assert.equal(await page.locator('#mobile-suggestion-detail').isVisible(), true);
    assert.equal(await page.locator('#mobile-suggestion-detail-toggle').getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator('#mobile-suggestion-text').innerText(), initial.text);
    await page.click('#mobile-suggestion-detail-toggle');
    assert.equal(await page.locator('#mobile-suggestion-detail').isVisible(), false);
    assert.equal(await page.locator('#mobile-suggestion-detail-toggle').getAttribute('aria-expanded'), 'false');

    // Otra idea desde la barra.
    await page.click('#mobile-suggestion-other');
    await waitForSuggestion(page);
    await page.waitForFunction((previous) => (
      window.__ataque.getSuggestion()?.uci !== previous &&
      document.querySelector('#mobile-suggestion')?.dataset.state === 'ready'
    ), initial.uci);
    const alternative = await page.evaluate(() => window.__ataque.getSuggestion());
    assert.notEqual(alternative.uci, initial.uci);
    assert.equal(await page.locator('#mobile-suggestion-san').innerText(), alternative.san);

    // Jugar sugerencia desde la barra: se anota y la barra desaparece al tocar
    // el turno del rival.
    await page.click('#mobile-suggestion-play');
    await waitForTitle(page, 'Turno de las negras.');
    assert.deepEqual(await page.locator('.move-btn:not(.is-placeholder)').allInnerTexts(), [alternative.san]);
    assert.equal(await page.locator('#mobile-suggestion').isVisible(), false);

    // Al anotar la jugada del rival vuelve a aparecer con la idea nueva.
    await page.click('#entry-toggle');
    await page.fill('#move-input', 'e5');
    await page.locator('#move-input').press('Enter');
    await waitForWhiteTurn(page);
    await page.waitForFunction(() => (
      document.querySelector('#mobile-suggestion')?.dataset.state === 'ready' &&
      !document.querySelector('#mobile-suggestion').hidden
    ));
    assert.ok((await page.locator('#mobile-suggestion-san').innerText()).length > 0);
    assert.deepEqual(errors, []);
  } finally {
    await pageContext.close();
  }
});

const SKIP = { skip: !executablePath ? 'No hay Chrome/Chromium instalado.' : false };

async function newHookedPage() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.addInitScript(() => {
    window.__ATAQUE_TEST_HOOK__ = true;
  });
  await page.goto(PAGE_URL);
  await chooseSide(page, 'w');
  return { page, context, errors };
}

async function enterMoves(page, text) {
  await page.fill('#move-input', text);
  await page.click('#move-entry-submit');
}

const historySans = (page) => page.evaluate(() => window.__ataque.getHistory().map(({ san }) => san));

test('la triple repetición se detecta por texto y tras deshacer', SKIP, async () => {
  const { page, context, errors } = await newHookedPage();
  try {
    for (const san of ['Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1', 'Ng8']) {
      await enterMoves(page, san);
    }
    await waitForTitle(page, 'Tablas por repetición.');

    await page.click('#undo-btn');
    await waitForTitle(page, 'Turno de las negras.');
    await page.click('[data-square="f6"]');
    await page.click('[data-square="g8"]');
    await waitForTitle(page, 'Tablas por repetición.');
    assert.equal((await historySans(page)).length, 8);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('la última jugada no bloquea el tablero y no se deshace en revisión', SKIP, async () => {
  const { page, context, errors } = await newHookedPage();
  try {
    await enterMoves(page, 'e4 e5 Nf3 Nc6');
    await page.click('[data-ply="4"]');
    assert.equal(await page.locator('#review-bar').isHidden(), true);
    assert.equal(await page.locator('#move-input').isDisabled(), false);

    await page.click('[data-ply="1"]');
    await waitForTitle(page, 'Revisando 1. e4.');
    assert.equal(await page.locator('#undo-btn').isDisabled(), true);

    // Pulsar la última jugada desde la revisión equivale a volver al presente.
    await page.click('[data-ply="4"]');
    await waitForTitle(page, 'Tu turno, blancas.');
    assert.deepEqual(await historySans(page), ['e4', 'e5', 'Nf3', 'Nc6']);
    await page.click('#undo-btn');
    assert.deepEqual(await historySans(page), ['e4', 'e5', 'Nf3']);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('avisa cuando el rival tiene mate forzado', SKIP, async () => {
  const { page, context, errors } = await newHookedPage();
  try {
    await page.evaluate(() => window.__ataque.setPosition('6k1/8/8/8/8/1r6/r7/7K w - - 0 1'));
    await page.click('#suggest-btn');
    await waitForSuggestion(page);
    assert.equal(await page.locator('.result-san').innerText(), 'Kg1');
    assert.equal(await page.locator('.suggestion-card .tag').textContent(), 'Te dan mate en 1');
    assert.match(await page.locator('.result-detail').innerText(), /el rival puede dar mate/i);
    assert.equal(await page.evaluate(() => window.__ataque.getSuggestion().engine), 'stockfish');
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('se puede recorrer la partida con botones y flechas del teclado', SKIP, async () => {
  const { page, context, errors } = await newHookedPage();
  try {
    await enterMoves(page, 'e4 e5 Nf3');
    await page.click('#prev-btn');
    await waitForTitle(page, 'Revisando 1... e5.');
    await page.keyboard.press('ArrowLeft');
    await waitForTitle(page, 'Revisando 1. e4.');
    for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowRight');
    await waitForTitle(page, 'Turno de las negras.');
    assert.equal(await page.locator('#next-btn').isDisabled(), true);

    // Tocar otra vez la pieza elegida la suelta.
    await page.click('[data-square="d7"]');
    await page.click('[data-square="d7"]');
    assert.equal(await page.locator('.square.selected').count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('empezar desde una imagen: leer, corregir, jugar y recargar', SKIP, async () => {
  const { page, context, errors } = await newHookedPage();
  try {
    // La captura es de la propia app, jugando con negras y en turno rival, así
    // que no lleva flecha y tiene resaltada la última jugada (…c5).
    await inSettings(page, () => page.click('[data-side="b"]'));
    await enterMoves(page, 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be2 e5');
    await waitForTitle(page, 'Turno de las blancas.');
    const fen = await page.evaluate(() => window.__ataque.getFen());
    await page.waitForTimeout(400); // que termine la transición del resaltado
    const image = await page.screenshot();
    const upload = { name: 'partida.png', mimeType: 'image/png', buffer: image };

    await page.setInputFiles('#image-input', upload);
    await page.waitForSelector('#setup-dialog[open]');
    const pressed = (id) => page.locator(`#${id} [aria-pressed="true"]`).innerText();
    assert.equal(await pressed('setup-bottom'), 'Negras');
    assert.equal(await pressed('setup-player'), 'Negras');
    assert.equal(await pressed('setup-turn'), 'Blancas');
    assert.equal(await page.locator('.setup-cell svg').count(), 30);

    // Quitar un rey impide empezar; volver a ponerlo lo arregla.
    const king = page.locator('.setup-cell[aria-label*="rey blanco"]');
    const index = await king.getAttribute('data-cell');
    await king.click();
    await page.click('#setup-palette [data-piece=""]');
    assert.equal(await page.locator('#setup-start').isDisabled(), true);
    assert.match(await page.locator('#setup-message').innerText(), /Falta el rey de las blancas/);
    await page.click(`[data-cell="${index}"]`);
    await page.click('#setup-palette [data-piece="wK"]');
    assert.equal(await page.locator('#setup-start').isDisabled(), false);

    page.once('dialog', (dialog) => dialog.accept());
    await page.click('#setup-start');
    await waitForTitle(page, 'Turno de las blancas.');
    const placement = (value) => value.split(' ').slice(0, 3).join(' ');
    assert.equal(placement(await page.evaluate(() => window.__ataque.getFen())), placement(fen));

    // La asistencia sigue desde ahí y la posición sobrevive a una recarga.
    await enterMoves(page, 'Nb3');
    await waitForSuggestion(page);
    assert.equal(await page.evaluate(() => window.__ataque.getSuggestion().engine), 'stockfish');
    await page.reload();
    await waitForTitle(page, 'Tu turno, negras.');
    assert.deepEqual(await historySans(page), ['Nb3']);
    await page.click('#undo-btn');
    await page.reload();
    await waitForTitle(page, 'Turno de las blancas.');
    assert.equal(placement(await page.evaluate(() => window.__ataque.getFen())), placement(fen));
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('una imagen sin tablero o rota se explica y no toca la partida', SKIP, async () => {
  const { page, context, errors } = await newHookedPage();
  try {
    await enterMoves(page, 'e4');
    await page.setInputFiles('#image-input', { name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('no es una imagen') });
    await page.waitForFunction(() => /No pude abrir/.test(document.querySelector('#toast').textContent));
    const blank = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 400;
      canvas.height = 700;
      return canvas.toDataURL().split(',')[1];
    });
    await page.setInputFiles('#image-input', { name: 'y.png', mimeType: 'image/png', buffer: Buffer.from(blank, 'base64') });
    await page.waitForSelector('#setup-dialog[open]');
    assert.match(await page.locator('#setup-message').innerText(), /No encontré un tablero/);
    assert.equal(await page.locator('#setup-start').isDisabled(), true);
    await page.click('#setup-cancel');
    assert.deepEqual(await historySans(page), ['e4']);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

async function startAgainst(page, level, color) {
  await page.click('#new-game-btn');
  await page.click(`#new-rival [data-rival="${level}"]`);
  await chooseSide(page, color);
}

const waitForMoves = (page, count) => page.waitForFunction(
  (expected) => window.__ataque.getHistory().length === expected,
  count,
  { timeout: 20000 },
);

test('jugar contra la app: responde sola, pista a petición y deshacer', SKIP, async () => {
  const { page, context, errors } = await newHookedPage();
  try {
    await startAgainst(page, 'easy', 'w');
    await waitForTitle(page, 'Tu turno, blancas.');
    assert.match(await page.locator('#status-eyebrow').textContent(), /Principiante/);
    // No hay sugerencia automática: es una partida.
    await page.waitForTimeout(300);
    assert.equal(await page.locator('.suggestion-result').count(), 0);
    assert.equal(await page.locator('#suggest-btn-label').innerText(), 'Pedir pista');

    await page.click('[data-square="e2"]');
    await page.click('[data-square="e4"]');
    await waitForTitle(page, 'El rival está pensando…');
    // Las piezas del rival no se pueden mover.
    assert.equal(await page.locator('.square[data-movable="true"]').count(), 0);
    await page.click('[data-square="e7"]');
    assert.equal(await page.locator('.square.selected').count(), 0);
    await waitForMoves(page, 2);
    await waitForTitle(page, 'Tu turno, blancas.');

    await page.click('#suggest-btn');
    await waitForSuggestion(page);
    await page.click('[data-action="play-suggestion"]');
    await waitForMoves(page, 4);

    // Deshacer quita tu jugada y su respuesta, y no se vuelve a mover sola.
    await page.click('#undo-btn');
    await waitForMoves(page, 2);
    await page.waitForTimeout(900);
    assert.equal((await historySans(page)).length, 2);

    // Deshacer mientras piensa anula la respuesta pendiente.
    await enterMoves(page, 'a3');
    await waitForMoves(page, 3);
    await page.click('#undo-btn');
    await page.waitForTimeout(1100);
    assert.equal((await historySans(page)).length, 2);

    await enterMoves(page, 'a3 h6');
    assert.match(await page.locator('#move-entry-feedback').innerText(), /sólo tu jugada/);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('con negras empieza la app; el nivel se guarda y se puede cambiar', SKIP, async () => {
  const { page, context, errors } = await newHookedPage();
  try {
    await startAgainst(page, 'pro', 'b');
    await waitForMoves(page, 1);
    await waitForTitle(page, 'Tu turno, negras.');
    // Su primera jugada no se puede deshacer: volvería a hacerla.
    assert.equal(await page.locator('#undo-btn').isDisabled(), true);

    // Revisar mientras piensa no pierde el turno del rival.
    await enterMoves(page, 'e5');
    await waitForMoves(page, 2);
    await page.click('#prev-btn');
    await page.waitForTimeout(900);
    assert.equal((await historySans(page)).length, 2);
    await page.click('#return-live-btn');
    await waitForMoves(page, 3);

    // Al recargar en su turno, el rival sigue y conserva el nivel.
    await enterMoves(page, 'd6');
    await waitForMoves(page, 4);
    await page.reload();
    await waitForMoves(page, 5);
    assert.equal(await page.evaluate(() => window.__ataque.getRival()), 'pro');

    // Pasar a réplica a mitad de partida devuelve las sugerencias automáticas.
    await inSettings(page, () => page.click('#live-rival [data-rival="replica"]'));
    await waitForSuggestion(page);
    assert.equal((await historySans(page)).length, 5);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('el rival Pro remata y una partida terminada no sigue', SKIP, async () => {
  const { page, context, errors } = await newHookedPage();
  try {
    await startAgainst(page, 'pro', 'w');
    await enterMoves(page, 'f3');
    await waitForMoves(page, 2);
    await page.evaluate(() => window.__ataque.setPosition('rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2'));
    await enterMoves(page, 'g4');
    await waitForTitle(page, 'Jaque mate. Gana el rival.');
    assert.deepEqual(await historySans(page), ['g4', 'Qh4#']);
    assert.equal(await page.locator('#suggest-btn').isDisabled(), true);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('el rival también juega si el navegador bloquea los Web Workers', SKIP, async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 760 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  try {
    await page.addInitScript(() => {
      window.__ATAQUE_TEST_HOOK__ = true;
      window.Worker = class {
        constructor() {
          throw new Error('Worker bloqueado para la prueba');
        }
      };
    });
    await page.goto(PAGE_URL);
    await page.click('#new-rival [data-rival="medium"]');
    await chooseSide(page, 'w');
    // En móvil, la barra ofrece la pista en lugar de darla.
    assert.equal(await page.locator('#mobile-suggestion-other').innerText(), 'Pedir pista');
    assert.equal(await page.locator('#mobile-suggestion-play').isVisible(), false);
    await page.click('[data-square="d2"]');
    await page.click('[data-square="d4"]');
    await waitForMoves(page, 2);
    await page.click('#mobile-suggestion-other');
    await page.waitForSelector('#mobile-suggestion-play', { state: 'visible', timeout: 15000 });
  } finally {
    await context.close();
  }
});
