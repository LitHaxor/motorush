// The rail beside a road that is not the race, and what closes one off to it.

import * as THREE from 'three';
import type { Spot, Works } from './paving';

/** A hair under our own tarmac, which is laid over the top of it. */
export const UNDER = -0.012;
export const PAINT = 0.014;
export const ASPHALT_TILE = 18;
/** The gravel's texture is stretched for the shoulders; this squares it up again. */
export const GRAVEL_TILE = [3.6, 14.4] as const;
export const PAVING_TILE = 8;
/** The open edge of a pavement, faced on the right of a line down into the ground. */
export const RISER: [number, number][] = [[0, 0.158], [0, -0.5]];
/** How far out from the kerb a rail stands. */
export const RAIL_OUT = 4.5;

/** A rail on posts along a line, matching the one the road has. */
export function fence(works: Works, rail: THREE.Material, steel: THREE.Material, line: readonly Spot[]): void {
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  let along = 0;
  let nextPost = 0;
  line.forEach((p, i) => {
    const q = line[i - 1];
    if (q) {
      const gap = Math.hypot(p.x - q.x, p.z - q.z);
      const facing = Math.atan2(p.x - q.x, p.z - q.z);
      while (nextPost <= along + gap) {
        const t = gap ? (nextPost - along) / gap : 0;
        const post = new THREE.BoxGeometry(0.14, 1, 0.14);
        post.rotateY(facing);
        post.translate(q.x + (p.x - q.x) * t, q.y + (p.y - q.y) * t + 0.42, q.z + (p.z - q.z) * t);
        works.add(steel, post, true);
        nextPost += 4;
      }
      along += gap;
      const k = (i - 1) * 2;
      index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
    position.push(p.x, p.y + 0.42, p.z, p.x, p.y + 0.95, p.z);
    uv.push(0, along / 4, 1, along / 4);
  });
  if (line.length < 2) return;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  works.add(rail, geo);
}

export const RED = new THREE.Color(0xa81d16);
const WHITE = new THREE.Color(0xcfcdc6);

/** Colour every point of a shape, so one material does for all the colours. */
export function tinted(geo: THREE.BufferGeometry, colour: THREE.Color): THREE.BufferGeometry {
  const n = geo.getAttribute('position').count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) colour.toArray(c, i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return geo;
}

/** A water-filled road barrier, two metres long. White until it is tinted. */
export function barrier(): THREE.BufferGeometry {
  const shape = new THREE.Shape([
    [-0.29, 0], [0.29, 0], [0.29, 0.16], [0.17, 0.42], [0.13, 0.86], [0.09, 0.9], [-0.09, 0.9], [-0.13, 0.86],
    [-0.17, 0.42], [-0.29, 0.16],
  ].map(([x, y]) => new THREE.Vector2(x, y)));
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 1.98, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 1 });
  geo.translate(0, 0, -0.99);
  geo.rotateY(Math.PI / 2);
  return tinted(geo, WHITE);
}
