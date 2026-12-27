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

const THICK = 0.035;

export class SignYard {
  private readonly faces = new Map<string, { texture: () => THREE.Texture; spots: SignSpot[] }>();
  private readonly poles: { s: number; lateral: number; tall: number }[] = [];

  constructor(private readonly track: Track) {}

  /** Put up a plate. Faces with the same name share a picture. */
  add(name: string, texture: () => THREE.Texture, spot: SignSpot): void {
    let entry = this.faces.get(name);
    if (!entry) this.faces.set(name, entry = { texture, spots: [] });
    entry.spots.push(spot);
  }

  pole(s: number, lateral: number, tall: number): void {
    this.poles.push({ s, lateral, tall });
  }

  build(disposables: { dispose(): void }[]): THREE.Object3D[] {
    const { track } = this;
    const out: THREE.Object3D[] = [];
    const place = new THREE.Object3D();
    const p = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };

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
        track.toWorld(spot.s, spot.lateral, p);
        place.position.set(p.x, p.y + spot.height, p.z);
        place.rotation.set(0, p.heading + (spot.turn ?? 0), 0);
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
        track.toWorld(pole.s, pole.lateral, p);
        place.position.set(p.x, p.y - 0.4, p.z);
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
