import { describe, it, expect } from 'vitest';
import { Intro, SCENES } from '../../src/intro';

describe('the ride behind the menu', () => {
  it.each(SCENES.map((s, i) => [i, s.seed]))('goes on for as long as anybody looks at it: scene %i', (i) => {
    const intro = new Intro(SCENES[i]!);
    const { world } = intro;
    const me = world.localRacer;
    expect(me.speed).toBeGreaterThan(30);
    let moving = 0;
    let frames = 0;
    // Five minutes of it, which is further than the road goes.
    for (let t = 0; t < 300; t += 1 / 60) {
      intro.step(1 / 60);
      frames++;
      if (me.speed > 12) moving++;
      expect(world.isOver).toBe(false);
      expect(me.s).toBeLessThan(world.raceDistance);
    }
    expect(moving / frames).toBeGreaterThan(0.7);
  }, 60_000);

  it('takes over a race somebody has walked out of, wherever they left it', () => {
    const { world } = new Intro(SCENES[0]!);
    world.authority = true;
    const me = world.localRacer;
    me.health = 3;
    const from = me.s;
    const intro = new Intro(world);
    // Compared here, since to print the difference between two worlds takes for ever.
    expect(intro.world === world).toBe(true);
    for (let i = 0; i < 600; i++) intro.step(1 / 60);
    expect(world.isOver).toBe(false);
    expect(Math.abs(me.s - from)).toBeGreaterThan(50);
  });

  it.each(['finished', 'busted', 'wasted'] as const)('goes back out on the road of one that was %s', (how) => {
    const { world } = new Intro(SCENES[0]!);
    for (const r of world.racers) Object.assign(r, { s: world.raceDistance + 5, state: 'finished', finishTime: 90 });
    world.state = how;
    if (how === 'busted') world.localRacer.state = 'busted';
    expect(world.raceComplete).toBe(true);
    // Another road would take the best part of a second to build, with the menu stuck.
    const intro = new Intro(world);
    expect(intro.world === world).toBe(true);
    const from = world.localRacer.s;
    for (let i = 0; i < 600; i++) intro.step(1 / 60);
    expect(world.isOver).toBe(false);
    expect(world.localRacer.s - from).toBeGreaterThan(200);
    expect(world.racers.every((r) => r.finishTime === null)).toBe(true);
  });
});
