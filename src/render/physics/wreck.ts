// A motorcycle with nobody on it.

import * as THREE from 'three';
import {
  BIKE_BITS, BIKE_FRICTION, BIKE_LUMPS, BIKE_RESTITUTION, WHEEL_RADIUS,
} from './bodies';
import { LAYER, STEP, type PhysicsWorld, type Solid, type Tag } from './engine';

/** A wheel lies on its side as Jolt makes one; this stands it up on its tyre. */
const ON_EDGE: [number, number, number, number] = [0, 0, Math.SQRT1_2, Math.SQRT1_2];

const UP = new THREE.Vector3(0, 1, 0);
/** How hard it is tipped, in radians a second each second. */
const TOPPLE = 14;

export class Wreck {
  readonly solid: Solid;
  /** Chassis origin: the point on the road between the wheels when upright. */
  readonly at = new THREE.Vector3();
  readonly turn = new THREE.Quaternion();
  readonly velocity = new THREE.Vector3();
  active = false;
  age = 0;
  /** Radians turned by each wheel since the crash, and how fast now. */
  frontAngle = 0;
  rearAngle = 0;
  private frontRate = 0;
  private rearRate = 0;
  /** How far it is drawn from its body, closing up over the first few frames. */
  private readonly aside = new THREE.Vector3();
  /** Which of `BIKE_BITS` it has already lost. */
  readonly shed = new Set<number>();

  constructor(private readonly world: PhysicsWorld, readonly tag: Tag) {
    const shape = world.compound('motorcycle', () => [
      ...BIKE_LUMPS.boxes.map(({ size, at }) => ({
        shape: world.box(size[0], size[1], size[2]!), at,
      })),
      ...BIKE_LUMPS.wheels.map(({ size, at }) => ({
        shape: world.cylinder(size[1], size[0]), at, turn: ON_EDGE,
      })),
    ]);
    this.solid = world.solid({
      shape,
      layer: LAYER.wreck,
      motion: 'loose',
      tag,
      mass: BIKE_LUMPS.mass,
      friction: BIKE_FRICTION,
      restitution: BIKE_RESTITUTION,
      linearDamping: 0.02,
      angularDamping: 0.25,
      swept: true,
    });
  }

  /**
   * Let go of it here. `clear` is how far its body has to be put to one side to
   * be out of whatever it has hit: the race thinks of a bike as a point, and lets
   * that get as far as the middle of a wall.
   */
  launch(
    at: THREE.Vector3, turn: THREE.Quaternion,
    velocity: THREE.Vector3, spin: THREE.Vector3, rolling: number, clear = NOWHERE,
  ): void {
    this.active = true;
    this.age = 0;
    this.shed.clear();
    this.at.copy(at);
    this.turn.copy(turn);
    this.velocity.copy(velocity);
    this.frontAngle = 0;
    this.rearAngle = 0;
    this.frontRate = rolling / WHEEL_RADIUS;
    this.rearRate = this.frontRate;
    this.aside.copy(clear).negate();
    this.solid.place(part.copy(at).add(clear), turn);
    this.solid.move(velocity, spin);
    this.world.bodies.ResetSleepTimer(this.solid.id);
  }

  settle(): void {
    if (!this.active) return;
    this.age += STEP;
    // Somebody is picking it up, and has it where they want it.
    if (!this.solid.added) return;
    this.solid.read(this.at, this.turn);
    this.at.add(this.aside.multiplyScalar(0.86));
    this.solid.velocity(this.velocity);
    // The back one is still in gear, and stops first.
    this.frontRate *= 1 - 0.45 * STEP;
    this.rearRate *= 1 - 1.6 * STEP;
    this.frontAngle += this.frontRate * STEP;
    this.rearAngle += this.rearRate * STEP;
  }

  /**
   * A bike with nobody on it ends up on its side. Made of square lumps it can
   * balance on its wheels, its bars or its nose, where the real thing never
   * would, so once it has slowed down it is tipped the way it is already going.
   */
  topple(): void {
    if (!this.solid.awake || this.velocity.lengthSq() > 30) return;
    side.set(1, 0, 0).applyQuaternion(this.turn);
    if (Math.abs(side.y) > 0.8) return;
    // Turning its side toward straight up, or straight down if that is nearer.
    tip.crossVectors(side, UP).multiplyScalar(side.y >= 0 ? 1 : -1);
    if (tip.lengthSq() < 0.01) return;
    this.solid.spin(spin);
    this.solid.move(this.velocity, spin.addScaledVector(tip.normalize(), TOPPLE * STEP));
  }

  /**
   * What a knock this hard breaks off, given which way it landed. Each part
   * goes once.
   */
  breakOff(hit: number, at: THREE.Vector3): number[] {
    const lost: number[] = [];
    BIKE_BITS.forEach((bit, i) => {
      if (hit < bit.hit || this.shed.has(i)) return;
      // Only the parts near where it was hit.
      part.set(...bit.at).applyQuaternion(this.turn).add(this.at);
      if (part.distanceTo(at) > 0.85) return;
      this.shed.add(i);
      lost.push(i);
    });
    return lost;
  }

  /** Lying down, rather than still up on its wheels. */
  get down(): boolean {
    return up.set(0, 1, 0).applyQuaternion(this.turn).y < 0.6;
  }

  stop(): void {
    this.solid.lift();
    this.active = false;
  }

  destroy(): void {
    this.solid.destroy();
    this.active = false;
  }
}

const NOWHERE = new THREE.Vector3();
const part = new THREE.Vector3();
const up = new THREE.Vector3();
const side = new THREE.Vector3();
const tip = new THREE.Vector3();
const spin = new THREE.Vector3();
