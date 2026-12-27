import { test, expect } from '@playwright/test';
import { crowdTheHud, gotoGame, mapInk, startRace, underMap } from './helpers';

test.describe('the map', () => {
  test('is there in a race with the road on it, and nowhere else', async ({ page }) => {
    await gotoGame(page);
    const map = page.locator('#hud-map');
    await expect(map).toBeHidden();

    await startRace(page, { seed: 59 });
    await expect(map).toBeVisible();
    await expect.poll(async () => (await mapInk(page)).road).toBeGreaterThan(0.01);
    expect((await mapInk(page)).you).toBeGreaterThan(0.001);
    // One pixel of it for each there is on the screen.
    const sharp = await map.evaluate((el: HTMLCanvasElement) => el.width / el.clientWidth / devicePixelRatio);
    expect(sharp).toBeCloseTo(1, 1);

    await page.evaluate(() => window.motorush!.quit());
    await expect(map).toBeHidden();
    // Nothing of this road is left to show at the start of the next.
    expect(await map.evaluate((el: HTMLCanvasElement) => el.width)).toBe(0);
    await startRace(page, { seed: 43 });
    await expect.poll(async () => (await mapInk(page)).road).toBeGreaterThan(0.01);
  });

  test('goes when the race is over', async ({ page }) => {
    await gotoGame(page);
    await startRace(page, { seed: 59 });
    await page.evaluate(() => {
      const w = window.motorush!.world()!;
      Object.assign(w.localRacer, { s: w.raceDistance - 5, speed: 40, state: 'ride' });
    });
    await expect.poll(() => page.evaluate(() => window.motorush!.mode())).toBe('over');
    await expect(page.locator('#hud-map')).toBeHidden();
  });

  for (const [width, height] of [[1512, 860], [1280, 720], [1024, 768], [820, 1180]] as const) {
    test(`covers nothing else at ${width} by ${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await gotoGame(page);
      await startRace(page, { seed: 59 });
      await crowdTheHud(page);
      await expect(page.locator('#hud-map')).toBeVisible();
      expect(await underMap(page)).toEqual([]);
    });
  }
});
