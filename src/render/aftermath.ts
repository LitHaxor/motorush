// Being beaten once too often: how the last of it is filmed.
//
// Out of the chase and down on to the road beside them as they come to rest, the bike
// burning behind, and then up, and up, looking down at somebody lying in the road.
// Only where the camera is and how fast time goes. What there is to look at is the
// crash, which is being worked out as it happens like any other.

import * as THREE from 'three';
import { clamp, damp } from '../sim/mathx';
import type { Cast, Ending } from './endings';

/**
 * When things happen, in seconds by the clock and not by the film. The first two are
 * from the blow, and the rest from when they have come to rest: nobody can say how long
 * that will be, and to get down beside somebody still tumbling is to be hit by them.
 */
export const AFTERMATH = {
  /** The tank goes up. */
  blast: 0.45,
  /** Long enough to wait for anybody to stop. */
  latest: 3.7,
  /** Down on the road beside them, */
  down: 0.9,
  /** and off it again. */
  rise: 1.5,
  /** The word lands. */
  stamp: 1.9,
  /** As high as it goes, and how high that is, in metres over them. */
  top: 4.9,
  height: 13,
  /** Time for the results. */
  seconds: 5.2,
};

/** Metres from them on the way down, when it gets there, and by the top. */
const RADIUS = [5, 2.4, 0.9] as const;
/** And over them, until it goes up. */
const HEIGHT = [1.6, 0.38] as const;
/** Radians a second it turns over them. */
const TURN = 0.13;
/** Ways round to look from if the best is the wrong side of a rail, in radians. */
const AROUND = [0, 0.45, -0.45, 0.9, -0.9, 1.4, -1.4, 2, -2, 2.6, -2.6, Math.PI];

const ease = (from: number, to: number, t: number): number => {
  const x = clamp((t - from) / (to - from), 0, 1);
  return x * x * (3 - 2 * x);
};
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** How fast the world goes by, `t` seconds after the blow. */
export const slowness = (t: number): number => mix(0.3, 1, ease(1, 2.2, t));

/** Slower than this, in m/s, and they have stopped. */
const STILL = 1.8;

export type Stage = 'falling' | 'lying' | 'said' | 'over';

export class Aftermath implements Ending {
  private t = 0;
  /** When they stopped, and how long they had looked like it. */
  private landed: number | null = null;
  private still = 0;
  private angle: number | null = null;
  private readonly centre = new THREE.Vector3();
  private readonly was = new THREE.Vector3();
  private readonly out = { at: new THREE.Vector3(), look: new THREE.Vector3() };

  /** `eye` is where the camera is now. */
  constructor(private readonly eye: THREE.Vector3) {}

  get seconds(): number {
    return this.t;
  }

  get pace(): number {
    return slowness(this.t);
  }

  /** How far it has got. */
  get stage(): Stage {
    if (this.landed === null) return 'falling';
    const since = this.t - this.landed;
    return since < AFTERMATH.stamp ? 'lying' : since < AFTERMATH.seconds ? 'said' : 'over';
  }

  /**
   * On by `dt` of real time. `isOpen` says whether there is anything but road at a
   * point on the map: the far side of a rail is no place to put a camera down.
   */
  film(
    { body, bike, isOpen }: Pick<Cast, 'body' | 'bike' | 'isOpen'>, dt: number,
  ): { at: THREE.Vector3; look: THREE.Vector3 } {
    const { centre } = this;
    this.t += dt;
    const { t } = this;
    if (this.angle === null) {
      centre.copy(body);
      this.was.copy(body);
    } else centre.lerp(body, 1 - Math.exp(-12 * dt));
    if (this.landed === null) {
      const pace = dt > 0 ? body.distanceTo(this.was) / dt : 0;
      // Not at the top of the throw, nor before there has been one.
      this.still = pace < STILL && t > 1 ? this.still + dt : 0;
      if (this.still > 0.12 || t > AFTERMATH.latest) this.landed = t;
    }
    this.was.copy(body);
    const since = this.landed === null ? -1 : t - this.landed;

    // From the side of them away from the bike, so that it is behind them. Made up its
    // mind by the time it is down there, or it would swing about at their feet.
    if (this.angle === null || since < 0.3) {
      const best = Math.atan2(centre.x - bike.x, centre.z - bike.z);
      const turn = AROUND.find((a) => isOpen(centre.x + Math.sin(best + a) * RADIUS[1], centre.z + Math.cos(best + a) * RADIUS[1])) ?? 0;
      const want = best + turn;
      if (this.angle === null) this.angle = want;
      else {
        const off = Math.atan2(Math.sin(want - this.angle), Math.cos(want - this.angle));
        this.angle = damp(this.angle, this.angle + off, 5, dt);
      }
    }
    const angle = this.angle + Math.max(0, since - AFTERMATH.rise) * TURN;
    const down = ease(0, AFTERMATH.down, since);
    const up = ease(AFTERMATH.rise, AFTERMATH.top, since);
    const radius = mix(mix(RADIUS[0], RADIUS[1], down), RADIUS[2], up);
    const height = mix(mix(HEIGHT[0], HEIGHT[1], down), AFTERMATH.height, up);

    const { at, look } = this.out;
    at.set(centre.x + Math.sin(angle) * radius, centre.y + height, centre.z + Math.cos(angle) * radius);
    at.lerpVectors(this.eye, at, ease(0, 1.4, t));
    look.copy(centre);
    look.y += 0.15 * (1 - up);
    return this.out;
  }
}
