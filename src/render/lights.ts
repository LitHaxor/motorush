// Lamps: the ones on bikes and the ones on poles, and the light standing in the
// air in front of them.
//
// What they throw on the road is in headlamps.ts, since a real light costs every
// pixel in view. This decides which street lamps are worth it: the nearest few, a
// fixed number of them, moved from post to post as they come up. The glow in the
// air is handed to the haze in post.ts: it walks out through the air already, and
// light in the mist is what a beam is.

import * as THREE from 'three';
import type { BikeRig } from './bikemesh';
import type { CarRig } from './carmesh';
import type { Glare } from './glare';
import { Headlamps, LAMPS, lampSpots, POSTS, SHINE, type Shining, type Spots } from './headlamps';
import type { SkyPreset } from './palette';

/** How far off a street lamp is worth a real light, in metres. */
export const LAMP_REACH = 170;
export const LAMP_POWER = 520;
/** How much a lamp pointed at you dazzles, against how strongly it shows on the road. */
const DAZZLE = 1.6;

export class LampPool {
  readonly lights: { position: THREE.Vector3; intensity: number }[];
  private readonly nearest: { lamp: THREE.Vector3; gap: number }[] = [];

  constructor(private readonly lamps: readonly THREE.Vector3[], count: number) {
    this.lights = Array.from({ length: count }, () => ({ position: new THREE.Vector3(), intensity: 0 }));
  }

  /**
   * `night` is how much they are needed, 0 by day. `ahead` is the way you are
   * looking: a lamp you have passed lights nothing you can see.
   */
  update(at: THREE.Vector3, night: number, ahead?: THREE.Vector3): void {
    const { nearest, lights } = this;
    nearest.length = 0;
    for (const lamp of this.lamps) {
      const passed = ahead ? Math.max(0, (at.x - lamp.x) * ahead.x + (at.z - lamp.z) * ahead.z - 6) : 0;
      const gap = lamp.distanceTo(at) + passed * 4;
      if (gap < LAMP_REACH) nearest.push({ lamp, gap });
    }
    nearest.sort((a, b) => a.gap - b.gap);
    // One too many to light means the last is let go before it is dropped.
    const limit = Math.min(LAMP_REACH, nearest[lights.length]?.gap ?? LAMP_REACH);
    const kept = nearest.slice(0, lights.length);
    // Each light stays with its lamp while the lamp is still in reach.
    const free = lights.filter((l) => !kept.some((k) => k.lamp.equals(l.position)));
    for (const { lamp, gap } of kept) {
      const light = lights.find((l) => l.position.equals(lamp)) ?? free.pop()!;
      light.position.copy(lamp);
      light.intensity = night * LAMP_POWER * Math.min(1, Math.max(0, (limit - gap) / (LAMP_REACH * 0.3)));
    }
    for (const light of free) light.intensity = 0;
    lights.forEach(({ position: p, intensity }, i) => SHINE.posts[i]?.set(p.x, p.y, p.z, intensity));
  }
}

/** How many beams the haze is asked to light at once. */
export const BEAMS = 14;

/** Cones of light, in the form the haze wants them. */
export interface BeamList {
  count: number;
  at: THREE.Vector3[];
  toward: THREE.Vector3[];
  /** Colour times strength. */
  tint: THREE.Vector3[];
  /** Cosine at the edge, cosine where it is full, and how fast it dies away. */
  shape: THREE.Vector3[];
}

const vectors = (): THREE.Vector3[] => Array.from({ length: BEAMS }, () => new THREE.Vector3());
const HEAD = new THREE.Vector3(0, 0.84, -0.86);
const TAIL = new THREE.Vector3(0, 0.92, 0.88);
/** With somebody on it. */
const BIKE_SIZE = new THREE.Vector3(0.3, 1.45, 0.95);
const DOWN = new THREE.Vector3(0, -1, 0);

export class Lights {
  readonly beams: BeamList = { count: 0, at: vectors(), toward: vectors(), tint: vectors(), shape: vectors() };
  private readonly pool: LampPool;
  private readonly lamps = new Headlamps();
  private readonly at = new THREE.Vector3();
  private readonly toward = new THREE.Vector3();
  private readonly spots = new WeakMap<object, Spots>();
  private readonly sizes = new Map<CarRig['type'], THREE.Vector3>();
  private readonly shining: Shining[] = [];
  private night = 0;
  private shown = 1;

