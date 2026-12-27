// Jolt Physics, wrapped down to what a crash needs.
//
// Jolt is C++ behind WebAssembly: anything made with `new J.` lives in its
// memory until it is destroyed by hand, and nothing collects it for you. So
// nothing outside this folder touches it, everything made here is either cached
// for good or belongs to a `Solid` that gives it back, and `memoryUsed` is there
// for the tests to hold it to that.

import type Jolt from 'jolt-physics/wasm';
import type * as THREE from 'three';
import { download, HASTY, PATIENT } from '../download';
import { GRAVITY } from './bodies';

export type JoltModule = typeof Jolt;

/** One physics step, the same length as the simulation's. */
export const STEP = 1 / 60;
const MAX_CONTACTS = 96;

/** What it promised, or an error if that takes too long. A script that hangs says nothing. */
export function within<T>(seconds: number, promise: Promise<T>): Promise<T> {
  let clock: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => {
    clock = setTimeout(() => reject(new Error(`nothing after ${seconds} seconds`)), seconds * 1000);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(clock));
}

/**
 * Fetch and start Jolt, or null if this browser will not have it, or it does not
 * come. Imported on demand so its megabyte is only paid for behind the loading
 * screen, and there is a simpler way to crash if it never arrives.
 */
export async function loadJolt(): Promise<JoltModule | null> {
  let address = '';
  try {
    if (typeof WebAssembly !== 'object') return null;
    const [{ default: start }, { default: url }] = await within(PATIENT, Promise.all([
      import('jolt-physics/wasm'),
      import('jolt-physics/jolt-physics.wasm.wasm?url'),
    ]));
    // Fetched here, since left to itself it would wait for ever.
    const file = await download(url, HASTY);
    address = URL.createObjectURL(new Blob([file], { type: 'application/wasm' }));
    return (await within(PATIENT, start({ locateFile: () => address }))) as unknown as JoltModule;
  } catch (err) {
    console.warn('[motorush] physics unavailable, using the simple crashes', err);
    return null;
  } finally {
    if (address) URL.revokeObjectURL(address);
  }
}

/** What a body is, which decides what it can touch. */
export const LAYER = {
  /** Road, land, barriers, trunks, walls. */
  ground: 0,
  /** Somebody who has come off. */
  person: 1,
  /**
   * The same in the first instant, while they are still astride their bike -
   * and for good in a big enough pile-up, where bodies feeling for each other is
   * most of what the whole thing costs.
   */
  thrown: 2,
  wreck: 3,
  car: 4,
  prop: 5,
  /** Broken bits: far too many and too small to touch anything but the ground. */
  bit: 6,
  /** A bike being ridden. The simulation moves it; only loose things feel it. */
  ridden: 7,
  /** Keeps a fallen bike on the road, above whatever is drawn along the edge. */
  fence: 8,
  /** And everybody else on a bridge, where over the parapet is a long way down. */
  brink: 9,
} as const;
export type Layer = (typeof LAYER)[keyof typeof LAYER];

const LAYER_COUNT = 10;
const TOUCHES: [Layer, Layer[]][] = [
  [LAYER.ground, [LAYER.person, LAYER.thrown, LAYER.wreck, LAYER.car, LAYER.prop, LAYER.bit]],
  [LAYER.person, [LAYER.person, LAYER.wreck, LAYER.car, LAYER.prop, LAYER.brink]],
  [LAYER.thrown, [LAYER.car, LAYER.prop, LAYER.brink]],
  [LAYER.wreck, [LAYER.wreck, LAYER.car, LAYER.prop, LAYER.fence]],
  [LAYER.car, [LAYER.car, LAYER.prop]],
  [LAYER.prop, [LAYER.prop, LAYER.ridden]],
];

/** What something is made of, to look and sound right when it is hit. `air` is neither. */
export type Surface = 'tarmac' | 'earth' | 'metal' | 'wood' | 'stone' | 'body' | 'soft' | 'car' | 'air';

