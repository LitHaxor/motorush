// The loose things beside the road, drawn, and sent flying when hit.
//
// There are a few hundred on a course. Only the ones near the camera are drawn
// and only the ones near a wheel are bodies; the rest are a line in a list. One
// that has been knocked over stays where it ended up.

import * as THREE from 'three';
import type { Racer } from '../../sim/types';
import type { Bits } from './bits';
import { LAYER, type Contact, type Piece, type PhysicsWorld, type Solid, type Surface, type Tag } from './engine';
import type { Lie } from './place';
import { PROP_SPECS, propsBetween, type Prop, type PropKind } from './props';
import { makeProp } from './propmesh';

const KINDS = Object.keys(PROP_SPECS) as PropKind[];
/** Drawn this far behind and ahead of the rider, and solid this far. */
const SEEN = { behind: 40, ahead: 330 };
const SOLID = { behind: 22, ahead: 75 };
/** Most of any one kind on screen at once. */
const MOST_DRAWN = 90;
/** A crate hit harder than this is firewood. */
const SMASH = 9;

const SURFACE: Record<PropKind, Surface> = {
  cone: 'soft', bin: 'soft', sign: 'metal', crate: 'wood', fence: 'metal', bale: 'soft',
};

const UP = new THREE.Vector3(0, 1, 0);
const m = new THREE.Matrix4();
const v = new THREE.Vector3();
const w = new THREE.Vector3();
const q = new THREE.Quaternion();
const ONE = new THREE.Vector3(1, 1, 1);

/** One of them, as a thing in the world. */
export class Loose {
  readonly at = new THREE.Vector3();
  readonly turn = new THREE.Quaternion();
  /** A body while there is somebody near enough to hit it, and not otherwise. */
  body: { solid: Solid; tag: Tag } | null = null;
  /** Broken up, so there is nothing left to draw. */
  gone = false;

  constructor(readonly prop: Prop) {}
}

/** Most of any one kind that can be solid at once. They are made up front. */
const MOST_SOLID: Record<PropKind, number> = { cone: 26, bin: 12, sign: 6, crate: 22, fence: 16, bale: 22 };
const MOST_PASSING = 10;

/** Bodies for all of it, made once and handed round. */
export class PropStore {
  readonly passers: Solid[] = [];
  private readonly spare = new Map<PropKind, { solid: Solid; tag: Tag }[]>();
  private readonly all: Solid[] = [];

  constructor(world: PhysicsWorld) {
    for (const kind of KINDS) {
      const spec = PROP_SPECS[kind];
      this.spare.set(kind, Array.from({ length: MOST_SOLID[kind] }, () => {
        const tag: Tag = { surface: SURFACE[kind], listen: true, owner: null };
        const solid = world.solid({
          shape: world.compound(`prop ${kind}`, () => shapeOf(world, kind)),
          layer: LAYER.prop, motion: 'loose', tag, mass: spec.mass, friction: spec.friction,
          restitution: spec.restitution, linearDamping: 0.12, angularDamping: 0.3,
        });
        this.all.push(solid);
        return { solid, tag };
      }));
    }
    for (let i = 0; i < MOST_PASSING; i++) {
      this.passers.push(world.solid({
        shape: world.compound('ridden', () => [{ shape: world.box(0.27, 0.55, 0.98), at: [0, 0.62, 0] }]),
        layer: LAYER.ridden, motion: 'carried', friction: 0.4,
        tag: { surface: 'metal', listen: false, owner: null },
      }));
    }
  }

  take(thing: Loose): { solid: Solid; tag: Tag } | null {
    const body = this.spare.get(thing.prop.kind)!.pop() ?? null;
    if (body) body.tag.owner = thing;
    return body;
  }

  give(kind: PropKind, body: { solid: Solid; tag: Tag }): void {
    body.solid.lift();
    body.tag.owner = null;
    this.spare.get(kind)!.push(body);
  }

  dispose(): void {
    for (const s of [...this.all, ...this.passers]) s.destroy();
  }
}

