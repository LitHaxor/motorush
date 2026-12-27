import { test, expect } from '@playwright/test';
import { gotoGame, startRace } from './helpers';

// The race goes sixty steps a second. On a screen that is quicker than that, half the
// pictures used to be of a race that had not moved since the last one, and the bike
// shook with it. This is the one place that is all put together.
test('the bike moves in every picture on a screen quicker than the race', async ({ page }) => {
  // A screen of our own, that draws a hundred and twenty times a second by its clock.
  await page.addInitScript(() => {
    const real = window.requestAnimationFrame.bind(window);
    let now = performance.now();
    let waiting: FrameRequestCallback[] = [];
    window.requestAnimationFrame = (call) => {
      if (waiting.push(call) === 1) {
        real(() => {
          now += 1000 / 120;
          const due = waiting;
          waiting = [];
          for (const each of due) each(now);
        });
      }
      return 0;
    };
  });
  await gotoGame(page);
  await startRace(page, { seed: 4 });

  const went = await page.evaluate(async () => {
    const me = window.motorush!.world()!.localRacer;
    me.speed = 60;
    // Where it is drawn is only written down for as long as the drawing takes, so listen:
    // the last two things said are where it is seen, and where it really is. If nothing
    // was, it is seen where it is.
    let s = me.s;
    let said: number[] = [];
    Object.defineProperty(me, 's', { get: () => s, set: (to: number) => { s = to; said.push(to); }, configurable: true });
    const seen: number[] = [];
    await new Promise<void>((done) => {
      const look = (): void => {
        seen.push(said.length >= 2 ? said.at(-2)! : s);
        said = [];
        if (seen.length > 65) done();
        else requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    // Not the first few, which are of being skipped ahead to here.
    return seen.slice(6).map((at, i) => at - seen[i + 5]!);
  });

  expect(went).toHaveLength(60);
  const usual = [...went].sort((a, b) => a - b)[30]!;
  expect(usual).toBeGreaterThan(0.2);
  expect(Math.min(...went)).toBeGreaterThan(usual * 0.7);
  expect(Math.max(...went)).toBeLessThan(usual * 1.3);
});
