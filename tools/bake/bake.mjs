// Photographs scanned plants from all round. See README.md.
import { createServer } from 'node:http';
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const [scans, ...only] = process.argv.slice(2);
if (!scans) throw new Error('usage: node tools/bake/bake.mjs <scans> [name ...]');
const plants = JSON.parse(readFileSync(new URL('./plants.json', import.meta.url), 'utf8'));
const out = join(root, 'public/plants');
mkdirSync(out, { recursive: true });
// How much of its frame each plant fills, for sizing the card it is drawn on.
const index = join(root, 'src/render/plants.json');
const sizes = existsSync(index) ? JSON.parse(readFileSync(index, 'utf8')) : {};

const types = { '.html': 'text/html', '.js': 'text/javascript', '.gltf': 'model/gltf+json', '.jpg': 'image/jpeg', '.png': 'image/png' };
const folders = { '/three/': join(root, 'node_modules/three/'), '/scans/': resolve(scans) + '/', '/': fileURLToPath(new URL('./', import.meta.url)) };
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const [prefix, dir] = Object.entries(folders).find(([p]) => path.startsWith(p));
  const file = normalize(join(dir, path.slice(prefix.length)));
  if (!file.startsWith(dir) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));

const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
page.on('console', (m) => m.type() === 'error' && console.error(m.text()));
page.on('pageerror', (e) => console.error(e));
await page.goto(`http://127.0.0.1:${server.address().port}/bake.html`);
await page.waitForFunction(() => window.bake);
for (const plant of plants) {
  if (only.length && !only.includes(plant.name)) continue;
  const t = Date.now();
  const { files, info, tall } = await page.evaluate((p) => window.bake(p), plant);
  let bytes = 0;
  for (const [suffix, data] of Object.entries(files)) {
    const buffer = Buffer.from(data, 'base64');
    bytes += buffer.length;
    writeFileSync(join(out, `${plant.name}_${suffix}.webp`), buffer);
  }
  sizes[plant.name] = +tall.toFixed(4);
  console.log(plant.name.padEnd(12), info, `${(bytes / 1024).toFixed(0)} KB`, `${((Date.now() - t) / 1000).toFixed(1)}s`);
}
writeFileSync(index, `${JSON.stringify(sizes, null, 2)}\n`);
await browser.close();
server.close();
