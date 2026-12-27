// Per-racer motion integration: what the engine, the air, the hill and the bend do to a
// bike in a sixtieth of a second, and what it runs into. The bike itself is handling.ts.

import { HOP, BIKE, CRASH, HEALTH, NITROUS, POLICE, RING, TRACK } from './config';
import type { Car } from './types';
import { gearFor } from './engine';
import { drag, ease, gripLeft, pull, thrown, turn } from './handling';
import { clamp, damp } from './mathx';
import { tickNitrous } from './nitrous';
import { isBoosting, isRiding, knockDown, remount, damageRacer, speedCap } from './racer';
import type { Track } from './track';
import type { Racer, RacerInput, SimEvent } from './types';

const GRAVITY = 9.81;

/**
 * Stand-in "vehicle" for a barrier scrape, so the event carries the same shape
 * as a scrape against traffic and the renderer needs no special case.
 */
const BARRIER: Car = {
  id: -1,
  s: 0,
  lateral: 0,
  speed: 0,
  dir: 1,
  type: { key: 'barrier', length: 1, width: 0.2, height: 0.9, weight: 0 },
  color: 0x9aa0a6,
  laneIndex: 0,
  active: false,
  swerve: 0,
  swervePhase: 0,
  cruise: 0,
  brake: 0,
};

export const NEUTRAL_INPUT: Readonly<RacerInput> = Object.freeze({
  throttle: 0,
  brake: 0,
  steer: 0,
  attackLeft: false,
  attackRight: false,
  nitrous: false,
});

export interface StepContext {
  raceDistance?: number;
  elapsed?: number;
  /** The traffic, so that nobody is stood back up in front of it. */
  cars?: readonly Car[];
}

function tickTimers(r: Racer, dt: number): void {
  r.attackCooldown = Math.max(0, r.attackCooldown - dt);
  r.weaponTimer = Math.max(0, r.weaponTimer - dt);
  if (r.weaponTimer === 0 && r.weapon !== 'fist') r.weapon = 'fist';
  r.boostTimer = Math.max(0, r.boostTimer - dt);
  r.stagger = Math.max(0, r.stagger - dt);
  if (r.stagger === 0) r.staggerPush = 0;
  r.sinceDamage += dt;
  r.bumpCooldown = Math.max(0, r.bumpCooldown - dt);
  r.scrapeCooldown = Math.max(0, r.scrapeCooldown - dt);
  r.bogged = Math.max(0, r.bogged - dt);
  if (r.attackTimer > 0) r.attackTimer = Math.max(0, r.attackTimer - dt);
}

function regenerate(r: Racer, dt: number): void {
  if (r.sinceDamage > HEALTH.regenDelay && r.health > 0) {
    r.health = Math.min(r.maxHealth, r.health + HEALTH.regenRate * dt);
  }
}

/** Straight up, then gravity takes it back. Whoever is, or is not, on it. */
function stepHop(r: Racer, dt: number): void {
  if (r.hop <= 0 && r.hopVel <= 0) return;
  r.hopVel -= HOP.gravity * dt;
  r.hop += r.hopVel * dt;
  if (r.hop <= 0) {
    r.hop = 0;
    r.hopVel = 0;
  }
}

/**
 * Against something at a roundabout, or the rail of a corner, which costs speed and
 * never the bike. See `RING`.
 * `away` is which way is clear of it.
 */
function touchRing(r: Racer, track: Track, away: number, events: SimEvent[]): void {
  // Up in the air there is nothing to touch until they come down.
  if (r.hop > 0 || r.speed < RING.jumpFrom) return;
  if (away > 0 && track.roundMiddle(r.s)) {
    const [least, more, most] = RING.launch;
    r.hopVel = Math.min(most, least + more * r.speed);
    r.speed = Math.min(r.speed * RING.keeps, RING.landing);
    r.bogged = RING.bogged;
    events.push({ type: 'jump', racer: r });
    return;
  }
  if (r.scrapeCooldown > 0) return;
  r.scrapeCooldown = CRASH.scrapeInterval;
  r.speed = Math.min(r.speed * RING.keeps, RING.most);
  r.bogged = RING.bogged;
  events.push({ type: 'scrape', racer: r, car: BARRIER, fatal: false });
}

