// Between one step of the race and the next.
//
// The race goes sixty steps a second, whatever it is being watched on: everybody in
// a room has to get the same answer, so the size of a step is not ours to change.
// Screens have no such rule. On one that draws a hundred and twenty times a second
// every other picture was of a race that had not moved, and at 260 km/h a step is
// more than a metre, so the bike went along in jerks and shook as it did. So what
// is drawn is wherever things were part of the way from the last step to this one.
//
// That makes it as much as a step old, a sixtieth of a second. Guessing ahead would
// not, but a guess goes through the wall before it finds out that there was one.

import type { SimEvent } from './sim/types';
import type { World } from './sim/world';

/** One step of the race, in seconds. */
export const STEP = 1 / 60;
/** More than this at once, from a tab that was away, and the rest are let go. */
const MOST = 5;
/**
 * Nobody rides this far in a step, along the road or across it, in metres. Somebody
 * who has gone further was put there, and is not to be seen crossing the ground
 * between: a car sent round to the back of the queue, or a rider back on their bike.
 */
const JUMP = { s: 4, lateral: 2.5 };

const RIDER = ['s', 'lateral', 'speed', 'lean', 'hop', 'wheelAngle', 'riderThrow', 'riderLateralThrow'];
const CAR = ['s', 'lateral', 'speed'];
const WALKER = ['s', 'lateral', 'height', 'spin'];

/** Something with a place on the road, and whatever else about it is drawn. */
type Moving = { s: number; lateral: number } & Record<string, number>;

interface Trail {
  /** The step it began, and the last one it was there for the end of. */
  began: number;
  ended: number;
  from: number[];
  to: number[];
}

export class Between {
  private spare = 0;
  private step = 0;
  private readonly trails = new WeakMap<object, Trail>();

  /** Take as many steps as are due, and hand back what happened in them. */
  run(dt: number, world: World, step: () => readonly SimEvent[]): SimEvent[] {
    const events: SimEvent[] = [];
    this.spare += dt;
    const due = Math.min(MOST, Math.floor(this.spare / STEP));
    for (let i = 1; i <= due; i++) {
      if (i === due) this.leave(world);
      events.push(...step());
    }
    if (due > 0) this.arrive(world);
    // If the tab stalled, drop the backlog rather than fast-forwarding wildly.
    this.spare = due === MOST ? 0 : this.spare - due * STEP;
    return events;
  }

  /** Nobody has come from anywhere, and the next step is a whole step away. */
  forget(): void {
    this.spare = 0;
    this.step++;
  }

  /**
   * Call `draw` with everybody where they should be seen, then put them back. Not one
   * number the race is run on is any different afterwards.
   */
  draw(world: World, draw: () => void): void {
    const share = Math.min(1, this.spare / STEP);
    const moved: [Moving, readonly string[], number[]][] = [];
    everything(world, (thing, keys) => {
      const trail = this.trails.get(thing);
      if (trail?.ended !== this.step) return;
      const { from, to } = trail;
      // Not where the step left them, so somebody else has said where they are. For a
      // guest that is the host, for every bike but their own.
      if (thing.s !== to[0] || thing.lateral !== to[1]) return;
      if (Math.abs(to[0]! - from[0]!) > JUMP.s || Math.abs(to[1]! - from[1]!) > JUMP.lateral) return;
      moved.push([thing, keys, keys.map((key) => thing[key]!)]);
      keys.forEach((key, i) => { thing[key as 's'] = from[i]! + (to[i]! - from[i]!) * share; });
    });
    try {
      draw();
    } finally {
      for (const [thing, keys, own] of moved) keys.forEach((key, i) => { thing[key as 's'] = own[i]!; });
    }
  }

  private leave(world: World): void {
    this.step++;
    everything(world, (thing, keys) => {
      const from = keys.map((key) => thing[key]!);
      this.trails.set(thing, { began: this.step, ended: 0, from, to: from });
    });
  }

  private arrive(world: World): void {
    everything(world, (thing, keys) => {
      const trail = this.trails.get(thing);
      if (trail?.began !== this.step) return;
      trail.ended = this.step;
      trail.to = keys.map((key) => thing[key]!);
    });
  }
}

function everything(world: World, each: (thing: Moving, keys: readonly string[]) => void): void {
  for (const r of world.field) each(r as unknown as Moving, RIDER);
  for (const c of world.traffic.cars) each(c as unknown as Moving, CAR);
  for (const p of world.pedestrians) each(p as unknown as Moving, WALKER);
}
