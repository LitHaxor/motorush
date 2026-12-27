// Whatever in a town is on its way somewhere: people on the pavement, cars on
// the streets behind, pigeons.
//
// None of it can be reached by a bike, so none of it is anybody's business but
// this browser's. It runs off the clock and off where the camera is.

import * as THREE from 'three';
import type { Rng } from '../../sim/types';
import { copies } from './coarse';
import type { Track } from '../../sim/track';
import { LAMPS, type TownCar } from './cars';
import { PACE, type Person } from './crowd';

/** Somebody walking up and down one stretch of pavement. */
export interface Walker {
  person: Person;
  side: -1 | 1;
  /** How far out from the edge of the tarmac they keep. */
  out: number;
  s: number;
  from: number;
  to: number;
  dir: 1 | -1;
  /** How far above the road the pavement is. */
  lift: number;
}

/** Somebody walking to and fro between two places. */
export interface Stroller {
  person: Person;
  from: THREE.Vector3;
  to: THREE.Vector3;
  at: number;
  dir: 1 | -1;
}

/** A car on the road that runs behind, going round and round. */
export interface Passer {
  car: TownCar;
  side: -1 | 1;
  out: number;
  s: number;
  from: number;
  to: number;
  dir: 1 | -1;
  speed: number;
}

/**
 * A car in a side street. Coming, it rolls down to the line and waits there;
 * going, it pulls away as you ride up. Out of sight, it goes back to its start.
 */
export interface Turner {
  car: TownCar;
  start: THREE.Vector3;
  end: THREE.Vector3;
  /** How near you are when it sets off. */
  wake: number;
  at: number;
  speed: number;
  /** Which way it points: -1 toward the main road, 1 away from it. */
  dir: 1 | -1;
}

/** A tram on the street behind: two halves, each following the bend by itself. */
export interface Tram { side: -1 | 1; out: number; s: number; from: number; to: number; dir: 1 | -1; speed: number }

interface Bird { x: number; y: number; z: number; home: THREE.Vector3; vx: number; vy: number; vz: number; yaw: number; up: number; phase: number }

const FLOCK_WAKES = 17;

const within = (eye: THREE.Vector3, x: number, z: number, reach: number): boolean =>
  (x - eye.x) * (x - eye.x) + (z - eye.z) * (z - eye.z) < reach * reach;

export class Bustle {
  readonly walkers: Walker[] = [];
  readonly strollers: Stroller[] = [];
  readonly passers: Passer[] = [];
  readonly turners: Turner[] = [];
  readonly trams: Tram[] = [];
  readonly group = new THREE.Group();
  readonly people: Person[] = [];
  readonly cars: TownCar[] = [];