/** Who a body belongs to, handed back with every contact it makes. */
export interface Tag {
  surface: Surface;
  /** Contacts are only reported when one side is listening. */
  listen: boolean;
  owner: object | null;
}

/** Two things touching, this step. Reused between steps: read it, do not keep it. */
export interface Contact {
  a: Tag;
  b: Tag;
  x: number; y: number; z: number;
  /** Points from `a` to `b`. */
  nx: number; ny: number; nz: number;
  /** Speed they came together at, and the speed they are rubbing at. */
  hit: number;
  slip: number;
  /** True only on the step they first touched. */
  fresh: boolean;
}

/** What a ray ran into first. Reused, like the contacts. */
export interface Met {
  /** Metres from where it started. */
  distance: number;
  /** Which way the surface faces. */
  nx: number; ny: number; nz: number;
}

/** One part of a shape made of several. */
export interface Piece {
  shape: Jolt.Shape;
  at: readonly [number, number, number];
  /** A quaternion. Left out, it is not turned. */
  turn?: readonly [number, number, number, number];
  /** Made for this alone, and let go of once it is part of the whole. */
  once?: boolean;
}

export interface SolidOptions {
  shape: Jolt.Shape;
  layer: Layer;
  /** Fixed, thrown about by physics, or carried along by the simulation. */
  motion: 'fixed' | 'loose' | 'carried';
  tag: Tag;
  mass?: number;
  friction?: number;
  restitution?: number;
  linearDamping?: number;
  angularDamping?: number;
  /** Sweep it between steps, so it cannot pass through something thin. */
  swept?: boolean;
  /** Ragdoll pieces that share a joint must not also collide. */
  group?: Jolt.CollisionGroup;
  /** The shape was built for this body alone, and goes when the body does. */
  handOver?: boolean;
}

/**
 * Everything on its way into Jolt or out of it comes past here. A step with something
 * in it that is not a number never ends, and nothing can catch that: the whole game is
 * locked up. An error before the next one costs somebody their fall, and that is all.
 */
export function real(sum: number): void {
  if (!Number.isFinite(sum)) throw new RangeError('something in the physics is not a number');
}

/** A body in the world. Made once, then put in and taken out as needed. */
export class Solid {
  added = false;
  /** Set once destroyed, so a stale reference is an error and not a crash. */
  gone = false;

  constructor(
    private readonly world: PhysicsWorld,
    readonly body: Jolt.Body,
    readonly id: Jolt.BodyID,
    readonly tagId: number,
    readonly layer: Layer,
  ) {}

  get awake(): boolean {
    return this.added && this.body.IsActive();
  }

  /** Put it in the world here, moving like this. */
  place(at: THREE.Vector3, turn: THREE.Quaternion, awake = true): void {
    const { J, bodies, r1, q1 } = this.world;
    real(at.x + at.y + at.z + turn.x + turn.y + turn.z + turn.w);
    r1.Set(at.x, at.y, at.z);
    q1.Set(turn.x, turn.y, turn.z, turn.w);
    const mode = awake ? J.EActivation_Activate : J.EActivation_DontActivate;
    bodies.SetPositionAndRotation(this.id, r1, q1, J.EActivation_DontActivate);
    if (!this.added) {
      bodies.AddBody(this.id, mode);
      this.added = true;
    } else if (awake) {
      bodies.ActivateBody(this.id);
    }
  }

  /** Carry it to where the simulation has it, shoving whatever is in the way. */
  carry(at: THREE.Vector3, turn: THREE.Quaternion, dt: number): void {
    const { bodies, r1, q1 } = this.world;
    real(at.x + at.y + at.z + turn.x + turn.y + turn.z + turn.w);
    r1.Set(at.x, at.y, at.z);
    q1.Set(turn.x, turn.y, turn.z, turn.w);
    bodies.MoveKinematic(this.id, r1, q1, dt);
  }

