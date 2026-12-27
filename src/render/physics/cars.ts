// Cars, once something has hit them.
//
// The simulation's cars run on rails and feel nothing. The one you see is a
// ton and a half on four springs: knock it and it is properly loose for a
// second or so - shoved, turned, rocking - and then it is driven back to where
// the simulation has had it all along.

import * as THREE from 'three';
import { clamp } from '../../sim/mathx';
import type { Car, CarType } from '../../sim/types';
import type { CarRig } from '../carmesh';
import { GRAVITY } from './bodies';
import type { Bits } from './bits';
import { letGo, ownShape, pushIn } from './dent';
import { LAYER, STEP, type Contact, type PhysicsWorld, type Solid, type Tag } from './engine';
import { pitchAt, type Lie } from './place';
import { lean } from './steer';

/** Kilograms, by how big a thing it is. */
const massOf = (type: CarType): number =>
  clamp(type.length * type.width * type.height * 110, 900, 9000);

/** Slower than this is a bump, not a shove. */
const SHOVE_FROM = 2.5;
/** Seconds nobody is really driving it for. */
const LOOSE_FOR = 1.5;
/** Ground clearance: the body rides on springs, not on the road. */
const CLEARANCE = 0.3;
/** Springs that bounce about one and a half times a second, and keep at it. */
const BOUNCE = 9.5;
const DAMPING = 0.24;
/** A bike weighs an eighth of a car. On film it always moves one more than that. */
const DRAMA = 2.6;
const DENT_REACH = 0.85;
/** Broken bits already flying, past which a car adds only a few. */
const PLENTY = 26;

/** A dent waiting to be made: where, which way and how deep, as the car sees it. */
interface Due {
  rig: CarRig;
  point: THREE.Vector3;
  way: THREE.Vector3;
  depth: number;
}

interface Dent {
  mesh: THREE.Mesh;
  original: THREE.BufferGeometry;
}

const UP = new THREE.Vector3(0, 1, 0);
const v = new THREE.Vector3();
const w = new THREE.Vector3();
const at = new THREE.Vector3();
const home = new THREE.Vector3();
const homeTurn = new THREE.Quaternion();
const q = new THREE.Quaternion();
const spin = new THREE.Vector3();
const accel = new THREE.Vector3();
const facing = new THREE.Quaternion();
const inverse = new THREE.Matrix4();
const nose = new THREE.Euler(0, 0, 0, 'YXZ');
const sample = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };

/** Bodies for cars, by type, handed round as cars come and go. */
export class Garage {
  private readonly spare = new Map<string, { solid: Solid; tag: Tag }[]>();
  private readonly all: Solid[] = [];

  constructor(private readonly world: PhysicsWorld) {}

  take(car: Car): { solid: Solid; tag: Tag } {
    return this.spare.get(car.type.key)?.pop() ?? this.make(car.type);
  }

  give(type: CarType, body: { solid: Solid; tag: Tag }): void {
    body.solid.lift();
    body.tag.owner = null;
    const pool = this.spare.get(type.key);
    if (pool) pool.push(body);
    else this.spare.set(type.key, [body]);
  }

  /** Enough of each to be going on with, while there is a loading screen up. */
  stock(types: readonly CarType[], each: number): void {
    for (const type of types) {
      for (let i = this.spare.get(type.key)?.length ?? 0; i < each; i++) this.give(type, this.make(type));
    }
  }

  private make(type: CarType): { solid: Solid; tag: Tag } {
    const { world } = this;
    const { length, width, height, key } = type;
    const tag: Tag = { surface: 'car', listen: true, owner: null };
    const waist = CLEARANCE + (height - CLEARANCE) * 0.55;
    const low = (waist - CLEARANCE) / 2;
    const cabin = (height - waist) / 2;
    const tall = height > 2;
    const solid = world.solid({
      shape: world.compound(`car ${key}`, () => [
        { shape: world.box(width * 0.47, low, length * 0.485), at: [0, CLEARANCE + low, 0] },
        {
          shape: world.box(width * 0.42, cabin, length * (tall ? 0.47 : 0.25)),
          at: [0, waist + cabin, tall ? 0 : length * 0.04],
        },
      ]),
      layer: LAYER.car, motion: 'carried', tag, mass: massOf(type),
      friction: 0.35, restitution: 0.12, linearDamping: 0.05, angularDamping: 0.3,
    });
    this.all.push(solid);
    return { solid, tag };
  }