function shapeOf(world: PhysicsWorld, kind: PropKind): Piece[] {
  const [hx, hy, hz] = PROP_SPECS[kind].half;
  switch (kind) {
    case 'cone': return [
      // Bottom-heavy, which is why they stand up and why they roll.
      { shape: world.cylinder(0.025, 0.21), at: [0, 0.025, 0] },
      { shape: world.cylinder(0.17, 0.125), at: [0, 0.2, 0] },
      { shape: world.cylinder(0.17, 0.065), at: [0, 0.53, 0] },
    ];
    case 'sign': return [
      { shape: world.box(0.34, 0.3, 0.02), at: [0, 0.72, -0.07] },
      { shape: world.box(0.32, 0.23, 0.17), at: [0, 0.23, 0.02] },
    ];
    case 'fence': return [
      { shape: world.box(hx, 0.44, 0.025), at: [0, 0.64, 0] },
      { shape: world.box(0.03, 0.02, hz), at: [-hx * 0.72, 0.02, 0] },
      { shape: world.box(0.03, 0.02, hz), at: [hx * 0.72, 0.02, 0] },
    ];
    default: return [{ shape: world.box(hx, hy, hz), at: [0, hy, 0] }];
  }
}

/** Somebody riding past, as far as a traffic cone is concerned. */
interface Passer { solid: Solid; at: THREE.Vector3; turn: THREE.Quaternion; near: boolean }

export class Clutter {
  readonly group = new THREE.Group();
  private readonly things: Loose[] = [];
  private readonly meshes = new Map<PropKind, THREE.InstancedMesh>();
  private readonly made: { dispose(): void }[] = [];
  private readonly passers: Passer[] = [];
  /** Those knocked aside once already. */
  private readonly kicked = new WeakSet<Loose>();
  /** Is any of it still moving? */
  stirring = false;
  private solidFrom = 0;
  private solidTo = 0;
  private drawnFrom = -1;
  private drawnTo = -1;

  constructor(
    private readonly store: PropStore,
    private readonly lie: Lie,
    private readonly props: readonly Prop[],
    private readonly bits: Bits,
  ) {
    this.group.name = 'clutter';
    for (const prop of props) {
      const thing = new Loose(prop);
      const p = lie.track.toWorld(prop.s, prop.lateral);
      thing.at.set(p.x, p.y + lie.heightAt(prop.s, prop.lateral) + prop.up, p.z);
      thing.turn.setFromAxisAngle(UP, p.heading + prop.yaw);
      this.things.push(thing);
    }
    for (const kind of KINDS) {
      const { geometry, material } = makeProp(kind);
      const mesh = new THREE.InstancedMesh(geometry, material, MOST_DRAWN);
      mesh.name = kind;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.count = 0;
      this.meshes.set(kind, mesh);
      this.group.add(mesh);
      this.made.push(geometry, material);
    }
  }

  /** How far along the road the nearest thing in front of here is. */
  private someBetween(from: number, to: number): boolean {
    const [a, b] = propsBetween(this.props, from, to);
    return b > a;
  }

  /** Once a frame. `busy` comes back true if physics has something to do. */
  follow(focus: number, field: readonly Racer[], crashing: readonly number[]): boolean {
    let [from, to] = propsBetween(this.props, focus - SOLID.behind, focus + SOLID.ahead);
    for (const s of crashing) {
      const [a, b] = propsBetween(this.props, s - 15, s + 40);
      if (a < b && b >= from - 40 && a <= to + 40) {
        from = Math.min(from, a);
        to = Math.max(to, b);
      }
    }
    for (let i = this.solidFrom; i < this.solidTo; i++) if (i < from || i >= to) this.soften(i);
    for (let i = from; i < to; i++) this.harden(i);
    this.solidFrom = from;
    this.solidTo = to;

    const [a, b] = propsBetween(this.props, focus - SEEN.behind, focus + SEEN.ahead);
    if (a !== this.drawnFrom || b !== this.drawnTo) {
      this.drawnFrom = a;
      this.drawnTo = b;
      this.draw();
    }

    let near = false;
    for (const r of field) {
      const close = r.state === 'ride' && Math.abs(r.s - focus) < SOLID.ahead
        && (r.lateral > this.lie.track.edgeAt(r.s, 1) - 0.4 || -r.lateral > this.lie.track.edgeAt(r.s, -1) - 0.4)
        && this.someBetween(r.s - 4, r.s + 14);
      this.pass(r, close);
      near ||= close;
    }
    return near;
  }

  private harden(i: number): void {
    const thing = this.things[i];
    if (thing.body || thing.gone) return;
    thing.body = this.store.take(thing);
    // Asleep until something touches it.
    thing.body?.solid.place(thing.at, thing.turn, false);
    if (thing.body) thing.body.solid.move(v.set(0, 0, 0), w.set(0, 0, 0));
  }

  private soften(i: number): void {
    const thing = this.things[i];
    if (!thing?.body) return;
    this.store.give(thing.prop.kind, thing.body);
    thing.body = null;
  }