  read(at: THREE.Vector3, turn: THREE.Quaternion): void {
    const p = this.body.GetPosition();
    at.set(p.GetX(), p.GetY(), p.GetZ());
    const q = this.body.GetRotation();
    turn.set(q.GetX(), q.GetY(), q.GetZ(), q.GetW());
    real(at.x + at.y + at.z + turn.x + turn.y + turn.z + turn.w);
  }

  velocity(out: THREE.Vector3): THREE.Vector3 {
    const v = this.body.GetLinearVelocity();
    return out.set(v.GetX(), v.GetY(), v.GetZ());
  }

  spin(out: THREE.Vector3): THREE.Vector3 {
    const v = this.body.GetAngularVelocity();
    return out.set(v.GetX(), v.GetY(), v.GetZ());
  }

  move(velocity: THREE.Vector3, spin?: THREE.Vector3): void {
    const { v1 } = this.world;
    real(velocity.x + velocity.y + velocity.z);
    if (spin) real(spin.x + spin.y + spin.z);
    v1.Set(velocity.x, velocity.y, velocity.z);
    this.body.SetLinearVelocityClamped(v1);
    if (!spin) return;
    v1.Set(spin.x, spin.y, spin.z);
    this.body.SetAngularVelocityClamped(v1);
  }

  nudge(dx: number, dy: number, dz: number): void {
    const { bodies, v1 } = this.world;
    real(dx + dy + dz);
    v1.Set(dx, dy, dz);
    bodies.AddLinearVelocity(this.id, v1);
  }

  /** Push at a point in the world, in newton-seconds. */
  push(impulse: THREE.Vector3, at: THREE.Vector3): void {
    const { bodies, v1, r1 } = this.world;
    real(impulse.x + impulse.y + impulse.z + at.x + at.y + at.z);
    v1.Set(impulse.x, impulse.y, impulse.z);
    r1.Set(at.x, at.y, at.z);
    bodies.AddImpulse(this.id, v1, r1);
  }

  /**
   * Held up, and held back, by water with its surface at `level`. `floats` is
   * how much of its weight the water takes: more than one and it comes up.
   */
  soak(level: number, floats: number): boolean {
    const { r1, v1, v2, zero } = this.world;
    const p = this.body.GetCenterOfMassPosition();
    r1.Set(p.GetX(), level, p.GetZ());
    v1.Set(0, 1, 0);
    v2.Set(0, -GRAVITY, 0);
    return this.body.ApplyBuoyancyImpulse(r1, v1, floats, 1.1, 0.12, zero, v2, STEP);
  }

  setLayer(layer: Layer): void {
    this.world.bodies.SetObjectLayer(this.id, layer);
  }

  setMotion(motion: 'loose' | 'carried'): void {
    const { J, bodies } = this.world;
    bodies.SetMotionType(
      this.id,
      motion === 'loose' ? J.EMotionType_Dynamic : J.EMotionType_Kinematic,
      J.EActivation_Activate,
    );
  }

  sleep(): void {
    if (this.added) this.world.bodies.DeactivateBody(this.id);
  }

  /** Take it out of the world, keeping it for next time. */
  lift(): void {
    if (!this.added) return;
    this.world.bodies.RemoveBody(this.id);
    this.added = false;
  }

  destroy(): void {
    if (this.gone) return;
    this.lift();
    this.world.forget(this);
    this.gone = true;
  }
}

export class PhysicsWorld {
  readonly bodies: Jolt.BodyInterface;
  readonly system: Jolt.PhysicsSystem;
  private readonly jolt: Jolt.JoltInterface;
  private readonly listener: Jolt.ContactListenerJS;

  // Arguments on their way into Jolt. One of each is all it takes, since every
  // call copies what it is given before returning.
  readonly v1: Jolt.Vec3;
  readonly v2: Jolt.Vec3;
  readonly r1: Jolt.RVec3;
  readonly q1: Jolt.Quat;
  readonly zero: Jolt.Vec3;

