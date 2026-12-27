import type { Page } from '@playwright/test';
import type { DifficultyKey } from '../../src/sim/types';

// `src/main` declares `window.motorush`; importing its types (erased at
// runtime) means these tests fail to compile if that API ever changes.
import type {} from '../../src/main';

/** Without a graphics card the full picture takes seconds a frame: see playwright.config.ts. */
const PLAIN = process.env.CI || process.env.SOFTWARE_GL || process.platform !== 'darwin' ? '&quality=low' : '';

/** Where the game is, with these flags. */
export const gameAt = (flags: string): string => `/?${flags}${PLAIN}`;

export async function gotoGame(page: Page): Promise<void> {
  // Online is on by default now; these specs are not about it, and without
  // opting out every run would open real rooms on the live database.
  await page.goto(gameAt('offline=1'));
  // Wait for the renderer to finish loading textures and models.
  await page.waitForFunction(() => window.motorush?.ready() === true, null, { timeout: 45_000 });
  await page.waitForFunction(() => window.motorush?.mode() === 'menu');
}

/** Start a race with a fixed seed and skip the countdown. */
export async function startRace(
  page: Page,
  opts: { seed?: number; difficulty?: DifficultyKey; riderName?: string } = {},
): Promise<void> {
  await page.evaluate((o) => window.motorush!.start(o), opts);
  await page.waitForFunction(() => window.motorush?.mode() === 'racing', null, { timeout: 20_000 });
  // Run out the countdown so the race is actually live.
  await page.evaluate(() => window.motorush!.fastForward(4));
  await page.waitForFunction(() => window.motorush!.world()!.state === 'racing');
}

export async function worldState(page: Page) {
  return page.evaluate(() => {
    const w = window.motorush!.world()!;
    return {
      state: w.state,
      elapsed: w.elapsed,
      distance: w.player.s,
      speed: w.player.speed,
      health: w.player.health,
      place: w.player.place,
      racers: w.racers.length,
      raceDistance: w.raceDistance,
      heat: w.heat,
      hasCop: !!w.cop,
    };
  });
}