  dispose(): void {
    for (const s of this.all) s.destroy();
    this.spare.clear();
  }
}

export class Shell {
  readonly tag: Tag;
  readonly solid: Solid;
  private readonly type: CarType;
  readonly at = new THREE.Vector3();
  readonly turn = new THREE.Quaternion();
  /** How far it is from where it belongs, once it is being driven back. */
  private readonly off = new THREE.Vector3();
  private readonly offTurn = new THREE.Quaternion();
  private loose = 0;
  private s = 0;
  /** True while it is anywhere but where the simulation has it. */
  astray = false;

  constructor(private readonly garage: Garage, private readonly lie: Lie, readonly car: Car) {
    this.type = car.type;
    const { solid, tag } = garage.take(car);
    this.solid = solid;
    this.tag = tag;
    tag.owner = this;
    this.s = car.s;
    this.homeward(home, homeTurn);
    this.at.copy(home);
    this.turn.copy(homeTurn);
    this.solid.place(home, homeTurn);
  }

  /** Recycled into a different sort of car since this body was fetched for it. */
  get stale(): boolean {
    return this.type !== this.car.type;
  }

  /** Any reason to run the physics? */
  get stirring(): boolean {
    return this.astray;
  }

  /** Where the simulation has it. */
  private homeward(out: THREE.Vector3, turn: THREE.Quaternion): void {
    const { track } = this.lie;
    const { s, lateral, dir } = this.car;
    // Round the far side of a roundabout, if that is the way it is going.
    const far = dir === -1 ? track.oncoming(s, lateral, sample) : null;
    if (far) {
      out.set(far.x, far.y, far.z);
      turn.setFromAxisAngle(UP, far.heading);
      return;
    }
    const p = track.toWorld(s, lateral, sample);
    out.set(p.x, p.y, p.z);
    turn.setFromEuler(nose.set(pitchAt(track, s) * dir, p.heading + (dir === 1 ? 0 : Math.PI), 0));
  }

  /** The way it is really going, in the world. */
  private driven(out: THREE.Vector3): THREE.Vector3 {
    this.homeward(out, facing);
    return out.set(0, 0, -this.car.speed).applyQuaternion(facing).setY(0);
  }

  /** Hit, this hard, here. The physics has already bounced the other thing. */
  shove(impulse: THREE.Vector3, point: THREE.Vector3): void {
    if (this.loose <= 0) {
      this.solid.setMotion('loose');
      this.solid.move(this.driven(v), spin.set(0, 0, 0));
    }
    this.loose = LOOSE_FOR;
    this.astray = true;
    // Kept off the roof and the sills, so it is turned rather than tipped over.
    at.copy(point).setY(this.at.y + 0.62);
    this.solid.push(impulse, at);
  }

  /** Before each physics step. `whole` is the time until the next picture. */
  guide(whole: number): void {
    if (Math.abs(this.car.s - this.s) > 25) this.settleAt();
    this.s = this.car.s;
    this.homeward(home, homeTurn);
    if (this.loose <= 0) {
      if (this.astray) this.driveBack();
      at.copy(home).add(this.off);
      q.copy(this.offTurn).multiply(homeTurn);
      this.solid.carry(at, q, whole);
      return;
    }

    this.springs();
    // Steered back, no harder than tyres could: the further round it is, the
    // less they have to say about it.
    this.solid.velocity(v).sub(this.driven(w)).setY(0);
    w.subVectors(home, this.at).setY(0);
    const grip = 1 - 0.55 * (this.loose / LOOSE_FOR);
    lean(w, v, 0.8, { brake: 11 * grip, push: 11 * grip, side: 9 * grip }, accel);
    this.solid.nudge(accel.x * STEP, 0, accel.z * STEP);

    v.set(0, 0, -1).applyQuaternion(this.turn);
    w.set(0, 0, -1).applyQuaternion(homeTurn);
    const astern = Math.atan2(v.z * w.x - v.x * w.z, v.x * w.x + v.z * w.z);
    this.solid.spin(spin);
    spin.y += clamp(astern * 9 - spin.y * 2.4, -12, 12) * grip * STEP;
    this.solid.move(this.solid.velocity(v), spin);

    this.loose -= STEP;
    if (this.loose <= 0) {
      this.off.subVectors(this.at, home);
      this.offTurn.copy(this.turn).multiply(homeTurn.conjugate());
      this.solid.setMotion('carried');
    }
  }

