// The camera behind the menu, which has a ride to film and nobody to follow.
//
// It has a handful of shots, each a place to be and a place to look, worked out
// along the road from whoever is being filmed: so a camera car takes the corners
// with them and never goes through a building. It holds one for a few seconds and
// cuts to another.

import * as THREE from 'three';
import { clamp, damp } from '../sim/mathx';
import type { Track } from '../sim/track';

/** Whoever is being filmed: where they are drawn, and how fast they are going. */
export interface Subject {
  s: number;
  lateral: number;
  speed: number;
  /** Off the ground, in metres. */
  height: number;
}

/** Along the road from the rider, across it, and up from it, in metres. */
type Offset = readonly [along: number, across: number, up: number];

interface Shot {
  name: string;
  seconds: number;
  /** All of these are given how far through the shot it is, 0 to 1. */
  at(k: number): Offset;
  look(k: number): Offset;
  fov: number;
  /** Stands at the roadside while they go by, rather than going with them. */
  standing?: boolean;
}

export const SHOTS: readonly Shot[] = [
  // Off the back of a car in front, drifting across the nose of the bike.
  { name: 'lead', seconds: 6, at: (k) => [7.6 - k, 1.7 - 2.6 * k, 0.75 + 0.25 * k], look: () => [0, 0, 0.95], fov: 40 },
  // On the tarmac behind the back wheel.
  { name: 'low', seconds: 5.5, at: (k) => [-4.6 + 0.8 * k, 1 - 1.6 * k, 0.5 + 0.12 * k], look: () => [9, 0, 1.2], fov: 56 },
  // On a tripod, and gone.
  { name: 'roadside', seconds: 2.7, at: () => [0, 0, 1.05], look: () => [0, 0, 0.9], fov: 58, standing: true },
  // Alongside, dropping back past them.
  { name: 'flank', seconds: 5, at: (k) => [1.6 - 3 * k, 3.4, 0.95], look: () => [0, 0, 0.95], fov: 44 },
  // Up and back, until the road they have to go is in the picture.
  { name: 'crane', seconds: 6.5, at: (k) => [-8 - 8 * k, 0.6, 1.6 + 8.5 * k], look: () => [4, 0, 0.8], fov: 46 },
  // Bolted to the frame.
  { name: 'wheel', seconds: 4.5, at: (k) => [-2.4 + 0.3 * k, -1.25, 0.46], look: () => [6, 0.2, 1], fov: 60 },
  // Behind and to one side of somebody going down the road on their back.
  { name: 'spill', seconds: 6, at: (k) => [-7 + 2.5 * k, 3 - 1.4 * k, 1.5 - 0.7 * k], look: () => [1.5, 0, 0.5], fov: 48 },
  // Looking back at them from the air.
  { name: 'drone', seconds: 6, at: (k) => [13 - 5 * k, -2.6 + 4 * k, 6.4 - 1.6 * k], look: () => [-0.6, 0, 0.7], fov: 40 },
];

const ease = (k: number): number => k * k * (3 - 2 * k);

export interface Framing {
  at: THREE.Vector3;
  look: THREE.Vector3;
  fov: number;
  /** The first of a new shot: nothing before it has anything to do with it. */
  cut: boolean;
}

export class Director {
  private readonly out: Framing = { at: new THREE.Vector3(), look: new THREE.Vector3(), fov: 45, cut: false };
  private readonly spot = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };
  private queue: number[] = [];
  /** What it may choose from. */
  private angles = SHOTS.map((_, i) => i).filter((i) => SHOTS[i]!.name !== 'spill');
  private now = -1;
  private left = 0;
  /** They weave about, and a camera on a car does not. */
  private lateral = 0;
  private readonly stand = { s: 0, lateral: 0 };

  constructor(private readonly random: () => number = Math.random) {}

  get shot(): string {
    return SHOTS[this.now]?.name ?? '';
  }

  /** Where to film `who` from, `dt` after the last time. */
  film(who: Subject, track: Track, dt: number): Framing {
    this.left -= dt;
    const cut = this.now < 0 || this.left <= 0;
    if (cut) this.next(who, track);
    const shot = SHOTS[this.now]!;
    this.lateral = cut ? who.lateral : damp(this.lateral, who.lateral, 5, dt);

    const k = ease(clamp(1 - this.left / shot.seconds, 0, 1));
    const { at, look } = this.out;
    if (shot.standing) this.place(at, track, this.stand.s, this.stand.lateral, shot.at(k)[2]);
    else {
      const [along, across, up] = shot.at(k);
      // Up a little with somebody who has left the ground, and no further than that.
      this.place(at, track, who.s + along, this.lateral + across, up + Math.min(2, who.height) * 0.4);
    }
    const [along, across, up] = shot.look(k);
    this.place(look, track, who.s + along, this.lateral + across, up + who.height * 0.85);
    // Long while they are far off and wide as they come by, as whoever was holding
    // it would.
    this.out.fov = shot.standing
      ? clamp(THREE.MathUtils.radToDeg(2 * Math.atan(3.4 / at.distanceTo(look))), 17, shot.fov)
      : shot.fov;
    this.out.cut = cut;
    return this.out;
  }

  /** Start again on a new scene, from any of these angles. */
  begin(angles: readonly string[]): void {
    this.angles = SHOTS.map((_, i) => i).filter((i) => angles.includes(SHOTS[i]!.name));
    this.queue = [];
    this.left = 0;
  }

  /** Start again with a new shot, whatever was being filmed. */
  cut(): void {
    this.left = 0;
  }

  private next(who: Subject, track: Track): void {
    if (!this.queue.length) {
      this.queue = [...this.angles];
      for (let i = this.queue.length - 1; i > 0; i--) {
        const j = Math.floor(this.random() * (i + 1));
        [this.queue[i], this.queue[j]] = [this.queue[j]!, this.queue[i]!];
      }
      // Round again, but not with the one that has just been on.
      if (this.queue.length > 1 && this.queue[0] === this.now) this.queue.push(this.queue.shift()!);
    }
    this.now = this.queue.shift()!;
    const shot = SHOTS[this.now]!;
    this.left = shot.seconds;
    this.stand.s = who.s + Math.min(64, Math.max(12, who.speed * shot.seconds * 0.52));
    this.stand.lateral = track.edgeAt(this.stand.s, 1) + 0.9;
  }

  /** A point over the road, kept to where there is road or verge to be over. */
  private place(out: THREE.Vector3, track: Track, s: number, lateral: number, up: number): void {
    const p = track.toWorld(s, clamp(lateral, 0.3 - track.limitAt(s, -1), track.limitAt(s, 1) - 0.3), this.spot);
    out.set(p.x, p.y + up, p.z);
  }
}
