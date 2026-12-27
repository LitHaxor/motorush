// How fast the road can be ridden, and where to put the bike to do it.
//
// Worked out once from the shape of the road and read by everybody: the rivals
// and the patrol ride to it, traffic drives to a share of it, and the line
// painted ahead of the player is coloured by it. One answer, so what the paint
// says and what the field does never disagree.
//
// It comes from the same sums the handling does (handling.ts). A corner throws a bike
// out with the square of its speed, and the tyres hold it in with what they have and
// no more, so for every corner there is a speed past which there is no holding it. The
// pace is a little under that, carried back up the road by how hard a bike can brake.

import { BIKE, TRACK } from './config';
import { drag, steerRate, thrown } from './handling';
import type { Track } from './track';

export const PACE = {
  /** Share of full lock a corner is taken with. The rest is for putting it right. */
  lock: 0.83,
  /** And of what the tyres will take, before they let go. */
  grip: 0.74,
  /** Braking the pace allows for, in the dry. A bike can do a third better in a panic. */
  brake: 11,
  /** Quick enough to mean "as fast as it will go", nitrous and downhill included. */
  flat: 110,
  /** Nothing is ever slower than this: it is a corner, not a car park. */
  crawl: 12,
  /** How far either side of the middle of the lanes the line may swing. */
  swing: 3.1,
};

/** The average of `values` over a window centred on each, twice over, so it is smooth. */
function smoothed(values: Float64Array, window: number): Float64Array {
  let from = values;
  for (let pass = 0; pass < 2; pass++) {
    const out = new Float64Array(from.length);
    let sum = 0;
    for (let i = -window; i < from.length + window; i++) {
      if (i + window < from.length) sum += from[i + window]!;
      if (i - window - 1 >= 0) sum -= from[i - window - 1]!;
      if (i >= 0 && i < from.length) out[i] = sum / (window * 2 + 1);
    }
    from = out;
  }
  return from;
}

export class Pace {
  private readonly line: Float64Array;
  private readonly corner: Float64Array;
  private readonly target: Float64Array;
  /** The same for anybody coming the other way, who meets each corner's far end first. */
  private readonly against: Float64Array;

  constructor(private readonly track: Track) {
    const { step, curvatures } = track;
    const n = curvatures.length;

    // Out, in, out again. The bend against the bend averaged over a longer
    // stretch says which part of the corner this is: less than the average on
    // the way in, so stand wide, and more than it at the apex, so cut in.
    const near = smoothed(curvatures, Math.round(12 / step));
    const wide = smoothed(curvatures, Math.round(46 / step));
    let swing: Float64Array = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const tight = (near[i]! - wide[i]!) * 130 + near[i]! * 80;
      swing[i] = (PACE.swing * tight) / Math.sqrt(1 + tight * tight);
    }
    swing = smoothed(swing, Math.round(13 / step));
    this.line = Float64Array.from(swing, (by, i) => track.laneAt(TRACK.halfWidth / 2, i * step) - by);

    this.corner = new Float64Array(n);
    this.target = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const j = Math.min(n - 2, Math.max(1, i));
      const across = (this.line[j + 1]! - this.line[j - 1]!) / (2 * step);
      this.corner[i] = this.fastest(i * step, across);
    }
    // Backwards up the road: no faster here than leaves room to slow for there.
    // The air does a good deal of the braking up at the top end.
    const slows = (v: number): number => PACE.brake * track.grip + 0.8 * drag(v, BIKE.maxSpeed);
    let ahead: number = PACE.flat;
    for (let i = n - 1; i >= 0; i--) {
      ahead = Math.min(this.corner[i]!, Math.sqrt(ahead * ahead + 2 * slows(ahead) * step));
      this.target[i] = ahead;
    }
    this.against = new Float64Array(n);
    ahead = PACE.flat;
    for (let i = 0; i < n; i++) {
      ahead = Math.min(this.corner[i]!, Math.sqrt(ahead * ahead + 2 * slows(ahead) * step));
      this.against[i] = ahead;
    }
  }

  /** The most speed at which the tyres can still hold the line here. */
  private fastest(s: number, across: number): number {
    const at = this.track.sampleAt(s).curvature;
    const round = this.track.stretch(s, this.lineAt(s));
    const bend = Math.abs(at / round);
    const spare = (v: number): boolean =>
      thrown(bend, v) <= BIKE.grip * this.track.grip * PACE.grip
      && Math.abs((across * v) / round) <= PACE.lock * steerRate(v);
    if (spare(PACE.flat)) return PACE.flat;
    let low: number = PACE.crawl;
    let high: number = PACE.flat;
    for (let i = 0; i < 14; i++) {
      const mid = (low + high) / 2;
      if (spare(mid)) low = mid;
      else high = mid;
    }
    return low;
  }

  private read(field: Float64Array, s: number): number {
    const { i, t } = this.track.indexAt(s);
    return field[i]! + (field[i + 1]! - field[i]!) * t;
  }

  /** Where the line runs, as a lateral offset. On our own side of the road. */
  lineAt(s: number): number {
    return this.read(this.line, s);
  }

  /** The speed the corner at `s` can be taken at, if it is a corner. */
  cornerAt(s: number): number {
    return this.read(this.corner, s);
  }

  /** The speed to be doing at `s`, allowing for whatever is coming. */
  speedAt(s: number, dir: 1 | -1 = 1): number {
    return this.read(dir > 0 ? this.target : this.against, s);
  }
}
