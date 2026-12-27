// The film behind the menu: that it is about something different every few seconds.

import { describe, it, expect } from 'vitest';
import { Deck, Intro, newReel, plan, ROADS, spotsOn, type Clip } from '../../src/intro';
import { pickSky, SKY_PRESETS } from '../../src/render/palette';
import { biomeAt } from '../../src/sim/biomes';
import { makeRng } from '../../src/sim/mathx';
import { World } from '../../src/sim/world';

const DT = 1 / 60;
const TAKEN = ROADS.slice(0, 9);

/** Everything that would be shown over the next while, and what became of it. */
function watch(intro: Intro, seconds: number) {
  const seen: { clip: Clip; lasted: number; fell: boolean; downFor: number; furthest: number }[] = [];
  const me = intro.world.localRacer;
  for (let t = 0; t < seconds; t += DT) {
    intro.step(DT * intro.pace, DT);
    const clip = intro.begun();
    if (clip) seen.push({ clip, lasted: 0, fell: false, downFor: 0, furthest: 0 });
    const now = seen.at(-1)!;
    now.lasted += DT;
    now.furthest = Math.max(now.furthest, me.s - now.clip.at);
    if (me.state === 'down') {
      now.fell = true;
      now.downFor += DT;
    }
    expect(intro.world.isOver).toBe(false);
  }
  return seen.slice(0, -1);
}

describe('what is on a road', () => {
  it('is a good many different places, on every road it might open on', () => {
    for (const seed of ROADS) {
      const spots = spotsOn(new World({ seed }));
      expect(new Set(spots.map((s) => s.place)).size, `${seed}`).toBeGreaterThanOrEqual(5);
      expect(spots.some((s) => s.straight), `${seed}`).toBe(true);
    }
  });

  it('is where it says it is', () => {
    for (const seed of TAKEN) {
      const world = new World({ seed });
      for (const clip of plan(world, newReel(seed))) {
        if (['bridge', 'roundabout', 'expressway'].includes(clip.place)) continue;
        expect(biomeAt(world.biomes, clip.at + 60), `${seed} at ${clip.at}`).toBe(clip.place);
      }
    }
  });
});

describe('the scenes', () => {
  const reel = newReel(11);
  const all = TAKEN.map((seed) => plan(new World({ seed }), reel));

  it('last from six seconds to ten', () => {
    for (const clip of all.flat()) {
      expect(clip.seconds).toBeGreaterThanOrEqual(6);
      expect(clip.seconds).toBeLessThanOrEqual(10);
      expect(clip.shots.length).toBeGreaterThan(0);
    }
  });

  it('are in a different place every time, and seldom the same sort of thing twice', () => {
    for (const clips of all) {
      expect(clips.length).toBeGreaterThanOrEqual(3);
      expect(new Set(clips.map((c) => c.place)).size).toBeGreaterThanOrEqual(3);
      for (let i = 1; i < clips.length; i++) {
        expect(clips[i]!.place).not.toBe(clips[i - 1]!.place);
        expect(clips[i]!.event).not.toBe(clips[i - 1]!.event);
        expect(clips[i]!.weather).not.toBe(clips[i - 1]!.weather);
        expect(clips[i]!.hour).not.toBe(clips[i - 1]!.hour);
      }
    }
  });

  it('are of everything there is, and hardly ever a crash', () => {
    const events = all.flat().map((c) => c.event);
    for (const event of ['race', 'chase', 'traffic', 'crash', 'fight', 'nitrous', 'jump'] as const) {
      expect(events, event).toContain(event);
    }
    expect(events.filter((e) => e === 'crash').length / events.length).toBeLessThan(0.18);
    const skies = new Set(all.flat().map((c) => c.weather));
    expect([...skies].sort()).toEqual(['clear', 'fog', 'overcast', 'rain', 'storm']);
  });
});

