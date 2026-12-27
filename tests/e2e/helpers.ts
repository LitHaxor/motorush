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

/** Everything the HUD can have up at once: a patrol, a club in hand, and a room's connection. */
export async function crowdTheHud(page: Page): Promise<void> {
  await page.addStyleTag({ content: '#hud-net[hidden] { display: flex !important; }' });
  await page.evaluate(() => {
    const w = window.motorush!.world()!;
    Object.assign(w.localRacer, { weapon: 'club', weaponTimer: 60 });
    w.adoptCops([99]);
    Object.assign(w.cop!, { s: w.localRacer.s - 60, speed: 0 });
  });
  await page.locator('#hud-pursuit').waitFor();
  await page.locator('#hud-weapon').waitFor();
}

/** Whatever else is on the HUD that the map is over or under, or that it runs off the screen. */
export async function underMap(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const map = document.getElementById('hud-map')!.getBoundingClientRect();
    const parts = document.querySelectorAll<HTMLElement>(
      '.hud__corner > :not(#hud-map), .pursuit, .heat, .touch__btn, .mute',
    );
    const hit = [...parts].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0
        && r.left < map.right && r.right > map.left && r.top < map.bottom && r.bottom > map.top;
    }).map((el) => el.id || el.className);
    if (map.left < 0 || map.top < 0 || map.right > innerWidth || map.bottom > innerHeight) hit.push('the edge');
    return hit;
  });
}

/** How much of the map is road, and how much is the rider's own arrow. */
export async function mapInk(page: Page): Promise<{ road: number; you: number }> {
  return page.locator('#hud-map').evaluate((canvas: HTMLCanvasElement) => {
    const { width, height } = canvas;
    if (!width || !height) return { road: 0, you: 0 };
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, width, height);
    let road = 0;
    let you = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b, a] = [data[i]!, data[i + 1]!, data[i + 2]!, data[i + 3]!];
      if (a < 250) continue;
      if (Math.min(r, g, b) > 200) road++;
      else if (r > 240 && g > 70 && g < 110 && b < 60) you++;
    }
    return { road: road / (width * height), you: you / (width * height) };
  });
}
