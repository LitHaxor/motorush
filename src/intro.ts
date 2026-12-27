// The ride behind the menu: a race with nobody in it, that never ends.
//
// It is the game's own simulation, with the rider's seat given to the same mind the
// rivals have. What makes it a film rather than a race is that nothing is at stake.
// Nobody is hurt, arrested or home, and when the road runs out they are back at the
// start of it.

import { Between, STEP } from './between';
import { makeRng } from './sim/mathx';
import { aiInput, createAiState } from './sim/ai';
import { NEUTRAL_INPUT } from './sim/physics';
import { HEALTH } from './sim/config';
import type { AiState, RacerInput, SimEvent } from './sim/types';
import { World } from './sim/world';

interface Scene {
  seed: number;
  /** How far along that road to begin, in metres. */
  from: number;
}

/** Roads worth looking at, and the best place on each to come in. */
export const SCENES: readonly Scene[] = [
  { seed: 59, from: 940 }, // neon, at dusk
  { seed: 3, from: 420 }, // neon, in the last of the sun
  { seed: 72, from: 300 }, // the docks
  { seed: 43, from: 4450 }, // terraces and cafes, at noon
  { seed: 28, from: 1450 }, // over a bridge in the jungle, into town
  { seed: 5, from: 420 }, // a mountain road, at dusk
  { seed: 81, from: 2350 }, // chalets, and then the sea
];

/** Rivals further off than this are out of the picture, and are brought round again. */
const COMPANY = 150;

export class Intro {
  readonly world: World;
  private readonly from: number;
  private readonly mind: AiState;
  /** Keeps time for it, and says where everybody is to be drawn. */
  readonly between = new Between();

  /**
   * Film a scene, or whatever became of a race that somebody has walked out of. That
   * one is ridden again if it is over: another road takes the best part of a second
   * to build, and the menu would stand still for it.
   */
  constructor(what: Scene | World = SCENES[Math.floor(Math.random() * SCENES.length)]!) {
    const theirs = what instanceof World;
    const world = this.world = theirs ? what : new World({ seed: what.seed, difficulty: 'normal' });
    this.from = theirs ? Math.min(world.localRacer.s, world.raceDistance * 0.4) : what.from;
    this.mind = createAiState(makeRng(world.seed ^ 0x1e7));
    // Whoever is in charge says how a race ends, and here nobody is.
    world.authority = false;
    world.fieldFrozen = false;
    while (world.state === 'countdown') world.step(STEP, NEUTRAL_INPUT);
    if (!theirs || world.isOver) {
      world.state = 'racing';
      this.gather();
    }
  }

  step(dt: number): SimEvent[] {
    return this.between.run(dt, this.world, () => {
      const events = this.world.step(STEP, this.ride());
      this.keepGoing();
      return events;
    });
  }

  private ride(): RacerInput {
    const { world, mind } = this;
    const me = world.localRacer;
    const own = me.ai;
    // Borrowed for as long as it takes to ask: with a mind of its own the
    // simulation would ride this one as well.
    me.ai = mind;
    const input = aiInput(me, world, STEP);
    me.ai = own;
    return input;
  }

  private keepGoing(): void {
    const { world } = this;
    const me = world.localRacer;
    me.health = HEALTH.max;
    if (me.s > world.raceDistance - 420) {
      this.gather();
      return;
    }
    for (const r of world.racers) {
      if (r === me) continue;
      r.health = Math.max(r.health, HEALTH.max * 0.6);
      if (r.state === 'ride' && Math.abs(r.s - me.s) < COMPANY && r.s < world.raceDistance - 60) continue;
      if (r.state === 'down' && Math.abs(r.s - me.s) < COMPANY) continue;
      // From behind, and quicker than anybody, so that they come through the shot.
      this.put(r, Math.max(5, me.s - 95 - r.id * 9), me.speed + 9);
    }
  }

  /** Everybody together at the start of the scene, already moving. */
  private gather(): void {
    const { world } = this;
    const me = world.localRacer;
    this.put(me, this.from, 46);
    let place = 0;
    for (const r of world.racers) {
      if (r === me) continue;
      place++;
      this.put(r, this.from + (place % 2 ? place * 11 : -place * 9), 45);
    }
  }

  private put(r: World['racers'][number], s: number, speed: number): void {
    const lane = [4.5, 2.4, 6.4][r.id % 3]!;
    Object.assign(r, {
      s, speed, lateral: this.world.track.laneAt(lane, s), lean: 0, hop: 0, state: 'ride', finishTime: null,
      attackTimer: 0, stagger: 0,
    });
  }
}
