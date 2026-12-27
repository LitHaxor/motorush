// The loading screen has no buttons, so whatever happens to the files behind it
// has to end in a race.

import { test, expect } from '@playwright/test';
import { gameAt, startRace } from './helpers';

/** One of everything, each of which stands or falls by a different piece of code. */
const ONE_OF_EACH = [
  'textures/asphalt_diff.jpg', 'textures/grass_nor_gl.jpg', 'textures/rock_disp.png', 'textures/concrete_diff.jpg',
  'textures/grassblade_color.png', 'plants/fir_a_n.webp', 'sky/highnoon.webp', 'models/bike/bike.glb',
  'models/traffic/sedan.glb', 'models/people/moves.glb', 'models/detail.png', 'models/nature/rock_largeA.glb',
  'town/brick_c.webp', 'town/props.bin', 'people/people.bin', '*jolt-physics*.wasm',
];

test('a race starts even if some of the files never answer', async ({ page }) => {
  test.setTimeout(180_000);
  const thrown: string[] = [];
  page.on('pageerror', (e) => thrown.push(e.message));
  let held = 0;
  // Taken, and never answered: neither an error nor a file.
  for (const file of ONE_OF_EACH) await page.route(`**/${file}`, () => { held++; });

  await page.goto(gameAt('offline=1'));
  await page.waitForFunction(() => window.motorush?.ready() === true, null, { timeout: 150_000 });
  expect(held).toBe(ONE_OF_EACH.length);
  await startRace(page, { seed: 5 });
  expect(thrown).toEqual([]);
});

test('a race starts even if none of them exist', async ({ page }) => {
  test.setTimeout(120_000);
  const thrown: string[] = [];
  page.on('pageerror', (e) => thrown.push(e.message));
  await page.route(/\/(textures|plants|sky|models|town|people)\//, (route) => route.fulfill({ status: 404 }));
  await page.goto(gameAt('offline=1'));
  await page.waitForFunction(() => window.motorush?.ready() === true, null, { timeout: 90_000 });
  await startRace(page, { seed: 5 });
  expect(thrown).toEqual([]);
});
