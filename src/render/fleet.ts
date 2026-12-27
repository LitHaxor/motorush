// Draws every bike, rider and car there is, a handful of draws for the lot.
//
// The rest of the game poses rigs: groups in the scene that lean, steer, tumble
// and are handed about between a bike and the road. A real model's rig is only
// that - somewhere to be, with nothing in it - and once a frame, when everybody
// has finished moving them, this reads where they all are and draws them together.
//
// Each kind of thing is a few layers of instances: lacquered paint, everything
// else, glass, and one light mesh that stands for the whole of it further off.
// That same light mesh is what casts the shadow, near or far, so nothing is ever
// drawn into the shadow map part by part.

import * as THREE from 'three';
import { finish, glazing, letters, part, shadowOf, type Body, type FinishOptions } from './bodywork';
import { FRONT_AXLE, REAR_AXLE } from './fit';
import { BODY_BONES, PLACES } from './riderbody';
import { SHADOW } from './softshadows';

/** Beyond this, in metres, a thing is drawn from its light mesh. */
export const FAR = 40;
/** Twelve cars on the road, or a grid of riders with the law behind them. */
const CAPACITY = 24;
/** How far off a shadow could still fall in the map, which rides ahead of the player. */
const SHADED = SHADOW.reach * 2;

/** One of a kind, as whoever is moving it sees it. */
export interface Member {
  /** Where it is. Nothing is drawn while this is out of the scene. */
  frame: THREE.Object3D;
  /** Colour, and one number that means what the layer wants it to. */
  paint: THREE.Vector4;
  /** Tail, head, and blue and red beacons; or, on a rider, the helmet and whose side they are on. */
  glow: THREE.Vector4;
  /** Whatever moves on it of its own accord. */
  motion: THREE.Vector4;
  /** Called last thing, to bring the numbers above up to date. */
  read?(): void;
}

/** Many copies of one mesh in one material. */
class Layer {
  readonly mesh: THREE.InstancedMesh;
  private readonly own: THREE.InstancedBufferAttribute[];
  private count = 0;

  constructor(source: THREE.BufferGeometry, material: THREE.Material, shadow: THREE.Material | null = null) {
    // The model's own geometry is never copied; only what differs is ours.
    const geometry = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(source.attributes)) geometry.setAttribute(name, a);
    geometry.setIndex(source.index);
    this.own = ['paint', 'glow', 'motion'].map((name) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 4), 4).setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, a);
      return a;
    });
    this.mesh = new THREE.InstancedMesh(geometry, material, CAPACITY);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    // Each one is weighed up on its own before it gets in here.
    this.mesh.frustumCulled = false;
    if (!shadow) {
      this.mesh.receiveShadow = true;
      return;
    }
    this.mesh.castShadow = true;
    this.mesh.customDepthMaterial = shadow;
    // A stand-in is only ever there for the sun: it goes into the shadow map in
    // full and into the picture not at all.
    this.mesh.onBeforeShadow = () => { this.mesh.count = this.count; };
    this.mesh.onBeforeRender = () => { this.mesh.count = 0; };
  }

  begin(): void {
    this.count = 0;
  }

  add(at: THREE.Matrix4, m: Member, colour?: THREE.Color): void {
    if (this.count >= CAPACITY) return;
    this.mesh.setMatrixAt(this.count, at);
    if (colour) this.mesh.setColorAt(this.count, colour);
    [m.paint, m.glow, m.motion].forEach((v, i) => this.own[i].setXYZW(this.count, v.x, v.y, v.z, v.w));
    this.count++;
  }

  /** `all` draws it even if it is empty, which is how it gets compiled and uploaded. */
  end(all: boolean): void {
    this.mesh.count = this.count;
    this.mesh.visible = all || this.count > 0;
    if (!this.count) return;
    const { instanceMatrix, instanceColor } = this.mesh;
    for (const a of [instanceMatrix, ...this.own, ...(instanceColor ? [instanceColor] : [])]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.count * a.itemSize);
      a.needsUpdate = true;
    }
  }

  dispose(): void {
    this.mesh.dispose();
    // Not the geometry: its buffers are the model's, and go when the model does.
    (this.mesh.material as THREE.Material).dispose();
    (this.mesh.customDepthMaterial as THREE.Material | undefined)?.dispose();
  }
}

const UNSEEN = (): THREE.Material => new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });

interface Eye {
  frustum: THREE.Frustum;
  at: THREE.Vector3;
  all: boolean;
}
const ball = new THREE.Sphere();

/** Every one of one kind of thing. */
export class Herd {
  readonly group = new THREE.Group();
  protected readonly members = new Set<Member>();
  protected readonly near: Layer[] = [];
  protected readonly far: Layer;
  private readonly stand: Layer;

