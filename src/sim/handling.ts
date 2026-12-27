// What a motorcycle will do: how hard it pulls, how hard it stops, and how it turns.
//
// A bike has only so much grip, and everything it does comes out of that. The engine
// is limited by it off the line and by its own power from there on, until the air is
// all it can push. And a bike is not steered but leant: the bars ask for so much speed
// across the road, it goes over as far as that takes and no quicker than it can be
// rolled, and what it turns by is the lean. Going round a bend takes some of that
// before the rider has asked for anything, and braking takes some of what is left.

import { BIKE } from './config';
import { clamp } from './mathx';

/**
 * What a lean angle is reckoned against, m/s². More than gravity, as these tyres hold
 * more than tyres do: at the real figure the bike would be lying down.
 */
const UPRIGHT = 16;

/**
 * What the engine pushes with at the back wheel, m/s², with the throttle open. `gain`
 * is what nitrous does for it, and it does a little even where the tyre is the limit:
 * the front is a hand higher off the road.
 */
export const pull = (speed: number, gain = 1): number =>
  Math.min(BIKE.traction * (1 + (gain - 1) * 0.75), (BIKE.power * gain) / Math.max(speed, 1));

/** What the air takes, m/s²: all of that, once it is doing `top`. */
export const drag = (speed: number, top: number): number => (BIKE.power * speed * speed) / (top * top * top);

/** How fast across the road the bars can ask to go, at full lock, in m/s. */
export function steerRate(speed: number): number {
  const n = clamp(speed / BIKE.maxSpeed, 0, 1);
  return BIKE.steerSpeed * (BIKE.steerLowSpeed + (1 - BIKE.steerLowSpeed) * Math.sqrt(n));
}

/**
 * What a bend throws a bike outwards with, m/s². Positive bends go left, and throw you
 * to the right. The long ones out on the open road are cambered to be taken flat out,
 * and the camber carries a share of it; a street corner is flat.
 */
export function thrown(bend: number, speed: number): number {
  const [open, street] = BIKE.camberUntil;
  const flat = clamp((Math.abs(bend) - open) / (street - open), 0, 1);
  return bend * speed * speed * (1 - BIKE.camber * (1 - flat));
}

/** Cornering there is left in the tyres while the brakes are using the rest, m/s². */
export const gripLeft = (grip: number, brake: number): number =>
  grip * Math.sqrt(1 - (BIKE.brakeShare * clamp(brake, 0, 1)) ** 2);

export interface Leaning {
  /** Radians, to the right. */
  lean: number;
  /** Metres a second across the road, to the right, as the road sees it. */
  across: number;
}

/**
 * One step of turning. `bars` is how far over they are, -1 to 1, which asks for so much
 * speed across the road, and `outward` is what the bend throws them out with, m/s².
 * Hands back how far past the grip that is, as a share of it: 0 is holding, and more is
 * running wide.
 */
export function turn(r: Leaning, bars: number, outward: number, grip: number, speed: number, dt: number): number {
  const hurry = BIKE.flick * (BIKE.nudge + (1 - BIKE.nudge) * Math.max(Math.abs(bars) ** 1.5, Math.min(1, Math.abs(r.across) / 5)));
  const ask = clamp((bars * steerRate(speed) - r.across) / BIKE.settle, -hurry, hurry);
  const need = ask - outward;
  const held = clamp(need, -grip, grip);
  const roll = BIKE.roll[0] + (BIKE.roll[1] - BIKE.roll[0]) * clamp(speed / BIKE.maxSpeed, 0, 1);
  r.lean += clamp(Math.atan(held / UPRIGHT) - r.lean, -roll * dt, roll * dt);
  r.across += (UPRIGHT * Math.tan(r.lean) + outward) * dt;
  return Math.max(0, Math.abs(outward) / grip - 1);
}

/** Metres behind somebody at which there is no more of it, and how far to one side. */
const LEE = { length: 32, width: 1.5 };

/** How much of the still air behind other riders and cars somebody is in, 0..1. */
export function draftFor(
  r: { s: number; lateral: number; speed: number },
  others: readonly { s: number; lateral: number; speed: number; dir?: number }[],
): number {
  let most = 0;
  // Below this there is no wind to be out of.
  if (r.speed < 25) return 0;
  for (const o of others) {
    const gap = o.s - r.s;
    if (gap < 2 || gap > LEE.length || (o.dir ?? 1) < 0 || o.speed < r.speed * 0.5) continue;
    const aside = Math.abs(o.lateral - r.lateral);
    if (aside < LEE.width) most = Math.max(most, (1 - gap / LEE.length) * (1 - (aside / LEE.width) ** 2));
  }
  return most;
}

/** The bars, on their way to where the rider wants them. */
export function ease(bars: number, wanted: number, dt: number): number {
  const [over, back] = BIKE.hands;
  const rate = Math.abs(wanted) > Math.abs(bars) && wanted * bars >= 0 ? over : back;
  return bars + clamp(wanted - bars, -rate * dt, rate * dt);
}

/** The lean that holds a bend that throws you out this hard. */
export const leanFor = (outward: number): number => -Math.atan(outward / UPRIGHT);
