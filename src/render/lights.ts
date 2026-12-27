// Lamps: the ones on bikes and the ones on poles, and the light standing in the
// air in front of them.
//
// A real light costs something on every surface in view, and adding one means
// recompiling every material, so there is a fixed handful. The player's own
// headlight is one; the rest are moved from lamp post to lamp post as they come
// up. Everybody else's beams are only the glow in the air, which is handed to the
// haze in post.ts: it walks out through the air already, and light in the mist is
// what a beam is.

import * as THREE from 'three';
import type { BikeRig } from './bikemesh';
import type { SkyPreset } from './palette';

/** How far off a street lamp is worth a real light, in metres. */
export const LAMP_REACH = 170;
const LAMP_POWER = 520;

export class LampPool {
  readonly group = new THREE.Group();
  readonly lights: THREE.SpotLight[];
  private readonly nearest: { lamp: THREE.Vector3; gap: number }[] = [];

  constructor(private readonly lamps: readonly THREE.Vector3[], count: number) {
    this.lights = Array.from({ length: count }, () => {
      const light = new THREE.SpotLight(0xffc88a, 0, 34, 1.12, 0.85, 1.6);
      this.group.add(light, light.target);
      return light;
    });
  }

  /** `night` is how much they are needed, 0 by day. */
  update(at: THREE.Vector3, night: number): void {
    const { nearest, lights } = this;
    nearest.length = 0;
    for (const lamp of this.lamps) {
      const gap = lamp.distanceTo(at);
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
      light.target.position.set(lamp.x, lamp.y - 8, lamp.z);
      light.intensity = night * LAMP_POWER * Math.min(1, Math.max(0, (limit - gap) / (LAMP_REACH * 0.3)));
    }
    for (const light of free) light.intensity = 0;
  }
}

/** How many beams the haze is asked to light at once. */
export const BEAMS = 10;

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
const AHEAD = new THREE.Vector3(0, -0.05, -1).normalize();
const BEHIND = new THREE.Vector3(0, -0.12, 1).normalize();
const DOWN = new THREE.Vector3(0, -1, 0);

export class Lights {
  readonly group = new THREE.Group();
  readonly beams: BeamList = { count: 0, at: vectors(), toward: vectors(), tint: vectors(), shape: vectors() };
  private readonly pool: LampPool;
  private readonly head = new THREE.SpotLight(0xfff0d6, 0, 95, 0.4, 0.75, 1.35);
  private readonly tail = new THREE.PointLight(0xff2a18, 0, 7, 1.8);
  private readonly at = new THREE.Vector3();
  private readonly own = new THREE.Quaternion();
  private readonly near: { bike: BikeRig; id: number; gap: number }[] = [];
  private night = 0;

  constructor(private readonly lamps: readonly THREE.Vector3[], preset: SkyPreset) {
    this.pool = new LampPool(lamps, 5);
    this.group.add(this.pool.group, this.head, this.head.target, this.tail);
    this.setSky(preset);
  }

  setSky(preset: SkyPreset): void {
    this.night = preset.night;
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

  update(bikes: Iterable<[number, BikeRig]>, mine: number, braking: number, eye: THREE.Vector3): void {
    this.beams.count = 0;
    this.pool.update(eye, this.night);
    this.near.length = 0;
    for (const [id, bike] of bikes) {
      if (bike.root.visible) this.near.push({ id, bike, gap: id === mine ? -1 : bike.root.position.distanceTo(eye) });
    }
    this.near.sort((a, b) => a.gap - b.gap);

    const toward = new THREE.Vector3();
    for (const { id, bike, gap } of this.near) {
      if (gap > 90 || this.beams.count > BEAMS - 4) break;
      const { lamps } = bike as BikeRig & { lamps?: { head: THREE.Vector3; tail: THREE.Vector3 } };
      const hard = id === mine ? braking : 0;
      bike.chassis.updateWorldMatrix(true, false);
      bike.chassis.getWorldQuaternion(this.own);

      this.at.copy(lamps?.head ?? HEAD).applyMatrix4(bike.chassis.matrixWorld);
      toward.copy(AHEAD).applyQuaternion(this.own);
      this.beam(this.at, toward, 0.24, 0.05, 1, 0.88, 0.68, 0.5);
      if (id === mine) {
        this.head.position.copy(this.at);
        this.head.target.position.copy(this.at).addScaledVector(toward, 22);
        this.head.intensity = 1100 * this.night;
      }
      this.at.copy(lamps?.tail ?? TAIL).applyMatrix4(bike.chassis.matrixWorld);
      toward.copy(BEHIND).applyQuaternion(this.own);
      this.beam(this.at, toward, 0.75, 0.9, 1, 0.09, 0.04, 0.55 + hard * 1.8);
      if (id === mine) {
        this.tail.position.copy(this.at);
        this.tail.position.y += 0.1;
        this.tail.intensity = (1.6 + hard * 9) * this.night;
      }
    }
    for (const light of this.pool.lights) {
      if (light.intensity > 1) this.beam(light.position, DOWN, 1.0, 0.16, 1, 0.68, 0.36, 0.42 * (light.intensity / (LAMP_POWER * this.night)));
    }
  }

  dispose(): void {
    for (const l of [...this.pool.lights, this.head, this.tail]) l.dispose();
  }
}