  private readonly flocks: Bird[][] = [];
  private birds: THREE.InstancedMesh | null = null;
  private halves: THREE.InstancedMesh | null = null;
  private readonly at = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };
  private readonly matrix = new THREE.Matrix4();
  private readonly turn = new THREE.Euler();
  private readonly spin = new THREE.Quaternion();
  private readonly here = new THREE.Vector3();
  private readonly size = new THREE.Vector3(1, 1, 1);

  constructor(private readonly track: Track) {
    this.group.name = 'bustle';
  }

  everybody(): Person[] {
    return [...this.walkers, ...this.strollers].map((w) => w.person);
  }

  everyCar(): TownCar[] {
    return [...this.passers, ...this.turners].map((c) => c.car);
  }

  flock(at: THREE.Vector3, count: number, rng: Rng): void {
    this.flocks.push(Array.from({ length: count }, () => {
      const home = new THREE.Vector3(at.x + rng.range(-1.9, 1.9), at.y, at.z + rng.range(-1.9, 1.9));
      return { x: home.x, y: home.y, z: home.z, home, vx: 0, vy: 0, vz: 0, yaw: rng.range(0, 6.28), up: 0, phase: rng.range(0, 6.28) };
    }));
  }

  /** `tram` is half of one, and what it is made of, from the parts box. */
  finish(tram: { geometry: THREE.BufferGeometry; material: THREE.Material } | null): void {
    if (tram && this.trams.length) {
      this.halves = copies(tram.geometry, tram.material, this.trams.length * 2, false);
      this.halves.name = 'tram';
      this.group.add(this.halves);
    }
    const count = this.flocks.reduce((n, f) => n + f.length, 0);
    if (!count) return;
    // A body and two wings, which are folded up by squashing them.
    const geo = new THREE.BufferGeometry();
    const p = [
      0, 0.06, -0.15, 0.05, 0.1, 0.02, 0, 0.17, 0.02, 0, 0.17, 0.02, -0.05, 0.1, 0.02, 0, 0.06, -0.15,
      0.05, 0.1, 0.02, 0, 0.2, 0.13, 0, 0.17, 0.02, 0, 0.17, 0.02, 0, 0.2, 0.13, -0.05, 0.1, 0.02,
      0, 0.06, -0.15, -0.05, 0.1, 0.02, 0.05, 0.1, 0.02, 0.05, 0.1, 0.02, -0.05, 0.1, 0.02, 0, 0.2, 0.13,
      0.03, 0.15, 0.07, 0.3, 0.17, -0.02, 0.03, 0.14, -0.08, 0.03, 0.14, -0.08, 0.3, 0.17, -0.02, 0.03, 0.15, 0.07,
      -0.03, 0.15, 0.07, -0.03, 0.14, -0.08, -0.3, 0.17, -0.02, -0.3, 0.17, -0.02, -0.03, 0.14, -0.08, -0.03, 0.15, 0.07,
    ];
    geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    geo.computeVertexNormals();
    this.birds = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: 0x6d7178, roughness: 0.8, side: THREE.DoubleSide }), count);
    this.birds.frustumCulled = false;
    this.birds.castShadow = true;
    this.birds.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.birds);
  }

  /** `rider` is where the bikes are, for whatever is frightened of them. */
  update(dt: number, time: number, eye: THREE.Vector3, rider: THREE.Vector3): void {
    const { track, at } = this;
    this.people.length = 0;
    this.cars.length = 0;

    for (const w of this.walkers) {
      const p = w.person;
      if (p.x !== 0 && !within(eye, p.x, p.z, 270)) continue;
      w.s += w.dir * (p.pose === 'walk' ? PACE.walk : PACE.stroll) * p.tall * dt;
      if (w.s > w.to) w.dir = -1;
      else if (w.s < w.from) w.dir = 1;
      track.toWorld(w.s, w.side * (track.edgeAt(w.s, w.side) + w.out), at);
      p.x = at.x;
      p.y = at.y + w.lift;
      p.z = at.z;
      // They face the way the road runs, which is -z in its own measure.
      p.yaw = at.heading + (w.dir > 0 ? Math.PI : 0);
      this.people.push(p);
    }
    for (const w of this.strollers) {
      const p = w.person;
      if (!within(eye, w.from.x, w.from.z, 230)) continue;
      const far = w.from.distanceTo(w.to);
      w.at += (w.dir * (p.pose === 'walk' ? PACE.walk : PACE.stroll) * dt) / far;
      if (w.at > 1) w.dir = -1;
      else if (w.at < 0) w.dir = 1;
      this.here.lerpVectors(w.from, w.to, Math.min(1, Math.max(0, w.at)));
      p.x = this.here.x;
      p.y = this.here.y;
      p.z = this.here.z;
      p.yaw = Math.atan2((w.to.x - w.from.x) * w.dir, (w.to.z - w.from.z) * w.dir);
      this.people.push(p);
    }
    for (const c of this.passers) {
      c.s += c.dir * c.speed * dt;
      if (c.s > c.to) c.s = c.from;
      else if (c.s < c.from) c.s = c.to;
      track.toWorld(c.s, c.side * (track.edgeAt(c.s, c.side) + c.out), at);
      if (!within(eye, at.x, at.z, 330)) continue;
      const { car } = c;
      car.x = at.x;
      car.y = at.y + 0.06;
      car.z = at.z;
      car.yaw = at.heading + (c.dir > 0 ? 0 : Math.PI);
      car.rolled += c.speed * dt;
      this.cars.push(car);
    }
    for (const c of this.turners) {
      const { car, start, end } = c;
      const far = start.distanceTo(end);
      const gap = Math.hypot(c.start.x - eye.x, c.start.z - eye.z);
      const away = Math.min(gap, Math.hypot(c.end.x - eye.x, c.end.z - eye.z));
      if (away > 290) {
        c.at = 0;
        continue;
      }
      let speed = 0;
      if (away < c.wake && c.at < far) {
        // Easing off toward the end, and away from the beginning.
        speed = Math.min(c.speed, 1 + c.at * 1.4, 0.3 + (far - c.at) * 0.7);
        c.at = Math.min(far, c.at + speed * dt);
      }
      this.here.lerpVectors(start, end, c.at / far);
      car.x = this.here.x;
      car.y = this.here.y;
      car.z = this.here.z;
      car.rolled += speed * dt;
      car.lamps = speed > 0.4 && c.at < far * 0.7 ? LAMPS.driving : LAMPS.braking;
      if (c.dir > 0 && c.at >= far) continue;
      this.cars.push(car);
    }

    if (this.halves) {
      let i = 0;
      for (const t of this.trams) {
        t.s += t.dir * t.speed * dt;
        if (t.s > t.to) t.s = t.from;
        else if (t.s < t.from) t.s = t.to;
        for (const e of [-4.65, 4.65]) {
          const s = t.s - e * t.dir;
          track.toWorld(s, t.side * (track.edgeAt(s, t.side) + t.out), at);
          if (!within(eye, at.x, at.z, 330)) continue;
          const yaw = at.heading + (t.dir > 0 ? 0 : Math.PI);
          this.matrix.compose(this.here.set(at.x, at.y + 0.08, at.z), this.spin.setFromEuler(this.turn.set(0, yaw, 0, 'YXZ')), this.size.set(1, 1, 1));
          this.halves.setMatrixAt(i++, this.matrix);
        }
      }
      this.halves.count = i;
      this.halves.visible = i > 0;
      if (i) this.halves.instanceMatrix.needsUpdate = true;
    }

    if (!this.birds) return;
    let n = 0;
    for (const flock of this.flocks) {
      const home = flock[0]!.home;
      if (!within(eye, home.x, home.z, 150)) {
        for (const b of flock) {
          b.x = b.home.x;
          b.y = b.home.y;
          b.z = b.home.z;
          b.up = 0;
        }
        continue;
      }
      const scared = Math.hypot(home.x - rider.x, home.z - rider.z) < FLOCK_WAKES;
      for (const b of flock) {
        if (scared && b.up === 0) {
          // Up, and away from whatever that was, but not all the same way.
          const a = Math.atan2(b.x - rider.x, b.z - rider.z) + Math.sin(b.phase * 7) * 0.8;
          const v = 5 + Math.sin(b.phase * 3) * 1.6;
          b.vx = Math.sin(a) * v;
          b.vz = Math.cos(a) * v;
          b.vy = 4.6 + Math.sin(b.phase * 5) * 1.3;
          b.up = 0.001;
          b.yaw = a;
        }
        let flap = 0.08;
        if (b.up > 0) {
          b.up += dt;
          b.x += b.vx * dt;
          b.y += b.vy * dt;
          b.z += b.vz * dt;
          b.vy *= 1 - 0.32 * dt;
          flap = Math.sin(b.up * 46 + b.phase);
          if (b.up > 9) continue;
        } else if (Math.sin(time * 0.7 + b.phase * 5) > 0.55) {
          // Pecking about.
          b.yaw += Math.sin(time * 2 + b.phase) * dt * 1.5;
          b.x += Math.sin(b.yaw) * dt * 0.25;
          b.z += Math.cos(b.yaw) * dt * 0.25;
        }
        this.spin.setFromEuler(this.turn.set(b.up > 0 ? -0.35 : Math.max(0, Math.sin(time * 5 + b.phase * 9)) * 0.45, b.yaw, 0, 'YXZ'));
        this.size.set(b.up > 0 ? 1.15 : 0.3, b.up > 0 ? 1 + flap * 0.9 : 1, 1.15);
        this.matrix.compose(this.here.set(b.x, b.y, b.z), this.spin, this.size);
        this.birds.setMatrixAt(n++, this.matrix);
      }
    }
    this.birds.count = n;
    this.birds.visible = n > 0;
    if (n) this.birds.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.halves?.dispose();
    if (!this.birds) return;
    this.birds.geometry.dispose();
    (this.birds.material as THREE.Material).dispose();
    this.birds.dispose();
  }
}
