// Mirrors, glass, bits of fairing: whatever comes off when things hit things.
//
// There is a fixed number of each, and when they run out the oldest is used
// again. A race can last ten minutes and leave a lot of broken plastic.

import * as THREE from 'three';
import { BIT_SPECS, type BitKind } from './bodies';
import { LAYER, STEP, type PhysicsWorld, type Solid, type Tag } from './engine';

const POOL: Record<BitKind, number> = {
  mirror: 10, screen: 30, fairing: 8, indicator: 10, glass: 48, trim: 12, splinter: 30,
};
/** Gone this many seconds after it broke off, shrinking over the last one. */
const LASTS = 14;

interface Bit {
  solid: Solid;
  at: THREE.Vector3;
  turn: THREE.Quaternion;
  size: THREE.Vector3;
  age: number;
}

interface Kind {
  mesh: THREE.InstancedMesh;
  bits: Bit[];
  next: number;
}

const m = new THREE.Matrix4();
const scale = new THREE.Vector3();
const colour = new THREE.Color();
const NOTHING = new THREE.Matrix4().makeScale(0, 0, 0);

/** A jagged flake, so a shard is not a tiny brick. */
function shard(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const rim = [[-1, -0.5], [0.1, -1], [1, -0.2], [0.6, 0.9], [-0.7, 0.7]];
  const points: number[] = [];
  for (let i = 0; i < rim.length; i++) {
    const [ax, ay] = rim[i];
    const [bx, by] = rim[(i + 1) % rim.length];
    points.push(0, 0, 1, ax, ay, 0, bx, by, 0, 0, 0, -1, bx, by, 0, ax, ay, 0);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  g.computeVertexNormals();
  return g;
}

/** A curved panel, thin and open at the back, like the plastic it came off. */
function panel(): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(2, 2, 2, 1, 5, 5);
  const at = g.getAttribute('position');
  for (let i = 0; i < at.count; i++) {
    const y = at.getY(i);
    const z = at.getZ(i);
    at.setX(i, at.getX(i) * 0.35 + (1 - 0.7 * (y * y * 0.6 + z * z * 0.4)) * 1.3 - 0.5);
    at.setY(i, y * (1 - 0.28 * Math.max(0, z)));
  }
  g.computeVertexNormals();
  return g;
}

export class Bits {
  readonly group = new THREE.Group();
  private readonly kinds = new Map<BitKind, Kind>();
  private readonly tag: Tag = { surface: 'metal', listen: false, owner: null };
  private readonly made: { dispose(): void }[] = [];

