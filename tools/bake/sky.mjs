// Turns HDR photographs of skies into something small enough to ship.
//
//     node tools/bake/sky.mjs <folder of .hdr files> name=file.hdr[:most] ...
//
// `most` is as bright as anything in it may be. A moon burns a hole ten times its own
// width in a photograph of the night, and the game draws a moon of its own.
//
// Prints where the sun is and what colour each part of the sky averages out to,
// which src/render/palette.ts needs: the light, the fog and the water have to
// agree with the picture.
import { createServer } from 'node:http';
import { createReadStream, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const [scans, ...jobs] = process.argv.slice(2);
const folders = { '/three/': join(root, 'node_modules/three/'), '/scans/': resolve(scans) + '/', '/': fileURLToPath(new URL('./', import.meta.url)) };
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const [prefix, dir] = Object.entries(folders).find(([p]) => path.startsWith(p));
  const file = normalize(join(dir, path.slice(prefix.length)));
  if (!file.startsWith(dir) || !existsSync(file)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': file.endsWith('.js') ? 'text/javascript' : file.endsWith('.html') ? 'text/html' : 'application/octet-stream' });
  createReadStream(file).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(`http://127.0.0.1:${server.address().port}/sky.html`);
await page.waitForFunction(() => window.bake);
mkdirSync(join(root, 'public/sky'), { recursive: true });
for (const job of jobs) {
  const [name, file, most] = job.split(/[=:]/);
  const { image, info } = await page.evaluate(([f, m]) => window.bake(f, m), [file, most ? +most : Infinity]);
  const bytes = Buffer.from(image, 'base64');
  writeFileSync(join(root, `public/sky/${name}.webp`), bytes);
  console.log(name, `${(bytes.length / 1024).toFixed(0)} KB`, JSON.stringify(info));
}
await browser.close();
server.close();