describe('the hour', () => {
  const reel = newReel(23);
  const all = ROADS.map((seed) => ({ seed, clips: plan(new World({ seed }), reel) }));

  it('is the road\'s own to begin with, so that nothing has to change as it opens', () => {
    for (const { seed, clips } of all) {
      expect(clips[0]!.hour).toBe(pickSky(seed).key);
      expect(clips[0]!.weather).toBe(new World({ seed }).weather);
    }
  });

  it('is one there is, and all of them come round', () => {
    const hours = all.flatMap(({ clips }) => clips.map((c) => c.hour));
    expect([...new Set(hours)].sort()).toEqual(SKY_PRESETS.map((s) => s.key).sort());
  });

  it('is night before anybody has got bored, whichever road it opens on', () => {
    // Nobody had ever seen it, and the menu is where it is to be seen.
    for (const seed of ROADS) {
      for (let i = 0; i < 6; i++) {
        const hours = plan(new World({ seed }), newReel(i * 31 + seed)).slice(0, 4).map((c) => c.hour);
        expect(hours, `${seed}, ${i}: ${hours}`).toContain('night');
      }
    }
  });
});

describe('a road with next to nothing on it', () => {
  it('is still planned, and at once', () => {
    // As short as it can be, so there is room for one scene or none.
    const world = new World({ seed: 3 });
    for (const raceDistance of [100, 900, 1500]) {
      const short = Object.create(world, { raceDistance: { value: raceDistance } }) as World;
      const began = performance.now();
      for (let i = 0; i < 40; i++) {
        const clips = plan(short, newReel(i));
        expect(clips.length).toBeGreaterThan(0);
        for (const c of clips) expect(Number.isFinite(c.at)).toBe(true);
      }
      expect(performance.now() - began).toBeLessThan(4000);
    }
  });
});

describe('watching it', () => {
  const seen = TAKEN.flatMap((seed, i) => watch(new Intro(seed, newReel(i + 3)), 75));

  it('is a scene at a time, and none of them for long', () => {
    expect(seen.length).toBeGreaterThan(60);
    for (const { lasted } of seen) expect(lasted).toBeLessThan(10.1);
    // And few of them had to be cut short.
    expect(seen.filter((s) => s.lasted < 5).length / seen.length).toBeLessThan(0.1);
  });

  it('is of nobody coming off, but in the scene that is about that', () => {
    for (const s of seen) if (s.clip.event !== 'crash') expect(s.downFor, `${s.clip.event} in ${s.clip.place}`).toBeLessThan(0.4);
    const crashes = seen.filter((s) => s.clip.event === 'crash' && s.lasted > 5);
    expect(crashes.length).toBeGreaterThan(3);
    for (const s of crashes) expect(s.fell).toBe(true);
  }, 30_000);

  it('goes somewhere in every one of them', () => {
    for (const s of seen) if (s.lasted > 5 && s.clip.event !== 'crash') expect(s.furthest, s.clip.event).toBeGreaterThan(90);
  });
});