  constructor(world: PhysicsWorld) {
    this.group.name = 'broken-bits';
    const box = new THREE.BoxGeometry(2, 2, 2);
    const flake = shard();
    const curve = panel();
    const looks: Record<BitKind, [THREE.BufferGeometry, THREE.MeshStandardMaterialParameters]> = {
      mirror: [box, { color: 0x1a1c20, roughness: 0.35, metalness: 0.3 }],
      screen: [flake, { color: 0x9fb4c4, roughness: 0.08, metalness: 0.2, transparent: true, opacity: 0.6 }],
      fairing: [curve, { color: 0xffffff, roughness: 0.28, metalness: 0.35 }],
      indicator: [box, { color: 0xff8a1f, roughness: 0.25 }],
      glass: [flake, { color: 0xcfe2e4, roughness: 0.06, metalness: 0.3, transparent: true, opacity: 0.75 }],
      trim: [box, { color: 0x24272c, roughness: 0.5, metalness: 0.4 }],
      splinter: [box, { color: 0xb08a5a, roughness: 0.9 }],
    };
    this.made.push(box, flake, curve);
    for (const kind of Object.keys(POOL) as BitKind[]) {
      const [geometry, look] = looks[kind];
      const material = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, ...look });
      this.made.push(material);
      const mesh = new THREE.InstancedMesh(geometry, material, POOL[kind]);
      mesh.frustumCulled = false;
      mesh.castShadow = kind !== 'glass' && kind !== 'screen';
      for (let i = 0; i < POOL[kind]; i++) {
        mesh.setMatrixAt(i, NOTHING);
        mesh.setColorAt(i, colour.set(0xffffff));
      }
      mesh.count = 0;
      this.group.add(mesh);
      const spec = BIT_SPECS[kind];
      this.kinds.set(kind, {
        mesh,
        next: 0,
        bits: Array.from({ length: POOL[kind] }, () => ({
          // Every one made now, so that a crash only has to put them out.
          solid: world.solid({
            shape: world.box(...spec.half),
            layer: LAYER.bit, motion: 'loose', tag: this.tag, mass: spec.mass,
            friction: spec.friction, restitution: spec.restitution,
            angularDamping: 0.4, linearDamping: 0.15,
            // Thinner than it falls in a step, so it would go through the road.
            swept: true,
          }),
          at: new THREE.Vector3(), turn: new THREE.Quaternion(),
          size: new THREE.Vector3(1, 1, 1), age: Infinity,
        })),
      });
    }
  }

  /** Send one flying. `tint` paints it, for the parts that come in colours. */
  throw(
    kind: BitKind, at: THREE.Vector3, turn: THREE.Quaternion, velocity: THREE.Vector3,
    spin: THREE.Vector3, tint = 0xffffff,
  ): void {
    const spec = BIT_SPECS[kind];
    const pool = this.kinds.get(kind)!;
    const i = pool.next;
    pool.next = (i + 1) % pool.bits.length;
    const bit = pool.bits[i];
    const vary = 0.75 + Math.random() * 0.6;
    bit.size.set(spec.half[0], spec.half[1], spec.half[2]);
    if (kind === 'glass' || kind === 'screen' || kind === 'splinter') bit.size.multiplyScalar(vary);
    bit.age = 0;
    bit.at.copy(at);
    bit.turn.copy(turn);
    bit.solid.place(at, turn);
    bit.solid.move(velocity, spin);
    pool.mesh.setColorAt(i, colour.set(tint));
    pool.mesh.instanceColor!.needsUpdate = true;
    pool.mesh.count = Math.max(pool.mesh.count, i + 1);
    this.stirring = true;
  }

  /** Is any of it still moving? */
  stirring = false;

  /** How many are out there. */
  get loose(): number {
    let n = 0;
    for (const { bits } of this.kinds.values()) for (const b of bits) if (b.age < LASTS) n++;
    return n;
  }

  /** After the physics has moved. `steps` is how many times it did. */
  update(steps: number): void {
    if (!steps) return;
    this.stirring = false;
    for (const { mesh, bits } of this.kinds.values()) {
      let last = -1;
      let changed = false;
      for (let i = 0; i < bits.length; i++) {
        const b = bits[i];
        if (b.age >= LASTS) continue;
        b.age += STEP * steps;
        changed = true;
        if (b.age >= LASTS) {
          b.solid.lift();
          mesh.setMatrixAt(i, NOTHING);
          continue;
        }
        last = i;
        if (b.solid.awake) {
          b.solid.read(b.at, b.turn);
          this.stirring = true;
        }
        scale.copy(b.size).multiplyScalar(Math.min(1, LASTS - b.age));
        mesh.setMatrixAt(i, m.compose(b.at, b.turn, scale));
      }
      mesh.count = last + 1;
      if (changed) mesh.instanceMatrix.needsUpdate = true;
    }
  }

  /** Sweep up, for a new race. */
  clear(): void {
    for (const pool of this.kinds.values()) {
      for (const b of pool.bits) {
        b.solid.lift();
        b.age = Infinity;
      }
      pool.mesh.count = 0;
      pool.next = 0;
    }
    this.stirring = false;
  }

  dispose(): void {
    for (const { mesh, bits } of this.kinds.values()) {
      for (const b of bits) b.solid.destroy();
      mesh.dispose();
    }
    for (const d of this.made) d.dispose();
    this.group.removeFromParent();
  }
}
