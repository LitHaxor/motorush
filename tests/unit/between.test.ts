// The race goes sixty steps a second and screens do not. What is drawn has to move
// evenly on all of them.

import { describe, it, expect } from 'vitest';
import { Between } from '../../src/between';
import { NEUTRAL_INPUT } from '../../src/sim/physics';
import type { RacerInput, SimEvent } from '../../src/sim/types';
import { World } from '../../src/sim/world';

const FLAT_OUT: RacerInput = { ...NEUTRAL_INPUT, throttle: 1 };

/** Flat out down a straight with nobody else about. */
function ride(speed = 70) {
  const world = new World({ seed: 4 });
  world.state = 'racing';
  world.racers.length = 1;
  world.traffic.cars.length = 0;
  world.pedestrians.length = 0;
  const me = world.localRacer;
  Object.assign(me, { s: 60, lateral: 3, speed });
  return { world, me, between: new Between() };
}

/** Screens, by how long each frame lasts on them. */
const SCREENS: [string, (i: number) => number][] = [
  ['60', () => 1 / 60],
  ['120', () => 1 / 120],
  ['144', () => 1 / 144],
  ['240', () => 1 / 240],
  ['120, and missing one now and then', (i) => (i % 3 ? 1 / 120 : 1 / 60)],
  ['60, give or take', (i) => 1 / 60 + (i % 2 ? 0.0011 : -0.0011)],
  ['30', () => 1 / 30],
];

describe('what is drawn', () => {
  it.each(SCREENS)('moves evenly on a screen of %s', (_, lasts) => {
    const { world, me, between } = ride();
    let was: number | null = null;
    const off: number[] = [];
    // Three seconds, which is as far as it goes before the first bend.
    for (let i = 0, t = 0; t < 3; i++) {
      const dt = lasts(i);
      t += dt;
      between.run(dt, world, () => world.step(1 / 60, FLAT_OUT));
      between.draw(world, () => {
        if (was !== null && i > 4) off.push(Math.abs((me.s - was) / (me.speed * dt) - 1));
        was = me.s;
      });
    }
    // Standing still one frame and going twice as far the next is one whole step out.
    expect(Math.max(...off)).toBeLessThan(0.03);
  });

  it('is put back before the race goes on', () => {
    const plain = ride();
    const drawn = ride();
    for (let i = 0; i < 120; i++) {
      plain.world.step(1 / 60, FLAT_OUT);
      drawn.between.run(1 / 60, drawn.world, () => drawn.world.step(1 / 60, FLAT_OUT));
      drawn.between.draw(drawn.world, () => { /* looked at */ });
    }
    expect(drawn.me.s).toBeGreaterThan(150);
    expect(drawn.me).toEqual(plain.me);
  });

  it('is put back even if the drawing goes wrong', () => {
    const { world, me, between } = ride();
    between.run(1 / 40, world, () => world.step(1 / 60, FLAT_OUT));
    const { s } = me;
    expect(() => between.draw(world, () => {
      expect(me.s).not.toBe(s);
      throw new Error('no');
    })).toThrow('no');
    expect(me.s).toBe(s);
  });

  it('jumps with somebody who has been put somewhere else', () => {
    const { world, me, between } = ride();
    between.run(1 / 40, world, () => {
      const events = world.step(1 / 60, FLAT_OUT);
      me.s += 200;
      return events;
    });
    const { s } = me;
    between.draw(world, () => expect(me.s).toBe(s));
  });

  it('leaves alone whoever the host has placed since', () => {
    const { world, me, between } = ride();
    between.run(1 / 40, world, () => world.step(1 / 60, FLAT_OUT));
    me.s += 0.4;
    const { s } = me;
    between.draw(world, () => expect(me.s).toBe(s));
  });

  it('has nothing to say about somebody who was not there when the step began', () => {
    const { world, me, between } = ride();
    const step = (): SimEvent[] => world.step(1 / 60, FLAT_OUT);
    const cop = { ...me, id: 9 };
    world.racers.push(cop);
    between.run(1 / 60, world, step);
    world.racers.pop();
    between.run(1 / 60, world, step);
    // Back again part way through, a little further on.
    cop.s += 1;
    between.run(1 / 40, world, () => { const events = step(); world.racers.push(cop); return events; });
    const { s } = cop;
    between.draw(world, () => expect(cop.s).toBe(s));
  });

  it('is where things are, once told to forget where they were', () => {
    const { world, me, between } = ride();
    between.run(1 / 40, world, () => world.step(1 / 60, FLAT_OUT));
    between.forget();
    const { s } = me;
    between.draw(world, () => expect(me.s).toBe(s));
  });

  it('has everybody in it', () => {
    const world = new World({ seed: 4 });
    world.state = 'racing';
    world.spawnCop();
    const between = new Between();
    for (const r of world.field) r.speed = 40;
    for (let i = 0; i < 30; i++) between.run(1 / 60, world, () => world.step(1 / 60, FLAT_OUT));
    // Half way to the next.
    between.run(1 / 120, world, () => world.step(1 / 60, FLAT_OUT));
    const moving = [
      ...world.field,
      ...world.traffic.cars.filter((c) => c.active && c.speed > 5),
      ...world.pedestrians.filter((p) => p.state === 'walking' && Math.abs(p.s - world.localRacer.s) < 100),
    ];
    const at = moving.map((m) => [m.s, m.lateral]);
    expect(moving.length).toBeGreaterThan(world.field.length + 3);
    between.draw(world, () => {
      moving.forEach((m, i) => expect([m.s, m.lateral], `${i} of ${moving.length}`).not.toEqual(at[i]));
    });
  });
});

describe('keeping time', () => {
  it('drops what it cannot catch up on', () => {
    const { world, between } = ride();
    let steps = 0;
    const step = (): never[] => { steps++; return []; };
    between.run(0.25, world, step);
    expect(steps).toBe(5);
    between.run(1 / 120, world, step);
    expect(steps).toBe(5);
  });

  it('hands back everything that happened', () => {
    const { world, between } = ride();
    const event = { type: 'countdown', value: 1 } as const;
    expect(between.run(1 / 30 + 1e-6, world, () => [event])).toEqual([event, event]);
  });
});