  constructor(
    readonly model: Body,
    options: FinishOptions,
    /** How far it reaches from where it is put. */
    private readonly size: number,
  ) {
    const layer = (name: string, material: THREE.Material): Layer => new Layer(part(model, name).geometry, material);
    const { material } = model;
    if (model.meshes.has('near')) this.near.push(layer('near', finish(material, options)));
    if (model.meshes.has('paint')) this.near.push(layer('paint', finish(material, { ...options, lacquer: true })));
    if (model.meshes.has('rest')) this.near.push(layer('rest', finish(material, options)));
    if (model.meshes.has('glass')) {
      this.near.push(layer('glass', glazing(part(model, 'glass').material as THREE.MeshStandardMaterial, options)));
    }
    this.far = layer('far', finish(material, { ...options, far: true }));
    this.stand = new Layer(part(model, 'far').geometry, UNSEEN(), shadowOf(options));
    this.group.add(...this.layers().map((l) => l.mesh));
  }

  protected layers(): Layer[] {
    return [...this.near, this.far, this.stand];
  }

  /** Leave every layer to be drawn, empty or not, until the next update. */
  prime(): void {
    for (const l of this.layers()) l.mesh.visible = true;
  }

  add(frame: THREE.Object3D): Member {
    const member: Member = { frame, paint: new THREE.Vector4(1, 1, 1, 1), glow: new THREE.Vector4(), motion: new THREE.Vector4() };
    this.members.add(member);
    return member;
  }

  remove(member: Member): void {
    this.members.delete(member);
  }

  /** Anything else to be read off a member before it is drawn. */
  protected ready(m: Member): void {
    m.read?.();
  }

  update(eye: Eye): void {
    for (const l of this.layers()) l.begin();
    for (const m of this.members) {
      if (!inScene(m.frame)) continue;
      m.frame.updateWorldMatrix(true, false);
      const at = m.frame.matrixWorld;
      ball.center.setFromMatrixPosition(at);
      this.centre(m, ball.center);
      ball.radius = this.size;
      const gap = ball.center.distanceTo(eye.at);
      const seen = eye.frustum.intersectsSphere(ball);
      if (!seen && gap > SHADED) continue;
      this.ready(m);
      if (gap < SHADED) this.stand.add(at, m);
      if (!seen) continue;
      if (gap < FAR) for (const l of this.near) l.add(at, m);
      else this.far.add(at, m);
      this.shown(at, m);
    }
    for (const l of this.layers()) l.end(eye.all);
  }

  protected centre(_member: Member, _out: THREE.Vector3): void {}
  protected shown(_at: THREE.Matrix4, _member: Member): void {}

  dispose(): void {
    for (const l of this.layers()) l.dispose();
  }
}

function inScene(o: THREE.Object3D): boolean {
  let top: THREE.Object3D = o;
  for (; top.parent; top = top.parent) if (!top.visible) return false;
  return (top as THREE.Scene).isScene === true;
}

/** Bikes, with the blobs that pin their wheels to the road and what a patrol carries. */
export class BikeHerd extends Herd {
  private readonly blobs: Layer;
  private readonly kit: Layer;
  /** Each bike's other frame, which stays on the road while the bike leaves it. */
  readonly ground = new Map<Member, { root: THREE.Object3D; blob: THREE.Object3D; cop: boolean }>();

  constructor(model: Body, extras: { blobs: THREE.BufferGeometry; blob: THREE.Material; kit: THREE.BufferGeometry; kitMaterial: THREE.MeshStandardMaterial }) {
    const options: FinishOptions = { kind: 'bike', axles: [FRONT_AXLE.z, REAR_AXLE.z, FRONT_AXLE.y] };
    super(model, options, 1.6);
    this.blobs = new Layer(extras.blobs, extras.blob);
    this.blobs.mesh.receiveShadow = false;
    this.blobs.mesh.renderOrder = 3;
    this.kit = new Layer(extras.kit, finish(extras.kitMaterial, options));
    this.group.add(this.blobs.mesh, this.kit.mesh);
  }

  protected override layers(): Layer[] {
    // Asked for once while the base class is still being built, before there are any.
    return [...super.layers(), ...(this.blobs ? [this.blobs, this.kit] : [])];
  }

  protected override shown(at: THREE.Matrix4, m: Member): void {
    const g = this.ground.get(m);
    if (!g) return;
    if (g.blob.visible) this.blobs.add(g.root.matrixWorld, m);
    if (g.cop) this.kit.add(at, m);
  }

  override remove(m: Member): void {
    super.remove(m);
    this.ground.delete(m);
  }
}

/** What a rider has in their hand, if they have anything. */
export interface Club {
  held: boolean;
  at: THREE.Matrix4;
  colour: THREE.Color;
}

