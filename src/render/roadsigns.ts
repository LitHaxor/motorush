// Signs along the road, and the posts they stand on.
//
// Gathered up while a feature is being built and made in one go. All the metal
// of it is one piece - poles, plates and all - and each face is one instanced
// draw, with the picture on it shared by every copy on the course.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Track } from '../sim/track';
import { throwBack } from './headlamps';

export interface SignSpot {
  s: number;
  /** Offset from the centreline of the middle of the plate. */
  lateral: number;
  /** Height of the middle of the plate over the road. */
  height: number;
  width: number;
  tall: number;
  /** Turned further round than square to the road, radians. */
  turn?: number;
}

/** Somewhere on the map rather than along the race, and which way it faces. */
export interface MapSpot {
  x: number;
  y: number;
  z: number;
  facing: number;
}

interface Plate extends MapSpot {
  width: number;
  tall: number;
}

/** What a sign is cut out as. The picture on it is always a square. */
export type Cut = 'sheet' | 'disc' | 'diamond' | 'eight' | 'triangle';

const THICK = 0.035;
/** In front of its pole, not through the middle of it. */
const PROUD = 0.06;

/** The outline of a plate a metre across, just inside the edge of its picture. */
function blank(cut: Cut): THREE.BufferGeometry {
  if (cut === 'sheet') return new THREE.BoxGeometry(0.99, 0.99, THICK);
  const [sides, radius, turn] = {
    disc: [24, 0.475, 0], diamond: [4, 0.47, 0], eight: [8, 0.5, Math.PI / 8], triangle: [3, 0.5, -Math.PI / 2],
  }[cut] as [number, number, number];
  const geo = new THREE.CylinderGeometry(radius, radius, THICK, sides);
  geo.rotateX(Math.PI / 2);
  geo.rotateZ(turn);
  return geo;
}

/** Faces already printed this race, and what they are printed on. */
export class Prints {
  private readonly made = new Map<string, THREE.MeshStandardMaterial>();
  readonly plate: THREE.BufferGeometry;
  readonly steel = new THREE.MeshStandardMaterial({ color: 0x8f959a, roughness: 0.52, metalness: 0.7 });

  constructor() {
    this.plate = new THREE.PlaneGeometry(1, 1);
    this.plate.translate(0, 0, THICK / 2 + 0.003);
  }

  get(name: string, texture: () => THREE.Texture): THREE.MeshStandardMaterial {
    let print = this.made.get(name);
    if (!print) {
      const map = texture();
      print = throwBack(new THREE.MeshStandardMaterial({
        map,
        alphaTest: 0.5,
        roughness: 0.42,
        metalness: 0.05,
        // Sheeting that throws light straight back the way it came. The road
        // mostly runs toward the sun, so the face you see is in its own shade.
        emissive: 0xffffff,
        emissiveMap: map,
        emissiveIntensity: 0.2,
      }), 1);
      this.made.set(name, print);
    }
    return print;
  }

  get textures(): THREE.Texture[] {
    return [...this.made.values()].map((m) => m.map!);
  }

  dispose(): void {
    for (const print of this.made.values()) {
      print.map!.dispose();
      print.dispose();
    }
    this.plate.dispose();
    this.steel.dispose();
  }
}

export class SignYard {
  private readonly faces = new Map<string, { print: THREE.Material; plates: Plate[] }>();
  private readonly metal: THREE.BufferGeometry[] = [];

  constructor(private readonly track: Track, private readonly prints: Prints) {}

  /** Put up a plate beside the road. Faces with the same name share a picture. */
  add(name: string, texture: () => THREE.Texture, spot: SignSpot, cut: Cut = 'sheet'): void {
    const p = this.track.toWorld(spot.s, spot.lateral);
    this.world(
      name, texture, { x: p.x, y: p.y + spot.height, z: p.z, facing: p.heading + (spot.turn ?? 0) },
      spot.width, spot.tall, cut,
    );
  }

  pole(s: number, lateral: number, tall: number): void {
    this.worldPole(this.track.toWorld(s, lateral), tall);
  }

  world(
    name: string, texture: () => THREE.Texture, at: MapSpot, width: number, tall: number, cut: Cut = 'sheet',
  ): void {
    let entry = this.faces.get(name);
    if (!entry) this.faces.set(name, entry = { print: this.prints.get(name, texture), plates: [] });
    const plate = {
      ...at, x: at.x + Math.sin(at.facing) * PROUD, z: at.z + Math.cos(at.facing) * PROUD, width, tall,
    };
    entry.plates.push(plate);
    const back = blank(cut);
    back.scale(width, tall, 1);
    back.rotateY(at.facing);
    back.translate(plate.x, plate.y, plate.z);
    this.metal.push(back);
  }

  worldPole({ x, y, z }: { x: number; y: number; z: number }, tall: number): void {
    const tube = new THREE.CylinderGeometry(0.038, 0.038, tall + 0.4, 7, 1, true);
    tube.translate(x, y + tall / 2 - 0.2, z);
    this.metal.push(tube);
  }

  build(disposables: { dispose(): void }[]): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    if (this.metal.length) {
      const geo = mergeGeometries(this.metal)!;
      for (const g of this.metal) g.dispose();
      geo.computeBoundingSphere();
      disposables.push(geo);
      const mesh = new THREE.Mesh(geo, this.prints.steel);
      mesh.castShadow = true;
      out.push(mesh);
    }
    const place = new THREE.Object3D();
    for (const { print, plates } of this.faces.values()) {
      const mesh = new THREE.InstancedMesh(this.prints.plate, print, plates.length);
      plates.forEach((plate, i) => {
        place.position.set(plate.x, plate.y, plate.z);
        place.rotation.set(0, plate.facing, 0);
        place.scale.set(plate.width, plate.tall, 1);
        place.updateMatrix();
        mesh.setMatrixAt(i, place.matrix);
      });
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      disposables.push(mesh);
      out.push(mesh);
    }
    return out;
  }
}
