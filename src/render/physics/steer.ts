// Keeping what you see near what the simulation says, without anybody noticing.
//
// The simulation decides how far a rider is thrown and when they are back on
// their bike, because every browser in a race has to agree on that. The physics
// decides what it looks like. Left alone the two drift apart, so while somebody
// is still tumbling they are leaned on, gently, toward where they are going to
// have to be; and whatever is left over they make up on foot.

import * as THREE from 'three';
import { CRASH } from '../../sim/config';
import { clamp } from '../../sim/mathx';
import type { Racer } from '../../sim/types';

/** The most a rider can be doing to save time: holding the throttle down. */
const FASTEST = 1 + CRASH.hustleBonus;

/** As fast as anybody runs back to a motorcycle in full leathers. */
export const TOP_PACE = 7.4;
const STROLL = 1.7;

/** How far along the road a sliding bike will get in the next `t` seconds. */
export const slideDistance = (speed: number, t: number): number =>
  (speed / CRASH.slideDrag) * (1 - Math.exp(-CRASH.slideDrag * Math.max(0, t)));

/** How far the simulation throws somebody who was doing this. */
export const throwDistance = (speed: number): number =>
  clamp(speed * CRASH.throwPerSpeed, CRASH.throwMin, CRASH.throwMax);

/**
 * Seconds until the simulation has the rider with their hands on the bike, if
 * they hurry. On a guest's screen the timers are the host's business and read
 * zero, which is the safe way to be wrong: they set off sooner.
 */
export function timeToBike(r: Racer): number {
  if (r.state !== 'down') return 0;
  const running = r.riderThrow / CRASH.riderRunSpeed;
  switch (r.riderPhase) {
    case 'tumble': return (CRASH.standTime + running) / FASTEST + Math.max(0, r.downTimer);
    case 'standing': return (Math.max(0, r.downTimer) + running) / FASTEST;
    case 'running': return running / FASTEST;
    default: return 0;
  }
}

/** How fast to walk to cover `distance` in `time` without strolling or flying. */
export const paceFor = (distance: number, time: number): number =>
  clamp(distance / Math.max(0.05, time), STROLL, TOP_PACE);

/**
 * Speed to leave the bike at so as to come to rest `distance` down the road,
 * losing it at a steady rate. Never faster than they were going.
 */
export const LOSS = 27;
export const throwSpeed = (distance: number, was: number): number =>
  Math.min(was, Math.sqrt(2 * LOSS * Math.max(0, distance)));

export interface Lean {
  /** Most it may take off something's speed, add to it, and push it sideways. */
  brake: number;
  push: number;
  side: number;
}

const want = new THREE.Vector3();
const along = new THREE.Vector3();

/**
 * The acceleration that would bring something to rest at `offset` from here in
 * `time`, cut down to what can pass for friction. Flat: nothing is ever held up
 * or pulled down.
 */
export function lean(
  offset: THREE.Vector3, velocity: THREE.Vector3, time: number, limit: Lean, out: THREE.Vector3,
): THREE.Vector3 {
  const t = Math.max(0.12, time);
  want.set(offset.x, 0, offset.z).addScaledVector(velocity, -t).multiplyScalar(6 / (t * t));
  want.addScaledVector(velocity, 2 / t).setY(0);

  const speed = Math.hypot(velocity.x, velocity.z);
  if (speed < 0.5) return out.copy(want).clampLength(0, limit.push);
  along.set(velocity.x / speed, 0, velocity.z / speed);
  const forward = want.dot(along);
  want.addScaledVector(along, -forward).clampLength(0, limit.side);
  return out.copy(want).addScaledVector(along, clamp(forward, -limit.brake, limit.push));
}

/**
 * How far a bike is drawn from where the simulation has it, along and across
 * the road, being closed a little each frame. A bike always goes forwards while
 * it is put right: anybody watching would notice one going backwards.
 */
export function closeSlip(slip: { s: number; lateral: number }, speed: number, dt: number): void {
  const gone = Math.exp(-2.1 * dt);
  const most = (slip.s > 0 ? Math.max(1.5, speed * 0.7) : 9) * dt;
  slip.s -= clamp(slip.s * (1 - gone), -most, most);
  slip.lateral -= clamp(slip.lateral * (1 - gone), -4.5 * dt, 4.5 * dt);
  if (Math.abs(slip.s) < 0.01) slip.s = 0;
  if (Math.abs(slip.lateral) < 0.005) slip.lateral = 0;
}