describe('what each scene is about', () => {
  /** Run until a scene of this sort comes up, then watch it. */
  const find = (event: Clip['event'], look: (intro: Intro) => void): void => {
    for (const seed of ROADS) {
      const intro = new Intro(seed, newReel(seed));
      for (let t = 0; t < 60; t += DT) {
        if (intro.clip.event === event) {
          for (let k = 0; k < 5 && intro.clip.event === event; k += DT) {
            intro.step(DT * intro.pace, DT);
            look(intro);
          }
          return;
        }
        intro.step(DT * intro.pace, DT);
      }
    }
    throw new Error(`no ${event}`);
  };

  it('is a patrol close behind, for a chase', () => {
    const gaps: number[] = [];
    find('chase', ({ clip, world }) => { if (clip.event === 'chase') gaps.push(world.localRacer.s - world.cop!.s); });
    expect(Math.min(...gaps)).toBeGreaterThan(2);
    expect(Math.max(...gaps)).toBeLessThan(24);
  });

  it('is cars on both sides, for a way through the traffic', () => {
    const lanes: number[] = [];
    let passed = 0;
    let last = new Map<number, number>();
    find('traffic', ({ clip, world }) => {
      if (clip.event !== 'traffic') return;
      const me = world.localRacer;
      lanes.push(me.lateral);
      const now = new Map(world.traffic.cars.map((c) => [c.id, c.s - me.s]));
      for (const [id, gap] of now) if (gap < 0 && (last.get(id) ?? -1) > 0 && (last.get(id) ?? 0) < 20) passed++;
      last = now;
    });
    expect(passed).toBeGreaterThanOrEqual(4);
    expect(Math.max(...lanes) - Math.min(...lanes)).toBeGreaterThan(2.5);
  });

  it('gets through the traffic, on every road', () => {
    // A bike that has to lean over before it goes anywhere takes most of a second to
    // change lanes. Given less, three in four of these ended on the back of a van.
    let ridden = 0;
    for (const seed of ROADS) {
      const intro = new Intro(seed, newReel(seed));
      for (let i = 0; i < 40 && intro.clip.event !== 'traffic'; i++) intro.next();
      const { clip } = intro;
      if (clip.event !== 'traffic') continue;
      ridden++;
      let lasted = 0;
      for (; intro.clip === clip; lasted += DT) intro.step(DT);
      expect(lasted, `${seed} at ${clip.at}`).toBeGreaterThan(clip.seconds - 0.1);
    }
    expect(ridden).toBeGreaterThan(15);
  });

  it('is fists, for a fight, and flames, for nitrous', () => {
    let swings = 0;
    find('fight', ({ world }) => { if (world.racers.some((r) => r.attackTimer > 0)) swings++; });
    expect(swings).toBeGreaterThan(10);
    let lit = 0;
    find('nitrous', ({ world }) => { if (world.localRacer.firing) lit++; });
    expect(lit).toBeGreaterThan(60);
  });

  it('is somebody in the air, for a jump', () => {
    let high = 0;
    find('jump', ({ world }) => { high = Math.max(high, world.localRacer.hop); });
    expect(high).toBeGreaterThan(0.4);
  });
});

describe('going round again', () => {
  it('says when there is nothing new left on a road, and carries on', () => {
    const intro = new Intro(ROADS[0]!, newReel(2));
    for (let t = 0; t < 70; t += DT) intro.step(DT * intro.pace, DT);
    expect(intro.spent).toBe(true);
    let fastest = 0;
    for (let t = 0; t < 12; t += DT) {
      intro.step(DT * intro.pace, DT);
      fastest = Math.max(fastest, intro.world.localRacer.speed);
    }
    expect(fastest).toBeGreaterThan(30);
  });

  it.each(['finished', 'busted', 'wasted'] as const)('can be done on the road of a race that was %s', (how) => {
    const world = new World({ seed: ROADS[1]! });
    for (const r of world.racers) Object.assign(r, { s: world.raceDistance + 5, state: 'finished', finishTime: 90 });
    world.state = how;
    const intro = new Intro(world, newReel(5));
    // Compared here, since to print the difference between two worlds takes for ever.
    expect(intro.world === world).toBe(true);
    const from = world.localRacer.s;
    for (let i = 0; i < 300; i++) intro.step(DT);
    expect(world.isOver).toBe(false);
    expect(world.localRacer.s - from).toBeGreaterThan(80);
    expect(world.racers.every((r) => r.finishTime === null)).toBe(true);
  });
});

describe('a deck', () => {
  it('goes through everything before it starts again, and never repeats itself', () => {
    const deck = new Deck(['a', 'b', 'c', 'd'], makeRng(3));
    const drawn = Array.from({ length: 400 }, () => deck.draw());
    for (let i = 1; i < drawn.length; i++) expect(drawn[i]).not.toBe(drawn[i - 1]);
    for (const one of 'abcd') expect(drawn.filter((d) => d === one).length).toBeGreaterThan(80);
  });
});
