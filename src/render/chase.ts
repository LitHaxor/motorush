// The camera behind the bike, as far as it can be worked out without a picture.

import * as THREE from 'three';
import { clamp, damp } from '../sim/mathx';

/** How quickly it follows across the road, per second: on a straight, and in a corner. */
const RATE = { open: 3.4, bend: 10 };
/** Bends gentler than the first, per metre, are straight; tighter than the second, corners. */
const BEND = { from: 1 / 150, to: 1 / 40 };
/**
 * Further than this sideways between two pictures was not steered. Full lock is a
 * quarter of a metre, and running wide out of a corner flat out is less than two.
 */
const PUT = 2.5;
/** Radians the bike may be off the middle of the picture. */
const MOST = 0.21;

export class Chase {
  /** Where the camera is across the road, once there is anybody to follow. */
  lateral = 0;
  private last: number | null = null;

  reset(): void {
    this.last = null;
  }

  /**
   * On a frame, after somebody who is `lateral` across a road that bends this much.
   *
   * Goes with them when they are moved rather than ridden: where a split opens under a
   * rider the track puts them out of the island in one step, and to follow at the usual
   * rate would be a lurch and a third of a second of catching up. It is them having
   * moved that says so. Going by how far behind it was itself, the camera jumped
   * whenever somebody rode across the road faster than it could follow.
   */
  follow(lateral: number, bend: number, dt: number): number {
    const was = this.last ?? lateral;
    if (this.last === null) this.lateral = lateral;
    else if (Math.abs(lateral - was) > PUT) this.lateral += lateral - was;
    this.last = lateral;
    const tight = clamp((Math.abs(bend) - BEND.from) / (BEND.to - BEND.from), 0, 1);
    this.lateral = damp(this.lateral, lateral, RATE.open + (RATE.bend - RATE.open) * tight, dt);
    return this.lateral;
  }
}

/**
 * Point the camera at the road ahead, but not so far round a bend that the bike is left
 * at the side of the picture. Changes `look`, and hands it back.
 */
export function keepInView(eye: THREE.Vector3, bike: THREE.Vector3, look: THREE.Vector3): THREE.Vector3 {
  const x = look.x - eye.x;
  const z = look.z - eye.z;
  const to = Math.atan2(bike.x - eye.x, bike.z - eye.z);
  let off = Math.atan2(x, z) - to;
  if (off > Math.PI) off -= Math.PI * 2;
  else if (off < -Math.PI) off += Math.PI * 2;
  const reach = Math.hypot(x, z);
  const angle = to + MOST * Math.tanh(off / MOST);
  look.x = eye.x + Math.sin(angle) * reach;
  look.z = eye.z + Math.cos(angle) * reach;
  return look;
}
