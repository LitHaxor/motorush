// Two browsers and the wire between them, stepped together: a host who has the
// say in everything, and a guest who rides their own bike and is believed about it.

import type { RiderClaim } from '../../src/net/protocol';
import { applyCars, applyRacers, captureCars, captureRacers, reconcileLocalRacer } from '../../src/net/snapshot';
import type { Racer, RacerInput } from '../../src/sim/types';
import { World } from '../../src/sim/world';

export const DT = 1 / 60;
const GUEST = 7;
export const input = (over: Partial<RacerInput> = {}): RacerInput =>
  ({ throttle: 1, brake: 0, steer: 0, attackLeft: false, attackRight: false, nitrous: false, ...over });

interface Frame { at: number; racers: ReturnType<typeof captureRacers>; cars: ReturnType<typeof captureCars> }

export class Pair {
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
          s: here.s, lateral: here.lateral, speed: here.speed, lean: here.lean, hop: here.hop,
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
