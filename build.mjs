import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(ROOT, 'src');
const OUT = path.join(ROOT, 'index.html');
const SITE = path.join(ROOT, 'site');
const PWA_SRC = path.join(SRC, 'pwa');

async function collectPieces() {
  const folder = path.join(SRC, 'pieces');
  const files = (await readdir(folder)).filter((name) => name.endsWith('.svg')).sort();
  const pieces = {};
  for (const file of files) {
    pieces[file.replace(/\.svg$/, '')] = await readFile(path.join(folder, file), 'utf8');
  }
  return pieces;
}

async function collectStockfish() {
  const folder = path.join(ROOT, 'node_modules', 'stockfish.js');
  const [glue, wasm] = await Promise.all([
    readFile(path.join(folder, 'stockfish.wasm.js'), 'utf8'),
    readFile(path.join(folder, 'stockfish.wasm')),
  ]);
  const encoded = wasm.toString('base64');
  // stockfish.wasm.js pide fetch('stockfish.wasm') de forma relativa. Como
  // aquí no hay archivo junto al worker, le damos el WASM ya incrustado.
  const prelude = [
    `const __sfWasm=Uint8Array.from(atob(${JSON.stringify(encoded)}),c=>c.charCodeAt(0));`,
    'const __sfFetch=typeof fetch==="function"?fetch.bind(self):null;',
    'self.fetch=(url,options)=>String(url).includes("stockfish.wasm")?Promise.resolve(new Response(__sfWasm,{status:200,headers:{"Content-Type":"application/wasm"}})):(__sfFetch?__sfFetch(url,options):Promise.reject(new Error("fetch no disponible")));',
  ].join('\n');
  return `${prelude}\n${glue}`;
}

const stockfishWorkerSource = await collectStockfish();

async function bundleWorker() {
  const result = await build({
    entryPoints: [path.join(SRC, 'worker.js')],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    write: false,
    minify: true,
    legalComments: 'none',
    plugins: [stockfishWorkerPlugin],
  });
  return result.outputFiles[0].text;
}

const stockfishWorkerPlugin = {
  name: 'ataque-stockfish-worker',
  setup(buildApi) {
    buildApi.onResolve({ filter: /^virtual:stockfish-worker-source$/ }, () => ({
      path: 'stockfish-worker-source',
      namespace: 'ataque-virtual',
    }));
    buildApi.onLoad({ filter: /^stockfish-worker-source$/, namespace: 'ataque-virtual' }, () => ({
      contents: `export default ${JSON.stringify(stockfishWorkerSource)};`,
      loader: 'js',
    }));
  },
};

const workerSource = await bundleWorker();
const pieces = await collectPieces();

const virtualPlugin = {
  name: 'ataque-virtual-assets',
  setup(buildApi) {
    buildApi.onResolve({ filter: /^virtual:worker-source$/ }, () => ({
      path: 'worker-source',
      namespace: 'ataque-virtual',
    }));
    buildApi.onResolve({ filter: /^virtual:piece-svgs$/ }, () => ({
      path: 'piece-svgs',
      namespace: 'ataque-virtual',
    }));
    buildApi.onLoad({ filter: /^worker-source$/, namespace: 'ataque-virtual' }, () => ({
      contents: `export default ${JSON.stringify(workerSource)};`,
      loader: 'js',
    }));
    buildApi.onLoad({ filter: /^piece-svgs$/, namespace: 'ataque-virtual' }, () => ({
      contents: `export default ${JSON.stringify(pieces)};`,
      loader: 'js',
    }));
  },
};

const appBuild = await build({
  entryPoints: [path.join(SRC, 'main.js')],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['es2020'],
  write: false,
  minify: true,
  legalComments: 'none',
  plugins: [virtualPlugin],
});

const appSource = appBuild.outputFiles[0].text;
const template = await readFile(path.join(SRC, 'index.template.html'), 'utf8');
const styles = await readFile(path.join(SRC, 'styles.css'), 'utf8');

let html = template
  .replace('/*__STYLES__*/', () => styles)
  .replace('/*__APP__*/', () => appSource.replace(/<\/script/gi, '<\\/script'));

const manifest = await readFile(path.join(PWA_SRC, 'manifest.webmanifest'), 'utf8');
const swTemplate = await readFile(path.join(PWA_SRC, 'sw.js'), 'utf8');
const packageInfo = JSON.parse(await readFile(path.join(ROOT, 'package.json'), 'utf8'));
const buildId = createHash('sha256').update(html).update(manifest).update(swTemplate).update(packageInfo.version).digest('hex').slice(0, 12);
const swSource = swTemplate.replaceAll('__ATAQUE_VERSION__', buildId);
html = html.replaceAll('__ATAQUE_VERSION_LABEL__', `${packageInfo.version} · ${buildId}`);

await writeFile(OUT, html, 'utf8');
await mkdir(path.join(ROOT, 'dist'), { recursive: true });
await writeFile(path.join(ROOT, 'dist', 'worker.js'), workerSource, 'utf8');

// Copias para que index.html también encuentre el manifest al abrirse local y
// para poder servir la PWA desde la raíz del proyecto.
await writeFile(path.join(ROOT, 'manifest.webmanifest'), manifest, 'utf8');
await writeFile(path.join(ROOT, 'sw.js'), swSource, 'utf8');
await cp(path.join(PWA_SRC, 'icons'), path.join(ROOT, 'icons'), { recursive: true, force: true });

// Carpeta autónoma para subir a un alojamiento estático (GitHub Pages,
// Cloudflare Pages, Netlify…). Sólo contiene lo que necesita el navegador.
await rm(SITE, { recursive: true, force: true });
await mkdir(path.join(SITE, 'icons'), { recursive: true });
await writeFile(path.join(SITE, 'index.html'), html, 'utf8');
await writeFile(path.join(SITE, 'manifest.webmanifest'), manifest, 'utf8');
await writeFile(path.join(SITE, 'sw.js'), swSource, 'utf8');
await cp(path.join(PWA_SRC, 'icons'), path.join(SITE, 'icons'), { recursive: true });
for (const extra of ['LICENSE', 'THIRD_PARTY.md', 'LEEME-IPHONE.txt']) {
  const source = extra === 'LEEME-IPHONE.txt' ? path.join(PWA_SRC, extra) : path.join(ROOT, extra);
  await cp(source, path.join(SITE, extra));
}
await cp(path.join(ROOT, 'licenses'), path.join(SITE, 'licenses'), { recursive: true });

const kb = (text) => `${(Buffer.byteLength(text, 'utf8') / 1024).toFixed(0)} KB`;
console.log(`✓ index.html listo (${kb(html)})`);
console.log(`  · worker incrustado: ${kb(workerSource)}`);
console.log(`  · app incrustada: ${kb(appSource)}`);
console.log('  · site/: lista para publicar como PWA');