  /** Everything a ray needs, which is a good deal. Only ever for the ground. */
  private readonly look: {
    ray: Jolt.RRayCast; settings: Jolt.RayCastSettings; found: Jolt.CastRayClosestHitCollisionCollector;
    broad: Jolt.SpecifiedBroadPhaseLayerFilter; layer: Jolt.SpecifiedObjectLayerFilter;
    body: Jolt.BodyFilter; shape: Jolt.ShapeFilter;
  };
  private readonly met: Met = { distance: 0, nx: 0, ny: 1, nz: 0 };

  private readonly shapes = new Map<string, Jolt.Shape>();
  private readonly tags: (Tag | null)[] = [null];
  private readonly freeTags: number[] = [];
  private readonly solids = new Set<Solid>();

  /** What touched during the last `step`; only the first `touching` are real. */
  readonly contacts: Contact[] = [];
  touching = 0;

  constructor(readonly J: JoltModule) {
    const pairs = new J.ObjectLayerPairFilterTable(LAYER_COUNT);
    for (const [a, others] of TOUCHES) for (const b of others) pairs.EnableCollision(a, b);
    const still = new J.BroadPhaseLayer(0);
    const moving = new J.BroadPhaseLayer(1);
    const broad = new J.BroadPhaseLayerInterfaceTable(LAYER_COUNT, 2);
    for (let l = 0; l < LAYER_COUNT; l++) {
      broad.MapObjectToBroadPhaseLayer(l, l === LAYER.ground || l === LAYER.fence || l === LAYER.brink ? still : moving);
    }
    this.look = {
      ray: new J.RRayCast(), settings: new J.RayCastSettings(),
      found: new J.CastRayClosestHitCollisionCollector(),
      broad: new J.SpecifiedBroadPhaseLayerFilter(still),
      layer: new J.SpecifiedObjectLayerFilter(LAYER.ground),
      body: new J.BodyFilter(), shape: new J.ShapeFilter(),
    };
    J.destroy(still);
    J.destroy(moving);

    const settings = new J.JoltSettings();
    settings.mMaxBodies = 2048;
    settings.mMaxBodyPairs = 8192;
    settings.mMaxContactConstraints = 2048;
    settings.mMaxWorkerThreads = 0;
    settings.mObjectLayerPairFilter = pairs;
    settings.mBroadPhaseLayerInterface = broad;
    settings.mObjectVsBroadPhaseLayerFilter =
      new J.ObjectVsBroadPhaseLayerFilterTable(broad, 2, pairs, LAYER_COUNT);
    this.jolt = new J.JoltInterface(settings);
    J.destroy(settings);

    this.system = this.jolt.GetPhysicsSystem();
    this.bodies = this.system.GetBodyInterfaceNoLock();
    this.v1 = new J.Vec3();
    this.v2 = new J.Vec3();
    this.r1 = new J.RVec3();
    this.q1 = new J.Quat(0, 0, 0, 1);
    this.zero = new J.Vec3(0, 0, 0);
    this.v1.Set(0, -GRAVITY, 0);
    this.system.SetGravity(this.v1);

    const nobody: Tag = { surface: 'tarmac', listen: false, owner: null };
    for (let i = 0; i < MAX_CONTACTS; i++) {
      this.contacts.push({
        a: nobody, b: nobody, x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, hit: 0, slip: 0, fresh: false,
      });
    }

    this.listener = new J.ContactListenerJS();
    this.listener.OnContactValidate = () => J.ValidateResult_AcceptAllContactsForThisBodyPair;
    this.listener.OnContactAdded = (a, b, m) => this.touched(a, b, m, true);
    this.listener.OnContactPersisted = (a, b, m) => this.touched(a, b, m, false);
    this.listener.OnContactRemoved = () => {};
    this.system.SetContactListener(this.listener);
  }

