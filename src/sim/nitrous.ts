// The nitrous tank: burned by holding the button, filled again by riding.

import { BIKE, BIKE_HALF, NITROUS } from './config';
import { clamp } from './mathx';
import { isRiding } from './racer';
import type { Car, Racer, SimEvent } from './types';

/** Most ticks, nobody does anything of the sort. */
const NONE: readonly SimEvent[] = [];

/** Put some back. Enough of it reopens a tank that had been run dry. */
export function fillNitrous(r: Racer, amount: number): void {
  r.nitrous = clamp(r.nitrous + amount, 0, 1);
  if (r.nitrous >= NITROUS.relight) r.nitrousSpent = false;
}

/** One tick of the tank. `held` is whether the rider is asking for it. */
export function tickNitrous(r: Racer, held: boolean, dt: number): void {
  r.firing = held && isRiding(r) && !r.nitrousSpent && r.nitrous > 0;
  if (r.firing) {
    r.nitrousRest = 0;
    r.nitrous = Math.max(0, r.nitrous - dt / NITROUS.burnTime);
    if (r.nitrous === 0) r.nitrousSpent = true;
    return;
  }
  r.nitrousRest += dt;
  if (!isRiding(r) || r.nitrousRest < NITROUS.refillDelay) return;
  const [idle, flatOut] = NITROUS.refill;
  fillNitrous(r, (idle + (flatOut - idle) * clamp(r.speed / BIKE.maxSpeed, 0, 1)) * dt);
}

/**
 * Spots the moment a rider goes past a car with nothing to spare.
 *
 * Remembers where each car was rather than working back from the speeds: a
 * rider on another machine is moved to wherever they last said they were, a few
 * ticks' riding at a time, and would step clean over the instant they drew
 * level.
 */
export class NearMisses {
  /** How far up the road each car was from each rider, last tick. */
  private readonly before = new Map<number, number>();

  check(racers: readonly Racer[], cars: readonly Car[]): readonly SimEvent[] {
    let events: SimEvent[] | null = null;
    for (const r of racers) {
      for (const car of cars) {
        const key = r.id * 1000 + car.id;
        const ahead = car.s - r.s;
        const was = this.before.get(key);
        this.before.set(key, ahead);
        if (was === undefined || was <= 0 || ahead > 0) continue;
        // A car sent round to the back of the queue has not been passed, and
        // neither has one ridden by at walking pace.
        if (was - ahead > 40 || !car.active || !isRiding(r)) continue;
        if (r.speed - car.speed * car.dir < NITROUS.missSpeed) continue;
        const gap = Math.abs(car.lateral - r.lateral) - car.type.width / 2 - BIKE_HALF.width;
        if (gap < 0 || gap > NITROUS.missGap) continue;
        fillNitrous(r, NITROUS.nearMiss);
        (events ??= []).push({ type: 'nearMiss', racer: r, car });
      }
    }
    return events ?? NONE;
  }
}