  /** Riders are only solid while there is something beside them to hit. */
  private pass(r: Racer, near: boolean): void {
    // The patrol's number is up in the hundreds; everybody else's is a seat.
    const i = r.id % MOST_PASSING;
    let p = this.passers[i];
    if (!near) {
      if (p?.near) {
        p.solid.lift();
        p.near = false;
      }
      return;
    }
    if (!p) {
      p = this.passers[i] = {
        solid: this.store.passers[i], at: new THREE.Vector3(), turn: new THREE.Quaternion(), near: false,
      };
    }
    const at = this.lie.track.toWorld(r.s, r.lateral);
    p.at.set(at.x, at.y + r.hop, at.z);
    p.turn.setFromAxisAngle(UP, at.heading);
    if (!p.near) p.solid.place(p.at, p.turn);
    p.near = true;
  }

  guide(whole: number): void {
    for (const p of this.passers) if (p?.near) p.solid.carry(p.at, p.turn, whole);
  }

  /** After the physics: where has everything got to? */
  settle(): void {
    let moved = false;
    this.stirring = false;
    for (let i = this.solidFrom; i < this.solidTo; i++) {
      const thing = this.things[i];
      if (!thing.body?.solid.awake) continue;
      thing.body.solid.read(thing.at, thing.turn);
      moved = true;
      this.stirring = true;
    }
    if (moved) this.draw();
  }

  private draw(): void {
    for (const mesh of this.meshes.values()) mesh.count = 0;
    for (let i = this.drawnFrom; i < this.drawnTo; i++) {
      const thing = this.things[i];
      const mesh = this.meshes.get(thing.prop.kind)!;
      if (thing.gone || mesh.count >= MOST_DRAWN) continue;
      mesh.setMatrixAt(mesh.count++, m.compose(thing.at, thing.turn, ONE));
    }
    for (const mesh of this.meshes.values()) mesh.instanceMatrix.needsUpdate = true;
  }

  /** Something hit one. Returns true if it was hard enough to be worth hearing. */
  struck(thing: Loose, c: Contact): boolean {
    if (!c.fresh || c.hit < 2.5) return false;
    // Off to one side, or it is pushed along in front of the bike for ever.
    if (thing.body && c.hit > 8 && !this.kicked.has(thing)) {
      this.kicked.add(thing);
      thing.body.solid.velocity(v);
      const fast = Math.hypot(v.x, v.z) || 1;
      const side = (Math.random() < 0.5 ? -1 : 1) * Math.min(7, c.hit * 0.22);
      v.set(v.x + (v.z / fast) * side, Math.min(4.5, v.y + 1.2), v.z - (v.x / fast) * side);
      thing.body.solid.move(v);
    }
    if (thing.prop.kind === 'crate' && c.hit > SMASH && !thing.gone) this.smash(thing, c);
    return true;
  }

  private smash(thing: Loose, c: Contact): void {
    thing.gone = true;
    // Not lifted here: this is read after the step, but others may still be.
    thing.body?.solid.velocity(v);
    const [hx, hy, hz] = PROP_SPECS.crate.half;
    const r = (): number => Math.random() - 0.5;
    for (let i = 0; i < 9; i++) {
      w.set(r() * hx * 2, hy + r() * hy * 2, r() * hz * 2).applyQuaternion(thing.turn).add(thing.at);
      const out = new THREE.Vector3().copy(v).multiplyScalar(0.5 + Math.random() * 0.6);
      out.x += r() * c.hit * 0.45;
      out.y += Math.random() * 4;
      out.z += r() * c.hit * 0.45;
      this.bits.throw(
        'splinter', w, q.set(r(), r(), r(), r()).normalize(), out,
        new THREE.Vector3(r() * 24, r() * 24, r() * 24), 0xffffff,
      );
    }
    this.soften(this.things.indexOf(thing));
  }

  /** How many have been knocked out of place or broken, for the tests. */
  get disturbed(): number {
    let n = 0;
    for (const t of this.things) {
      const p = this.lie.track.toWorld(t.prop.s, t.prop.lateral);
      if (t.gone || Math.hypot(t.at.x - p.x, t.at.z - p.z) > 0.3) n++;
    }
    return n;
  }

  dispose(): void {
    for (let i = this.solidFrom; i < this.solidTo; i++) this.soften(i);
    for (const p of this.passers) p?.solid.lift();
    for (const mesh of this.meshes.values()) mesh.dispose();
    for (const d of this.made) d.dispose();
    this.group.removeFromParent();
  }
}