  /** Called from inside Jolt's step. Reads what it needs and gets out. */
  private touched(p1: number, p2: number, m: number, fresh: boolean): void {
    if (this.touching >= MAX_CONTACTS) return;
    const { J } = this;
    const one = J.wrapPointer(p1, J.Body);
    const two = J.wrapPointer(p2, J.Body);
    const a = this.tags[one.GetUserData()];
    const b = this.tags[two.GetUserData()];
    if (!a || !b || !(a.listen || b.listen)) return;

    const manifold = J.wrapPointer(m, J.ContactManifold);
    const at = manifold.GetWorldSpaceContactPointOn1(0);
    const x = at.GetX();
    const y = at.GetY();
    const z = at.GetZ();
    const n = manifold.mWorldSpaceNormal;
    const nx = n.GetX();
    const ny = n.GetY();
    const nz = n.GetZ();

    // How fast `one`'s surface is moving over `two`'s, right here.
    this.rubX = 0;
    this.rubY = 0;
    this.rubZ = 0;
    this.addRub(one, 1, x, y, z);
    this.addRub(two, -1, x, y, z);
    const vx = this.rubX;
    const vy = this.rubY;
    const vz = this.rubZ;
    const along = vx * nx + vy * ny + vz * nz;

    const c = this.contacts[this.touching++];
    c.a = a;
    c.b = b;
    c.x = x;
    c.y = y;
    c.z = z;
    c.nx = nx;
    c.ny = ny;
    c.nz = nz;
    c.hit = Math.max(0, along);
    c.slip = Math.sqrt(Math.max(0, vx * vx + vy * vy + vz * vz - along * along));
    c.fresh = fresh;
  }

  private rubX = 0;
  private rubY = 0;
  private rubZ = 0;

  /** Add how fast a body's surface is moving at a point. Called a great deal. */
  private addRub(body: Jolt.Body, sign: number, x: number, y: number, z: number): void {
    if (body.IsStatic()) return;
    const c = body.GetCenterOfMassPosition();
    const rx = x - c.GetX();
    const ry = y - c.GetY();
    const rz = z - c.GetZ();
    const v = body.GetLinearVelocity();
    this.rubX += sign * v.GetX();
    this.rubY += sign * v.GetY();
    this.rubZ += sign * v.GetZ();
    const w = body.GetAngularVelocity();
    const wx = w.GetX();
    const wy = w.GetY();
    const wz = w.GetZ();
    this.rubX += sign * (wy * rz - wz * ry);
    this.rubY += sign * (wz * rx - wx * rz);
    this.rubZ += sign * (wx * ry - wy * rx);
  }

  /**
   * One step. `finely` works collisions out twice in it: at 70 m/s once is over
   * a metre apart. It costs twice as much, so it is for one crash and not ten.
   */
  step(finely = true): void {
    this.touching = 0;
    this.jolt.Step(STEP, finely ? 2 : 1);
  }

  /**
   * Clear up after bodies that have been taken away. A step does this anyway;
   * but nothing is stepped while nobody is down, and the road goes by all the
   * same, until there is no room left and the whole module gives up.
   */
  tidy(): void {
    this.system.OptimizeBroadPhase();
  }

  /**
   * Look along a line for the ground, or anything standing on it. Null if there
   * is nothing there, or if it starts inside something and so cannot say.
   */
  ray(x: number, y: number, z: number, dx: number, dy: number, dz: number): Met | null {
    const { ray, settings, found, broad, layer, body, shape } = this.look;
    this.r1.Set(x, y, z);
    ray.mOrigin = this.r1;
    this.v1.Set(dx, dy, dz);
    ray.mDirection = this.v1;
    found.Reset();
    this.system.GetNarrowPhaseQuery().CastRay(ray, settings, found, broad, layer, body, shape);
    if (!found.HadHit()) return null;
    const hit = found.mHit;
    const far = hit.mFraction;
    if (far <= 0) return null;
    const on = this.system.GetBodyLockInterfaceNoLock().TryGetBody(hit.mBodyID);
    this.r1.Set(x + dx * far, y + dy * far, z + dz * far);
    const n = on.GetWorldSpaceSurfaceNormal(hit.mSubShapeID2, this.r1);
    const { met } = this;
    met.nx = n.GetX();
    met.ny = n.GetY();
    met.nz = n.GetZ();
    met.distance = far * Math.sqrt(dx * dx + dy * dy + dz * dz);
    return met;
  }

