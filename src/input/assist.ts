// What an arrow key means in a corner, and a hand on the brake for whoever wants one.
//
// The bike holds a bend by itself up to what its tyres will take, so the bars only say
// where across the road to be. On a straight that is just right. In a corner it is a
// trap: anybody would hold the arrow the way the road is going, and all that asked for
// was to be put into the rail on the inside of it, at ten metres a second.
//
// So in a corner the arrow into it takes you round on the inside of your own half, and
// no further. Letting go lets the bike run out towards the outside, and the other arrow
// takes it there. None of it is anything the rider could not have done with the bars, so
// nothing the race is run on needs to know that it was done for them.

import { PACE } from '../sim/pace';
import { clamp } from '../sim/mathx';
import { steerRate } from '../sim/handling';
import type { Track } from '../sim/track';
import type { Racer, RacerInput } from '../sim/types';

/** Bends gentler than the first, per metre, are the open road; past the second, a corner. */
const BEND = [1 / 110, 1 / 55] as const;
/** Seconds ahead it is all looked at, which is about how long a bike takes to go over. */
const AHEAD = 0.18;
/** Metres kept from the edge of your half, on the inside of the corner and the outside. */
const MARGIN = { inside: 1.7, outside: 1.6 };
/** How hard it goes for where it is going: metres a second across for each metre off. */
const KEEN = 2.4;

export interface Help {
  /** Brake for corners. The bars are always seen to. */
  brakes: boolean;
}

/** What to do about what is being held, for this rider and where they are. */
export function assist(input: Readonly<RacerInput>, r: Readonly<Racer>, track: Track, { brakes }: Help): RacerInput {
  if (r.state !== 'ride') return { ...input };
  const out = { ...input };
  const s = r.s + r.speed * AHEAD;
  const bend = track.curvatureAt(s);
  const corner = clamp((Math.abs(bend) - BEND[0]) / (BEND[1] - BEND[0]), 0, 1);
  if (corner > 0 && r.hop === 0) {
    out.steer = input.steer + (cornering(input.steer, r, track, s, bend) - input.steer) * corner;
  }
  if (brakes) slow(out, r, track);
  return out;
}

/** Where across the road this arrow means, and the bars that get there. */
function cornering(steer: number, r: Readonly<Racer>, track: Track, s: number, bend: number): number {
  const way = -Math.sign(bend);
  const inner = track.innerAt(s);
  // Whichever half they are on. Nobody is brought back over by a corner.
  const wrong = r.lateral < inner - 1.5 && track.edgeAt(s, -1) > 3;
  const left = wrong ? -track.edgeAt(s, -1) : inner;
  const right = wrong ? -inner : track.edgeAt(s, 1);
  const [inside, outside] = way > 0
    ? [right - MARGIN.inside, left + MARGIN.outside]
    : [left + MARGIN.inside, right - MARGIN.outside];
  // Into it is the inside, nothing at all is most of the way out, and the other arrow
  // is all of it.
  const into = clamp(steer * way, -1, 1);
  const share = into > 0 ? 0.62 * (1 - into) : 0.62 - 0.38 * into;
  const want = inside + (outside - inside) * share;
  return clamp(((want - r.lateral) * KEEN) / steerRate(r.speed), -1, 1);
}

/** Off the gas and on the brakes, in time for whatever is coming. */
function slow(out: RacerInput, r: Readonly<Racer>, track: Track): void {
  const want = track.pace.speedAt(r.s + r.speed * 0.1);
  if (want >= PACE.flat) return;
  const over = r.speed - want;
  if (over <= 0) return;
  out.throttle = 0;
  out.nitrous = false;
  out.brake = Math.max(out.brake, clamp(over / 3, 0, 1));
}
