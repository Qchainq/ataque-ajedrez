import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(ROOT, 'site');
const port = Number(process.env.PORT) || 4173;
const lanRequested = process.argv.includes('--lan') || process.env.HOST === '0.0.0.0';
const host = process.env.HOST || (lanRequested ? '0.0.0.0' : '127.0.0.1');

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.css': 'text/css; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

const server = http.createServer(async (req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { allow: 'GET, HEAD' });
      res.end();
      return;
    }
    const url = new URL(req.url || '/', 'http://localhost');
    let pathname = decodeURIComponent(url.pathname);
    if (pathname.endsWith('/')) pathname += 'index.html';
    const relative = pathname.replace(/^\/+/, '');
    const file = path.resolve(SITE, relative);
    if (file !== SITE && !file.startsWith(SITE + path.sep)) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('No permitido');
      return;
    }
    const info = await stat(file);
    if (!info.isFile()) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('No encontrado');
      return;
    }
    const data = await readFile(file);
    const ext = path.extname(file).toLowerCase();
    const noCache = ext !== '.png';
    res.writeHead(200, {
      'content-type': types[ext] || 'application/octet-stream',
      'content-length': data.byteLength,
      'cache-control': noCache ? 'no-cache' : 'public, max-age=86400',
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('No encontrado');
  }
});

try {
  await stat(path.join(SITE, 'index.html'));
} catch {
  console.error('Falta la carpeta site/. Ejecuta primero: npm run build');
  process.exit(1);
}

server.listen(port, host, () => {
  if (lanRequested) {
    console.log(`Ataque disponible en http://localhost:${port} y en tu red local:`);
    const addresses = Object.values(os.networkInterfaces())
      .flat()
      .filter((entry) => entry && entry.family === 'IPv4' && !entry.internal)
      .map((entry) => entry.address);
    for (const address of [...new Set(addresses)]) {
      console.log(`  http://${address}:${port}/`);
    }
    console.log('Ábrelo en Safari desde el iPhone con esa dirección, no con localhost.');
    console.log('Debe estar en la misma Wi-Fi. Si no carga, revisa que el cortafuegos de macOS permita conexiones entrantes a Node.');
    console.log('Para instalar y usar sin conexión hace falta publicarlo por HTTPS.');
  } else {
    console.log(`Ataque disponible en http://localhost:${port}/`);
  }
});
