import { test, expect, type Page } from '@playwright/test';
import { gotoGame, startRace } from './helpers';

const picture = (page: Page) => page.evaluate(() => ({
  film: document.body.classList.contains('is-film'),
  blur: getComputedStyle(document.getElementById('stage')!).filter,
  seed: window.motorush!.world()!.seed,
  s: window.motorush!.world()!.localRacer.s,
  speed: window.motorush!.world()!.localRacer.speed,
}));

test.describe('the ride behind the menu', () => {
  test('is filmed, a little out of focus, with the name of the game over it', async ({ page }) => {
    await gotoGame(page);
    const before = await picture(page);
    expect(before.film).toBe(true);
    expect(before.blur).toContain('blur(4px)');
    await expect(page.locator('#screen-splash .logo')).toBeVisible();
    await expect.poll(async () => Math.abs((await picture(page)).s - before.s)).toBeGreaterThan(20);
  });

  test('is somewhere else every few seconds, and on another road before long', async ({ page }) => {
    test.setTimeout(120_000);
    await gotoGame(page);
    const seeds = new Set<number>();
    const jumps: number[] = [];
    let was = await picture(page);
    const from = Date.now();
    let cut = from;
    // Long enough for all there is on one road, and nobody touches anything.
    while (seeds.size < 2 && Date.now() - from < 75_000) {
      await page.waitForTimeout(200);
      const now = await picture(page);
      seeds.add(now.seed);
      if (now.seed !== was.seed || Math.abs(now.s - was.s) > 60) {
        jumps.push((Date.now() - cut) / 1000);
        cut = Date.now();
      }
      was = now;
    }
    expect(jumps.length).toBeGreaterThan(2);
    expect(Math.max(...jumps)).toBeLessThan(14);
    expect(seeds.size).toBe(2);
    await expect(page.locator('#btn-start')).toBeVisible();
    await startRace(page);
  });

  test('gets out of the way of a race, and stays out', async ({ page }) => {
    await gotoGame(page);
    await startRace(page);
    await page.waitForTimeout(500);
    const racing = await picture(page);
    expect(racing.film).toBe(false);
    expect(racing.blur).toBe('none');
    // On the grid, and not off up the road with somebody else riding.
    expect(racing.s).toBeLessThan(60);
  });

  test('carries on along the road that was being raced', async ({ page }) => {
    await gotoGame(page);
    await startRace(page);
    const { seed } = await picture(page);
    await page.evaluate(() => {
      const { fastForward, world } = window.motorush!;
      fastForward(5);
      Object.assign(world()!.localRacer, { s: world()!.raceDistance - 5, speed: 40, state: 'ride' });
    });
    await expect.poll(() => page.evaluate(() => window.motorush!.mode())).toBe('over');
    // The board is not behind frosted glass.
    expect((await picture(page)).film).toBe(false);
    await page.evaluate(() => window.motorush!.quit());
    const after = await picture(page);
    expect(after.film).toBe(true);
    expect(after.seed).toBe(seed);
    await expect.poll(async () => Math.abs((await picture(page)).s - after.s)).toBeGreaterThan(20);
    // And a race can still be had after all that.
    await startRace(page);
    await page.waitForTimeout(500);
    expect((await picture(page)).blur).toBe('none');
  });

  test('is the old painting for anybody who would rather things kept still', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await gotoGame(page);
    const still = await picture(page);
    expect(still.film).toBe(false);
    expect(still.blur).toBe('none');
    await expect(page.locator('#screen-splash')).toHaveCSS('background-image', /splash\.jpg/);
    await startRace(page);
  });
});