  constructor(posts: readonly THREE.Vector3[], preset: SkyPreset, private readonly glare: Glare | null = null) {
    this.pool = new LampPool(posts, POSTS);
    this.setSky(preset);
  }

  setSky(preset: SkyPreset): void {
    this.night = preset.night;
    this.shown = preset.headlights;
    this.glare?.setLight(preset.night * preset.headlights * DAZZLE, preset.fogDensity);
  }

  private beam(
    at: THREE.Vector3, toward: THREE.Vector3, spread: number, fade: number, r: number, g: number, b: number, strength: number,
  ): void {
    const { beams } = this;
    if (beams.count >= BEAMS) return;
    const i = beams.count++;
    beams.at[i]!.copy(at);
    beams.toward[i]!.copy(toward);
    beams.tint[i]!.set(r, g, b).multiplyScalar(strength * this.night);
    beams.shape[i]!.set(Math.cos(spread), Math.cos(spread * 0.3), fade);
  }

  private spotsOf(rig: object, find: () => Spots): Spots {
    let spots = this.spots.get(rig);
    if (!spots) this.spots.set(rig, (spots = find()));
    return spots;
  }

  private sizeOf({ type }: CarRig): THREE.Vector3 {
    let size = this.sizes.get(type);
    if (!size) this.sizes.set(type, (size = new THREE.Vector3(type.width / 2, type.height, type.length / 2)));
    return size;
  }

  /** The street lamps that are lit for real, and how brightly. */
  get lampLights(): readonly { position: THREE.Vector3; intensity: number }[] {
    return this.pool.lights;
  }

  /** `braking` is the player's own, which nobody else is told. */
  update(
    bikes: Iterable<[number, BikeRig]>, cars: Iterable<CarRig>, mine: number, braking: number, camera: THREE.Camera,
  ): void {
    const eye = camera.position;
    this.beams.count = 0;
    this.pool.update(eye, this.night, camera.getWorldDirection(this.toward));

    const { shining } = this;
    shining.length = 0;
    for (const [id, bike] of bikes) {
      if (!bike.root.visible) continue;
      bike.chassis.updateWorldMatrix(true, false);
      const who: Shining = {
        frame: bike.chassis.matrixWorld,
        spots: this.spotsOf(bike, () => ({ head: bike.lamps?.head ?? HEAD, half: 0, tail: bike.lamps?.tail ?? TAIL })),
        size: BIKE_SIZE,
        power: 0.6,
        brake: id === mine ? braking : 0,
      };
      if (id === mine) shining.unshift(who);
      else shining.push(who);
    }
    for (const car of cars) {
      if (!car.root.visible) continue;
      car.root.updateWorldMatrix(true, false);
      shining.push({
        frame: car.root.matrixWorld,
        spots: this.spotsOf(car, () => lampSpots(car.headlights.map((h) => h.position), car.type.length)),
        size: this.sizeOf(car),
        power: 1,
        brake: car.braking,
      });
    }
    this.lamps.update(shining, eye, camera.getWorldDirection(this.toward), this.night, this.shown);
    this.glare?.update(shining, eye);

    // The same ones light the air, in the same order: the list is nearest first.
    for (let i = 0; i < LAMPS && this.beams.count <= BEAMS - 6; i++) {
      const share = SHINE.at[i]!.w;
      if (share <= 0) break;
      this.at.set(SHINE.at[i]!.x, SHINE.at[i]!.y, SHINE.at[i]!.z);
      const { x, y, z, w: half } = SHINE.toward[i]!;
      this.toward.set(x, y - 0.05, z).normalize();
      this.beam(this.at, this.toward, half ? 0.32 : 0.24, 0.05, 1, 0.88, 0.68, 0.32);
      this.at.set(SHINE.tail[i]!.x, SHINE.tail[i]!.y, SHINE.tail[i]!.z);
      this.toward.set(-x, -y - 0.12, -z).normalize();
      this.beam(this.at, this.toward, 0.75, 0.9, 1, 0.09, 0.04, SHINE.tail[i]!.w * 0.24 / Math.max(0.01, this.night));
    }
    for (const light of this.pool.lights) {
      if (light.intensity > 1) this.beam(light.position, DOWN, 1.0, 0.16, 1, 0.68, 0.36, 0.42 * (light.intensity / (LAMP_POWER * this.night)));
    }
  }
}
