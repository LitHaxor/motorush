// The needle on a rev counter nobody ever sees. The engine note is pitched by it
// and the exhaust spits by it, and the two have to agree or a bang comes out of
// an engine that sounds like it is idling.

import { BIKE } from './config';
import { clamp } from './mathx';

const GEARS = 6;
/** Below this, in m/s, the clutch is still slipping. */
const CLUTCH = 9;

/**
 * Revs for a road speed: about 0.25 ticking over, 1 on the red line, and a
 * little past it when nitrous takes the bike beyond what top gear was meant for.
 */
export function revsAt(speed: number, throttle = 0): number {
  const geared = Math.max(0, speed / BIKE.maxSpeed) * GEARS;
  const inGear = geared - Math.min(GEARS - 1, Math.floor(geared));
  const driven = 0.25 + 0.75 * (inGear > 1 ? 1 + (inGear - 1) * 0.15 : inGear);
  // Standing still, the throttle has the engine all to itself.
  const free = clamp(1 - speed / CLUTCH, 0, 1) * clamp(throttle, 0, 1) * 0.9;
  return Math.max(driven, free);
}
