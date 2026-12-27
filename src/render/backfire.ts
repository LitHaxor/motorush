// When an exhaust goes bang.
//
// Fuel that did not burn in the engine burns in the pipe instead: when nitrous
// is lit, when it is shut off, and when the throttle is snapped closed with the
// engine spinning. Only the timing lives here, so that the flames and the noise
// can both be given the same list and never come apart.

import { clamp } from '../sim/mathx';

/** Shortest gap between two reports, in seconds. Closer and they are one noise. */
const GAP = 0.045;
/** How fast what is left in the pipe is used up, in pipefuls a second. */
const BURN_OFF = 1.1;
/** Reports a second from a pipe that is full of it. */
const RATE = 17;

export class Backfire {
  private fuel = 0;
  private wasFiring = false;
  private wasOpen = false;
  private since = 1;

  constructor(private readonly rand: () => number = Math.random) {}

  /**
   * Step the pipe, and hand back how hard it went off, 0..1, or 0 for silence.
   * `revs` is what `revsAt` says.
   */
  step(dt: number, throttle: number, revs: number, firing: boolean, riding: boolean): number {
    this.since += dt;
    if (!riding) {
      this.fuel = 0;
      this.wasFiring = false;
      this.wasOpen = false;
      return 0;
    }

    const lit = firing && !this.wasFiring;
    const cut = !firing && this.wasFiring;
    const shut = this.wasOpen && throttle < 0.1;
    this.wasFiring = firing;
    if (throttle > 0.5) this.wasOpen = true;
    else if (throttle < 0.1) this.wasOpen = false;

    if (cut) this.fuel = 1;
    else if (shut) this.fuel = Math.max(this.fuel, clamp((revs - 0.45) * 1.7, 0, 1));
    // Back on the gas and the engine burns its own again.
    else if (throttle > 0.5 && !firing) this.fuel = Math.max(0, this.fuel - dt * BURN_OFF * 1.5);

    // The two you can count on. The rest is luck.
    if (lit) return this.report(0.65 + this.rand() * 0.15);
    if (cut) return this.report(0.9 + this.rand() * 0.1);
    if (this.fuel <= 0) return 0;

    const full = this.fuel;
    this.fuel = Math.max(0, full - dt * BURN_OFF);
    if (this.since < GAP || this.rand() > 1 - Math.exp(-RATE * full * dt)) return 0;
    // Mostly crackle, now and then something you would look round at.
    const luck = this.rand();
    return this.report(0.12 + luck * luck * luck * 0.6 * (0.4 + 0.6 * full));
  }

  private report(strength: number): number {
    this.since = 0;
    return strength;
  }
}