  // ---------------------------------------------------------------- shapes

  // Jolt counts who is holding a shape and frees it when nobody is. Every shape
  // made here starts out held once, by whoever asked for it.

  /** Shapes are shared and kept, so there are only ever a few dozen. */
  private cached(key: string, make: () => Jolt.Shape): Jolt.Shape {
    let shape = this.shapes.get(key);
    if (!shape) this.shapes.set(key, shape = make());
    return shape;
  }

  private held<T extends Jolt.Shape>(shape: T): T {
    shape.AddRef();
    return shape;
  }

  /** `once` for sizes nothing else will share: those are not kept. */
  box(hx: number, hy: number, hz: number, once = false): Jolt.Shape {
    // Rounded edges make for steadier contacts, but not on something thinner
    // than the rounding.
    const round = Math.min(0.03, Math.min(hx, hy, hz) * 0.4);
    const make = (): Jolt.Shape => {
      this.v2.Set(hx, hy, hz);
      return this.held(new this.J.BoxShape(this.v2, round));
    };
    return once ? make() : this.cached(`box ${hx} ${hy} ${hz}`, make);
  }

  /** Upright, `half` being half the straight part. */
  capsule(half: number, radius: number): Jolt.Shape {
    return this.cached(`capsule ${half} ${radius}`, () =>
      this.held(half > 0.005
        ? new this.J.CapsuleShape(half, radius) : new this.J.SphereShape(radius)));
  }

  /** Upright. */
  cylinder(half: number, radius: number, once = false): Jolt.Shape {
    const make = (): Jolt.Shape =>
      this.held(new this.J.CylinderShape(half, radius, Math.min(0.03, half * 0.4, radius * 0.4)));
    return once ? make() : this.cached(`cylinder ${half} ${radius}`, make);
  }

  /** Several shapes as one. `key` names it, so it is only ever built once. */
  compound(key: string, pieces: () => Piece[]): Jolt.Shape {
    return this.cached(key, () => this.assemble(pieces()));
  }

  /** The same, uncached: hand it over to the one body it is for. */
  assemble(pieces: readonly Piece[]): Jolt.Shape {
    const { J } = this;
    const settings = new J.StaticCompoundShapeSettings();
    for (const { shape, at, turn } of pieces) {
      this.v1.Set(at[0], at[1], at[2]);
      this.q1.Set(turn?.[0] ?? 0, turn?.[1] ?? 0, turn?.[2] ?? 0, turn?.[3] ?? 1);
      settings.AddShapeShape(this.v1, this.q1, shape, 0);
    }
    const result = settings.Create();
    if (result.HasError()) throw new Error(`compound shape: ${result.GetError().c_str()}`);
    // Before the settings go, because they hold the only other claim on it.
    const shape = this.held(result.Get());
    J.destroy(settings);
    for (const piece of pieces) if (piece.once) piece.shape.Release();
    return shape;
  }