/**
 * A bike on its side goes straight on, whatever the road does. Out of a bend by
 * the outside, that is, until it meets what is along the edge there; and it is
 * kept off the islands in the middle, which are where nobody can get back on.
 */
function slide(r: Racer, track: Track, dt: number): void {
  const round = track.stretch(r.s, r.lateral);
  const on = r.s + (r.speed * dt) / round;
  r.lateral += track.carry(r.s, on, r.lateral);
  r.lateral += (track.curvatureAt(r.s) / round) * r.speed * r.speed * CRASH.slideWide * dt;
  r.s = on;
  if (track.isBlocked(r.lateral, r.s)) {
    r.lateral = Math.sign(r.lateral || 1) * track.clearOfMiddle(r.s);
  } else if (track.isOutOfBounds(r.lateral, r.s)) {
    r.lateral = track.clampLateral(r.lateral, r.s);
  } else {
    return;
  }
  r.speed = damp(r.speed, 0, CRASH.slideGrind, dt);
}

/**
 * Everything about a rider that runs on the clock rather than on the road.
 *
 * Apart from the motion because a rider on another machine moves their own bike
 * and says where it is, and is not integrated here at all - but their punch
 * still has to land, their club wear out and their tank fill, and those are
 * counted here.
 */
export function tickRider(r: Racer, input: Readonly<RacerInput>, dt: number): void {
  r.shifting = Math.max(0, r.shifting - dt);
  const gear = gearFor(r.speed, r.gear);
  if (gear > r.gear) r.shifting = BIKE.shift;
  r.gear = gear;
  tickTimers(r, dt);
  regenerate(r, dt);
  // The brake shuts the valve: nobody means both.
  tickNitrous(r, input.nitrous && !(input.brake > 0.2), dt);
}

/**
 * Advance one racer by `dt`. Returns events (crashes etc.) so the caller can
 * drive audio/FX without the sim knowing anything about them.
 */