  /** Four wheels, each pushing up as hard as it is squashed. */
  private springs(): void {
    const { width, length } = this.car.type;
    const mass = massOf(this.car.type);
    this.solid.spin(spin);
    this.solid.velocity(w);
    const travel = GRAVITY / (BOUNCE * BOUNCE);
    for (const x of [-1, 1]) {
      for (const z of [-1, 1]) {
        at.set(x * width * 0.42, 0, z * length * 0.33).applyQuaternion(this.turn);
        const down = w.y + spin.z * at.x - spin.x * at.z;
        at.add(this.at);
        const squash = this.lie.floor(at, this.car.s) + travel - at.y;
        // A wheel in the air pushes nothing, and cannot pull.
        const push = clamp(
          squash * BOUNCE * BOUNCE - 2 * DAMPING * BOUNCE * down, 0, GRAVITY * 3.2,
        );
        this.solid.push(v.set(0, (push * mass * STEP) / 4, 0), at);
      }
    }
  }

  private driveBack(): void {
    const gone = Math.exp(-2.2 * STEP);
    v.copy(this.off).multiplyScalar(1 - gone).clampLength(0, 5.5 * STEP);
    this.off.sub(v);
    this.offTurn.slerp(q.identity(), 1 - Math.exp(-3 * STEP));
    if (this.off.lengthSq() < 1e-4 && Math.abs(this.offTurn.w) > 0.99995) this.settleAt();
  }

  /** Exactly where it should be, and nothing the matter with it. */
  settleAt(): void {
    if (this.loose > 0) this.solid.setMotion('carried');
    this.loose = 0;
    this.astray = false;
    this.off.set(0, 0, 0);
    this.offTurn.identity();
    this.s = this.car.s;
    this.homeward(home, homeTurn);
    this.at.copy(home);
    this.turn.copy(homeTurn);
    this.solid.place(home, homeTurn);
  }

  settle(): void {
    this.solid.read(this.at, this.turn);
  }

  /** The body goes back; the car it was for has gone, or become another. */
  retire(): void {
    if (this.loose > 0) this.solid.setMotion('carried');
    this.garage.give(this.type, this);
  }
}

export class Traffic {
  private readonly shells = new Map<number, Shell>();
  private due: Due[] = [];
  private readonly dents = new Map<CarRig, Dent[]>();

  constructor(
    private readonly garage: Garage,
    private readonly lie: Lie,
    private readonly bits: Bits,
  ) {}

  get size(): number {
    return this.shells.size;
  }

  get stirring(): boolean {
    for (const s of this.shells.values()) if (s.stirring) return true;
    return false;
  }

  /** Only cars near somebody who might hit them are solid. */
  follow(cars: readonly Car[], near: (s: number) => boolean): void {
    for (const car of cars) {
      const shell = this.shells.get(car.id);
      const wanted = car.active && near(car.s);
      if (shell && (!wanted || shell.stale)) {
        shell.retire();
        this.shells.delete(car.id);
      }
      if (wanted && !this.shells.has(car.id)) {
        this.shells.set(car.id, new Shell(this.garage, this.lie, car));
      }
    }
  }

  guide(whole: number): void {
    for (const s of this.shells.values()) s.guide(whole);
  }

  /** Straight to where the simulation has them, touching nothing on the way. */
  catchUp(): void {
    for (const s of this.shells.values()) if (!s.astray) s.settleAt();
  }

  settle(): void {
    for (const s of this.shells.values()) s.settle();
  }

  /**
   * Something hit a car. `shove` is what to do about it, once the step is over:
   * nothing may be pushed while Jolt is still working out who touched whom.
   */
  struck(c: Contact, weight: number, rigs: ReadonlyMap<number, CarRig>): void {
    if (!c.fresh || c.hit < SHOVE_FROM) return;
    const first = c.a.owner instanceof Shell;
    const shell = (first ? c.a.owner : c.b.owner) as Shell;
    const other = first ? c.b.owner : c.a.owner;
    // Away from whatever did it.
    const way = first ? -1 : 1;
    v.set(c.nx * way, 0, c.nz * way);
    if (v.lengthSq() < 0.05) return;
    const force = weight * c.hit * DRAMA;
    const point = new THREE.Vector3(c.x, c.y, c.z);
    const impulse = v.normalize().multiplyScalar(force).clone();
    shell.shove(impulse, point);
    if (other instanceof Shell) other.shove(impulse.clone().negate(), point);

    const rig = rigs.get(shell.car.id);
    if (rig && c.hit > 5) this.damage(rig, shell, point, impulse.normalize(), c.hit);
  }

