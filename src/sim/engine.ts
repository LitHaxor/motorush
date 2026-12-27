// The gearbox, and the needle on a rev counter nobody ever sees. The engine note is
// pitched by it and the exhaust spits by it, and the two have to agree or a bang comes
// out of an engine that sounds like it is idling.

import { clamp } from './mathx';

/** What each gear is good for before the red line, in m/s. */
const TOPS = [28, 40, 51, 60, 67, 74];
/** Below this, in m/s, the clutch is still slipping. */
const CLUTCH = 9;

/**
 * The gear for a road speed, coming from `gear`. Up on the red line, and down again
 * only once well below the last change, or a bike sitting at one speed would hunt
 * between the two.
 */
export function gearFor(speed: number, gear = 1): number {
  let g = clamp(Math.round(gear), 1, TOPS.length);
  while (g < TOPS.length && speed > TOPS[g - 1]! * 0.985) g++;
  while (g > 1 && speed < TOPS[g - 2]! * 0.84) g--;
  return g;
}

/**
 * Revs for a road speed: about 0.25 ticking over, 1 on the red line, and a little past
 * it when nitrous takes the bike beyond what top gear was meant for.
 */
export function revsAt(speed: number, throttle = 0, gear = gearFor(speed)): number {
  const driven = clamp(speed / TOPS[gear - 1]!, 0.25, 1.15);
  // Standing still, the throttle has the engine all to itself.
  const free = clamp(1 - speed / CLUTCH, 0, 1) * clamp(throttle, 0, 1) * 0.9;
  return Math.max(driven, free);
}