export function stepRacer(
  r: Racer,
  track: Track,
  input: Readonly<RacerInput>,
  dt: number,
  ctx: StepContext = {},
): SimEvent[] {
  const events: SimEvent[] = [];
  tickRider(r, input, dt);

  if (r.state === 'down') {
    // The bike carries its speed down the road and bleeds it off slowly, so a
    // fast get-off scatters bike and rider a long way.
    stepHop(r, dt);
    r.speed = damp(r.speed, 0, CRASH.slideDrag, dt);
    // Even sliding on your back, a hill still has an opinion.
    r.speed = Math.max(0, r.speed - GRAVITY * track.slopeAt(r.s) * BIKE.slopeFactor * dt);
    slide(r, track, dt);
    // Over the rail is one thing. Over the parapet of a bridge is another.
    if (track.bridgeAt(r.s) > 0.5) {
      r.riderLateralThrow = clamp(
        r.riderLateralThrow, 0.4 - track.limitAt(r.s, -1) - r.lateral, track.limitAt(r.s, 1) - 0.4 - r.lateral,
      );
    }

    // Holding the throttle hurries every stage of getting going again.
    const hustle = 1 + clamp(input.throttle ?? 0, 0, 1) * CRASH.hustleBonus;

    switch (r.riderPhase) {
      case 'tumble':
        // Down and sliding. How far is set by the crash speed, not by luck.
        r.riderThrow = damp(r.riderThrow, r.riderThrowTarget, 5, dt);
        r.downTimer -= dt;
        if (r.downTimer <= 0) {
          r.riderPhase = 'standing';
          r.downTimer = CRASH.standTime;
        }
        break;

      case 'standing':
        // Picking yourself up off the tarmac.
        r.downTimer -= dt * hustle;
        if (r.downTimer <= 0) r.riderPhase = 'running';
        break;

      case 'running':
        // Back to the bike on foot.
        r.riderThrow -= CRASH.riderRunSpeed * hustle * dt;
        r.riderLateralThrow = damp(r.riderLateralThrow, 0, 3 * hustle, dt);
        if (r.riderThrow <= 0.05) {
          r.riderThrow = 0;
          r.riderLateralThrow = 0;
          r.riderPhase = 'lifting';
          r.downTimer = CRASH.liftTime;
        }
        break;

      case 'lifting':
        // Hauling it back onto two wheels.
        r.downTimer -= dt * hustle;
        if (r.downTimer <= 0) {
          r.riderPhase = 'mounting';
          r.downTimer = CRASH.mountTime;
        }
        break;

      case 'mounting':
        // Leg over, and away.
        r.downTimer -= dt * hustle;
        if (r.downTimer <= 0) {
          remount(r, track, ctx.cars);
          events.push({ type: 'remount', racer: r });
        }
        break;
    }
    return events;
  }

  if (r.state === 'busted') {
    r.speed = damp(r.speed, 0, 3, dt);
    r.s += (r.speed * dt) / track.stretch(r.s, r.lateral);
    return events;
  }

  if (r.state === 'finished') {
    // Roll out past the line rather than stopping dead on it.
    r.speed = damp(r.speed, 0, 0.9, dt);
    r.s += (r.speed * dt) / track.stretch(r.s, r.lateral);
    r.lean = damp(r.lean, 0, 6, dt);
    r.wheelAngle += (r.speed / 0.33) * dt;
    return events;
  }

  if (!isRiding(r)) return events;

  const cap = speedCap(r, track);
  // Lighting it is opening it: a thumb that slides off GAS onto NOS is asking
  // for more, not for none.
  const throttle = r.firing ? 1 : clamp(input.throttle ?? 0, 0, 1);
  const brake = clamp(input.brake ?? 0, 0, 1);
  const steer = clamp(input.steer ?? 0, -1, 1);

  // --- longitudinal ---------------------------------------------------
  // Whatever caps it short of what the engine could do, being off the tarmac or half
  // off the bike, is nothing to do with the air, so past that it is the ordinary road's.
  const open = BIKE.maxSpeed * r.speedScale * (isBoosting(r) ? BIKE.boostMultiplier : 1);
  const top = r.speed < cap ? cap : Math.max(cap, open);
  const pulling = throttle
    * (r.shifting > 0 ? BIKE.shiftPull : 1) * (r.bogged > 0 ? RING.pull : 1);
  if (r.speed < cap * (1 + (BIKE.towed - 1) * r.draft)) {
    r.speed += pulling * pull(r.speed, r.firing ? NITROUS.accelGain : 1) * dt;
  }
  r.speed -= drag(r.speed, top) * (1 - BIKE.tow * r.draft) * dt;
  if (throttle < 0.05) r.speed -= BIKE.engineBrake * dt;
  if (brake > 0) r.speed -= BIKE.brakes * (r.kind === 'cop' ? POLICE.brakes : 1) * track.grip * brake * dt;
  r.speed = Math.max(0, r.speed);

  // Gravity along the road. Climbs bleed speed, descents give it back, which
  // makes the hills something you ride rather than just look at.
  const slope = track.slopeAt(r.s);
  r.speed -= GRAVITY * slope * BIKE.slopeFactor * dt;

  // A descent can carry you past the normal cap, but only so far.
  const ceiling = (slope < 0 ? cap * BIKE.downhillOverspeed : cap * 1.02) * (1 + (BIKE.towed - 1) * r.draft);
  // Coming down off a burn takes a second or two, even with a fist in the ribs on
  // the way.
  const burnt = r.nitrousRest < NITROUS.overrun && !track.isOffRoad(r.lateral, r.s);
  const shed = (burnt ? NITROUS.bleed : BIKE.scrub) * dt;
  r.speed = Math.max(0, r.speed > ceiling ? Math.max(ceiling, r.speed - shed) : r.speed);
  if (r.speed > r.bestSpeed) r.bestSpeed = r.speed;

  // --- lateral ---------------------------------------------------------
  // A median opening ahead pushes the carriageways apart, and a roundabout
  // squeezes ours to one side. Carry the rider with their lane, or the island
  // simply appears underneath someone who never moved - they lose grip and start
  // throwing up dust in the middle of what, a moment ago, was their lane.
  r.lateral += track.carry(
    r.s, r.s + (r.speed * dt) / track.stretch(r.s, r.lateral), r.lateral,
  );

  // The hop from clipping somebody. Purely vertical - it does not steer the
  // bike, it just makes the moment read as running a person over rather than
  // driving through a ghost.
  stepHop(r, dt);

  // The bend as it is out here rather than in the middle of the road: gentler
  // round the outside, tighter round the inside, and that much further or
  // nearer to the other end of it.
  const round = track.stretch(r.s, r.lateral);
  const curvature = track.curvatureAt(r.s) / round;
  const outward = thrown(curvature, r.speed);
  if (r.hop > 0) {
    // Nothing to lean on. It goes on the way it was going, while the road goes round.
    r.across += outward * 0.4 * dt;
  } else {
    const grip = gripLeft(BIKE.grip * track.grip * (track.isOffRoad(r.lateral, r.s) ? BIKE.dirt : 1), brake);
    // A key is all or nothing, so somebody has to have hands. The rivals ask for as much
    // as they want to begin with.
    r.bars = r.kind === 'player' ? ease(r.bars, steer, dt) : steer;
    r.slide = turn(r, r.bars, outward, grip, r.speed, dt);
    r.speed = Math.max(0, r.speed - Math.min(1, r.slide) * BIKE.slideDrag * dt);
  }
  let dx = r.across * dt;
  dx += r.staggerPush * dt;
  if (track.isOffRoad(r.lateral, r.s)) {
    // Dirt grabs the front wheel and wanders. Deterministic wobble keyed off `s`.
    dx += Math.sin(r.s * 0.9 + r.id * 3.1) * BIKE.offroadRumble * dt;
  }
  r.lateral += dx;
  r.staggerPush = damp(r.staggerPush, 0, 5, dt);

  // Into something solid: whatever is built down the middle of a split, or the
  // barrier at the very edge of the corridor.
  const middle = track.isBlocked(r.lateral, r.s);
  if (middle || track.isOutOfBounds(r.lateral, r.s)) {
    // Back the way they came, which is always to the side that is clear.
    const away = middle ? Math.sign(r.lateral || 1) : -track.sideOf(r.lateral, r.s);
    r.lateral = middle ? away * track.clearOfMiddle(r.s) : track.clampLateral(r.lateral, r.s);
    // It is not going that way any more.
    if (r.across * away < 0) r.across = 0;
    // A barrier is a glance off something designed to deflect you. An island in
    // town is a building, and throws you rather than dropping you.
    const building = middle && !track.barrierAt(r.s);

    // Or round a corner, short of really having it coming.
    const corner = !middle && r.speed < CRASH.cornerCrashSpeed
      && Math.max(Math.abs(track.curvatureAt(r.s)), Math.abs(track.curvatureAt(r.s - 25))) > 1 / 70;
    if (track.ringAt(r.s) || corner) {
      touchRing(r, track, away, events);
    } else if (r.speed > CRASH.barrierCrashSpeed) {
      const fatal = damageRacer(r, HEALTH.barrierDamage * (building ? 1.6 : 1));
      if (knockDown(r, building ? 1 : 0.85)) {
        events.push({ type: 'crash', racer: r, cause: 'barrier', fatal });
      }
      return events;
    } else {
      // Slow enough to just scrape along it: lose speed, get nudged back onto
      // the road, stay on two wheels. Rate-limited, or grinding along a rail
      // re-damages you sixty times a second and kills you at walking pace.
      //
      // Deliberately does NOT return: falling through to the odometry below is
      // what lets a rider pinned against the barrier pull away again. Returning
      // here left them accelerating on the spot, unable to get going at all.
      r.staggerPush = away * 2.2;
      if (r.scrapeCooldown <= 0) {
        r.scrapeCooldown = CRASH.scrapeInterval;
        r.speed *= 0.72;
        const fatal = damageRacer(r, HEALTH.scrapeDamage * 0.3);
        events.push({ type: 'scrape', racer: r, car: BARRIER, fatal });
        if (fatal) {
          knockDown(r, 0.5);
          return events;
        }
      }
    }
  }

  // --- pose + odometry --------------------------------------------------
  r.wheelAngle += (r.speed / 0.33) * dt;
  r.s += (r.speed * dt) / round;

  // --- finish line -------------------------------------------------------
  const finishAt = ctx.raceDistance ?? TRACK.raceDistance;
  if (r.s >= finishAt) {
    r.state = 'finished';
    r.finishTime = ctx.elapsed ?? 0;
    events.push({ type: 'finish', racer: r });
  }

  return events;
}
