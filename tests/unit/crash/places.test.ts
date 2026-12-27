// The same crash everywhere it can happen: round a corner, at a roundabout, on a
// steep hill, across the mouth of a street, against the barrier of an expressway.
//
// What is looked for is the one thing nobody forgives - a rider who does not get
// up, or gets up somewhere they could not be.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { knockDown } from '../../../src/sim/racer';
import { makeRng } from '../../../src/sim/mathx';
import type { Track } from '../../../src/sim/track';
import type { Racer, RacerInput } from '../../../src/sim/types';
import { locate, type Lie } from '../../../src/render/physics/place';
import { DT, Stage } from './stage';

/** Enough to notice a mistake. PLACES=40 to be sure. */
const EACH = Number(process.env.PLACES ?? 3);

const input = (throttle: number, steer = 0, brake = 0): RacerInput =>
  ({ throttle, brake, steer, attackLeft: false, attackRight: false, nitrous: false });

/** Somebody who can ride: holds a lane, and slows down for a corner. */
function hands(track: Track, me: Racer): RacerInput {
  const wise = Math.min(30, track.pace.speedAt(me.s, 1) * 0.7);
  // On whichever side of a split they were left.
  const lane = me.lateral < 0 && track.medianAt(me.s) > 0 ? -2.25 : 2.25;
  const off = track.laneAt(lane, me.s + me.speed * 0.3) - me.lateral;
  return input(me.speed < wise ? 1 : 0, Math.max(-1, Math.min(1, off * 0.6)), me.speed > wise + 4 ? 1 : 0);
}

/** Between them, two or three of everything. */
const SEEDS = [6, 18, 43];

let stage: Stage;
beforeAll(async () => { stage = await Stage.open(); });
afterAll(() => stage.close());

/** Where along the road each sort of place is. */
const PLACES: Record<string, (t: Track) => [from: number, to: number][]> = {
  'a corner': (t) => t.features.filter((f) => f.kind === 'turn').map((f) => [f.arcs[0]!.from - 25, f.arcs[0]!.to]),
  'a roundabout': (t) => t.rings.map((r) => [r.enter - 40, r.leave + 20]),
  'the mouth of a street': (t) => t.junctions.map((j) => [j.feature.at - 35, j.feature.at + 15]),
  'an expressway': (t) => t.divided.filter((d) => d.expressway).map((d) => [d.from, d.to]),
  'a bridge': (t) => t.bridges.map((b) => [b.from - 30, b.to - 15]),
  'the steepest hill': (t) => {
    let steepest = 200;
    for (let s = 200; s < 6000; s += 20) if (Math.abs(t.slopeAt(s)) > Math.abs(t.slopeAt(steepest))) steepest = s;
    return [[steepest - 30, steepest + 30]];
  },
};

describe('somebody coming off at', () => {
  for (const [place, find] of Object.entries(PLACES)) {
    it(`${place} gets up, gets back and gets on`, async () => {
      const rng = makeRng(71);
      let crashes = 0;
      const wrong: string[] = [];
      for (const seed of SEEDS) {
        for (const [from, to] of find(stage.enter(seed).track)) {
          for (let n = 0; n < EACH; n++) {
            wrong.push(...crash(seed, rng.range(from, to), rng).map((w) => `${place}, seed ${seed}, ${w}`));
            crashes++;
            // Let the test runner get a word in.
            await new Promise((done) => setTimeout(done));
          }
        }
      }
      expect(crashes).toBeGreaterThan(5);
      expect(wrong.slice(0, 12)).toEqual([]);
    }, 240_000);
  }
});

/** One rider, one crash, and everything about it that ought not to have happened. */
function crash(seed: number, s: number, rng: ReturnType<typeof makeRng>): string[] {
  const world = stage.enter(seed);
  const { track } = world;
  const { lie } = stage.crashes as unknown as { lie: Lie };
  while (world.state === 'countdown') world.step(DT, input(0));
  const me = world.localRacer;
  for (const r of world.racers) if (r !== me) r.s = -400 - r.id * 20;
  world.traffic.cars.length = 0;
  // Up against whatever is along the edge, as often as out on the road.
  const barrier = rng.chance(0.4);
  const lateral = track.clampLateral(
    barrier ? rng.pick([-99, 99]) : track.laneAt(rng.pick([-6.75, -2.25, 2.25, 6.75]), s), s,
  );
  Object.assign(me, { s, lateral, speed: rng.range(14, 60), state: 'ride' });
  for (let i = 0; i < 40; i++) stage.frame();
  if (barrier) stage.crashes.handle({ type: 'crash', racer: me, cause: 'barrier', fatal: false });
  knockDown(me, rng.range(0.3, 1));

  const wrong: string[] = [];
  const say = (what: string): void => {
    if (wrong.length < 4) wrong.push(`s ${s.toFixed(0)}, ${lateral.toFixed(1)} across: ${what}`);
  };
  const gas = rng.pick([0, 1]);
  const hips = new THREE.Vector3();
  const before = stage.hips(me.id).clone();
  let still = 0;
  let riding = 0;
  let wasDown = true;
  let i = 0;
  for (; i < 900 && riding < 90; i++) {
    world.step(DT, me.state === 'down' ? input(gas) : hands(track, me));
    stage.frame();
    stage.hips(me.id, hips);
    const pace = hips.distanceTo(before) / DT;
    const at = locate(track, hips.x, hips.z, me.s);
    // Inside a roundabout there is a hill of grass that the sums know nothing of.
    // Anywhere else they do, and do not mistake the top of a rail for the floor.
    const island = track.ringAt(at.s) && at.lateral < 0;
    const up = hips.y - (island ? lie.floor(hips, me.s) : lie.floorAt(at.s, at.lateral));
    if (up < -0.12) say(`${(-up).toFixed(2)} under the ground at ${i}, ${me.riderPhase}`);
    // The one jump there is allowed to be is a cut, back to their own side.
    const cut = wasDown && me.state === 'ride' && stage.crashes.slip(me).lateral === 0;
    wasDown = me.state === 'down';
    if (pace > 90 && !cut) say(`jumped at ${i}, ${me.riderPhase}`);
    // Left there, that is, and nowhere near the ground. Anybody may be hung up on
    // a road sign for a moment.
    still = pace < 0.6 ? still + 1 : 0;
    if (still > 45 && hips.y - lie.floor(hips, me.s) > 1.35) say(`${up.toFixed(2)} up in the air at ${i}, ${me.riderPhase}`);
    const over = Math.abs(at.lateral) - track.limitAt(at.s, at.lateral < 0 ? -1 : 1);
    if (lie.isOver(at.s) && over > 0.6) say(`${over.toFixed(1)} over the parapet at ${i}, ${me.riderPhase}`);
    before.copy(hips);
    if (me.state === 'ride') riding++;
    if (riding > 60 && stage.crashes.has(me)) say('still climbing on a second later');
  }
  if (i >= 900) say('never got going');
  // By now the bike is all but where the race has it.
  const slip = stage.crashes.slip(me);
  if (Math.abs(slip.s) > 6 || Math.abs(slip.lateral) > 3.5) {
    say(`still ${slip.s.toFixed(1)} along and ${slip.lateral.toFixed(1)} across from the race`);
  }
  return wrong;
}
