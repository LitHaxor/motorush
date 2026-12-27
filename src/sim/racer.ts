// A racer is anything on two wheels: the player, a rival, or a cop.
// Pure state + small state-machine helpers, no rendering concerns.

import { BIKE, BIKE_HALF, COMBAT, CRASH, HEALTH, TRACK } from './config';
import { clamp } from './mathx';
import type { Car, Racer, RacerKind, WeaponType } from './types';
import type { Track } from './track';

/**
 * One per seat on the grid, plus spares.
 *
 * There have to be at least as many as there are riders: with seven and eight
 * bikes the palette wrapped, and two riders in the same colour is exactly the
 * confusion nobody needs at 250 km/h.
 */
export const RIDER_COLORS = [
  // Dyed leather and satin paint, not sweets: told apart by hue, none of them loud.
  0x9e2a25, 0x24507f, 0xb8891f, 0x2c6a4c, 0x5a4272, 0xb2542a, 0x2a6f78,
  0xc6c0b2, 0x7c2946, 0x66793a,
] as const;

export interface RacerOptions {
  id: number;
  kind?: RacerKind;
  name?: string;
  color?: number;
  s?: number;
  lateral?: number;
  speed?: number;
  speedScale?: number;
  aggression?: number;
}

export function createRacer({
  id,
  kind = 'rival',
  name = 'RIDER',
  color = RIDER_COLORS[0],
  s = 0,
  lateral = 0,
  speed = 0,
  speedScale = 1,
  aggression = 0.5,
}: RacerOptions): Racer {
  return {
    id,
    kind,
    name,
    color,

    // Track-space state
    s,
    lateral,
    speed,
    lean: 0,

    // Per-rider capability
    speedScale,
    aggression,

    // Condition
    health: HEALTH.max,
    maxHealth: HEALTH.max,
    state: 'ride',
    downTimer: 0,
    downSeverity: 0,
    sinceDamage: 99,
    stagger: 0,
    staggerPush: 0,

    // Offence
    attackTimer: 0,
    attackCooldown: 0,
    attackDir: 0,
    swingResolved: true,
    weapon: 'fist',
    weaponTimer: 0,
    boostTimer: 0,
    nitrous: 1,
    firing: false,
    nitrousSpent: false,
    nitrousRest: 99,

    // Bookkeeping / visuals
    wheelAngle: 0,
    bumpCooldown: 0,
    scrapeCooldown: 0,
    bogged: 0,
    across: 0,
    hold: 0,
    push: 0,
    bars: 0,
    gear: 1,
    shifting: 0,
    draft: 0,
    slide: 0,
    hop: 0,
    hopVel: 0,
    riderThrow: 0,
    riderThrowTarget: 0,
    riderLateralThrow: 0,
    riderPhase: 'tumble',
    place: 1,
    finishTime: null,
    knockdowns: 0,
    hitsLanded: 0,
    bestSpeed: 0,
    ai: null,
  };
}

export const isRiding = (r: Racer): boolean => r.state === 'ride';
/** Going harder than the engine can on its own, however it came by it. */
export const isBoosting = (r: Racer): boolean => r.firing || r.boostTimer > 0;
export const isRacing = (r: Racer): boolean => r.state === 'ride' || r.state === 'down';

/** Returns true if this damage put them on zero. */
export function damageRacer(r: Racer, amount: number): boolean {
  r.health = clamp(r.health - amount, 0, r.maxHealth);
  r.sinceDamage = 0;
  return r.health <= 0;
}

/** Put a racer on the tarmac. `severity` 0..1 drives the crash animation. */
export function knockDown(r: Racer, severity = 0.6, downTime: number | null = null): boolean {
  if (r.state !== 'ride') return false;
  const sev = clamp(severity, 0, 1);
  r.state = 'down';
  r.downSeverity = sev;

  // The rider comes off and is thrown down the road; how far depends on how
  // fast they were going. The bike slides separately.
  r.riderThrowTarget = clamp(r.speed * CRASH.throwPerSpeed, CRASH.throwMin, CRASH.throwMax);
  r.riderThrow = 0;
  // Go down at the edge of the road and you go over the barrier with it, so
  // the rider has to come back across before they can reach the bike.
  r.riderLateralThrow = Math.sign(r.lateral || 1) * sev * CRASH.lateralThrow;
  r.riderPhase = 'tumble';

  const scale = r.kind === 'player' ? 1 : CRASH.rivalTumbleScale;
  r.downTimer =
    (downTime ?? (CRASH.tumbleTime + sev * CRASH.tumbleSeverityGain)) * scale;

  // Keep most of the speed: the bike tumbles on rather than stopping dead.
  r.speed *= CRASH.slideRetain;
  r.across = 0;
  r.hold = 0;
  r.push = 0;
  r.bars = 0;
  r.slide = 0;
  r.stagger = 0;
  r.attackTimer = 0;
  r.knockdowns += 1;
  return true;
}

