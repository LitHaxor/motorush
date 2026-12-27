// The last few seconds of a race, on film: over the line, or in the hands of the law.
// Being beaten has a file of its own.
//
// Only where the camera is, how fast time goes and when the word lands. Each starts from
// wherever the chase had got to and is one shot from there.

import * as THREE from 'three';
import { clamp } from '../sim/mathx';
import type { Stage } from './aftermath';

/** Everybody in it, and what is round about them. */
export interface Cast {
  /** Whoever this screen belongs to, and their bike. */
  body: THREE.Vector3;
  bike: THREE.Vector3;
  /** The patrol, if there is one near enough to be in the picture. */
  cop: THREE.Vector3 | null;
  /** Whether there is only road at a point on the map. */
  isOpen(x: number, z: number): boolean;
  /** So far along the road from them, across it and up from it. */
  ahead(along: number, across: number, up: number, out: THREE.Vector3): THREE.Vector3;
}

export interface Ending {
  readonly stage: Stage;
  readonly seconds: number;
  /** How fast the world goes by. */
  readonly pace: number;
  film(cast: Cast, dt: number): { at: THREE.Vector3; look: THREE.Vector3 };
}

const ease = (from: number, to: number, t: number): number => {
  const x = clamp((t - from) / (to - from), 0, 1);
  return x * x * (3 - 2 * x);
};
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

abstract class Shot implements Ending {
  protected t = 0;
  protected readonly out = { at: new THREE.Vector3(), look: new THREE.Vector3() };
  /** When the word lands and when it is over, in seconds by the clock. */
  protected abstract readonly says: number;
  protected abstract readonly ends: number;

  constructor(protected readonly eye: THREE.Vector3) {}

  get seconds(): number {
    return this.t;
  }

  get stage(): Stage {
    return this.t < this.says ? 'falling' : this.t < this.ends ? 'said' : 'over';
  }

  abstract get pace(): number;
  protected abstract shoot(cast: Cast): void;

  film(cast: Cast, dt: number): { at: THREE.Vector3; look: THREE.Vector3 } {
    this.t += dt;
    this.shoot(cast);
    return this.out;
  }
}

/** Over the line: out in front of them, looking back, a quarter as fast as it was. */
export class Flag extends Shot {
  protected readonly says = 2.1;
  protected readonly ends = 5;
  private readonly spot = new THREE.Vector3();

  get pace(): number {
    return mix(1, 0.24, ease(0, 0.25, this.t)) + 0.5 * ease(3.4, 5, this.t);
  }

  protected shoot({ body, ahead }: Cast): void {
    const { t } = this;
    const { at, look } = this.out;
    const drift = ease(0.6, 5.4, t);
    ahead(mix(7.4, 5.6, drift), mix(-2.6, 2.1, drift), mix(0.75, 1.35, drift), this.spot);
    // Round the side of them to get there, and not over their heads.
    const over = ease(0, 1.25, t);
    const round = Math.sin(over * Math.PI) * 3.4;
    at.lerpVectors(this.eye, this.spot, over);
    ahead(0, -round, 0, this.spot);
    at.x += this.spot.x - body.x;
    at.z += this.spot.z - body.z;
    look.copy(body);
    look.y += 0.15;
  }
}

/**
 * Under arrest: low behind the patrol and its lights, looking past them at whoever has
 * their hands up, and then slowly round the two of them. A cut to it, and not a move:
 * the chase was up the road from here.
 */
export class Arrest extends Shot {
  protected readonly says = 2.6;
  protected readonly ends = 6;
  private from: number | null = null;
  private way = 1;
  private far = 0;

  get pace(): number {
    return mix(0.45, 1, ease(0.6, 1.8, this.t));
  }

  protected shoot({ body, bike, cop, isOpen }: Cast): void {
    const { t } = this;
    const { at, look } = this.out;
    const near = cop && cop.distanceTo(body) < 14 ? cop : null;
    // Whichever side the patrol is on is where it is seen from, and if there is none the
    // side their bike is not.
    const x = near ? near.x - body.x : body.x - bike.x || 0.01;
    const z = near ? near.z - body.z : body.z - bike.z || 1;
    const apart = near ? Math.hypot(x, z) : 1.6;
    const point = (angle: number, far: number): boolean => isOpen(body.x + Math.sin(angle) * far, body.z + Math.cos(angle) * far);
    if (this.from === null) {
      this.from = Math.atan2(x, z);
      const room = (way: number): number => [0.4, 0.8, 1.2].filter((a) => point(this.from! + way * a, apart + 2)).length;
      this.way = room(1) >= room(-1) ? 1 : -1;
      this.far = apart + 3.1;
    }
    const round = ease(1.3, 6.6, t);
    const angle = this.from + this.way * (0.34 + round * 1.2);
    let far = mix(apart + 3.1, Math.max(4.6, apart + 1.4), round);
    while (far > 2.6 && !point(angle, far)) far -= 0.2;
    // Pulled in, if there is a wall to be pulled in from, and not snatched.
    this.far += clamp(far - this.far, -0.06, 0.06);
    at.set(
      body.x + Math.sin(angle) * this.far,
      // By them, and not by nought: the road may be a long way up or down.
      body.y - 0.38 + 0.8 * round,
      body.z + Math.cos(angle) * this.far,
    );
    look.copy(body);
    if (near) look.lerp(near, 0.18 + 0.14 * round);
    look.y = body.y + 0.05;
  }
}