  /**
   * A surface out of triangles, to hand over to the one body it is for. The
   * points go straight into Jolt's memory: one call per number would take
   * longer than building the shape does.
   */
  mesh(points: Float32Array, index: readonly number[]): Jolt.Shape | null {
    if (!index.length) return null;
    const { J } = this;
    const vertices = new J.VertexList();
    const triangles = new J.IndexedTriangleList();
    vertices.resize(points.length / 3);
    const count = index.length / 3;
    triangles.resize(count);
    // Read the heap only now: growing the lists may have moved it.
    J.HEAPF32.set(points, J.getPointer(vertices.at(0)) >> 2);
    const heap = J.HEAPU32;
    const first = J.getPointer(triangles.at(0)) >> 2;
    const stride = count > 1 ? (J.getPointer(triangles.at(1)) >> 2) - first : 5;
    for (let t = 0; t < count; t++) {
      const at = first + t * stride;
      heap[at] = index[t * 3];
      heap[at + 1] = index[t * 3 + 1];
      heap[at + 2] = index[t * 3 + 2];
      for (let k = 3; k < stride; k++) heap[at + k] = 0;
    }
    const materials = new J.PhysicsMaterialList();
    const settings = new J.MeshShapeSettings(vertices, triangles, materials);
    settings.mBuildQuality = J.MeshShapeSettings_EBuildQuality_FavorBuildSpeed;
    const result = settings.Create();
    const shape = result.HasError() ? null : this.held(result.Get());
    J.destroy(settings);
    J.destroy(materials);
    J.destroy(vertices);
    J.destroy(triangles);
    return shape;
  }

  // ---------------------------------------------------------------- bodies

  solid(o: SolidOptions): Solid {
    const { J } = this;
    this.r1.Set(0, -500, 0);
    this.q1.Set(0, 0, 0, 1);
    const type = o.motion === 'fixed' ? J.EMotionType_Static
      : o.motion === 'loose' ? J.EMotionType_Dynamic : J.EMotionType_Kinematic;
    const s = new J.BodyCreationSettings(o.shape, this.r1, this.q1, type, o.layer);
    s.mFriction = o.friction ?? 0.6;
    s.mRestitution = o.restitution ?? 0;
    if (o.motion !== 'fixed') {
      s.mOverrideMassProperties = J.EOverrideMassProperties_CalculateInertia;
      s.mMassPropertiesOverride.mMass = o.mass ?? 10;
      s.mLinearDamping = o.linearDamping ?? 0.02;
      s.mAngularDamping = o.angularDamping ?? 0.05;
      s.mMaxLinearVelocity = 110;
      s.mMaxAngularVelocity = 32;
      if (o.swept) s.mMotionQuality = J.EMotionQuality_LinearCast;
      // The land is thousands of little triangles; without this a sliding body
      // trips over the joins between them.
      s.mEnhancedInternalEdgeRemoval = o.layer !== LAYER.bit;
    }
    if (o.group) s.mCollisionGroup = o.group;
    const tagId = this.freeTags.pop() ?? this.tags.length;
    this.tags[tagId] = o.tag;
    s.mUserData = tagId;
    const body = this.bodies.CreateBody(s);
    J.destroy(s);
    if (o.handOver) o.shape.Release();
    if (!J.getPointer(body)) throw new Error('physics world is full');
    const solid = new Solid(this, body, body.GetID(), tagId, o.layer);
    this.solids.add(solid);
    return solid;
  }

  /** Only for `Solid.destroy`. */
  forget(solid: Solid): void {
    this.tags[solid.tagId] = null;
    this.freeTags.push(solid.tagId);
    this.solids.delete(solid);
    this.bodies.DestroyBody(solid.id);
  }

  get bodyCount(): number {
    return this.solids.size;
  }

  get awakeCount(): number {
    return this.system.GetNumActiveBodies(this.J.EBodyType_RigidBody);
  }

  /** Bytes of Jolt's memory in use, for proving nothing is left behind. */
  get memoryUsed(): number {
    return this.jolt.sGetTotalMemory() - this.jolt.sGetFreeMemory();
  }

  dispose(): void {
    for (const s of [...this.solids]) s.destroy();
    for (const shape of this.shapes.values()) shape.Release();
    this.shapes.clear();
    const { J } = this;
    for (const o of Object.values(this.look)) J.destroy(o);
    J.destroy(this.listener);
    J.destroy(this.jolt);
    J.destroy(this.v1);
    J.destroy(this.v2);
    J.destroy(this.r1);
    J.destroy(this.q1);
    J.destroy(this.zero);
  }
}