/** Riders, whose bones go to the card as a picture with a row for each of them. */
export class RiderHerd extends Herd {
  private readonly bones: THREE.DataTexture;
  private readonly free = Array.from({ length: CAPACITY }, (_, i) => i).reverse();
  private readonly poses = new Map<Member, { row: number; bones: readonly THREE.Matrix4[]; hips: THREE.Vector3; club: Club }>();
  private readonly clubs: Layer;
  private readonly m = new THREE.Matrix4();

  constructor(model: Body) {
    const bones = new THREE.DataTexture(
      new Float32Array(BODY_BONES.length * 3 * CAPACITY * 4), BODY_BONES.length * 3, CAPACITY, THREE.RGBAFormat, THREE.FloatType,
    );
    super(model, { kind: 'rider', bones, words: letters() }, 1.35);
    this.bones = bones;
    // Thin at the grip, thick at the end, and held near the bottom.
    const bat = new THREE.LatheGeometry([
      [0, -0.1], [0.021, -0.1], [0.021, -0.085], [0.014, -0.075], [0.014, 0.12], [0.031, 0.42], [0.033, 0.56], [0.024, 0.6], [0, 0.605],
    ].map(([x, y]) => new THREE.Vector2(x, y)), 12);
    this.clubs = new Layer(bat, new THREE.MeshStandardMaterial({ roughness: 0.6 }));
    this.clubs.mesh.castShadow = true;
    // Asked for now, so that the first one swung does not have it to compile.
    this.clubs.mesh.setColorAt(0, new THREE.Color());
    this.group.add(this.clubs.mesh);
  }

  protected override layers(): Layer[] {
    return [...super.layers(), ...(this.clubs ? [this.clubs] : [])];
  }

  protected override shown(at: THREE.Matrix4, m: Member): void {
    const { club } = this.poses.get(m)!;
    if (club.held) this.clubs.add(this.m.multiplyMatrices(at, club.at), m, club.colour);
  }

  /** `bones` are written by the rider's own solver; `hips` is where they are in their frame. */
  ride(frame: THREE.Object3D, bones: readonly THREE.Matrix4[], hips: THREE.Vector3, club: Club): Member {
    const member = this.add(frame);
    const row = this.free.pop() ?? 0;
    member.paint.w = row;
    this.poses.set(member, { row, bones, hips, club });
    return member;
  }

  override remove(m: Member): void {
    const pose = this.poses.get(m);
    if (pose) this.free.push(pose.row);
    this.poses.delete(m);
    super.remove(m);
  }

  protected override centre(m: Member, out: THREE.Vector3): void {
    // Thrown down the road, a rider is nowhere near the frame they are posed in.
    out.copy(this.poses.get(m)!.hips).applyMatrix4(m.frame.matrixWorld);
  }

  protected override ready(m: Member): void {
    const { row, bones } = this.poses.get(m)!;
    const data = this.bones.image.data as unknown as Float32Array;
    let o = row * BODY_BONES.length * 12;
    bones.forEach(({ elements: e }, i) => {
      // A bone says where its part of the body now is; the skin wants to know how
      // far that is from where it was made.
      const { x, y, z } = PLACES[BODY_BONES[i]];
      for (let r = 0; r < 3; r++) {
        data[o++] = e[r];
        data[o++] = e[4 + r];
        data[o++] = e[8 + r];
        data[o++] = e[12 + r] - e[r] * x - e[4 + r] * y - e[8 + r] * z;
      }
    });
    this.bones.needsUpdate = true;
  }

  override dispose(): void {
    super.dispose();
    this.bones.dispose();
  }
}

/** Everything of every kind. */
export class Fleet {
  readonly group = new THREE.Group();
  private readonly eye: Eye = { frustum: new THREE.Frustum(), at: new THREE.Vector3(), all: true };
  private readonly m = new THREE.Matrix4();

  constructor(private readonly herds: readonly Herd[]) {
    this.group.name = 'fleet';
    for (const h of herds) this.group.add(h.group);
  }

  /**
   * Leave every layer to be drawn, empty or not, until the frame after the next
   * update. Whatever renders the scene in the meantime - the picture, the shadows, a
   * lake - then has all it will ever need of these compiled and uploaded.
   */
  prime(): void {
    this.eye.all = true;
    for (const h of this.herds) h.prime();
  }

  /** Call once everything has moved, and the camera too. */
  update(camera: THREE.Camera): void {
    camera.updateMatrixWorld();
    this.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.eye.frustum.setFromProjectionMatrix(this.m);
    this.eye.at.setFromMatrixPosition(camera.matrixWorld);
    for (const h of this.herds) h.update(this.eye);
    this.eye.all = false;
  }

  dispose(): void {
    for (const h of this.herds) h.dispose();
  }
}