  private damage(
    rig: CarRig, shell: Shell, point: THREE.Vector3, way: THREE.Vector3, hit: number,
  ): void {
    // Where it was hit as the car sees it, since that will have moved on.
    const turn = q.copy(shell.turn).conjugate();
    this.due.push({
      rig, depth: Math.min(0.42, hit * 0.012),
      point: point.clone().sub(shell.at).applyQuaternion(turn), way: way.clone().applyQuaternion(turn),
    });
    const high = point.y - shell.at.y > shell.car.type.height * 0.45;
    const shards = Math.min(this.bits.loose > PLENTY ? 4 : 20, Math.round(hit * (high ? 0.7 : 0.35)));
    shell.solid.velocity(w);
    for (let i = 0; i < shards; i++) {
      at.copy(point);
      at.x += (Math.random() - 0.5) * 1.1;
      at.y += Math.random() * 0.35;
      at.z += (Math.random() - 0.5) * 1.1;
      this.fling('glass', at, w, way, 3.5);
    }
    for (let i = 0; i < (hit > 9 ? 3 : 1); i++) {
      at.copy(point).setY(point.y + Math.random() * 0.2);
      this.fling('trim', at, w, way, 2.6, rig.bodyMat && i ? rig.bodyMat.color.getHex() : undefined);
    }
  }

  private fling(
    kind: 'glass' | 'trim', from: THREE.Vector3, base: THREE.Vector3, way: THREE.Vector3,
    force: number, tint?: number,
  ): void {
    const r = (): number => Math.random() - 0.5;
    this.bits.throw(
      kind, from, q.set(r(), r(), r(), r()).normalize(),
      v.copy(base).addScaledVector(way, -force * Math.random())
        .add(accel.set(r() * force, Math.random() * force, r() * force)),
      spin.set(r() * 40, r() * 40, r() * 40), tint,
    );
  }

  /**
   * Push in the bodywork of the next car due for it. One a frame, and never in
   * the frame it was hit, which has enough to do.
   */
  hammer(): void {
    const next = this.due.shift();
    if (next) this.dent(next);
  }

  /** The shape is shared, so it gets its own first. */
  private dent({ rig, point, way, depth }: Due): void {
    rig.root.updateWorldMatrix(true, true);
    const seen = this.dents.get(rig) ?? [];
    rig.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      // Everything in the mesh's own space, so that is worked out only once.
      inverse.copy(mesh.matrixWorld).invert().multiply(rig.root.matrixWorld);
      const size = mesh.getWorldScale(accel).x;
      const from = at.copy(point).applyMatrix4(inverse);
      const { geometry } = mesh;
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      if (geometry.boundingBox!.distanceToPoint(from) * size > DENT_REACH) return;
      if (!seen.some((d) => d.mesh === mesh)) {
        seen.push({ mesh, original: geometry });
        mesh.geometry = ownShape(geometry);
      }
      pushIn(mesh.geometry, from, w.copy(way).transformDirection(inverse), depth / size, DENT_REACH / size);
    });
    if (seen.length) this.dents.set(rig, seen);
  }

  /** Beat the dents out, before the same bodywork is used for another car. */
  mend(rig: CarRig): void {
    this.due = this.due.filter((d) => d.rig !== rig);
    for (const { mesh, original } of this.dents.get(rig) ?? []) {
      letGo(mesh.geometry);
      mesh.geometry = original;
    }
    this.dents.delete(rig);
  }

  get dented(): number {
    return this.dents.size;
  }

  /** Put the drawn car where it has been knocked to. */
  pose(rig: CarRig, car: Car): void {
    const shell = this.shells.get(car.id);
    if (!shell?.astray) return;
    rig.root.position.copy(shell.at);
    rig.root.quaternion.copy(shell.turn);
  }

  dispose(): void {
    for (const s of this.shells.values()) s.retire();
    this.shells.clear();
    for (const rig of [...this.dents.keys()]) this.mend(rig);
  }
}
