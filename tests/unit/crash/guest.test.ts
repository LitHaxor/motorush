// What an online crash looks like, on the screen of whoever is having it and on
// everybody else's.
//
// A guest is not told why anybody went down, hears of it late, and has their own
// idea of where they are corrected several times a second. None of that may show.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { knockDown } from '../../../src/sim/racer';
import type { Racer } from '../../../src/sim/types';
import { DT, Pair } from '../pair';
import { Stage } from './stage';

let mine: Stage;
let theirs: Stage;
beforeAll(async () => { [mine, theirs] = await Promise.all([Stage.open(), Stage.open()]); });
afterAll(() => { mine.close(); theirs.close(); });

/** Watch one rider on one screen, and note anything that ought not to have been seen. */
function watcher(name: string, stage: Stage, r: Racer) {
  const before = stage.hips(r.id).clone();
  const hips = new THREE.Vector3();
  const wrong: string[] = [];
  let fell = false;
  let since = 0;
  return {
    wrong,
    get fell() { return fell; },
    look(i: number): void {
      stage.frame();
      stage.hips(r.id, hips);
      const pace = hips.distanceTo(before) / DT;
      const up = hips.y - stage.world.track.sampleAt(r.s).y;
      const say = (what: string): void => { if (wrong.length < 6) wrong.push(`${name} at ${i}, ${r.state} ${r.riderPhase}: ${what}`); };
      if (pace > 95) say(`jumped, ${pace.toFixed(0)} m/s`);
      if (up < -0.3) say(`${up.toFixed(2)} under the road`);
      if (stage.crashes.has(r)) fell = true;
      since = r.state === 'ride' ? since + 1 : 0;
      if (since > 75 && stage.crashes.has(r)) say('still not back on');
      before.copy(hips);
    },
  };
}

describe.each([2, 6, 14])('a crash with the two of them %s ticks apart', (lag) => {
  /** Everybody watching everybody, from half a second before until long after. */
  function play(who: 'guest' | 'host', calledBy: 'guest' | 'host') {
    const pair = new Pair(lag);
    mine.enter(pair.guest);
    theirs.enter(pair.host);
    for (let i = 0; i < 40; i++) { pair.step(); mine.frame(); theirs.frame(); }
    const id = who === 'guest' ? pair.here.id : pair.host.racers[0]!.id;
    const onMine = watcher('guest\'s screen', mine, pair.guest.racers[id]!);
    const onTheirs = watcher('host\'s screen', theirs, pair.host.racers[id]!);
    knockDown((calledBy === 'guest' ? pair.guest : pair.host).racers[id]!, 0.9);
    for (let i = 0; i < 60 * 9; i++) {
      pair.step();
      onMine.look(i);
      onTheirs.look(i);
    }
    return { pair, id, onMine, onTheirs };
  }

  it.each([['guest', 'host'], ['guest', 'guest'], ['host', 'host']] as const)(
    'is seen through on both screens when the %s goes down and the %s says so', (who, calledBy) => {
      const { pair, id, onMine, onTheirs } = play(who, calledBy);
      expect(onMine.wrong).toEqual([]);
      expect(onTheirs.wrong).toEqual([]);
      expect(onMine.fell, 'seen falling by the guest').toBe(true);
      expect(onTheirs.fell, 'seen falling by the host').toBe(true);
      for (const [stage, world] of [[mine, pair.guest], [theirs, pair.host]] as const) {
        const r = world.racers[id]!;
        expect(r.state).toBe('ride');
        expect(stage.crashes.has(r)).toBe(false);
        // Drawn where the race has them, near enough.
        expect(Math.abs(stage.crashes.slip(r).s)).toBeLessThan(1);
      }
    }, 60_000,
  );
});
