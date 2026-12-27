// One crash, seen from both ends of a wire.
//
// A guest rides their own bike and the host believes them, so for as long as it
// takes a frame to cross, each is hearing how things were rather than how they
// are. A crash used to fall down that gap: whichever end called it, the other's
// next frame said "still riding" and called it off again.

import { describe, expect, it } from 'vitest';
import type { RiderClaim } from '../../src/net/protocol';
import { applyCars, applyRacers, captureCars, captureRacers, reconcileLocalRacer } from '../../src/net/snapshot';
import { knockDown } from '../../src/sim/racer';
import type { Racer, RacerInput } from '../../src/sim/types';
import { World } from '../../src/sim/world';

const DT = 1 / 60;
const GUEST = 7;
const input = (over: Partial<RacerInput> = {}): RacerInput =>
  ({ throttle: 1, brake: 0, steer: 0, attackLeft: false, attackRight: false, nitrous: false, ...over });

interface Frame { at: number; racers: ReturnType<typeof captureRacers>; cars: ReturnType<typeof captureCars> }

/** Two browsers and the wire between them, stepped together. */
class Pair {
  readonly host = new World({ seed: 31 });
  readonly guest = new World({ seed: 31 });
  readonly there: Racer;
  readonly here: Racer;
  private readonly up: { at: number; claim: RiderClaim }[] = [];
  private readonly down: Frame[] = [];
  private claim: RiderClaim | null = null;
  private heard: Frame | null = null;
  tick = 0;

  constructor(private readonly lag: number) {
    const { host, guest } = this;
    guest.authority = false;
    guest.localRacer = guest.racers[GUEST];
    for (const w of [host, guest]) {
      while (w.state === 'countdown') w.step(DT, input({ throttle: 0 }));
      w.racers.forEach((r, i) => Object.assign(r, {
        s: i === GUEST ? 600 : i === 0 ? 520 : -300 - i * 20, lateral: 2.25, speed: i === GUEST ? 45 : 20,
      }));
      // One crash at a time: with cars about they soon manage another.
      w.traffic.cars.length = 0;
    }
    this.there = host.racers[GUEST];
    this.here = guest.localRacer;
  }

  /** Somebody who can ride: holds a lane, and slows down for a corner. */
  private hands(): RacerInput {
    const { track } = this.guest;
    const { s, lateral, speed } = this.here;
    const wise = Math.min(38, track.pace.speedAt(s, 1) * 0.75);
    return input({
      throttle: speed < wise ? 1 : 0, brake: speed > wise + 4 ? 1 : 0,
      steer: Math.max(-1, Math.min(1, (track.laneAt(2.25, s + speed * 0.3) - lateral) * 0.6)),
    });
  }

  step(): void {
    const { host, guest, here, there, lag } = this;
    const hands = this.hands();
    const t = this.tick++;
    if (t % 2 === 0) {
      this.up.push({
        at: t + lag,
        claim: {
          s: here.s, lateral: here.lateral, speed: here.speed, lean: here.lean,
          state: here.state, riderPhase: here.riderPhase,
        },
      });
    }
    while (this.up.length && this.up[0].at <= t) this.claim = this.up.shift()!.claim;
    host.step(
      DT, input({ throttle: 0.3 }), new Map([[there.id, hands]]),
      this.claim ? new Map([[there.id, this.claim]]) : undefined,
    );
    if (t % 3 === 0) {
      this.down.push({ at: t + lag, racers: captureRacers(host.racers), cars: captureCars(host.traffic.cars) });
    }
    guest.fieldFrozen = true;
    guest.step(DT, hands);
    while (this.down.length && this.down[0].at <= t) this.heard = this.down.shift()!;
    if (!this.heard) return;
    applyRacers(guest.racers, this.heard.racers, here.id);
    applyCars(guest.traffic.cars, this.heard.cars);
    reconcileLocalRacer(here, this.heard.racers.find((r) => r.id === here.id)!, DT, { owned: true });
  }

  /** Do this to them, then count how often each end changes its mind about it. */
  watch(seconds: number, start: () => void): { here: number; there: number; back: number; longest: number } {
    let changesHere = 0;
    let changesThere = 0;
    let back = -1;
    let run = 0;
    let longest = 0;
    let wasHere = this.here.state;
    let wasThere = this.there.state;
    start();
    for (let i = 0; i < seconds * 60; i++) {
      this.step();
      if (this.here.state !== wasHere) changesHere++;
      if (this.there.state !== wasThere) changesThere++;
      wasHere = this.here.state;
      wasThere = this.there.state;
      run = this.here.state === 'down' ? run + 1 : 0;
      longest = Math.max(longest, run * DT);
      const both = this.here.state === 'ride' && this.there.state === 'ride';
      if (both && changesHere + changesThere >= 2 && back < 0) back = i * DT;
    }
    return { here: changesHere, there: changesThere, back, longest };
  }
}

describe.each([[2, '33 ms'], [6, '100 ms'], [14, '233 ms']])('a guest knocked off, %s ticks away', (lag) => {
  it('goes down once, on both screens, when the host calls it', () => {
    const pair = new Pair(lag);
    for (let i = 0; i < 60; i++) pair.step();
    const seen = pair.watch(12, () => knockDown(pair.there, 1));
    // Down, and up. Not down, up, down, up.
    expect(seen.here).toBe(2);
    expect(seen.there).toBe(2);
    expect(seen.longest).toBeGreaterThan(2);
    expect(seen.back).toBeGreaterThan(0);
    expect(seen.back).toBeLessThan(9);
  });

  it('goes down once when it was the guest who saw it first', () => {
    const pair = new Pair(lag);
    for (let i = 0; i < 60; i++) pair.step();
    const seen = pair.watch(12, () => knockDown(pair.here, 0.8));
    expect(seen.here).toBe(2);
    expect(seen.there).toBe(2);
    expect(seen.longest).toBeGreaterThan(2);
    expect(seen.back).toBeGreaterThan(0);
    expect(seen.back).toBeLessThan(9);
  });

  it('leaves the two in the same place, and the bike under the rider\'s control', () => {
    const pair = new Pair(lag);
    for (let i = 0; i < 60; i++) pair.step();
    pair.watch(9, () => knockDown(pair.there, 1));
    expect(pair.here.state).toBe('ride');
    const from = pair.here.s;
    for (let i = 0; i < 120; i++) pair.step();
    expect(pair.here.s).toBeGreaterThan(from + 25);
    expect(Math.abs(pair.here.s - pair.there.s)).toBeLessThan(pair.here.speed * (lag * DT * 2 + 0.2) + 4);
  });
});

describe('a guest whose host never tells them', () => {
  it('is not left lying there', () => {
    const pair = new Pair(4);
    for (let i = 0; i < 30; i++) pair.step();
    knockDown(pair.here, 1);
    // Nothing more arrives, so their own simulation has to see it through.
    let up = -1;
    for (let i = 0; i < 60 * 10 && up < 0; i++) {
      pair.guest.step(DT, input());
      if (pair.here.state === 'ride') up = i * DT;
    }
    expect(up).toBeGreaterThan(1);
    expect(up).toBeLessThan(8);
  });
});
