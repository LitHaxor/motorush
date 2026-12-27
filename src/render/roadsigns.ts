// Signs along the road, and the posts they stand on.
//
// Gathered up while the features are being built and made in one go, because
// there are a great many of a few kinds: one instanced draw for every face, and
// one for all the poles.

import * as THREE from 'three';
import type { Track } from '../sim/track';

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

const THICK = 0.035;
const PROUD = 0.06;

export class SignYard {
  private readonly faces = new Map<string, { texture: () => THREE.Texture; spots: Plate[] }>();
  private readonly poles: { x: number; y: number; z: number; tall: number }[] = [];

  constructor(private readonly track: Track) {}

  /** Put up a plate. Faces with the same name share a picture. */
  add(name: string, texture: () => THREE.Texture, spot: SignSpot): void {
    const p = this.track.toWorld(spot.s, spot.lateral);
    this.world(
      name, texture, { x: p.x, y: p.y + spot.height, z: p.z, facing: p.heading + (spot.turn ?? 0) },
      spot.width, spot.tall,
    );
  }

  pole(s: number, lateral: number, tall: number): void {
    this.worldPole(this.track.toWorld(s, lateral), tall);
  }

  world(name: string, texture: () => THREE.Texture, at: MapSpot, width: number, tall: number): void {
    let entry = this.faces.get(name);
    if (!entry) this.faces.set(name, entry = { texture, spots: [] });
    // On the front of its pole, not through the middle of it.
    entry.spots.push({
      ...at, x: at.x + Math.sin(at.facing) * PROUD, z: at.z + Math.cos(at.facing) * PROUD, width, tall,
    });
  }

  worldPole({ x, y, z }: { x: number; y: number; z: number }, tall: number): void {
    this.poles.push({ x, y, z, tall });
  }

  build(disposables: { dispose(): void }[]): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    const place = new THREE.Object3D();

    const steel = new THREE.MeshStandardMaterial({ color: 0x9da3a8, roughness: 0.48, metalness: 0.75 });
    const back = new THREE.MeshStandardMaterial({ color: 0x7d8287, roughness: 0.6, metalness: 0.6 });
    const sheet = new THREE.BoxGeometry(1, 1, THICK);
    disposables.push(steel, back, sheet);

    for (const { texture, spots } of this.faces.values()) {
      const map = texture();
      const print = new THREE.MeshStandardMaterial({
        map,
        alphaTest: 0.5,
        roughness: 0.42,
        metalness: 0.05,
        // Sheeting that throws light straight back the way it came. The road
        // mostly runs toward the sun, so the face you see is in its own shade.
        emissive: 0xffffff,
        emissiveMap: map,
        emissiveIntensity: 0.2,
      });
      disposables.push(map, print);
      // +z is the side that faces whoever is riding toward it.
      const mesh = new THREE.InstancedMesh(sheet, [back, back, back, back, print, back], spots.length);
      spots.forEach((spot, i) => {
        place.position.set(spot.x, spot.y, spot.z);
        place.rotation.set(0, spot.facing, 0);
        place.scale.set(spot.width, spot.tall, 1);
        place.updateMatrix();
        mesh.setMatrixAt(i, place.matrix);
      });
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      out.push(mesh);
    }

    if (this.poles.length) {
      const tube = new THREE.CylinderGeometry(0.038, 0.038, 1, 8);
      tube.translate(0, 0.5, 0);
      disposables.push(tube);
      const mesh = new THREE.InstancedMesh(tube, steel, this.poles.length);
      this.poles.forEach((pole, i) => {
        place.position.set(pole.x, pole.y - 0.4, pole.z);
        place.rotation.set(0, 0, 0);
        place.scale.set(1, pole.tall + 0.4, 1);
        place.updateMatrix();
        mesh.setMatrixAt(i, place.matrix);
      });
      mesh.castShadow = true;
      out.push(mesh);
    }
    for (const mesh of out) (mesh as THREE.InstancedMesh).computeBoundingSphere();
    return out;
  }
}