/**
 * How much road there is round a spot, from 0 for none to 1 for all that
 * somebody setting off from it wants.
 */
function roomAt(s: number, lateral: number, side: number, track: Track, cars: readonly Car[]): number {
  let room = 1;
  for (const car of cars) {
    // Those coming the other way are all on the other half of the road.
    if (!car.active || car.dir !== side) continue;
    if (Math.abs(car.lateral - lateral) > car.type.width / 2 + BIKE_HALF.width + 0.4) continue;
    const ahead = (car.s - s) * track.stretch(s, lateral);
    const gap = Math.abs(ahead) - car.type.length / 2 - BIKE_HALF.length;
    room = Math.min(room, Math.max(0, gap) / (ahead > 0 ? CRASH.remountAhead : CRASH.remountBehind));
  }
  return room;
}

export function remount(r: Racer, track: Track, cars: readonly Car[] = []): void {
  r.state = 'ride';
  r.speed = CRASH.remountSpeed;
  r.s = Math.max(0, r.s - CRASH.setback);
  // Back onto our own half of the road, whichever side of it they ended up on.
  // Off the left-hand barrier it used to be the nearest tarmac, and that is the
  // lane of whoever is coming the other way, who do not stop for anybody.
  //
  // Except at a fork. Which way round it to go is a choice, and one that is meant
  // to matter for a kilometre: falling off does not take them across to the other.
  const side = r.lateral < 0 && track.isForkAt(r.s) ? -1 : 1;
  const [, , near, far] = TRACK.laneCentres;
  const outside = side * (track.edgeAt(r.s, side) - 1.5);
  const inside = track.laneAt(side * near, r.s);
  const fell = clamp(r.lateral, Math.min(inside, outside), Math.max(inside, outside));
  // As close to where they fell as there is road clear to set off on. With a car
  // in every lane it is the one with the most: holding them back until there was
  // more could leave somebody lying there.
  const others = [inside, track.laneAt(side * far, r.s), outside]
    .sort((a, b) => Math.abs(a - fell) - Math.abs(b - fell));
  let most = -1;
  for (const lateral of [fell, ...others]) {
    const room = roomAt(r.s, lateral, side, track, cars);
    if (room <= most) continue;
    most = room;
    r.lateral = lateral;
  }
  r.lean = 0;
  r.across = 0;
  r.gear = 1;
  r.downSeverity = 0;
  r.riderThrow = 0;
  r.riderThrowTarget = 0;
  r.riderLateralThrow = 0;
  r.riderPhase = 'tumble';
  if (r.health <= 0) {
    r.health = r.kind === 'player' ? HEALTH.max * 0.35 : CRASH.rivalRespawnHealth;
  }
}

export function giveWeapon(r: Racer, type: WeaponType = 'club'): void {
  r.weapon = type;
  r.weaponTimer = COMBAT.weaponDuration;
}

/** Speed ceiling for this racer right now, accounting for surface and state. */
export function speedCap(r: Racer, track: Track): number {
  let cap = BIKE.maxSpeed * r.speedScale;
  if (track.isOffRoad(r.lateral, r.s)) cap *= BIKE.offroadGrip;
  if (isBoosting(r)) cap *= BIKE.boostMultiplier;
  if (r.stagger > 0) cap *= 0.86;
  // Riding hurt costs you top end - keeps fights meaningful.
  const hurt = r.health / r.maxHealth;
  if (hurt < 0.4) cap *= 0.88 + 0.12 * (hurt / 0.4);
  return cap;
}
