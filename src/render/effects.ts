// Camera shake and the shimmy of a front wheel. The particles that used to live
// here have a file of their own.

import * as THREE from 'three';
import { clamp, damp } from '../sim/mathx';
import { makeNoise } from '../sim/noise';

export { ParticleField } from './particles';

/** One field for everything that shivers; each user reads its own line of it. */
const tremor = makeNoise(0x7e11);

/**
 * How rough the ride is, 0..1, for a speed as a fraction of flat out. Tarmac
 * only starts to buzz near the top end; dirt is rough almost at once.
 */
export const roughness = (speedNorm: number, offRoad: boolean): number =>
  offRoad ? clamp(speedNorm * 1.6, 0, 1) : speedNorm * speedNorm * 0.14;

/** Front wheel shimmy in radians. `id` keeps the field from shaking in step. */
export const barWobble = (time: number, id: number, rough: number): number =>
  tremor.at(time * 9, id * 7.3 + 0.5) * rough * 0.1;

/** What the springs have not taken up of the road, in metres, by where on it they are. */
export const roadBuzz = (s: number, speed: number): number =>
  tremor.at(s * 0.45, 31.5) * 0.011 * clamp(speed / 30, 0, 1);

/**
 * Camera shake from two sources: trauma, added on impact and decaying on its
 * own, and a steady tremble from the road that follows how rough it is.
 *
 * `steady` drops the tremble for riders whose system asks for reduced motion.
 * Impacts stay: they are over in a second, and they are how you know you were
 * hit.
 */
export class CameraShake {
  private trauma = 0;
  private rumble = 0;
  private time = 0;

  constructor(private readonly steady = false) {}

  add(amount: number): void {
    this.trauma = clamp(this.trauma + amount, 0, 1);
  }

  /** Follow the road surface. Eased, so leaving the tarmac is not a jolt. */
  ride(rough: number, dt: number): void {
    this.rumble = this.steady ? 0 : damp(this.rumble, rough, 7, dt);
  }

  update(dt: number): void {
    this.time += dt;
    this.trauma = Math.max(0, this.trauma - dt * 0.85);
  }

  /** Squared trauma gives a punchier falloff than linear. */
  get amount(): number {
    return this.trauma * this.trauma;
  }

  offset(out: THREE.Vector3): THREE.Vector3 {
    const a = this.amount;
    const r = this.rumble;
    if (a <= 0 && r <= 0) return out.set(0, 0, 0);
    const t = this.time * 17;
    return out.set(
      tremor.at(t, 100.5) * (a * 0.95 + r * 0.05),
      // Mostly up and down: that is the way a road shakes you.
      tremor.at(t, 200.5) * (a * 0.75 + r * 0.11),
      tremor.at(t, 300.5) * a * 0.5,
    );
  }

  get roll(): number {
    return tremor.at(this.time * 8, 400.5) * (this.amount * 0.1 + this.rumble * 0.012);
  }

  reset(): void {
    this.trauma = 0;
    this.rumble = 0;
  }
}
