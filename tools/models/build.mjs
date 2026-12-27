// Turns downloaded models into the ones the game ships. See README.md.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [from, ...only] = process.argv.slice(2);
if (!from || !existsSync(from)) throw new Error('usage: node tools/models/build.mjs <folder of downloads> [detail|bike|cars|rider|crowd ...]');
const to = fileURLToPath(new URL('../../public/models', import.meta.url));
for (const name of ['detail', 'bike', 'cars', 'rider', 'crowd']) {
  if (only.length && !only.includes(name)) continue;
  const t = Date.now();
  console.log(name);
  await (await import(`./${name}.mjs`)).build(resolve(from), to);
  console.log(`  ${((Date.now() - t) / 1000).toFixed(1)}s`);
}
